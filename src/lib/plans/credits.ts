import type { OrganisationPart } from "@/lib/types/usageMeter";
import { MODEL_PRICES } from "./modelPrices";
import { RESOURCE_IDS, RESOURCES, type ResourcePurpose } from "./resources";

/**
 * AI credits (AI_CREDITS_ENABLED, ADR-0033): one price in credits for each paid action, kept in
 * code and versioned by month (decision 36). The usage meter keeps raw counts of the actions that
 * finished (`actions` on each brand's `um_` doc, src/lib/plans/meter.ts); credits are worked out
 * only when read, with the table in force on the 1st of the month counted (decision 28), so a
 * price change never moves a month already counted.
 *
 * One credit is calibrated to about one US cent of Google list cost (the research's anchor, never
 * shown). Every price here is a starting pick, provisional until the owner signs off the table
 * after 2 to 4 weeks of token kinds (scripts/credit-calibration.ts).
 *
 * The free rule: we charge for AI work you ask for or switch on, including scheduled work you
 * switched on. Work the system chooses to run is free. Every purpose the meter counts is either
 * covered by an action's price or free with its reason (credits.test.ts checks), as
 * groundedMeter.test.ts does for model calls.
 *
 * Pure and client safe, so pages and the help can read it.
 */

export const CREDIT_ACTION_IDS = [
  "vizzy_message",
  "vizzy_thinking",
  "vizzy_build",
  "post_or_email",
  "hub_piece",
  "press_release",
  "edit_selection",
  "edit_whole",
  "ebook_outline",
  "ebook_chapter",
  "ebook_change",
  "template_make",
  "template_posts",
  "journey_email",
  "translation",
  "article_translation",
  "deck_draft",
  "update_draft",
  "pitch_script",
  "image",
  "image_detailed",
  "blog_hero",
  "carousel_slide",
  "blog_article",
  "autopilot_article",
  "research_google",
  "brand_map_large",
  "google_lookup",
  "add_competitor",
  "add_publisher",
  "company_lookup",
  "ai_line",
  "waitlist_voice",
  "voice_insight",
  "repo_learn",
  "room_answer",
  "page_block_change",
  "carousel_change",
  "whats_new_draft",
  "skill_adapt",
] as const;
export type CreditActionId = (typeof CREDIT_ACTION_IDS)[number];

export interface CreditAction {
  id: CreditActionId;
  /** What people read. */
  label: string;
  /** Its price in the table in force now. */
  credits: number;
  /** Said after the price ("plus what it makes"). */
  note?: string;
  /** The purposes whose cost this price covers (src/lib/plans/resources.ts). */
  purposes: readonly ResourcePurpose[];
  /** One of the prices What things cost shows first. */
  headline: boolean;
}

type ActionInfo = Omit<CreditAction, "credits">;

/** The purposes that draw an image priced as an image, standard or detailed by its model. */
const IMAGE_PURPOSES: readonly ResourcePurpose[] = ["post_image", "email_block_image", "email_hero", "ebook_image", "customize_image"];

/** What each action is, in the order What things cost lists them. */
const ACTION_INFO: readonly ActionInfo[] = [
  { id: "vizzy_message", label: "Ask Vizzy", purposes: ["vizzy_chat"], headline: true },
  { id: "vizzy_thinking", label: "Ask Vizzy, thinking", purposes: ["vizzy_chat"], headline: true },
  // A turn in which one of Vizzy's helpers (a sub-agent) built something: a journey, a content plan, a deck
  // or a plan for one person, its building tool answering success (SUB_AGENT_BUILD_TOOLS). Reads are not builds.
  // An idea page Vizzy writes is one build, with the page's words (site_write) inside its price. So is a carousel, with its words and its crops.
  { id: "vizzy_build", label: "Vizzy builds something", note: "plus what it makes", purposes: ["vizzy_chat", "site_write", "carousel_write", "carousel_crops"], headline: true },
  // A plan's layout (architect) is priced inside the pieces written from it.
  { id: "post_or_email", label: "Post or email", purposes: ["content_write", "content_email", "email_copy", "email_layout", "architect"], headline: true },
  // Standard or detailed by the model that drew it (imageActionOf), so both cover every purpose that draws images.
  { id: "image", label: "Image", purposes: IMAGE_PURPOSES, headline: true },
  // The full image model: eBook images, customised images and post images drawn from brand references.
  { id: "image_detailed", label: "Detailed image", purposes: IMAGE_PURPOSES, headline: true },
  { id: "blog_hero", label: "Blog hero", purposes: ["blog_hero"], headline: true },
  // Its outline (CREATE_BLOG_OUTLINE_ENABLED) is priced inside the article for now, in both.
  { id: "blog_article", label: "Blog article", purposes: ["blog_research", "blog_outline", "blog_write", "fact_check", "seen_notes", "architect"], headline: true },
  // The plan, the article and its posts, with no hero.
  { id: "autopilot_article", label: "Autopilot article", purposes: ["autopilot_research", "autopilot", "blog_outline", "architect"], headline: true },
  { id: "research_google", label: "Research with Google", purposes: ["brand_map_research", "situations", "situation_questions"], headline: true },
  // Its analysis, finding its sitemap and reading its 20 latest articles.
  { id: "add_competitor", label: "Add a competitor", purposes: ["competitor_site", "competitor_analysis", "competitor_articles"], headline: true },
  { id: "waitlist_voice", label: "Voice chat on a sign-up page", purposes: ["waitlist_voice"], headline: true },
  { id: "hub_piece", label: "Newsletter or hub page", purposes: ["content_hub", "architect"], headline: false },
  // Written or written again with AI, or changed by Vizzy: counted once it is saved (src/lib/pressReleases/fill.ts). Editing, approving and copying one cost nothing.
  // Measured on 1 January 2027: about a cent, and 3 with as much knowledge and as many skills as it can read.
  { id: "press_release", label: "Press release", purposes: ["press_release_write"], headline: false },
  { id: "edit_selection", label: "Vizzy edits a selection", purposes: ["edit_mode"], headline: false },
  { id: "edit_whole", label: "Vizzy edits a whole piece", purposes: ["edit_mode"], headline: false },
  { id: "ebook_outline", label: "eBook outline", purposes: ["ebook"], headline: false },
  { id: "ebook_chapter", label: "eBook chapter", purposes: ["ebook"], headline: false },
  { id: "ebook_change", label: "eBook change with Vizzy", purposes: ["ebook"], headline: false },
  { id: "template_make", label: "Make a template", purposes: ["templates"], headline: false },
  { id: "template_posts", label: "Posts from a template", purposes: ["templates"], headline: false },
  // Each email the model wrote in a journey drafted with AI (one that kept its template copy costs nothing).
  { id: "journey_email", label: "Journey email written with AI", purposes: ["journeys"], headline: false },
  { id: "translation", label: "Translation of an email or page", purposes: ["translation"], headline: false },
  { id: "article_translation", label: "Translation of an article", purposes: ["translation"], headline: false },
  // An intro or a follow-up in Vizzy's words counts once, like a deck draft (src/lib/raise/said/intro.ts).
  { id: "deck_draft", label: "Deck drafted by Vizzy", purposes: ["raise_write", "raise_intro", "raise_follow_up"], headline: false },
  { id: "update_draft", label: "Update drafted by Vizzy", purposes: ["raise_write"], headline: false },
  // A 1 or 3 minute pitch written from a deck, counted once it saves (RAISE_SCRIPTS_ENABLED).
  { id: "pitch_script", label: "Pitch script written by Vizzy", purposes: ["raise_write"], headline: false },
  // One What's new draft from a product's pull requests: sorting, writing and checking the meaning, counted once it saves.
  { id: "whats_new_draft", label: "What's new drafted by Vizzy", purposes: ["whats_new"], headline: false },
  // A skill the brand brought, rewritten to fit Vizzy, counted as the draft is handed back (BRAND_SKILLS_ENABLED).
  { id: "skill_adapt", label: "Skill adapted by Vizzy", purposes: ["skill_adapt"], headline: false },
  { id: "carousel_slide", label: "Carousel slide", purposes: ["carousel"], headline: false },
  { id: "brand_map_large", label: "Brand map research, larger run", purposes: ["brand_map_research"], headline: false },
  { id: "google_lookup", label: "Get from Google", purposes: ["get_from_google"], headline: false },
  // Counted once per publisher, when its first article read finishes (PUBLISHER_ARTICLES_ENABLED): the
  // articles on your subjects it reads within your plan's publisher reads. Finding and reading its feed is free.
  { id: "add_publisher", label: "Add a publisher", note: "counted at its first article read", purposes: ["publisher_articles"], headline: false },
  { id: "company_lookup", label: "Company lookup", purposes: ["enrichment"], headline: false },
  { id: "ai_line", label: "AI line in an email", purposes: ["lifecycle_lines"], headline: false },
  // A sign-up voice chat summed up by AI (voice chat insights, ADR-0032); a launch's themes are part of its price.
  { id: "voice_insight", label: "Voice chat summed up by AI", purposes: ["voice_insights"], headline: false },
  // One investor question the model answered or handed off on a data room page; turned down and capped questions are free.
  { id: "room_answer", label: "A question answered in Ask the room", purposes: ["room_chat"], headline: false },
  // One block of an idea page Vizzy changed and saved, counted once it saves; a look change, a refusal or a failure is free.
  { id: "page_block_change", label: "Vizzy changes a page block", purposes: ["site_write"], headline: false },
  // One slide Vizzy wrote or cropped again, counted once it saves or is handed back. A move, a delete, the same words or a crop that is only a guess is free.
  { id: "carousel_change", label: "Vizzy changes a slide", purposes: ["carousel_write", "carousel_crops"], headline: false },
  // Each product's first learn is free (setup), with its reruns charged.
  { id: "repo_learn", label: "Learn your app again from its repo", note: "the first time is free", purposes: ["product_map"], headline: false },
];

/** A price table: credits for each action. */
export type CreditTable = Readonly<Record<CreditActionId, number>>;

/**
 * The first table (provisional): the research's corrected table (20 Nov 2026), with lines for the
 * purposes added since. Unmeasured rows use the high estimate until recorded numbers replace them.
 *
 * Two of the corrected table's lines are left out on purpose, for the owner's sign-off:
 * - "Brand notes from a paste: 3" is free here: notes about your brand are setup, which decision
 *   31 makes free (FREE_PURPOSES.brand_notes).
 * - "Content plan: 4" has no price of its own: a plan's layout (architect) is priced inside the
 *   pieces written from it (post or email, newsletter or hub page, blog or autopilot article).
 */
const TABLE_2026_11: CreditTable = {
  vizzy_message: 4,
  vizzy_thinking: 6,
  vizzy_build: 20,
  post_or_email: 3,
  hub_piece: 6,
  press_release: 3,
  edit_selection: 2,
  edit_whole: 6,
  ebook_outline: 3,
  ebook_chapter: 7,
  ebook_change: 6,
  template_make: 9,
  template_posts: 5,
  journey_email: 1,
  translation: 1,
  article_translation: 8,
  deck_draft: 6,
  update_draft: 3,
  pitch_script: 2,
  image: 4,
  image_detailed: 8,
  blog_hero: 12,
  carousel_slide: 4,
  blog_article: 35,
  autopilot_article: 45,
  research_google: 10,
  brand_map_large: 16,
  google_lookup: 1,
  add_competitor: 50,
  add_publisher: 20,
  company_lookup: 4,
  ai_line: 1,
  waitlist_voice: 20,
  voice_insight: 1,
  repo_learn: 200,
  room_answer: 2,
  page_block_change: 2,
  carousel_change: 2,
  whats_new_draft: 5,
  skill_adapt: 3,
};

/**
 * December 2026 (provisional): November's table with Ask Vizzy, thinking at 12, not 6.
 *
 * Prod counts on two brands for 1 to 4 December put a thinking chat at about $0.084 at Google's
 * prices now: $0.014 a credit at 6, over the anchor of about a cent. Flash text doubles on
 * 1 January 2027 (modelPrices.ts), which makes it about $0.17 a chat, so the price rises now, ahead
 * of January, to keep the margin. It takes effect in the month it went in, not a whole month ahead
 * (decision 28), because the prices are still provisional and nothing is charged yet.
 */
const TABLE_2026_12: CreditTable = { ...TABLE_2026_11, vizzy_thinking: 12 };

/**
 * Every price table, keyed by the month it takes effect ("YYYY-MM", UTC). A new table goes in
 * with a month at least one whole calendar month ahead, so people get notice (decision 28).
 */
export const CREDIT_TABLES: Readonly<Record<string, CreditTable>> = {
  "2026-11": TABLE_2026_11,
  "2026-12": TABLE_2026_12,
};

/** Whether the table in force is still the starting pick, not yet signed off. */
export const PRICES_PROVISIONAL = true;

const MONTHS = Object.keys(CREDIT_TABLES).sort();

/** The table in force on the 1st of `month` ("YYYY-MM"); a month before the first table uses the first. */
export function creditTableFor(month: string): CreditTable {
  let key = MONTHS[0]!;
  for (const m of MONTHS) if (m <= month) key = m;
  return CREDIT_TABLES[key]!;
}

/** The table in force now. */
export const CURRENT_CREDIT_TABLE: CreditTable = CREDIT_TABLES[MONTHS[MONTHS.length - 1]!]!;

/** Every action, with its price in the table in force now, in What things cost's order. */
export const CREDIT_ACTIONS: readonly CreditAction[] = ACTION_INFO.map((a) => ({ ...a, credits: CURRENT_CREDIT_TABLE[a.id] }));

export function isCreditActionId(id: string): id is CreditActionId {
  return (CREDIT_ACTION_IDS as readonly string[]).includes(id);
}

/** An action's label; an id this copy doesn't know (counted by a newer copy) shows as itself. */
export function creditActionLabel(id: string): string {
  return ACTION_INFO.find((a) => a.id === id)?.label ?? id;
}

/**
 * The purposes that cost no credits, each with its reason under the free rule. Their tokens,
 * searches and seconds are still counted on the meter, at zero credits, so the calibration sees
 * what they cost (decision 31: Talk with Vizzy, the next action card and other work the system
 * chooses).
 */
export const FREE_PURPOSES: Partial<Record<ResourcePurpose, string>> = {
  onboarding: "Getting to know you is part of setting up.",
  idea_offer: "Reading what an idea is, and which of its words need proof, is part of setting up.",
  onboarding_voice: "Talk with Vizzy is part of setting up.",
  brand_voice: "Your brand voice is part of setting up.",
  brand_kit: "Your brand kit is part of setting up.",
  brand_notes: "Notes about your brand are part of setting up.",
  brand_strategy: "Proposing your brand strategy is part of setting up.",
  competitor_find: "Finding competitors is part of setting up your strategy. Adding one to watch is charged.",
  content_strategy: "Planning the month is part of setting up. Each piece written from the plan is charged.",
  trending: "Trending topics run on a schedule the system sets.",
  judge: "Sorting what buyers ask is the system tidying what it found.",
  next_up: "Picking what to write next is a suggestion the system makes.",
  next_action: "Your next action is a step the system suggests.",
  content_brief: "Briefs are suggestions the system makes before you write.",
  content_angle: "Angles are suggestions the system makes before you write.",
  blog_refresh: "Refresh reviews run on a schedule the system sets. Rewriting an article is charged as a blog article.",
  post_feedback: "Learning from your posts is the system learning.",
  loop_learn: "Learning and checking it helps is the system learning.",
  images: "Learning your image style is the system learning.",
  search_index: "Keeping search up to date is the system's own work.",
  search_lookup: "Finding by meaning is part of search, which is the system's own work.",
  knowledge: "Reading your knowledge as you add it is part of setting up.",
  publisher_titles: "Sorting a publisher's posts by subject, so only those on your subjects count, is the system's own work.",
  publisher_site: "Reading a publisher's feed through Google, when its site turns our reader away, is part of watching it.",
  paste_fields: "Matching a pasted list's columns to your fields is advice the system gives before you add anything.",
  skill_pick: "Checking which of your skills fits a draft is part of writing it, and the draft is charged.",
  other: "Small calls with no feature of their own.",
};

/** The free line under What things cost. */
export const FREE_SUMMARY =
  "Free: setting up, Talk with Vizzy, trending topics, sorting what buyers ask, learning from your posts, your next action, brand voice and brand kit, angles and briefs, search, and the first learn of each app from its repo.";

/** What What things cost says over its prices. */
export const CREDITS_HEADING_NOTE = "In AI credits, for each action that finishes. One that fails costs nothing.";

/** Said while the table in force is still the starting pick. */
export const PROVISIONAL_NOTE = "These prices are a first version and may change before anything is charged.";

/** Every purpose the meter counts, across its resources. */
export function meteredPurposes(): ResourcePurpose[] {
  return [...new Set(RESOURCE_IDS.flatMap((r) => [...RESOURCES[r].purposes] as ResourcePurpose[]))];
}

/** The actions whose price covers a purpose. */
export function actionsCovering(purpose: ResourcePurpose): CreditActionId[] {
  return ACTION_INFO.filter((a) => a.purposes.includes(purpose)).map((a) => a.id);
}

/** Google's price an image at or above which a model draws a detailed image (the full image model, about $0.067). */
export const DETAILED_IMAGE_FROM = 0.05;

/**
 * Whether a model draws detailed images: by its price an image in MODEL_PRICES (the latest kept),
 * so a cheap model is standard whatever its name; a model with no price kept goes by its name
 * (a lite model is standard).
 */
export function drawsDetailedImages(model: string): boolean {
  const versions = MODEL_PRICES[model];
  const perImage = versions?.[versions.length - 1]?.perImage;
  return typeof perImage === "number" ? perImage >= DETAILED_IMAGE_FROM : !/lite/i.test(model);
}

/**
 * The action an image counts as, from what drew it and the model that drew it (decision: images
 * are priced by purpose and model). A blog hero and a carousel slide have their own prices; an
 * image drawn under a free purpose (one the learning loops remade) is free; any other is standard
 * or detailed by its model's price (drawsDetailedImages): the default email hero model is standard.
 */
export function imageActionOf(purpose: string, model: string | undefined): CreditActionId | null {
  // Drawn for work the system chose (a remake the learning loops made, learning an image style): free.
  if (purpose === "loop_learn" || FREE_PURPOSES[purpose as ResourcePurpose]) return null;
  if (purpose === "blog_hero") return "blog_hero";
  if (purpose === "carousel") return "carousel_slide";
  return model && drawsDetailedImages(model) ? "image_detailed" : "image";
}

/** Counts by action, as stored. */
export type ActionCounts = Partial<Record<string, number>>;

export interface ActionCredits {
  action: string;
  label: string;
  /** Times it finished this month. */
  count: number;
  /** Credits each, in the month's table (0 for an action this copy doesn't know). */
  each: number;
  credits: number;
}

export interface MonthCredits {
  total: number;
  /** Most credits first; actions with no count are left out. */
  byAction: ActionCredits[];
}

const whole = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** A month's counts, priced with the table in force on its 1st. */
export function creditsOf(doc: { actions?: ActionCounts | null } | null | undefined, month: string): MonthCredits {
  const table = creditTableFor(month);
  const byAction: ActionCredits[] = [];
  for (const [action, raw] of Object.entries(doc?.actions ?? {})) {
    const count = whole(raw);
    if (!count) continue;
    const each = isCreditActionId(action) ? table[action] : 0;
    byAction.push({ action, label: creditActionLabel(action), count, each, credits: count * each });
  }
  byAction.sort((a, b) => b.credits - a.credits || b.count - a.count || a.label.localeCompare(b.label));
  return { total: byAction.reduce((s, a) => s + a.credits, 0), byAction };
}

/** Two sets of counts added up. */
export function addActionCounts(a: ActionCounts, b: ActionCounts): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of [...Object.entries(a), ...Object.entries(b)]) {
    const n = whole(v);
    if (n) out[k] = (out[k] ?? 0) + n;
  }
  return out;
}

/**
 * The counts of a brand's month that belong to one organisation. A brand moved during the month
 * keeps, for each organisation it left, its counts up to the move (`orgParts`). The organisation
 * it is in now (`current`) gets the rest; one it left gets only its own part, read by its id.
 */
export function organisationPartOf(
  doc: { actions?: ActionCounts | null; orgParts?: Record<string, OrganisationPart> | null } | null | undefined,
  organisationId: string,
  current: boolean,
): Record<string, number> {
  const parts = doc?.orgParts ?? {};
  if (!current) return addActionCounts({}, parts[organisationId]?.actions ?? {});
  const out = addActionCounts({}, doc?.actions ?? {});
  for (const [org, part] of Object.entries(parts)) {
    if (org === organisationId) continue;
    for (const [k, v] of Object.entries(part?.actions ?? {})) {
      const left = (out[k] ?? 0) - whole(v);
      if (left > 0) out[k] = left;
      else delete out[k];
    }
  }
  return out;
}
