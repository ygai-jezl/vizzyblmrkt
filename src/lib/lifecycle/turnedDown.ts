import { isPicksKeptEnabled } from "@/lib/loops/picks/flags";
import { forgetPicks, readKept, sayNo, type PickDeps } from "@/lib/loops/picks/keep";
import { linesTurnedDown, staysAway } from "@/lib/loops/picks/rule";
import { brandCanUseCostly } from "@/lib/plans/brandAccess";
import { forTenant, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isWaitlistJourney, type ContentPool, type LifecycleVersion } from "@/lib/types/lifecycle";
import { emailPickKey } from "./approvals";
import { versionDocId } from "./enrol";
import { isLinesTurnedDownOn } from "./flags";

/**
 * A journey email whose AI lines a team keeps turning down (LIFECYCLE_PICKS_LEARNING_ENABLED, Work
 * task 54): once 8 of the last 10 a person decided were swapped for the standard version or skipped,
 * Review asks an admin to look at that email's AI line setting. Counted each time Review opens, from
 * the answers ./approvals.ts keeps, which say neither whose line it was nor what it said.
 *
 * The card only opens the setting. A journey changes when an admin turns the line off and publishes.
 * Server only.
 */

/** One email of one journey, by the ids its setting is opened with. */
export interface JourneyEmailRef {
  journeyId: string;
  poolId: string;
  itemId: string;
}

export interface TurnedDownEmail extends JourneyEmailRef {
  journeyName: string;
  itemLabel: string;
  /** How many of the last `of` AI lines a person decided for the email were swapped or skipped. */
  down: number;
  of: number;
}

/** Active journeys looked at, as the other checks over them read. */
const MAX_JOURNEYS = 100;

/** The emails of a journey that ask for an AI line, in the editor's order. */
const withAiLine = (pools: readonly ContentPool[]) => pools.flatMap((p) => p.items.filter((i) => i.personalization === "ai_line").map((i) => ({ poolId: p.id, itemId: i.id, itemLabel: i.label })));

/** Where an email's AI line setting is, in the journey's editor. */
export const emailSettingHref = (e: JourneyEmailRef): string => `/admin/lifecycle/${e.journeyId}?${new URLSearchParams({ pool: e.poolId, email: e.itemId }).toString()}`;

/**
 * The emails to ask about, none while it is off. An email counts only while it can be acted on: its
 * journey is running, and its AI line is on both in the version people get and in the draft an admin
 * would change. Turned off in the draft, it was dealt with. A brand whose plan leaves AI lines out
 * gets none, so there is nothing to ask (./prepare.ts makes the same check before it writes one).
 */
export async function turnedDownEmails(ctx: TenantContext, deps: PickDeps = {}): Promise<TurnedDownEmail[]> {
  if (!isLinesTurnedDownOn()) return [];
  const repo = forTenant(ctx, deps.db);
  const now = deps.now ?? new Date();
  const journeys = (await repo.lifecycleJourneys.find({ where: [["status", "==", "active"]], limit: MAX_JOURNEYS })).filter((j) => !isWaitlistJourney(j));
  const emails = journeys.flatMap((j) => (j.publishedVersion ? withAiLine(j.draft.pools).map((e) => ({ ...e, journeyId: j.id, journeyName: j.name, version: versionDocId(j.id, j.publishedVersion!) })) : []));
  if (!emails.length) return [];
  const kept = await readKept(ctx, "lifecycle_lines", emails.map(emailPickKey), deps.db);
  const down = emails.flatMap((e, i) => {
    const count = staysAway(kept[i]!.saidNo, now) ? null : linesTurnedDown(kept[i]!.picks);
    return count ? [{ ...e, ...count }] : [];
  });
  if (!down.length || !(await brandCanUseCostly(ctx, "lifecycle_ai_lines", (id) => getTenantById(id, deps.db)))) return [];
  // The version people get is read only for an email there is something to say about.
  const live = new Map(
    await Promise.all(
      [...new Set(down.map((e) => e.version))].map(async (id) => {
        const version = await repo.lifecycleVersions.getById(id);
        return [id, new Set(withAiLine(version?.pools ?? []).map((i) => `${i.poolId}/${i.itemId}`))] as const;
      }),
    ),
  );
  return down.filter((e) => live.get(e.version)?.has(`${e.poolId}/${e.itemId}`)).map(({ version: _version, ...e }) => e);
}

/**
 * A journey was published. An email whose AI line this version turns on starts with no answers kept:
 * the ones there are about a line an admin turned off, and would bring the card straight back. Done
 * whenever choices are kept, with the card on or off, so none waits for the day it goes on. Never
 * throws: the journey is published.
 */
export async function forgetLinesTurnedOn(ctx: TenantContext, version: Pick<LifecycleVersion, "journeyId" | "version" | "pools">, db?: FirestoreLike): Promise<void> {
  const on = withAiLine(version.pools);
  if (!isPicksKeptEnabled() || !on.length || version.version < 2) return;
  try {
    const last = await forTenant(ctx, db).lifecycleVersions.getById(versionDocId(version.journeyId, version.version - 1));
    if (!last) return;
    const had = new Set(withAiLine(last.pools).map((e) => `${e.poolId}/${e.itemId}`));
    const turnedOn = on.filter((e) => !had.has(`${e.poolId}/${e.itemId}`)).map((e) => emailPickKey({ ...e, journeyId: version.journeyId }));
    if (turnedOn.length) await forgetPicks(ctx, "lifecycle_lines", turnedOn, db);
  } catch (err) {
    console.warn("[lifecycle] letting go of the answers about a turned off AI line failed:", err instanceof Error ? err.name : "error");
  }
}

/** An admin pressed Not now: no card about this email for a while. Throws when it can't be saved. */
export async function leaveAiLineOn(ctx: TenantContext, email: JourneyEmailRef, deps: PickDeps = {}): Promise<void> {
  await sayNo(ctx, "lifecycle_lines", emailPickKey(email), deps);
}
