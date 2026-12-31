import { isIdeaStartEnabled } from "@/lib/auth/flags";
import { readBrandMap } from "@/lib/brandMap/store";
import { buildersOn } from "@/lib/connect/builders/on";
import { builderOfAddress } from "@/lib/connect/builtWith";
import { getSitePage } from "@/lib/sites/pages/service";
import { pageStanding } from "@/lib/sites/pages/standing";
import { forTenant } from "@/lib/tenant";
import { getTenantById } from "@/lib/tenant/registry";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isMapSaved } from "@/lib/types/brandMap";
import { workspaceKind } from "@/lib/types/workspace";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { ideasRun } from "@/lib/ideas/offer";
import type { Campaign } from "@/lib/types/campaign";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import type { Tenant } from "@/lib/types/tenant";
import { SITE_ON, type GrowthSignals, type SetupSignals } from "./growth";

/**
 * Reads the facts behind the growth path and the Home metrics. Every query is
 * equality-only or a plain list (no new composite indexes) except the 7-day
 * counts, which need the ASC indexes in firestore.indexes.json. Each read fails
 * soft — a missing or still-building index shows "—", never an error page —
 * mirroring the CRM page's per-tab degradation.
 */

async function soft<T>(label: string, p: Promise<T>, fallback: T, failed?: Set<string>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    failed?.add(label);
    console.warn(`[growth] ${label} unavailable:`, err instanceof Error ? err.message : err);
    return fallback;
  }
}

const byNewest = <T extends { createdAt?: string | null }>(a: T, b: T) =>
  (b.createdAt ?? "").localeCompare(a.createdAt ?? "");

/** Which optional areas exist in this environment, for the setup guide. */
export interface SetupOptions {
  emailStyle: boolean;
  brandMap: boolean;
}

/**
 * One for each app builder whose switch is on, by its id: the newest connected product built with it,
 * when it was connected and whether it has sent anything yet, for the builder's card on Home. Absent
 * while the switch is off.
 */
export type BuilderSignals = { [K in BuiltWithPlatform]?: { productId: string | null; sent: boolean; connectedAt?: string | null } };

/**
 * What loadGrowthSignals reads beside the growth path, from the same lists (no extra reads). The
 * three `any` facts count archived, sandbox and revoked records too: a section with data always
 * shows in the sidebar's Coming up (src/lib/onboarding/revealFacts.ts).
 */
export interface GrowthExtras extends BuilderSignals {
  lastEventAt: string | null;
  catalogSteps: number;
  recordsEver: number | null;
  /** Any programme, archived ones too. */
  anyProgramme: boolean;
  /** Any product connection: a sandbox or a revoked one too (lifecycle only). */
  anyConnection: boolean;
  /** Any product journey (not a launch's welcome journey), in any status (lifecycle only). */
  anyProductJourney: boolean;
}

export async function loadGrowthSignals(
  ctx: TenantContext,
  opts: { lifecycle: boolean; invites?: boolean; setup?: SetupOptions },
  db?: FirestoreLike,
): Promise<GrowthSignals & GrowthExtras> {
  const repos = forTenant(ctx, db);
  const setup = opts.setup ? loadSetupSignals(ctx, opts.setup, db) : Promise.resolve(undefined);
  // The lists behind recordsEver: a read that fell back to empty makes it unknown, never 0.
  const failed = new Set<string>();
  const [campaigns, liveWelcome, liveMovedWelcome, verified, unverified, workspaces, posts, newsletters, connections, journeys, invited] =
    await Promise.all([
      soft("campaigns", repos.campaigns.find({ orderBy: [["createdAt", "desc"]], limit: 100 }), [], failed),
      soft("launch journeys", repos.journeys.count([["status", "==", "active"]]), 0),
      // Launches whose welcome journey moved to the lifecycle engine (engine move).
      soft(
        "moved launch journeys",
        repos.lifecycleJourneys.count([
          ["connectionId", "==", ""],
          ["status", "==", "active"],
        ]),
        0,
      ),
      soft("signups", repos.signups.count([["status", "==", "verified_active"]]), null as number | null),
      soft("signups", repos.signups.count([["status", "==", "unverified"]]), null as number | null),
      soft("workspaces", repos.workspaces.find({ where: [], limit: 200 }), [], failed),
      soft("posts", repos.scheduledPosts.count([["jobKind", "==", "publish"]]), 0),
      soft(
        "newsletters",
        // A launch's weekly newsletter, and issues of the brand's newsletter (Work task 57).
        Promise.all(
          (["weekly", "newsletter"] as const).map((mode) =>
            repos.broadcasts.count([
              ["audienceMode", "==", mode],
              ["status", "==", "sent"],
            ]),
          ),
        ).then(([weekly, newsletter]) => weekly! + newsletter!),
        0,
      ),
      opts.lifecycle ? soft("connections", repos.productConnections.find({ limit: 100 }), [], failed) : Promise.resolve([]),
      opts.lifecycle ? soft("journeys", repos.lifecycleJourneys.find({ limit: 100 }), [], failed) : Promise.resolve([]),
      opts.lifecycle && opts.invites
        ? soft("invites", repos.invites.count([["invited", "==", true]]), null as number | null)
        : Promise.resolve(undefined),
    ]);

  const activeLaunches = campaigns.filter((c) => !c.archivedAt);
  const page = isIdeaStartEnabled() && activeLaunches[0] ? soft("idea's page", ideaPage(ctx, activeLaunches[0], activeLaunches.length === 1, db), undefined) : undefined;
  const setupSignals = await setup;
  const ideaPageNow = await page;
  const run = ideasRun(activeLaunches);
  const activeWorkspaces = workspaces.filter((w) => !w.archivedAt).sort(byNewest);
  // Sandboxes ship with a demo catalog and fake events, so only real products count.
  const products = connections.filter((c) => c.kind === "custom" && c.status !== "revoked").sort(byNewest);
  const withEvents = products.filter((c) => !!c.health?.lastEventAt);
  // Product journeys only: a launch's welcome journey on the lifecycle engine doesn't count toward Retain.
  const liveJourneys = journeys.filter((j) => j.status !== "archived" && j.audience?.kind !== "waitlist");
  const newestJourney = [...liveJourneys].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0];
  const lastEventAt = withEvents.map((c) => c.health!.lastEventAt!).sort().at(-1) ?? null;
  // A founder's first idea came with their brand (src/lib/signupLinks/firstIdea.ts), and on the newer
  // email engine its welcome journey came with it: nobody has made anything here yet.
  const cameWithIt = new Set(campaigns.filter((c) => c.fromSignup).map((c) => c.id));
  const madeIdeas = campaigns.filter((c) => !cameWithIt.has(c.id));
  const madeJourneys = journeys.filter((j) => !(j.audience?.kind === "waitlist" && cameWithIt.has(j.audience.campaignId)));
  const builders: BuilderSignals = {};
  for (const id of buildersOn()) {
    const product = products.find((c) => c.builtWith?.platform === id);
    builders[id] = { productId: product?.id ?? null, sent: !!product?.health?.lastEventAt, connectedAt: product?.createdAt ?? null };
  }

  return {
    activeLaunches: activeLaunches.length,
    firstLaunchId: activeLaunches[0]?.id ?? null,
    ...(ideaPageNow ? { ideaPage: ideaPageNow } : {}),
    ...(run ? { ideasRun: run } : {}),
    welcomeEmailLive: liveWelcome + liveMovedWelcome > 0,
    signups: verified === null || unverified === null ? null : verified + unverified,
    workspaces: activeWorkspaces.length,
    firstWorkspaceId: activeWorkspaces[0]?.id ?? null,
    ...(isOneNewsletterEnabled() ? { newsletterWorkspaceId: activeWorkspaces.find((w) => workspaceKind(w) === "newsletter")?.id ?? null } : {}),
    postsScheduled: posts,
    newslettersSent: newsletters,
    lifecycle: opts.lifecycle,
    products: products.length,
    firstProductId: (withEvents[0] ?? products[0])?.id ?? null,
    catalogReady: products.some((c) => (c.catalog?.onboardingSteps?.length ?? 0) > 0),
    eventsReceived: withEvents.length > 0,
    journeys: liveJourneys.length,
    firstJourneyId: newestJourney?.id ?? null,
    journeyPublished: liveJourneys.some((j) => j.publishedVersion != null),
    journeyLive: liveJourneys.some((j) => j.status === "active" && j.deliveryMode === "live" && j.publishedVersion != null),
    ...(invited !== undefined ? { invited } : {}),
    ...(setupSignals ? { setup: setupSignals } : {}),
    lastEventAt,
    catalogSteps: products.reduce((n, c) => n + (c.catalog?.onboardingSteps?.length ?? 0), 0),
    // Everything the brand ever made: archived launches and programmes, sandboxes and waitlist
    // journeys too (the welcome's first visit rule). Null when one of those reads failed.
    recordsEver: failed.size > 0 ? null : madeIdeas.length + workspaces.length + connections.length + madeJourneys.length,
    anyProgramme: workspaces.length > 0,
    anyConnection: connections.length > 0,
    anyProductJourney: journeys.some((j) => j.audience?.kind !== "waitlist"),
    ...builders,
  };
}

/** The newest idea's page for its step on Home: one that waits is named only for a brand with one idea, as Your next action has it. */
async function ideaPage(ctx: TenantContext, idea: Campaign, only: boolean, db?: FirestoreLike): Promise<GrowthSignals["ideaPage"]> {
  const page = await getSitePage(ctx, idea.id, { db });
  if (page?.liveVersion) return "live";
  if (!page || !only) return undefined;
  const brand = await getTenantById(ctx.tenantId, db);
  return pageStanding(page, idea, brand?.tenantName ?? "").written ? "waits" : undefined;
}

/** The From address is on a verified domain, and the footer's privacy link and postal address are set. */
export function senderDetailsDone(tenant: Pick<Tenant, "emailSenderConfig"> | null): boolean {
  const cfg = tenant?.emailSenderConfig;
  if (!cfg?.fromLocalPart || !cfg.fromDomain || !cfg.privacyPolicyUrl || !cfg.postalAddress?.trim()) return false;
  const from = cfg.fromDomain.toLowerCase();
  return cfg.domains.some((d) => d.status === "verified" && d.domain.toLowerCase() === from);
}

const hasText = (v: string | null | undefined) => !!v?.trim();

/** The setup guide's facts. Each read fails soft to "not done", never an error page. */
async function loadSetupSignals(ctx: TenantContext, opts: SetupOptions, db?: FirestoreLike): Promise<SetupSignals> {
  const repos = forTenant(ctx, db);
  const [tenant, logos, sources, map] = await Promise.all([
    soft("tenant", getTenantById(ctx.tenantId, db), null),
    soft("logos", repos.logos.count(), 0),
    soft("knowledge", repos.ingestionTickets.find({ where: [["ownerKind", "==", "workspace"]], limit: 100 }), []),
    opts.brandMap ? soft("brand map", readBrandMap(ctx, db), { state: "none" as const }) : Promise.resolve(null),
  ]);
  const voice = tenant?.brandVoice;
  const siteBuilder = map?.state === "ok" ? builderOfAddress(map.map.identity.site) : null;
  return {
    domainVerified: (tenant?.emailSenderConfig?.domains ?? []).some((d) => d.status === "verified"),
    senderDetails: senderDetailsDone(tenant),
    logo: logos > 0,
    voice: !!voice && (hasText(voice.summary) || hasText(voice.guidelines) || (voice.dos?.length ?? 0) > 0),
    emailStyle: opts.emailStyle ? !!tenant?.emailStyle : null,
    knowledge: sources.some((t) => t.status === "done" || t.status === "partial"),
    brandMapSaved: map === null ? null : map.state === "ok" && isMapSaved(map.map),
    social: Object.values(tenant?.socialConnections ?? {}).length > 0,
    git: Object.values(tenant?.gitConnections ?? {}).length > 0,
    ...Object.fromEntries(buildersOn().flatMap((id) => (SITE_ON[id] ? [[SITE_ON[id], siteBuilder === id]] : []))),
  };
}

export interface WeekCounts {
  signups: number | null;
  emailsSent: number | null;
  emailsOpened: number | null;
  peopleInJourneys: number | null;
  liveJourneys: number | null;
}

/** Last-7-days counts for the Home tiles (the two ASC indexes back the range counts). */
export async function loadWeekCounts(
  ctx: TenantContext,
  opts: { lifecycle: boolean; now?: Date },
  db?: FirestoreLike,
): Promise<WeekCounts> {
  const repos = forTenant(ctx, db);
  const since = new Date((opts.now ?? new Date()).getTime() - 7 * 24 * 3600 * 1000).toISOString();
  const none = null as number | null;
  const [signups, emailsSent, emailsOpened, peopleInJourneys, liveJourneys] = await Promise.all([
    soft("signups this week", repos.signups.count([["createdAt", ">=", since]]), none),
    soft(
      "emails sent",
      repos.emailEvents.count([
        ["type", "==", "send"],
        ["createdAt", ">=", since],
      ]),
      none,
    ),
    soft(
      "emails opened",
      repos.emailEvents.count([
        ["type", "==", "open"],
        ["createdAt", ">=", since],
      ]),
      none,
    ),
    opts.lifecycle ? soft("enrolments", repos.lifecycleEnrolments.count([["status", "==", "active"]]), none) : none,
    opts.lifecycle
      ? soft(
          "live journeys",
          // Minus launches' welcome journeys (engine move): these tiles are about products.
          Promise.all([
            repos.lifecycleJourneys.count([
              ["status", "==", "active"],
              ["deliveryMode", "==", "live"],
            ]),
            repos.lifecycleJourneys.count([
              ["status", "==", "active"],
              ["deliveryMode", "==", "live"],
              ["connectionId", "==", ""],
            ]),
          ]).then(([all, welcome]) => all - welcome),
          none,
        )
      : none,
  ]);
  return { signups, emailsSent, emailsOpened, peopleInJourneys, liveJourneys };
}
