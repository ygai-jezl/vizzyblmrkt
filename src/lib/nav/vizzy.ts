import type { NavKey } from "./model";
import { isInsightsHubEnabled } from "./flags";
import { isInvitesUiEnabled } from "@/lib/invites/flags";
import { personInView } from "@/lib/audience/paths";
import { raiseDocInView } from "@/lib/raise/docs/paths";

/**
 * Starter questions for the Ask Vizzy panel, by the area in view. Written as the
 * admin would ask them; each one works on its own (Vizzy also knows the page).
 */
const HOME_SUGGESTIONS = ["What should I do next?", "How are signups this week?"];

const SUGGESTIONS: Record<NavKey, string[]> = {
  home: HOME_SUGGESTIONS,
  // Work's own starters need Vizzy's Work tools (WORK_VIZZY_ENABLED): until then, Home's.
  work: HOME_SUGGESTIONS,
  review: ["What needs me first?", "What happens if I don't decide in time?"],
  launches: ["Draft a broadcast for this launch", "Write a referral nudge for people who haven't shared"],
  content: ["Plan next week's posts", "Draft this week's newsletter"],
  products: ["Explain the context endpoint to my developer", "What did you learn from our repo?"],
  journeys: ["Draft a re-engagement journey", "Suggest a split for people who stall at step 2"],
  audience: ["Who joined this week?", "Which companies have several signups?"],
  insights: ["What drove signups this week?", "Which email has the best click rate?"],
  brand: ["Tighten our brand voice for email", "Write do and don't examples for our voice"],
  settings: ["Which accounts are connected?", "Is our sending domain set up?"],
};

/** The Ideas area's starters while launches are called ideas (isIdeaWordsEnabled(), from the server). */
const IDEA_SUGGESTIONS = ["Draft a broadcast to this idea's waitlist", "Write a referral nudge for people who haven't shared"];

/** Work's starters while Vizzy has its Work tools (isWorkVizzyEnabled(), from the server). */
export const WORK_SUGGESTIONS = ["What should I check today?", "Suggest next tasks"];

/** Nav v2 phase 4: extra starters that only make sense while their feature is on. */
const INVITE_SUGGESTION = "Draft an invite wave for my top 100";
/** While Vizzy can make carousels for this brand (mayMakeCarousels, from the server). */
const CAROUSEL_SUGGESTION = "Make a carousel for a LinkedIn post";
/** Answered from real numbers by Vizzy's get_insights_summary tool. */
const INSIGHTS_SUGGESTION = "Which content brings signups?";

/** On one product user's page, while Vizzy can read a person (LIFECYCLE_PERSON_BRIEF). */
export const PERSON_SUGGESTIONS = ["What's happened with this person so far?", "Why have they stalled?", "What should they get next?"];

/**
 * On a person's page while Vizzy can read their fields but not their situation
 * (AUDIENCE_VIZZY_FIELDS_ENABLED without LIFECYCLE_PERSON_BRIEF): only what it can do there.
 */
export const PERSON_FIELD_SUGGESTIONS = ["What do their fields say?", "Which of their fields look out of date?", "Suggest a status for them"];

/**
 * The starters for the area in view. On a person's page: `person` when Vizzy can read their
 * situation (the brief), else `personFields` when it can read only their fields. `ideas` (from the
 * server) says idea where the launches area would say launch. On Work, `workVizzy` (from the
 * server: Vizzy has its Work tools) gives Work's own starters, else Home's. `carousels` (from the
 * server) adds one for the slides of a LinkedIn post.
 */
export function vizzySuggestions(key: NavKey | null, opts: { person?: boolean; personFields?: boolean; ideas?: boolean; workVizzy?: boolean; carousels?: boolean } = {}): string[] {
  if (opts.person) return PERSON_SUGGESTIONS;
  if (opts.personFields) return PERSON_FIELD_SUGGESTIONS;
  if (key === "work") return opts.workVizzy ? WORK_SUGGESTIONS : SUGGESTIONS.work;
  const base = key === "launches" && opts.ideas ? IDEA_SUGGESTIONS : SUGGESTIONS[key ?? "home"];
  if (key === "launches" && isInvitesUiEnabled()) return [...base, INVITE_SUGGESTION];
  if (key === "insights" && isInsightsHubEnabled()) return [...base, INSIGHTS_SUGGESTION];
  if (key === "content" && opts.carousels) return [...base, CAROUSEL_SUGGESTION];
  return base;
}

/** Prompts on Home, for the stage the brand is in ("first" = nothing set up yet). The Ideas words change "first" (FIRST_IDEA). */
const HOME_PROMPTS: Record<"first" | "ready" | "launch" | "grow" | "product" | "retain", string[]> = {
  first: ["Help me plan a launch for my idea", "What should I set up first?"],
  ready: ["What should I set up first?", "Write my brand voice from my website"],
  launch: ["Write a nudge for people who haven't shared their link", "Draft a broadcast announcing our beta dates"],
  grow: ["Plan next week's posts around what's working", "Draft this week's newsletter"],
  product: ["Explain the context endpoint to my developer", "What did you learn from our repo?"],
  retain: ["Draft a journey for users who go quiet for 7 days", "Which onboarding step do people stall on?"],
};

/** Home's first-run prompts while launches are called ideas. */
const FIRST_IDEA = ["Help me plan and test my idea", "What should I set up first?"];

/** `noWebsite`: the brand is known to have none (hasNoWebsite), so nothing is offered that reads it. */
export function homePrompts(stage: keyof typeof HOME_PROMPTS | null, opts: { ideas?: boolean; noWebsite?: boolean } = {}): string[] {
  const first = opts.ideas ? FIRST_IDEA : HOME_PROMPTS.first;
  const base = stage === "first" || (stage === "ready" && opts.noWebsite) ? first : HOME_PROMPTS[stage ?? "retain"];
  return stage === "product" && isInvitesUiEnabled() ? [...base, "Invite my waitlist to the product"] : base;
}

/** Characters the `[ctx:{...}]` envelope can't carry (see the chat route's `page` rule). */
const UNSAFE = /[{}[\]\\"]/g;

/** The page label sent to Vizzy: breadcrumb text, envelope-safe, at most 160 chars. */
export function vizzyPageLabel(crumbs: Array<{ label: string }>): string {
  return crumbs
    .map((c) => c.label)
    .join(" › ")
    .replace(UNSAFE, "")
    .slice(0, 160);
}

/** The launch in view on /admin/launches/[id]/…, for Vizzy's campaign context. */
/**
 * The content programme (and plan) in view, for Vizzy's content tools (nav v2
 * phase 4): /admin/workspace/{programme}/… and …/create/{plan}. Ids are
 * brace-free by construction (they ride inside the chat's [ctx:{…}] envelope).
 */
export function programmeInView(pathname: string): { workspaceId: string | null; planId: string | null } {
  const m = /^\/admin\/workspace\/([A-Za-z0-9_-]+)(?:\/create\/([A-Za-z0-9_-]+))?/.exec(pathname);
  if (!m || m[1] === "new") return { workspaceId: null, planId: null };
  return { workspaceId: m[1]!, planId: m[2] ?? null };
}

export function launchInView(pathname: string): string | null {
  const m = /^\/admin\/launches\/([^/]+)/.exec(pathname);
  if (!m || m[1] === "new") return null;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
}

/**
 * The lifecycle journey in view on /admin/lifecycle/{id} (a product journey, or a launch's
 * welcome journey), for Vizzy's journey tools. Only an id the chat's [ctx:{…}] envelope carries
 * (the chat route's rule: letters, digits, _ and -, at most 64); anything else is none.
 */
export function journeyInView(pathname: string): string | null {
  const m = /^\/admin\/lifecycle\/([A-Za-z0-9_-]{1,64})(?:\/|$)/.exec(pathname);
  return m ? m[1]! : null;
}

/**
 * What the Ask Vizzy panel's chat tells Vizzy about the page: its breadcrumb (`page`), the launch
 * in view, the programme and plan in view (nav v2 phase 4), and, with `journeyInContext` (journey
 * styles on and an admin, a server prop), the lifecycle journey in view. Without it, exactly as before.
 *
 * The panel keeps one conversation across pages and Vizzy keeps each id it's given, so off a
 * journey page the journey is "" (none), never left out: a journey from an earlier page would
 * otherwise still be "this journey" on a launch page or Home. The launch is "" off a launch page
 * for the same reason, since Vizzy styles the launch in view's welcome journey.
 *
 * With `personInContext` (Vizzy can read a person's situation or their fields, a server prop), it
 * also names the person whose page is in view — by our id for them, never a name — and ""
 * everywhere else, so "this person" never means someone from an earlier page.
 *
 * With `raiseInContext` (Vizzy can work on decks, VIZZY_RAISE_ENABLED, a server prop), it names
 * the deck in view on Content › Raise kit by its id, and "" everywhere else, the same way.
 */
export function shellChatContext(
  pathname: string,
  page: string,
  opts: { phase4: boolean; journeyInContext?: boolean; personInContext?: boolean; raiseInContext?: boolean },
): { page: string; campaignId: string | null; workspaceId?: string | null; planId?: string | null; journeyId?: string; personId?: string; raiseDocId?: string } {
  return {
    page,
    campaignId: opts.journeyInContext ? (launchInView(pathname) ?? "") : launchInView(pathname),
    ...(opts.phase4 ? programmeInView(pathname) : {}),
    ...(opts.journeyInContext ? { journeyId: journeyInView(pathname) ?? "" } : {}),
    ...(opts.personInContext ? { personId: personInView(pathname) ?? "" } : {}),
    ...(opts.raiseInContext ? { raiseDocId: raiseDocInView(pathname) ?? "" } : {}),
  };
}
