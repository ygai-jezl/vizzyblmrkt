import { isVizzyTraceEnabled } from "@/lib/agents/flags";
import { getOrganisation, getTenantById, getWorkLogRow, retroRowId, type WorkStores } from "@/lib/tenant";
import { readRetroLane } from "@/lib/tenant/loopLane";
import type { TenantContext } from "@/lib/tenant/types";
import { teamMemberNames, type UserLookup } from "@/lib/team/names";
import type { Tenant } from "@/lib/types/tenant";
import { newAccessRun, repoAccess, tenantOf } from "@/lib/work/delivery/access";
import { buildFacts, ownRepo } from "@/lib/work/delivery/copy";
import { permissionLine } from "@/lib/work/delivery/words";
import { isWorkDeliveryEnabled, isWorkEnabled } from "@/lib/work/flags";
import { dayIn } from "@/lib/work/schedule";
import { dayTitle, possessive, whoWords } from "@/lib/work/screenWords";
import { dayOf, timeOf } from "@/lib/work/words";
import { isLoopsEnabled, isLoopsRetroOn } from "../flags";
import { lastClosedWeek } from "../fold";
import { mayPickRetroHome } from "./home";
import { retroReadyAt } from "./run";
import type { RetroLaneDoc } from "./types";
import {
  addWeeks,
  failedDaysWords,
  failingWords,
  homeLostWords,
  lastRunWords,
  nextRunSoonWords,
  nextRunWords,
  pickHomeHint,
  pickHomeLabel,
  readyFromWords,
  repoNotListedWords,
  repoReadWords,
  RETRO_COPY,
  RETRO_HELP_HREF,
  RETRO_PANEL_COPY,
  writesIntoWords,
} from "./words";

/**
 * Settings › Loops' Weekly retro panel (LOOPS_RETRO_ENABLED, learning loops step 6), as the page
 * draws it for the people LOOPS_OPERATOR_EMAILS names: where the retro writes, when it runs next
 * and last ran, the repo it reads and why one isn't read, what it reads, and a run that didn't
 * finish or a home that was lost. Server only, and read only: every read is through src/lib/tenant
 * (the retro's document, the brands and organisations, the last entry by id, the brands' GitHub
 * connections), with no GitHub call. The words are worked out here, so the client panel only
 * draws them and posts to /api/admin/loops/retro.
 */

/** One chip of What it reads; `later` for a source that isn't read yet. */
export interface RetroPanelRead {
  label: string;
  later: boolean;
}

export interface RetroPanelView {
  /** Work is off: this one line, and no buttons. */
  workOff: string | null;
  /** Only the retro is on, not LOOPS_ENABLED: it reads no counts across brands. */
  fleetOff: string | null;
  helpHref: string;
  /** Why the last home was lost, until a new one is picked. */
  lost: string | null;
  /** No home: what the retro does, and the button that picks this brand's organisation. */
  pick: { intro: string; label: string; hint: string; can: boolean } | null;
  home: {
    writes: string;
    next: string;
    last: { words: string; href: string } | null;
    /** The repo it reads, and the branch an operator picked or the last week read. */
    repo: { words: string; branch: string | null } | null;
    /** Why the repo isn't read, or is waiting on GitHub. */
    notes: string[];
    reads: RetroPanelRead[];
    /** After Run it now: when it runs. */
    pending: string | null;
    failing: string | null;
    /** Pick this person's organisation instead, when it isn't the home and they may. */
    moveHere: string | null;
  } | null;
}

export interface RetroPanelDeps extends WorkStores {
  /** Looks people up by id (tests); Firebase Auth otherwise. */
  lookup?: UserLookup;
}

type PanelCtx = Pick<TenantContext, "tenantId" | "region" | "userId" | "role">;

/** A brand's organisation's name: its organisation's, or its own for a brand on its own. */
async function orgNameOf(brand: Tenant | null, db: WorkStores["controlDb"]): Promise<string | null> {
  if (!brand) return null;
  if (!brand.organisationId) return brand.tenantName;
  return (await getOrganisation(brand.organisationId, db).catch(() => null))?.name ?? brand.tenantName;
}

/** One person's name on a brand's team, "you" for the person reading, or null when they aren't on it. */
async function nameOf(userId: string, brand: Pick<Tenant, "id" | "region">, ctx: PanelCtx, deps: RetroPanelDeps): Promise<string | null> {
  if (userId === ctx.userId) return "you";
  const names = await teamMemberNames({ tenantId: brand.id, region: brand.region, source: "system" }, [userId], { db: deps.controlDb, lookup: deps.lookup }).catch(() => ({}) as Record<string, string>);
  return Object.hasOwn(names, userId) ? whoWords({ kind: "person", id: userId }, "", names) : null;
}

/** The panel for this operator, or null with the switch off (the page then shows no panel). */
export async function retroPanel(ctx: PanelCtx, now: Date, deps: RetroPanelDeps = {}): Promise<RetroPanelView | null> {
  if (!isLoopsRetroOn()) return null;
  const blank = { workOff: null, fleetOff: isLoopsEnabled() ? null : RETRO_COPY.fleetOff, helpHref: RETRO_HELP_HREF, lost: null, pick: null, home: null };
  if (!isWorkEnabled()) return { ...blank, fleetOff: null, workOff: RETRO_COPY.workOff };
  const db = deps.controlDb;
  const doc: RetroLaneDoc = await readRetroLane(db);
  const session = await getTenantById(ctx.tenantId, db).catch(() => null);
  const may = ctx.userId ? await mayPickRetroHome({ userId: ctx.userId, tenantId: ctx.tenantId, role: ctx.role === "admin" ? "admin" : "member" }, db).catch(() => null) : null;
  const sessionOrg = may?.ok ? may.organisationName : await orgNameOf(session, db);

  if (!doc.home) {
    let lost: string | null = null;
    if (doc.homeLost) {
      const lostOrg = doc.homeLost.organisationId ? ((await getOrganisation(doc.homeLost.organisationId, db).catch(() => null))?.name ?? null) : null;
      const who = doc.homeLost.setBy && session ? await nameOf(doc.homeLost.setBy, session, ctx, deps) : null;
      lost = homeLostWords(doc.homeLost.reason, { who, orgName: lostOrg });
    }
    const name = sessionOrg ?? session?.tenantName ?? "this brand";
    return { ...blank, lost, pick: { intro: RETRO_PANEL_COPY.intro, label: pickHomeLabel(name), hint: pickHomeHint(name), can: may?.ok === true } };
  }

  const home = doc.home;
  const brand = await getTenantById(home.brandId, db).catch(() => null);
  const tz = brand?.timeZone || "UTC";
  const orgName = (await getOrganisation(home.organisationId, db).catch(() => null))?.name ?? brand?.tenantName ?? home.organisationId;
  const whenOf = (iso: string) => `${dayTitle(dayIn(iso, tz))} at ${timeOf(iso, tz)}`;
  const by = (brand ? await nameOf(home.setBy, brand, ctx, deps) : null) ?? "a former team member";

  // When it runs next: next week's Tuesday once this week is written, else this week's when ready.
  const week = lastClosedWeek(now);
  const ready = retroReadyAt(week, tz);
  const next =
    doc.lastWeek === week ? nextRunWords(whenOf(retroReadyAt(addWeeks(week, 1), tz)), tz) : now.toISOString() < ready ? nextRunWords(whenOf(ready), tz) : nextRunSoonWords(week);

  // The last entry, read by its id in the home brand's region.
  const lastRow = doc.lastWeek && brand ? await getWorkLogRow(home.organisationId, retroRowId(home.organisationId, doc.lastWeek), brand.region, deps).catch(() => null) : null;
  const lastEntry = lastRow?.kind === "retro" ? (lastRow.retro ?? null) : null;
  const last = doc.lastWeek && lastRow && lastEntry ? { words: lastRunWords(doc.lastWeek, whenOf(lastRow.at), lastEntry.lines.length, lastEntry.suggested.length), href: `/admin/work/log?day=${lastRow.day}` } : null;

  // The repo: through the delivery line, this copy's own, on a connection of the home's brands.
  const deliveryOn = isWorkDeliveryEnabled();
  const own = ownRepo(buildFacts());
  const notes: string[] = [];
  let repo: { words: string; branch: string | null } | null = null;
  let repoRead = false;
  if (!deliveryOn) notes.push(RETRO_COPY.deliveryOff);
  else if (!own) notes.push(RETRO_COPY.noOwnRepo);
  else {
    const run = newAccessRun(deps);
    const access = await repoAccess(run, { organisationId: home.organisationId, brandId: null, addedFrom: home.brandId }, { provider: "github", repo: own }).catch(() => null);
    if (!access || !access.ok) notes.push(repoNotListedWords(own, orgName));
    else {
      repoRead = true;
      const via = (await tenantOf(run, access.brandId))?.tenantName ?? orgName;
      repo = { words: repoReadWords(own, doc.branch ?? lastEntry?.read.repo?.branch ?? null, via), branch: doc.branch ?? null };
      if (access.accepted === false) notes.push(permissionLine(own.split("/")[0] ?? null));
      else if (lastEntry?.read.sources.repo.why === "app_missing") notes.push(RETRO_COPY.appMissing);
    }
  }

  const reads: RetroPanelRead[] = [
    ...(isLoopsEnabled() ? [{ label: RETRO_PANEL_COPY.readsFleet, later: false }] : []),
    { label: `${possessive(orgName)} Work`, later: false },
    ...(deliveryOn ? [{ label: RETRO_PANEL_COPY.readsDelivery, later: false }] : []),
    { label: RETRO_PANEL_COPY.readsRegistry, later: false },
    ...(repoRead && own ? [{ label: `${possessive(own)} pull requests`, later: false }] : []),
    ...(isVizzyTraceEnabled() && brand ? [{ label: `Vizzy in ${brand.tenantName}`, later: false }] : []),
    { label: RETRO_PANEL_COPY.readsVizzyFleet, later: true },
  ];

  const pending = doc.due ? (now.toISOString() < ready ? readyFromWords(whenOf(ready)) : RETRO_PANEL_COPY.runsSoon) : null;
  let failing: string | null = null;
  if (doc.lastFailure) {
    const nextAt = doc.tries?.nextAt ?? null;
    const again = !nextAt ? "within the hour" : dayIn(nextAt, tz) === dayIn(now, tz) ? `at ${timeOf(nextAt, tz)}` : `on ${whenOf(nextAt)}`;
    failing = `${failingWords(doc.lastFailure.reason, again)}${doc.failedDays >= 3 ? ` ${failedDaysWords(doc.failedDays)}` : ""}`;
  }
  const moveHere = may?.ok && may.organisationId !== home.organisationId ? `${pickHomeLabel(may.organisationName)} instead` : null;

  return {
    ...blank,
    home: {
      writes: writesIntoWords(orgName, by, dayOf(home.setAt, tz)),
      next,
      last,
      repo,
      notes,
      reads,
      pending,
      failing,
      moveHere,
    },
  };
}
