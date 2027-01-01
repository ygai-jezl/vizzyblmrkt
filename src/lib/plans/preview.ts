import type { PlanId } from "@/lib/types/organisation";
import type { Tenant } from "@/lib/types/tenant";
import { FEATURE_NEEDS, mayReachWith, mayUseWith, meteredFeaturesInForce, type MeteredFeature } from "./brandAccess";
import { isPublisherArticlesEnabled } from "@/lib/publishers/flags";
import { FEATURE_LABELS, WATCH_FEATURES, WATCH_LISTS_IN_FORCE, allowanceText, type Plan, type WatchList } from "./catalog";
import { watchLimitsSwitch, watchListOn } from "./flags";
import { LIMITED_FEATURES, monthlyLimitWith, watchedLimit, type CapSource, type CapKey, LIMITED_RESOURCES, type WatchSource } from "./limits";

/**
 * What would change for a brand if its organisation moved to another plan: the dry run behind
 * scripts/backfill-organisations.ts, set-plan.ts and move-brand.ts. Both sides are worked out
 * with plans on, so a brand with no plan yet shows today's access as "before". A feature counts
 * only when the brand can reach it, with what it needs (FEATURE_NEEDS: the autopilot needs Next
 * up), so a brand granted the autopilot that loses Next up shows it as lost, not kept.
 *
 * It reads GRANTED_ONLY_FEATURES, FEATURE_MONTHLY_LIMITS and WATCH_LIMITS_ENABLED from the
 * environment, so an operator running a script exports the deployment's own values first. With
 * the watch limits on, a move also reports how many competitors the brand may watch (`watched`),
 * and the competitor articles cap and Free and Pro's Competitors follow the plans' watch blocks.
 */

/**
 * What a brand loses when its plan stops including a feature. Nothing is deleted: the data is
 * kept but hidden, and the scheduled work stops. Each line was checked against the code it
 * describes.
 */
export const EXCLUDED_EFFECT: Record<MeteredFeature, string> = {
  // src/app/admin/brand-kit/competitors/page.tsx (the list), src/lib/competitors/tick.ts (watching)
  competitors: "Saved competitors are kept, but Brand › Competitors shows none and watching them stops.",
  // src/lib/competitors/planningApi.ts, src/lib/competitors/articleTick.ts
  competitor_articles: "Articles already read are kept, and no new competitor articles are read.",
  // src/lib/brandStrategy/finder.ts (findCompetitors asks before every run)
  competitor_finder: "Full competitor finder runs are refused, and a brand that hasn't used its one quick answer can still run it. Competitors already found are kept.",
  // src/lib/search/sweep.ts (the index), src/app/api/agent/search/route.ts (answers not_included)
  brand_search: "The search index stops updating and search answers not included. The index is kept.",
  // src/lib/signals/tick.ts, src/lib/autopilot/tick.ts (the autopilot needs Next up)
  next_up: "No new lookups are made, and the autopilot's scheduled runs stop. Saved lookups are kept.",
  // src/lib/autopilot/adminApi.ts (Draft refused), src/lib/autopilot/draftSteps.ts
  article_autopilot: "Draft runs are refused and the autopilot only suggests. Drafts already written are kept.",
  // src/lib/content/create/fillPlan.ts (outlineForWrite), the outline route, src/lib/autopilot/draftSteps.ts (its outline step)
  article_outline: "Articles are written with no outline, and the outline box is hidden. Outlines already made are kept.",
  // src/lib/content/blog/refreshGate.ts (every way a review starts asks there)
  article_refresh: "New refresh reviews are refused. Reviews already made, their proposals and article versions are kept.",
  // src/app/api/admin/editor/vizzy/route.ts
  edit_vizzy: "Vizzy stops editing in Edit mode. Saved content is kept.",
  // src/lib/content/editor/vizzyLearningAccess.ts
  edit_vizzy_learning: "Vizzy stops learning from edits. What it learned is kept.",
  // src/app/admin/welcome/layout.tsx (the welcome), src/app/api/admin/onboarding/voice/start/route.ts
  onboarding_voice: "Talk with Vizzy is hidden on the welcome and in Settings. The 4 quick questions stay, and kept conversations are kept.",
  // src/lib/raise/docs/adminApi.ts (New deck), src/lib/canvas/kinds/raiseDeck.ts (Vizzy's drafts and revises)
  raise_kit: "Vizzy stops drafting decks and New deck is hidden. Decks already made are kept, and you can still edit, present and save them as PDF.",
  // src/lib/i18n/translationsTick.ts (no new translations), src/lib/i18n/emailVersion.ts (sending never asks)
  translations: "No new translations are made, and the language tabs are hidden. Approved translations are kept and still sent.",
  // With AI credits on only (CREDIT_CHECKED_FEATURES). src/lib/crm/enrichWorker.ts
  company_lookup: "New sign-up domains are no longer looked up. Companies already looked up are kept.",
  // src/lib/lifecycle/prepare.ts (the standard line is used)
  lifecycle_ai_lines: "Lifecycle emails go out with their standard line, with no AI line. Lines already approved are kept.",
  // src/lib/connect/repoAnalysis.ts (each product's first learn is setup and still runs)
  repo_rerun: "Learning your app again from its repo is refused. The first learn, and what was learned, are kept.",
  // src/app/api/waitlist/[campaignId]/conversation/token/route.ts
  waitlist_voice: "The voice chat on sign-up pages stops starting new chats. Saved chats are kept.",
  // src/lib/voiceInsights/tick.ts (granted brands only), src/lib/voiceInsights/notice.ts (no notice, so no chat is read)
  voice_insights: "AI stops reading voice chats and the notice no longer shows on sign-up pages. Summaries already made are kept.",
  // src/lib/work/keys/service.ts (new keys read only); the write tools ask on every call
  work_keys_write: "Work keys read only: their writes are refused and new keys are made read only. Keys and what they wrote are kept.",
  // src/app/admin/brand-kit/competitors/page.tsx (the Publishers tab), src/lib/publishers/tick.ts (checks)
  publishers: "Publishers already watched are kept, but the Publishers tab shows none and their daily checks stop.",
  // src/lib/publishers/reads.ts (reads), src/lib/publishers/read.ts (What they wrote)
  publisher_articles: "Publisher articles already read are kept, and no new ones are read.",
  // src/lib/raise/room/chat/access.ts (the room page box and Try it ask on every question)
  room_chat: "Ask the room is hidden on room pages and new questions are refused. Questions already kept stay for their 180 days.",
  // src/lib/canvas/kinds/sitePage.ts (Vizzy's plans, drafts and changes), src/components/admin/sites/SitePageCard.tsx
  site_build: "Vizzy stops writing idea pages and Ask Vizzy to write it is hidden. Pages already made are kept, and Make a page still works.",
  // src/lib/sites/built/access.ts (the editor tools, every upload and the card ask)
  site_hosting: "Pages built in an editor can no longer be saved to YouGrow and Page from your editor is hidden. Drafts already saved are kept.",
  // src/lib/whatsNew/draft.ts (every draft asks, from the Weekly newsletter page and from Vizzy)
  whats_new: "New What's new drafts are refused. Drafts and sections already approved are kept, and still go into newsletters.",
  // src/lib/brandSkills/api.ts (every route asks), src/app/admin/brand-kit/skills (the pages), src/lib/brandSkills/vizzy.ts
  brand_skills: "The Skills page is hidden, skills can't be written or changed, and Vizzy stops using them. Skills already written are kept.",
  // src/lib/carousel/access.ts (the editor and every carousel route ask)
  carousels: "The carousel editor is hidden and no carousels are made or changed. Carousels already made stay on their posts.",
  // src/lib/pressReleases/access.ts (Create, the release page, every release route and Vizzy ask)
  press_releases: "No new press releases are written, and none are changed or approved. Ones already written are kept, to read and copy.",
};

export interface FeatureChange {
  feature: MeteredFeature;
  before: boolean;
  after: boolean;
  /** For a lost feature: what existing data it hides or what work stops, or what it needs that is lost. */
  hidden?: string;
}

export interface CapChange {
  feature: CapKey;
  before: number;
  after: number;
  beforeFrom: CapSource;
  afterFrom: CapSource;
}

/** How many of a list the brand may watch, before and after (the watch limits on). */
export interface WatchChange {
  list: WatchList;
  before: number;
  after: number;
  beforeFrom: WatchSource;
  afterFrom: WatchSource;
}

export interface AccessChanges {
  /** Only the features whose access changes. */
  features: FeatureChange[];
  /** Only the caps that change, for features the brand may use on both plans. */
  caps: CapChange[];
  /**
   * Only with the watch limits on: the watched limits that change, for lists the brand may use on
   * both plans. Off, the field is left out, so a preview reads exactly as before.
   */
  watched?: WatchChange[];
  /** A feature is lost or a cap falls. */
  narrower: boolean;
  /** A feature is gained or a cap rises (spend can go up). */
  wider: boolean;
}

type PreviewFields = Pick<Tenant, "grantedFeatures" | "featureLimits" | "orgPlan">;

/**
 * What moving a brand to `nextPlan` (null: no plan, so open) would change. `watchOn`: the watch
 * limits, by default as WATCH_LIMITS_ENABLED says in this shell (plans count as on here whatever
 * PLANS_ENABLED says). Pure (reads the settings).
 */
export function accessChanges(tenant: PreviewFields | null, nextPlan: PlanId | null, opts: { watchOn?: boolean } = {}): AccessChanges {
  const watchOn = opts.watchOn ?? watchLimitsSwitch();
  const layers = { plansOn: true, watchOn };
  const before: PreviewFields = { grantedFeatures: tenant?.grantedFeatures, featureLimits: tenant?.featureLimits, orgPlan: tenant?.orgPlan };
  const after: PreviewFields = { ...before, orgPlan: nextPlan ?? undefined };
  const reach = (t: PreviewFields, f: MeteredFeature) => mayReachWith(t, f, true, watchOn);

  const features: FeatureChange[] = [];
  // The four checked with AI credits count only while those are on (decision 34): off, no plan takes them.
  for (const feature of meteredFeaturesInForce()) {
    const was = reach(before, feature);
    const will = reach(after, feature);
    if (was === will) continue;
    // Still in the plan but lost with what it needs: the line for that feature says what stops.
    const needs = FEATURE_NEEDS[feature];
    const hidden = needs && mayUseWith(after, feature, true, watchOn) ? `It needs ${FEATURE_LABELS[needs]} (${needs}), which is lost too.` : EXCLUDED_EFFECT[feature];
    features.push({ feature, before: was, after: will, ...(was ? { hidden } : {}) });
  }

  const caps: CapChange[] = [];
  // Publisher articles' cap only where they are switched on (PUBLISHER_ARTICLES_ENABLED), so a copy without them reads as before.
  for (const feature of LIMITED_FEATURES.filter((f) => f !== "publisher_articles" || isPublisherArticlesEnabled())) {
    // A lost or gained feature is already counted above; its cap matters only while it is usable.
    if (!reach(before, feature) || !reach(after, feature)) continue;
    const was = monthlyLimitWith(before, feature, layers);
    const will = monthlyLimitWith(after, feature, layers);
    if (was.limit !== will.limit) caps.push({ feature, before: was.limit, after: will.limit, beforeFrom: was.from, afterFrom: will.from });
  }
  // Paid resources are used by every brand, so a cap change always counts.
  for (const resource of LIMITED_RESOURCES) {
    const was = monthlyLimitWith(before, resource, layers);
    const will = monthlyLimitWith(after, resource, layers);
    if (was.limit !== will.limit) caps.push({ feature: resource, before: was.limit, after: will.limit, beforeFrom: was.from, afterFrom: will.from });
  }

  // How many it may watch, for each list in force the brand can use on both plans (a lost or gained
  // list is a feature line above). Publishers only where they are switched on (PUBLISHERS_ENABLED),
  // so a copy without them reads as before; competitors as they always were.
  const watched: WatchChange[] = [];
  if (watchOn) {
    for (const list of WATCH_LISTS_IN_FORCE.filter((l) => l === "competitors" || watchListOn(l))) {
      const gate = WATCH_FEATURES[list][0];
      if (gate && (!reach(before, gate) || !reach(after, gate))) continue;
      const was = watchedLimit(before, list, layers);
      const will = watchedLimit(after, list, layers);
      if (was.limit !== will.limit) watched.push({ list, before: was.limit, after: will.limit, beforeFrom: was.from, afterFrom: will.from });
    }
  }

  return {
    features,
    caps,
    ...(watchOn ? { watched } : {}),
    narrower: features.some((f) => f.before && !f.after) || caps.some((c) => c.after < c.before) || watched.some((w) => w.after < w.before),
    wider: features.some((f) => !f.before && f.after) || caps.some((c) => c.after > c.before) || watched.some((w) => w.after > w.before),
  };
}

const SOURCE: Record<CapSource, string> = { brand: "brand's own cap", plan: "plan's cap", copy: "copy's setting", default: "default" };
const WATCH_SOURCE: Record<WatchSource, string> = { brand: "brand's own limit", plan: "plan's limit", default: "default" };

/** The changes as lines for a dry run, lost features first. Empty when nothing changes. */
export function accessChangeLines(changes: AccessChanges): string[] {
  const lines: string[] = [];
  const watched = changes.watched ?? [];
  for (const f of changes.features.filter((x) => x.before)) lines.push(`loses ${FEATURE_LABELS[f.feature]} (${f.feature}): ${f.hidden ?? ""}`.trim());
  for (const c of changes.caps.filter((x) => x.after < x.before)) lines.push(`${c.feature} cap lowered from ${c.before} to ${c.after} a month (from the ${SOURCE[c.afterFrom]})`);
  for (const w of watched.filter((x) => x.after < x.before)) lines.push(`${w.list} watched lowered from ${w.before} to ${w.after} (from the ${WATCH_SOURCE[w.afterFrom]}). Those already watched are kept.`);
  for (const f of changes.features.filter((x) => !x.before)) lines.push(`gains ${FEATURE_LABELS[f.feature]} (${f.feature})`);
  for (const c of changes.caps.filter((x) => x.after > x.before)) lines.push(`${c.feature} cap raised from ${c.before} to ${c.after} a month (from the ${SOURCE[c.afterFrom]})`);
  for (const w of watched.filter((x) => x.after > x.before)) lines.push(`${w.list} watched raised from ${w.before} to ${w.after} (from the ${WATCH_SOURCE[w.afterFrom]})`);
  return lines;
}

/**
 * Whether the changes may be applied with the flags given: a change that narrows access (a lost
 * feature, a lower cap) needs --allow-narrower, and one that widens it (a gained feature, a higher
 * cap, so spend can rise) needs --allow-wider. Null when nothing stops it, else why.
 */
export function guardChanges(all: readonly AccessChanges[], allow: { narrower: boolean; wider: boolean }): string | null {
  const reasons: string[] = [];
  if (!allow.narrower && all.some((c) => c.narrower)) reasons.push("Some brands would lose a feature or get a lower cap: pass --allow-narrower to apply.");
  if (!allow.wider && all.some((c) => c.wider)) reasons.push("Some brands would gain a feature or a higher cap, so spend can rise: pass --allow-wider to apply.");
  return reasons.length ? reasons.join(" ") : null;
}

/**
 * The settings a preview read from this shell, for a script to print, so the operator can see
 * they exported the deployment's own values (a preview with other values is wrong).
 */
export function previewSettingsLines(env: Record<string, string | undefined> = process.env): string[] {
  const show = (name: string) => {
    const raw = (env[name] ?? "").trim();
    return `${name}=${raw ? JSON.stringify(raw) : "(unset)"}`;
  };
  return [
    `${show("GRANTED_ONLY_FEATURES")} ${show("FEATURE_MONTHLY_LIMITS")}`,
    // The four checked with AI credits are previewed only with it on (it needs the usage meter and plans too).
    `${show("AI_CREDITS_ENABLED")} ${show("USAGE_METER_ENABLED")}`,
    // The watch limits per plan are previewed only with their switch on.
    show("WATCH_LIMITS_ENABLED"),
    "These come from this shell. Export the deployment's own values first, or the preview won't match it.",
  ];
}

/** What an organisation's AI credits a month are, in words: its own number, or its plan's. */
export function creditsAllowanceWords(plan: Plan, override: number | null | undefined): string {
  return typeof override === "number" ? `${override.toLocaleString("en-US")}, set for this organisation` : `the plan's ${allowanceText(plan, "aiCreditsPerMonth")}`;
}

/**
 * The dry run's line for set-plan --credits: from what is in force to what would be, or that it is
 * so already. `next` null: back to the plan's allowance.
 */
export function creditsChangeLine(plan: Plan, current: number | null | undefined, next: number | null): string {
  const was = typeof current === "number" ? current : null;
  if (was === next) return `AI credits a month: ${creditsAllowanceWords(plan, was)} already.`;
  return `AI credits a month: ${creditsAllowanceWords(plan, was)} to ${creditsAllowanceWords(plan, next)}. Nothing is charged and nothing stops at the allowance yet.`;
}

/** One brand with the watch limits off and on (scripts/watch-limits-preview.ts): access, the articles cap and the watched limit. */
export interface WatchSide {
  /** It may use Competitors. */
  competitors: boolean;
  /** It may use Competitor articles. */
  articles: boolean;
  articlesCap: { limit: number; from: CapSource };
  watched: { limit: number; from: WatchSource };
}

export interface WatchPreview {
  before: WatchSide;
  after: WatchSide;
  /** With the limits on it watches more than it may: it keeps them all, and can add none until it is under. */
  over: boolean;
}

/**
 * What turning WATCH_LIMITS_ENABLED on would change for one brand that watches `watching`
 * competitors (null: couldn't count), with plans on as the other dry runs work them out. Pure
 * (reads GRANTED_ONLY_FEATURES and FEATURE_MONTHLY_LIMITS).
 */
export function watchPreviewOf(tenant: PreviewFields | null, watching: number | null): WatchPreview {
  const side = (watchOn: boolean): WatchSide => ({
    competitors: mayReachWith(tenant, "competitors", true, watchOn),
    articles: mayReachWith(tenant, "competitor_articles", true, watchOn),
    articlesCap: monthlyLimitWith(tenant, "competitor_articles", { plansOn: true, watchOn }),
    watched: watchedLimit(tenant, "competitors", { plansOn: true, watchOn }),
  });
  const after = side(true);
  return { before: side(false), after, over: after.competitors && watching !== null && watching > after.watched.limit };
}

const yesNo = (b: boolean) => (b ? "yes" : "no");
const change = (a: string, b: string) => (a === b ? a : `${a} to ${b}`);

/** The dry run's line for one brand: plan, access, what it watches, the articles cap and the watched limit, off to on. */
export function watchPreviewLine(id: string, plan: string | null, watching: number | null, p: WatchPreview): string {
  const parts = [
    id,
    `plan ${plan ?? "none"}`,
    `may use Competitors ${change(yesNo(p.before.competitors), yesNo(p.after.competitors))}`,
    `watches ${watching ?? "(couldn't count)"}`,
    `articles a month ${change(`${p.before.articlesCap.limit} (${p.before.articlesCap.from})`, `${p.after.articlesCap.limit} (${p.after.articlesCap.from})`)}`,
    `may watch ${change(`${p.before.watched.limit} (${p.before.watched.from})`, `${p.after.watched.limit} (${p.after.watched.from})`)}`,
  ];
  if (p.over && watching !== null) parts.push(`OVER by ${watching - p.after.watched.limit}: keeps them all, adds none until under`);
  return parts.join(" | ");
}
