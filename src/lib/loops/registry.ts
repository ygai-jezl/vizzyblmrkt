import type { ResourcePurpose } from "@/lib/plans/resources";
import type { MeaningKey } from "@/lib/metrics/meanings";
import type { CanvasKindName } from "@/lib/canvas/names";
import type { DataSignalRule } from "@/lib/types/dataSignal";
import type { LoopSwitch } from "./switches";

/**
 * The learning registry: one line for every place YouGrow makes a choice for a brand, saying how
 * that choice learns from people or why it doesn't (ADR-0017, the Honest Loop: Declare, Stamp,
 * Count, Learn, Check). This file is the Declare step.
 *
 * Every line states what is true today:
 * - own(store, why): it already learns from people, in that store, where the switches for that
 *   learning are on;
 * - gap(why, revisit): it should learn and doesn't yet, with a date to look again;
 * - none(why): it should never learn;
 * - learns(...): it learns for each brand through the loops, behind its own switch
 *   (src/lib/loops/switches.ts). The image kinds are the first, from step 4, then intros;
 * - counted(...): it learns for each brand too, behind its own switch, by counting what people pick
 *   from a short list (ADR-0054): no model, no version and no check of its own;
 * - fleetOnly(...): it is counted for every brand and improved by pull request. No line does yet.
 *
 * A new AI purpose, canvas or connector rule, or a new key in RULE_DECISIONS or UNMETERED_CALLS,
 * fails npm run typecheck until it has its line here. src/lib/loops/registry.test.ts checks the lines. Pure and client safe: it imports
 * types only.
 */

/**
 * Choices a rule makes for a brand with no model call, each with a plain label and the file that
 * makes it. A new rule that picks something for a brand adds a line here, then one in LOOPS.
 */
export const RULE_DECISIONS = {
  send_time: { label: "Send time", file: "src/lib/lifecycle/sendWindow.ts" },
  ab_split: { label: "Email test split", file: "src/lib/journey/allocation.ts" },
  ab_winner: { label: "Email test winner", file: "src/lib/journey/abTest.ts" },
  journey_next_step: { label: "Journey next step", file: "src/lib/lifecycle/planner.ts" },
  journey_shape: { label: "Journey template shape", file: "src/lib/lifecycle/architect.ts" },
  insight_pick: { label: "Insight an email features", file: "src/lib/lifecycle/recipientContext.ts" },
  autopilot_cadence: { label: "Autopilot cadence", file: "src/lib/autopilot/tick.ts" },
  notes_rest: { label: "Notes rest", file: "src/lib/brandNotes/rest.ts" },
  next_up_order: { label: "Next up shortlist", file: "src/lib/nextUp/candidates.ts" },
  refresh_share: { label: "Refresh share of Next up", file: "src/lib/nextUp/pick.ts" },
  repeat_match: { label: "Repeat match", file: "src/lib/nextUp/repeats.ts" },
  ai_answer_match: { label: "AI answers prompt matched", file: "src/lib/connectors/signals/aiAnswers.ts" },
  slot_merge: { label: "Questions merged into slots", file: "src/lib/contentStrategy/slots.ts" },
  roadmap_order: { label: "Content plan roadmap", file: "src/lib/contentStrategy/roadmap.ts" },
  freshness_clock: { label: "Refresh clock", file: "src/lib/content/blog/freshness.ts" },
  refresh_due: { label: "Refresh due", file: "src/lib/content/blog/freshnessWatch.ts" },
  found_live: { label: "Approve when found live", file: "src/lib/content/blog/foundLive.ts" },
  competitor_coverage: { label: "Competitor coverage flags", file: "src/lib/competitors/coverage.ts" },
  competitor_topics: { label: "Competitor topics to add", file: "src/lib/competitors/coverage.ts" },
  competitor_profile: { label: "What competitors write", file: "src/lib/competitors/profile.ts" },
  competitor_points: { label: "Their points grouped, and which an article covers", file: "src/lib/competitors/points.ts" },
  strategy_check: { label: "Weekly strategy check", file: "src/lib/brandStrategy/checkRules.ts" },
  strategy_month: { label: "How the strategy went each month", file: "src/lib/brandStrategy/monthRules.ts" },
  strategy_suggest: { label: "The strategy's suggestion each month", file: "src/lib/brandStrategy/suggestRules.ts" },
  image_style_pick: { label: "Image style used", file: "src/lib/content/imageStyle/resolve.ts" },
  pattern_holdout: { label: "Post patterns holdout", file: "src/lib/distribute/feedback/patterns.ts" },
  waitlist_rank: { label: "Waitlist order", file: "src/lib/waitlist/scoring.ts" },
  spintax_variant: { label: "Post wording used", file: "src/lib/distribute/spintax.ts" },
  auto_plug: { label: "Auto plug comment", file: "src/lib/distribute/autoPlug.ts" },
  link_tag_pick: { label: "Links that get a tag", file: "src/lib/linkTags/tag.ts" },
  result_too_few: { label: "When a week has too few to judge by", file: "src/lib/results/say.ts" },
  next_action_order: { label: "Your next action order", file: "src/lib/onboarding/homeOrder.ts" },
  built_with: { label: "App builder recognised", file: "src/lib/connect/builtWith.ts" },
  sidebar_fit: { label: "Sidebar sections that wait", file: "src/lib/onboarding/sidebarFit.ts" },
  work_check_due: { label: "Work check due", file: "src/lib/work/service.ts" },
  work_ready: { label: "Ready to start", file: "src/lib/work/service.ts" },
  work_measure_kind: { label: "Suggested kind of win", file: "src/lib/work/measureKind.ts" },
  work_delivery: { label: "Delivery line", file: "src/lib/work/delivery/line.ts" },
  work_ship_path: { label: "How a repo ships", file: "src/lib/work/shipPath/path.ts" },
  work_rules: { label: "Rules suggested for coding agents", file: "src/lib/work/rules/learn.ts" },
  investor_quiet: { label: "Investor follow-ups", file: "src/lib/raise/pipeline/due.ts" },
  three_alike: { label: "Three funds passed for one reason", file: "src/lib/raise/said/threeAlike.ts" },
  find_order: { label: "Order found investors are shown in", file: "src/lib/raise/find/find.ts" },
  find_suggest: { label: "When the board suggests a tool that finds investors", file: "src/lib/raise/find/find.ts" },
  firm_fit: { label: "Which investors on your lists fit what you're raising", file: "src/lib/raise/brief/match.ts" },
  brief_start: { label: "What the answers about your raise start at", file: "src/lib/raise/brief/prefill.ts" },
  look_results: { label: "Which deck look does better", file: "src/lib/raise/said/lookResults.ts" },
  room_gap: { label: "Data room gaps at Diligence", file: "src/lib/raise/room/review.ts" },
  room_story_fill: { label: "What a data room's story starts from", file: "src/lib/raise/room/story/fill.ts" },
  send_check: { label: "What to look at before the data room is sent", file: "src/lib/raise/ready/check.ts" },
  room_decline: { label: "Investor questions Ask the room turns down", file: "src/lib/raise/room/chat/declines.ts" },
  room_asked_three: { label: "The same question from three investors", file: "src/lib/raise/room/chat/questions.ts" },
  deck_outline: { label: "Deck sections by kind and stage", file: "src/lib/raise/docs/outlines.ts" },
  paste_columns: { label: "Pasted columns read as fields", file: "src/lib/crm/paste/columns.ts" },
  list_templates: { label: "Starting stages and fields for a new list", file: "src/lib/lists/templates.ts" },
  publisher_suggest: { label: "Suggested publishers", file: "src/lib/publishers/suggest.ts" },
  press_sources: { label: "Press figures an article may cite", file: "src/lib/publishers/press.ts" },
  retro_pick: { label: "Weekly retro suggestions", file: "src/lib/loops/retro/pick.ts" },
  retro_measure: { label: "Weekly retro measure", file: "src/lib/loops/retro/measure.ts" },
  consent_check: { label: "Who may be emailed", file: "src/lib/ontology/consent.ts" },
  confirm_by_region: { label: "Confirming on for new ideas", file: "src/lib/consent/confirmByRegion.ts" },
  idea_audience: { label: "Who an idea is for until a person picks", file: "src/lib/ideas/audience.ts" },
  idea_start_words: { label: "Words an idea's lines start with", file: "src/lib/ideas/offerWords.ts" },
  idea_yes_step: { label: "Which step is an idea's yes", file: "src/lib/ideas/stepCounts.ts" },
  data_region: { label: "Where a founder's data is suggested to live", file: "src/lib/signupLinks/region.ts" },
  page_first_draft: { label: "An idea page's first draft", file: "src/lib/sites/blocks/firstDraft.ts" },
  page_checks: { label: "What stops an idea page going live", file: "src/lib/sites/pages/checks.ts" },
  built_page_checks: { label: "What stops a page from your editor going live", file: "src/lib/sites/built/checks.ts" },
  site_address_name: { label: "Name offered for a brand's own address", file: "src/lib/sites/built/address.ts" },
  page_draft_floor: { label: "What Vizzy may put on an idea page", file: "src/lib/sites/vizzy/floor.ts" },
  whats_new_presort: { label: "Pull requests What's new leaves out first", file: "src/lib/whatsNew/presort.ts" },
  whats_new_pulls: { label: "Pull requests What's new writes about", file: "src/lib/whatsNew/picks.ts" },
  newsletter_home: { label: "Which programme is suggested as the newsletter", file: "src/lib/newsletter/pick.ts" },
  newsletter_clippings: { label: "Clippings a newsletter's opening is written from", file: "src/lib/newsletter/clippings.ts" },
  figures_offered: { label: "Product figures offered for articles", file: "src/lib/brandFigures/offers.ts" },
  slide_look: { label: "How a carousel's slides look", file: "src/lib/carousel/layout.ts" },
  slide_checks: { label: "What to look at on a carousel's slides", file: "src/lib/carousel/checks.ts" },
  release_checks: { label: "What to look at before a press release goes out", file: "src/lib/pressReleases/checks.ts" },
} as const satisfies Record<string, { label: string; file: string }>;

export type RuleDecision = keyof typeof RULE_DECISIONS;

/**
 * Model calls that spend under no purpose and choose something for a brand, so no meter call names
 * them, each with a plain label and the file that makes the call. Typecheck cannot find a new one by
 * itself: a model call with no meter adds a line here, then one in LOOPS.
 * src/lib/agents/groundedMeter.test.ts finds every file that calls a Google model, through the
 * Gemini SDK or over REST, and fails on one that is not gemini.ts, Vizzy's agent runtime, a file
 * here or a file it names with its reason (the search vectors, which choose nothing).
 */
export const UNMETERED_CALLS = {
  edit_memory: { label: "Memory Bank memories", file: "src/lib/agents/memoryBank.ts" },
  search_rerank: { label: "Search rerank", file: "src/lib/search/rerank.ts" },
} as const satisfies Record<string, { label: string; file: string }>;

export type UnmeteredCall = keyof typeof UNMETERED_CALLS;

/** Every place YouGrow makes a choice for a brand. A new one fails npm run typecheck until LOOPS has its line. */
export type LoopKind =
  | ResourcePurpose // every metered model call names one (src/lib/plans/resources.ts)
  | `canvas.${CanvasKindName}` // every canvas Vizzy fills (src/lib/canvas/names.ts)
  | DataSignalRule // every connector rule (src/lib/types/dataSignal.ts)
  | RuleDecision // every other rule
  | UnmeteredCall; // every model call with no meter that chooses something

/**
 * The ontology types whose stores already hold what people taught YouGrow, each with where the
 * learning sits. An own(...) line names one of these; the registry test checks each is a built
 * type in src/lib/ontology/registry.ts.
 */
export const LEARNED_STORES = {
  learned: "The Learned list keeps what the team kept, skipped and moved while planning, with their reasons.",
  post_learning: "Post patterns and the best posts, worked out from how the brand's LinkedIn and X posts did, and where turned on the workflow emails and hub pieces a person approved, kept as examples.",
  vizzy_memory: "Memory Bank keeps what Vizzy learned about how each team member edits, per brand and member.",
  brand_map: "The brand map keeps the names, subjects, groups, situations and topics a person dismissed, with its list of dismissed suggestions holding the newest 300.",
  brand_question: "Each question a person dismissed stays on the brand map marked dismissed.",
  article_review: "An article's review keeps the fingerprints of the last 50 changes a person dismissed on it.",
  content_plan: "An article's brief keeps up to 50 notes a person took out of it.",
  broadcast: "Each one off launch email keeps its open and click rates once its report is read.",
  refresh_record: "Each refresh record keeps its clock, what a person decided and the clicks 28 days on.",
  next_action_card: "The card's record keeps the newest 30 outcomes of its steps and each step's newest dismissal of the last 30 days, with the reason a person gave for it.",
  brand_strategy:
    "The brand strategy keeps the newest 50 names a person marked Not a competitor, and the monthly suggestions a person put off with Not now with their reasons, beside the stars, ticks, groups and edits people made.",
  lifecycle_journey: "A launch's journey on the lifecycle engine keeps each email test winner a person picked, with when and the versions it was picked from.",
  agent_action: "The record of what an agent suggested keeps each weekly retro card with whether the team added it, dismissed it or let it expire, and the reason a person gave.",
  press_signals: "Press signals keep the newest 50 sites a person dismissed from Suggested publishers, with when.",
  work_ship_path: "How a repo ships keeps the steps its last 20 delivered tasks took, when, and whether a person or an agent took each, with the path worked out from them.",
  work_rule: "The rules for coding agents keep what a team kept, changed and dropped, and how often people still say a kept one in their recorded chats.",
} as const satisfies Record<string, string>;

export type LearnedStore = keyof typeof LEARNED_STORES;

/** How a loop learns. A new learner is a platform change, never one per feature. */
export type Learner = "edits" | "votes" | "picks";
/** The learners that keep versions, each checked against a number. Counting picks keeps none (ADR-0054). */
export type VersionedLearner = Exclude<Learner, "picks">;

/** A day as YYYY-MM-DD. */
export type Day = `${number}-${number}-${number}`;

export interface Loop {
  /** In the switch list (src/lib/switches/switches.json) and read only in src/lib/loops/switches.ts. */
  switch: LoopSwitch;
  learner: VersionedLearner;
  /** Where it learns (channels or style ids), each 40 characters at most. */
  scopes: readonly string[];
  /** The fast number judged per brand; its Meaning.better gives the direction. */
  check: MeaningKey;
  /** The number that must not get worse; never the same Meaning.family as check. */
  guard: MeaningKey;
  /** The smallest change worth acting on, fixed before looking. */
  band: number;
  /** suggest_only: money, legal text, sends to people or capital, which never change without a person. */
  mode: "suggest" | "suggest_only";
  /** Slow outcomes, nearest first, judged across brands only; never named after one vendor. */
  results?: readonly MeaningKey[];
  /** Kinds that learn one thing share it, such as every image kind learning one look. */
  pool?: string;
  /**
   * More scopes this kind learns in, each group behind a switch of its own, checked the same way:
   * Vizzy's chat learns how to word its Work drafts and, turned on apart, which option to pick.
   */
  also?: ReadonlyArray<Pick<Loop, "switch" | "scopes">>;
}

/** A suggestion that follows what a team keeps picking, counted each time it is shown (src/lib/loops/picks/rule.ts). */
export interface Counted {
  /** In the switch list and read only in src/lib/loops/switches.ts, as a loop's is. */
  switch: LoopSwitch;
  learner: Extract<Learner, "picks">;
}

export type Decision =
  | { loop: Loop }
  | { counted: Counted; how: string }
  | ({ fleet: string } & Pick<Loop, "check" | "guard" | "band" | "results">)
  | { own: LearnedStore; why: string }
  | { none: string }
  | { gap: string; revisit: Day };

export type DecisionKind = "learns" | "fleet" | "own" | "none" | "gap";

/** Which of the five a line says. */
export function decisionKind(d: Decision): DecisionKind {
  if ("loop" in d || "counted" in d) return "learns";
  if ("fleet" in d) return "fleet";
  if ("own" in d) return "own";
  if ("none" in d) return "none";
  return "gap";
}

/** What each learner checks itself against, so a learns(...) line stays one line. */
export const BY_LEARNER = {
  edits: { check: "editShare", guard: "unusedShare", band: 0.1, mode: "suggest" },
  votes: { check: "likedShare", guard: "remadeShare", band: 0.15, mode: "suggest" },
} as const satisfies Record<VersionedLearner, Pick<Loop, "check" | "guard" | "band" | "mode">>;

/** Learns for each brand through the one writer, behind its own switch. */
export const learns = (sw: LoopSwitch, learner: VersionedLearner, scopes: readonly string[], more: Partial<Omit<Loop, "switch" | "learner" | "scopes">> = {}): { loop: Loop } => ({
  loop: { switch: sw, learner, scopes, ...BY_LEARNER[learner], ...more },
});
/** Learns for each brand by counting what people pick, behind its own switch, and how: what is counted and what the count changes. */
export const counted = (sw: LoopSwitch, how: string): { counted: Counted; how: string } => ({ counted: { switch: sw, learner: "picks" }, how });
/** Stamped and counted for every brand, and improved only by a pull request the owner merges. */
export const fleetOnly = (why: string, how: Pick<Loop, "check" | "guard" | "band" | "results">) => ({ fleet: why, ...how });
/** Learned from people before the loops, in its own store, where the switches for that learning are on: shown, not checked. */
export const own = (type: LearnedStore, why: string) => ({ own: type, why });
/** Never learns, and why. */
export const none = (why: string) => ({ none: why });
/** Should learn and doesn't yet: why, and a date at most LOOP_RULES.revisitMaxMonths ahead to look again. */
export const gap = (why: string, revisit: Day) => ({ gap: why, revisit });

/**
 * Where the image kinds learn: one scope per painted style (each a learned_pattern_versions
 * channel), and the brand look, which a painted style with no look of its own uses. Drawn styles
 * never learn. registry.test.ts checks it against the catalogue's model styles.
 */
export const IMAGE_STYLE_SCOPES = [
  "image_style.illustration",
  "image_style.editorial_photo",
  "image_style.soft_3d",
  "image_style.paper_collage",
  "image_style.natural_photo",
  "image_style.product_still_life",
  "image_style.brand_character",
  "image_style.brand",
] as const;
export type ImageStyleScope = (typeof IMAGE_STYLE_SCOPES)[number];

/**
 * Where intros learn (Work task 32, piece 2): one scope per channel, since a LinkedIn connection
 * note of 300 characters and an email are written differently. Each is a learned_pattern_versions
 * channel holding up to LOOP_RULES.ruleItems rules, and rules only: no message is kept as an example.
 */
export const INTRO_SCOPES = ["intro.email", "intro.linkedin"] as const;
export type IntroScope = (typeof INTRO_SCOPES)[number];

/**
 * Where articles learn (Work task 55): one scope, the brand's blog articles, a learned_pattern_versions
 * channel holding up to LOOP_RULES.ruleItems learnings from how the team changed approved articles.
 */
export const ARTICLE_SCOPES = ["article"] as const;

/**
 * Where What's new lines learn (Work task 55): one scope across the brand's products, a
 * learned_pattern_versions channel holding up to LOOP_RULES.ruleItems learnings from how the team
 * changed the lines of approved What's new drafts.
 */
export const WHATS_NEW_SCOPES = ["whats_new.line"] as const;

/**
 * Where What's new's sorting learns which pull requests to write about (Work task 54): one scope
 * across the brand's products, a learned_pattern_versions channel holding up to
 * LOOP_RULES.ruleItems learnings from the pull requests the team ticked in or out.
 */
export const WHATS_NEW_PULL_SCOPES = ["whats_new.pulls"] as const;

/**
 * Where Suggest an angle learns (Work task 54): one scope for the brand, a learned_pattern_versions
 * channel holding up to LOOP_RULES.ruleItems learnings from the angles the team turned down or
 * changed. Named as an angle's stamps were before it learned, so the weeks folded from here on line
 * up with the stamps already kept.
 */
export const ANGLE_SCOPES = ["content_angle"] as const;

/**
 * Where Vizzy's Work drafts learn (Work task 55): the tasks it suggests and the Log notes it drafts,
 * each a learned_pattern_versions channel holding up to LOOP_RULES.ruleItems learnings from how the
 * team changed them before adding or saving them. Named as Work's stamps were before they learned,
 * so the weeks folded from here on line up with the stamps already kept.
 */
export const WORK_SCOPES = ["work_task", "work_log"] as const;
export type WorkScope = (typeof WORK_SCOPES)[number];

/**
 * Where the decisions Vizzy drafts for Work learn (Work task 54): one scope, a
 * learned_pattern_versions channel holding up to LOOP_RULES.ruleItems learnings from the decisions
 * where the team overruled Vizzy's pick. A choice, not words, so it is turned on and paused apart
 * from WORK_SCOPES. Named as its stamps were before it learned, as those are.
 */
export const WORK_DECISION_SCOPES = ["work_decision"] as const;

/** Every scope a learner writes versions for: the image looks, the intro rules, and the article, What's new, angle, Work draft and Work decision learnings. */
export const LEARNING_SCOPES: readonly string[] = [
  ...IMAGE_STYLE_SCOPES,
  ...INTRO_SCOPES,
  ...ARTICLE_SCOPES,
  ...WHATS_NEW_SCOPES,
  ...WHATS_NEW_PULL_SCOPES,
  ...ANGLE_SCOPES,
  ...WORK_SCOPES,
  ...WORK_DECISION_SCOPES,
];

const LATER = "2027-05-01";
const PAGES_BY = "2027-06-16";
/**
 * When to look again at the places that keep a person's changes to an AI draft but can't learn from
 * them with the edit loops yet (Work task 55): each line says what is missing first.
 */
const EDITS_LATER = "2027-06-23";
/** Places that keep what people pick and need more of it, or a rule's cut offs to move, before they can learn. */
const PICKS_LATER = "2027-06-24";
/** Outlines wait for the format test (Work task 72), which adds how each format did. */
const OUTLINES_NEXT = "2027-03-25";

/**
 * A meaning named after one provider (ga4, cf, linkedin, google). A loop's slow outcome and a Work
 * measure's number must hold whatever source a brand connects, so neither names one.
 */
export const VENDOR = /^(?:ga4|cf|linkedin|google)[A-Z]/;

export const LOOPS = {
  // ----- AI purposes (src/lib/plans/resources.ts), in the order the meter lists them -----
  brand_map_research: own("brand_map", "A name, subject or group your team dismissed on the brand map is kept there and not proposed again."),
  situations: own("brand_map", "A buying situation your team already has or dismissed is never proposed again by research."),
  situation_questions: own("brand_question", "A question your team dismissed on the brand map is never proposed or linked to a situation again."),
  brand_strategy: gap(
    "The brand strategy keeps each focus star a person kept or removed and each claim they edited, but that is a few edits a quarter, and a claim is a fact that has to stand on its proof rather than on what the team changed before.",
    EDITS_LATER,
  ),
  content_strategy: gap(
    "The content plan keeps each pillar a person renamed and each slot they split or joined, but that is a few labels a quarter, and a split or a join changes the plan's shape rather than its words, so the edit loops have nothing to read yet.",
    EDITS_LATER,
  ),
  competitor_find: own("brand_strategy", "Where the strategy is joined to Competitors, a name a person marked Not a competitor is kept on the brand strategy and the finder never suggests it again."),
  blog_research: gap("With drafts kept, research keeps the sources it found, and approval marks each one kept, cut, removed on the brief or never used, but the next research does not learn from those marks yet.", LATER),
  autopilot_research: gap("With drafts kept, the autopilot's research keeps its sources, and approval marks which ones your team kept or cut in the article, but it does not learn which sources fit from them yet.", LATER),
  blog_refresh: own("article_review", "A change your team dismissed on an article is kept with the last 50 on its review and not proposed for that article again."),
  competitor_site: none("Finding a competitor's sitemap has one right answer, and a person can type the address in when it is wrong."),
  trending: none("It reports what your industry is talking about this week, a fact that changes on its own rather than a taste to learn."),
  enrichment: none("Company details such as size and industry are facts found on the web, and a person corrects a wrong one directly."),
  blog_outline: gap("A person's changes to an article's outline are kept on its brief, and the finished article keeps its format, but the next outline learns from neither those changes nor how each format did yet.", OUTLINES_NEXT),
  blog_write: learns("BLOG_EDITS_LEARNING_ENABLED", "edits", ARTICLE_SCOPES),
  fact_check: none("A fact check tests each claim against its cited source, and the right answer does not depend on taste."),
  seen_notes: own("content_plan", "A note your team took out of an article is kept with the last 50 on its brief and not matched back into it."),
  architect: gap("With drafts kept, a laid out workflow is kept, and when its first piece goes to Distribute the pieces and links your team kept, changed, added or removed are counted, but the next layout does not follow them yet.", LATER),
  content_write: own("post_learning", "Where those parts are turned on, LinkedIn and X posts learn from how your past posts did and from how each team member edits them, while posts for other channels learn nothing yet."),
  content_email: own("post_learning", "Where turned on, a workflow email follows the emails your team approved, kept as examples of the brand's own writing, though how your team edited each draft teaches it nothing yet."),
  content_hub: own("post_learning", "Where turned on, a newsletter or blog hub follows the hub pieces your team approved or put live, kept as examples, though an eBook hub reads none and edits to each draft teach it nothing yet."),
  press_release_write: gap(
    "The AI's last full draft of each press release is kept beside the one an admin approves, and the approval counts it kept or edited, but a brand sends only a few a year, so the next one doesn't learn from those changes yet.",
    EDITS_LATER,
  ),
  content_brief: none("A brief is a short instruction a person can rewrite before writing starts, and the piece written from it is what gets judged."),
  content_angle: learns("ANGLE_LEARNING_ENABLED", "edits", ANGLE_SCOPES),
  edit_mode: own("vizzy_memory", "Where learning from edits is on for a brand, through its plan or, where this copy allows it, through Vizzy in Edit mode with its data where Vizzy runs, Vizzy remembers how each team member edits in Edit mode, and each of them can turn it off or make it forget."),
  ebook: gap("With drafts kept, each chapter keeps its draft until it is confirmed, with the studio chat edits it took, but nothing learns from them yet, and the outline and chat turns are not answered, so its kept share reads low.", LATER),
  templates: none("It copies the shape of a piece your team picked into a reusable template, so the choice is already theirs."),
  brand_voice: none("The voice is drafted once from your website and then edited by a person, so no repeated choice exists to learn from."),
  brand_kit: none("The kit is read from a guidelines PDF, the logo or the site, and colour themes are only offered for a person to pick, so the brand sets it rather than YouGrow choosing again and again."),
  brand_notes: none("It splits text a person pasted into separate notes, and that person keeps or drops each one straight away."),
  skill_adapt: none("It rewrites one skill a person brought so it fits what Vizzy can do, and that person uses, changes or leaves the draft straight away."),
  skill_pick: gap("Not for this keeps a skill off that piece for good, and each draft keeps which skill it was written with beside what your team changed, but the next pick does not learn from either yet.", PICKS_LATER),
  email_layout: gap("With drafts kept, a layout keeps its blocks until the email is approved, and the blocks your team kept, changed, moved, added or removed are counted, but the next layout does not follow them yet.", LATER),
  email_copy: own("broadcast", "Email assist reads the open and click rates of the launch's last five one off emails with a report before it writes, though invite wave copy reads none."),
  journeys: gap("With drafts kept, Generate's draft is kept beside the journey your team publishes, with each email part kept, changed, moved, removed or added, and counted kept or edited, but nothing learns from those changes yet.", LATER),
  lifecycle_lines: counted(
    "LIFECYCLE_PICKS_LEARNING_ENABLED",
    "Once your team swapped or skipped 8 of the last 10 AI lines it decided for a journey email, Review asks an admin whether that email should have one, and no line is ever read.",
  ),
  translation: gap(
    "A person's save replaces the AI's translation, so nothing keeps what the AI wrote beside what was approved, and the edit loops have no pair to learn from until the AI's text is kept.",
    EDITS_LATER,
  ),
  competitor_analysis: none("It labels and summarises a competitor's own pages as they are, so there is no taste of yours in it to learn."),
  competitor_articles: none("It records what each competitor article says and asks, a fact about their page rather than a choice made for you."),
  next_up: own("learned", "Next up learns from the picks your team skips, kept with their reason on the Learned list."),
  judge: own("learned", "Where learning from the Learned list is turned on, the sorting learns from the questions your team moves between trays."),
  post_feedback: none("This is the learner that turns post results into writing rules, and it is judged by the posts those rules shape."),
  images: none("This is the image style learner from before versions, and where versions are on its calls move to the loops' own learner."),
  loop_learn: none("The learners themselves, judged by the loops they feed."),
  vizzy_chat: learns("WORK_DRAFT_LEARNING_ENABLED", "edits", WORK_SCOPES, { also: [{ switch: "WORK_DECISION_LEARNING_ENABLED", scopes: WORK_DECISION_SCOPES }] }),
  product_map: none("It reads what your product's code does today, a fact rather than a taste, and a person decides what goes in the catalog."),
  onboarding: none("It turns what the founder said into the four answers and facts in their own words, and the founder keeps, changes or removes each one before anything is saved."),
  idea_offer: gap("Each line is the founder's own words and they change it before it is saved, but what they changed is not kept beside what Vizzy read, so nothing learns from it yet.", EDITS_LATER),
  next_action: own("next_action_card", "A step your team dismissed stays off the card for 30 days, and the next card for the brand reads what was done, answered, dismissed with its reason or left untouched."),
  raise_write: gap(
    "Vizzy keeps its own draft of each slide beside the version a person saves, but a deck has no moment when the team says it is done, so nothing can tell a finished change from one made halfway.",
    EDITS_LATER,
  ),
  raise_intro: learns("RAISE_INTRO_LEARNING_ENABLED", "edits", INTRO_SCOPES),
  raise_follow_up: gap(
    "I sent it keeps a follow-up beside the words Vizzy offered, but its changes stay out of the intro rules, as a follow-up is another kind of message, and it has no rules of its own until brands have sent enough of them.",
    EDITS_LATER,
  ),
  whats_new: learns("WHATS_NEW_LEARNING_ENABLED", "edits", WHATS_NEW_SCOPES),
  voice_insights: none("It sums up what one person said in a voice chat, in their own words, and learning from it would carry one person's words into another person's summary."),
  paste_fields: none("It only asks: a column it thinks matches one of your fields is shown as a question, and the admin picks the field or a new one before anything is added."),
  publisher_site: none("It copies a publisher's feed file through Google when its site turns our reader away, the same addresses in and nothing chosen."),
  publisher_articles: none("It records what each publisher article on your subjects says and who it names, a fact about their page rather than a choice made for you."),
  other: none("Not a choice: no code spends under this name today, and every new call should name its real purpose."),
  blog_hero: learns("IMAGE_STYLE_VERSIONS_ENABLED", "votes", IMAGE_STYLE_SCOPES, { pool: "image_style" }),
  post_image: learns("IMAGE_STYLE_VERSIONS_ENABLED", "votes", IMAGE_STYLE_SCOPES, { pool: "image_style" }),
  email_block_image: learns("IMAGE_STYLE_VERSIONS_ENABLED", "votes", IMAGE_STYLE_SCOPES, { pool: "image_style" }),
  email_hero: learns("IMAGE_STYLE_VERSIONS_ENABLED", "votes", IMAGE_STYLE_SCOPES, { pool: "image_style" }),
  ebook_image: learns("IMAGE_STYLE_VERSIONS_ENABLED", "votes", IMAGE_STYLE_SCOPES, { pool: "image_style" }),
  customize_image: none("It edits a photo your team supplied the way they asked, and a learned look would restage their real product."),
  carousel: none("Each carousel slide is a picture of the post's own words, so a learned photo look would fight the text it has to show."),
  get_from_google: none("A person asks for this lookup and Google returns its results, so YouGrow makes no choice here to learn."),
  autopilot: own("learned", "The autopilot drafts only Next up's picks, so a pick your team skipped in the last 30 days is not drafted."),
  onboarding_voice: none("Vizzy talks with one founder in the moment to cover four questions, and learning from what they said would carry it into calls with other brands."),
  search_index: none("It turns a record's own saved words into numbers so search can find it by meaning, and it picks nothing for the brand."),
  search_lookup: none("It turns a question into numbers to find the records nearest it, and whatever uses that answer makes its own choice under its own line."),
  knowledge: none("It turns the pages and files a person chose to add into numbers for search, the same text in and nothing chosen."),
  publisher_titles: gap(
    "Each new post from a publisher is matched to up to 3 of your subjects at a fixed closeness cut off, still to be measured, and there is no way to say a match is wrong yet, so nothing corrects one or moves the cut off.",
    PICKS_LATER,
  ),
  waitlist_voice: none("The voice chat answers one person on a waitlist in the moment, and learning from what they said would carry it into chats with other people."),
  room_chat: none(
    "Ask the room answers one investor only from what the team approved for investors, and learning from one investor's questions would carry them into answers for others; it knows more only when a person writes or accepts an FAQ answer, Answer it included, and Right or Wrong is kept for the team and changes nothing by itself.",
  ),
  site_write: gap(
    "An idea page keeps only a mark that Vizzy drafted a version, not the words it wrote, so there is nothing to set beside what people publish until the AI's text is kept.",
    EDITS_LATER,
  ),
  carousel_write: gap(
    "A person changes the words of a slide where they stand, and nothing keeps what Vizzy wrote beside them, so there is no pair to learn from until the first version is kept.",
    EDITS_LATER,
  ),
  carousel_crops: gap(
    "Which part of a screen each slide shows follows one set of rules for every brand, and when a person moves a crop nothing keeps where Vizzy put it, so the next one doesn't learn from it yet.",
    EDITS_LATER,
  ),

  // ----- Canvases Vizzy fills (src/lib/canvas/names.ts) -----
  "canvas.journey": gap("Vizzy's launch email copy gets changed on the canvas before it goes live; with the agent record on whether a person changed it is counted, and with drafts kept what they changed is kept too, but nothing learns from it yet.", LATER),
  "canvas.lifecycle": gap("With the agent record on, whether a journey Vizzy drafted gets published, and whether a person changed it first, is counted, and with drafts kept what they changed is kept beside it, but the next draft does not learn from it yet.", LATER),
  "canvas.invite_wave": none("A launch sends only a few invite waves, so neither their size nor their copy learns, and a person sets the size and presses Send."),
  "canvas.content_plan": none("The plan only gathers pieces, and each piece, such as an article or a post, says how it learns under its own kind of writing."),
  "canvas.email_style": none("A brand sets its email look once and a person saves it, so there is no stream of repeated choices to learn a taste from."),
  "canvas.journey_style": none("A journey's own email look is a single choice a person saves on that journey, so nothing repeats that could be learned."),
  "canvas.person_plan": none("Each plan is about one named person and staff approve it, so learning from it would carry that person's details into plans for others."),
  "canvas.brand_map": own("brand_map", "A change a person dismissed is kept on the brand map and Vizzy does not file it again, though a buying situation a person asks Vizzy for in chat comes back as a suggestion."),
  "canvas.image_style": counted(
    "IMAGE_PICKS_LEARNING_ENABLED",
    "Before Vizzy suggests a style it reads the one your team keeps picking for each channel and the ones an admin dismissed, and it doesn't suggest a dismissed one again unless someone asks for it.",
  ),
  "canvas.person_fields": none("Each suggestion is a fact about one person that a teammate confirms or dismisses, so it is right or wrong rather than a taste."),
  "canvas.new_person": none("Vizzy copies details from the chat into the New person form, and a person checks the facts and records consent, so no taste is involved."),
  "canvas.raise_deck": none("The deck only gathers slides, and the words on each slide are counted under Writing decks, which says how they learn."),
  "canvas.raise_update": none("An investor update holds the numbers YouGrow filled and the founder's own words for one month, and a person checks and sends each one, so there is no stream of choices to learn a taste from."),
  "canvas.raise_application": none("The answers are copied out of YouGrow into another organisation's form and never sent through it, so nothing shows which answer a person used."),
  "canvas.list_draft": gap(
    "Vizzy's draft of a list's stages and fields is gone once the team saves the list, a few times per brand, and what changes is the list's shape rather than words, so nothing can learn from it yet.",
    EDITS_LATER,
  ),
  "canvas.list_entries": none("Who joins a list is a fact a person confirms when they add the card, so it is right or wrong rather than a taste."),
  "canvas.list_entry": none("A move to another stage is a fact about one person that a teammate confirms or dismisses, so it is right or wrong rather than a taste."),
  "canvas.site_page": gap(
    "With picks kept, an idea page keeps the looks Vizzy dealt beside the one it was written in, but the next page is dealt by the same rule, and one brand makes too few pages to learn from until sign-ups are counted by look across brands.",
    PAGES_BY,
  ),
  "canvas.post_carousel": none("The carousel only gathers slides, and their words and what they show each say how they learn, under Writing carousels and Choosing what slides show."),

  // ----- Connector rules (src/lib/types/dataSignal.ts) -----
  rising_search: counted(
    "SIGNAL_CUTOFF_LEARNING_ENABLED",
    "How many impressions a rising search needs is offered as a higher number once your team dismissed 9 in 10 of the small ones and used half or more of the rest, and as a lower one when it uses the small ones still shown; your answers keep the numbers and never the search, and it changes only when an admin accepts.",
  ),
  losing_page: counted(
    "SIGNAL_CUTOFF_LEARNING_ENABLED",
    "How many clicks a page must lose is offered as a higher number once your team dismissed 9 in 10 of the small losses and used half or more of the rest, and as a lower one when it uses the small ones still shown; your answers keep the numbers and never the page, and it changes only when an admin accepts.",
  ),
  within_reach: counted(
    "SIGNAL_CUTOFF_LEARNING_ENABLED",
    "How many impressions a question's search needs is offered as a higher number once your team dismissed 9 in 10 of the small ones and used half or more of the rest, and as a lower one when it uses the small ones still shown; it changes only when an admin accepts, and nothing checks yet whether an article then moved up.",
  ),

  // ----- Rule decisions (RULE_DECISIONS above) -----
  send_time: gap(
    "Product journeys send in one weekday morning window unless a person changes it and a waitlist's emails go as each step comes due, so opens can't say whether another hour does better: each email's hour is kept with results kept, and nobody is sent at another one to compare yet.",
    PICKS_LATER,
  ),
  ab_split: none("The split between versions has to stay a fair, stable coin toss per person, or the test can no longer say which email did better."),
  ab_winner: own("lifecycle_journey", "Where turned on, the winner a person picks for an email test after 50 sends reaches the journey the launch sends from on either engine, so everyone who gets that email from then on gets the winner."),
  journey_next_step: none("The next step is the path a person drew on the journey, and the walk follows it rather than picking a branch of its own."),
  journey_shape: gap(
    "The templates start from default email counts and days between emails that a person or Vizzy can change, and moving those defaults needs some people left out of a journey to compare with, which YouGrow doesn't do yet.",
    PICKS_LATER,
  ),
  insight_pick: gap(
    "Each email features the product's highest weighted insight not used yet, and though which one is kept with the email with results kept, nobody is sent a different one to compare, so clicks never change the pick yet.",
    PICKS_LATER,
  ),
  autopilot_cadence: none("The brand chooses the weekday and how many articles a week, and the autopilot keeps to that pace rather than setting its own."),
  notes_rest: counted(
    "NOTES_REMOVED_REST_ENABLED",
    "A note your team took out of 2 articles since it was last used rests, and goes into no other article by itself until someone uses it again.",
  ),
  next_up_order: own("learned", "Questions the team skipped in the last 30 days are left out of the shortlist, read from the Learned list, and where turned on a subject counts by its size as well as its share answered."),
  repeat_match: own("learned", "A question your team wrote anyway, added to an article or unlinked is kept on the Learned list and not matched that way again, though the closeness cut offs never move."),
  ai_answer_match: gap(
    "A question is shown the AI answers numbers of the monitored prompt with the same or most of the same words, by a fixed cut off, and there is no way to say a match is wrong yet, so nothing corrects one or moves the cut off.",
    PICKS_LATER,
  ),
  slot_merge: gap(
    "Questions close in meaning are merged into one article at a fixed closeness, and the slots your team splits or joins are kept on the plan without how close their questions were, so the cut off can't move from them yet.",
    PICKS_LATER,
  ),
  roadmap_order: own("learned", "A pick your team skipped, on the roadmap or in Next up, is kept on the Learned list and left out of the next plan's roadmap for 30 days, though the funnel mix and the focus pillars never move by themselves."),
  refresh_share: gap(
    "At most one of Next up's three picks is a refresh unless the brand sets another number, and though what each article got from Google after it went live or was refreshed is kept with results kept, nothing sets refreshes against new articles yet.",
    PICKS_LATER,
  ),
  freshness_clock: own("refresh_record", "Each article gets a 20, 30 or 45 day clock in turn, and where article refresh is turned on, the refresh records show which clock gains clicks and a person accepts the clock it suggests."),
  refresh_due: counted(
    "REFRESH_REASON_LEARNING_ENABLED",
    "When 8 of the last 10 articles due for falling clicks, an old figure, a competitor's new points or a newer source needed no change, admins are offered to move that reason to look soon, and can move it back; a dead link is always due now.",
  ),
  found_live: none("An article a person put up on their own site counts as approved by them, which is a fact to record, not a taste to learn."),
  competitor_coverage: none("The flags compare competitor articles from the last 90 days with the questions the brand has answered, drafted or planned on each subject, plain counts anyone can check, so there is no taste in them."),
  competitor_topics: own("brand_map", "A topic a person dismissed from the brand map is marked dismissed and left out of what Next up suggests from competitor articles."),
  competitor_profile: none("Each profile counts a watched competitor's articles of the last 90 days by kind, stage, ask and buying situation, which anyone can check against the articles themselves."),
  competitor_points: gap(
    "Competitors' points are grouped, and an article's points marked covered or missing, at fixed closeness cut offs measured once, and there is no way to say a point was matched wrongly yet, so neither cut off moves.",
    PICKS_LATER,
  ),
  strategy_check: gap(
    "The weekly strategy check keeps each row your team acted on with Propose or dismissed, but with one row a week at most and 30 quiet days after a no there are too few to move how many new articles or names make a row.",
    PICKS_LATER,
  ),
  strategy_month: none("How it went adds up plain counts anyone can check, each from a source it names, and chooses nothing for the brand, so it has nothing to learn."),
  strategy_suggest: own("brand_strategy", "A suggestion your team put off with Not now stays away 60 days, or 90 for one about connecting a tool, and the reason they gave is kept with the strategy."),
  image_style_pick: counted(
    "IMAGE_PICKS_LEARNING_ENABLED",
    "The style your team picked 4 of the last 5 times it chose one for a channel, and on at least 3 different days, is offered on Image style as that channel's own, and an admin decides.",
  ),
  pattern_holdout: none("A fixed share of posts is written without the learned patterns so their effect can be measured, and that share must not drift with results."),
  waitlist_rank: none("The waitlist order is the rule promised to people who signed up: referrals, any bonus for finishing the voice chat and a teammate's Move up, then sign up time, so it must never shift on its own."),
  spintax_variant: none("A post goes out once, with one of the wordings a person wrote for it picked at random, so no two of them are ever tried on the same post and there is nothing to compare."),
  auto_plug: none("The promo comment fires only at the threshold a person set and it posts in public, so it should do exactly what they set."),
  link_tag_pick: none("A link gets a tag when it goes to one of the brand's own pages and isn't made for one person, which its address says, so there is no taste in it."),
  result_too_few: none("Under 5 is too few to judge one post or email against another in any business, because two people more or less would change which looks best, so the line never moves with a brand's results."),
  next_action_order: none("When Your next action has no card from Vizzy, Home lists the steps of the stage that fits the four answers, and a brand does each step once and some only after others, so there is no habit in their order to learn."),
  built_with: none("Which app builder made an app is a fact a person chooses on Connect a product or in the product's settings, or that its address or the builder itself says."),
  sidebar_fit: none("A section waits under Coming up only until the brand puts something in it or opens it early, and from then on it always shows, so the person's own choice is what is kept."),
  work_check_due: none(
    "A person sets the date, the task to wait for or the measure; the rule only shows the check once it is due, and with the delivery line on a measure looks from the later of Done and On for users.",
  ),
  work_ready: gap(
    "With picks kept, Start keeps which of the ready tasks shown your team began and the order they were shown in, but that order never changes from those choices yet.",
    PICKS_LATER,
  ),
  work_delivery: none(
    "Each rung on the delivery line reads evidence, GitHub's answer about a pull request and its checks or this copy's own commit and switches, so there is no choice in it for people to teach.",
  ),
  work_ship_path: own("work_ship_path", "Where turned on, the way a repo ships is worked out each day from what its last 20 tasks did, so a step your team stops taking drops off, and it only tells people and their coding agents what usually comes next."),
  work_rules: own("work_rule", "Where turned on, a rule people repeat to their coding agents in 2 or more recorded chats is suggested once a week, only the ones an admin or owner keeps reach an agent, and one they drop is never suggested again."),
  work_measure_kind: counted(
    "WORK_KIND_LEARNING_ENABLED",
    "The kind of win your team set for 4 of the last 5 tasks a rule matched, and on at least 3 different days, is suggested in place of the rule's own, with that count beside it.",
  ),
  investor_quiet: counted(
    "INVESTOR_QUIET_LEARNING_ENABLED",
    "When your team dismissed 8 of its last 10 follow-ups for someone quiet, the board offers admins the next Quiet after up, from 7 to 14, 21 or 30 days, and it changes only when one accepts or picks another; the answers are kept as days alone, never by investor.",
  ),
  three_alike: gap(
    "A card comes up when three funds pass for one reason on one version of the main deck or fund copies made from it, at most once a week for a deck; which fixes your team makes or dismisses is kept on each card, and which fixes lead to meetings is not counted yet, while which looks do is counted by Which looks land.",
    LATER,
  ),
  find_order: gap(
    "Firms a connected tool finds are shown in the tool's own order, ten or so a search, and which ones a founder ticks, or later moves along the board, never changes the order they come in.",
    LATER,
  ),
  find_suggest: none("The line shows on an investor board only while no tool that finds investors is connected, and Not for us hides it for the whole brand for good, so the brand's own answer is what is kept."),
  firm_fit: none(
    "A firm fits by what its own list says beside the founder's five answers, and the page shows those words and lets them leave any answer out; putting the firms a founder tends to pick first would make it a ranking of investors, which it must never be.",
  ),
  brief_start: gap(
    "The answers start from the brand's investor deck, brand map, time zone and About your business, and a connected tool's filters start from the answers, the same way for every brand; what an admin changes before saving never changes how the next brand's answers start.",
    LATER,
  ),
  look_results: gap(
    "Which looks land counts, for your brand only, where the people first sent each deck look are now, read from the board and each person's first send, and calls one better only once each was sent 10 times and their ranges don't overlap; a person picks the look and it never picks one by itself, and counting across brands waits for its own DPA line.",
    LATER,
  ),
  room_decline: none("Which questions are turned down follows fixed rules about terms, returns, advice and other investors, so it must never bend to what investors keep asking."),
  room_asked_three: gap(
    "A card comes up when three investors ask the same question in 30 days and the deck doesn't answer it, at most once a month for a question; whether the team asked Vizzy for a new version or chose Not now is kept on each card, and whether a new deck version stops the question being asked is not counted yet.",
    LATER,
  ),
  room_gap: gap("A row comes up for each person at Diligence, or Decision on a loan or a grant, while the data room has items missing; which rows lead the team to fill a gap, or to send the room, is not counted yet.", LATER),
  room_story_fill: gap(
    "A story starts from the deck's own headlines and its traction or sales numbers, picked the same way for every brand, and what an admin then changes in the words, or which numbers they untick, never changes how the next one starts.",
    LATER,
  ),
  send_check: gap(
    "The deck's Needs come first, then the slides it is missing, then its other checks, in one order for every brand; which of them a team fixes before it sends, and whether that leads to meetings, is not counted yet.",
    LATER,
  ),
  deck_outline: gap("Every new deck starts from YouGrow's shipped outline for its kind and stage, and which outlines led to meetings is not counted yet.", LATER),
  paste_columns: none("Each column is read by its header the same way for every brand, and the list shows how every column was read before an admin adds a row."),
  list_templates: none("A new list starts from the same stages and fields for every brand, and the team changes them in List settings, so it is a starting point rather than a choice YouGrow keeps making."),
  publisher_suggest: own("press_signals", "A site your team dismissed from Suggested publishers is kept with the newest 50 and never suggested again, and one it watches is never suggested."),
  press_sources: none("A figure the press reported is kept only when its original states it, the publication's own research or a page we read with the figure on it, a fact anyone can check there, so there is no taste in it."),
  retro_pick: own(
    "agent_action",
    "Where the weekly retro is on, a card the team dismissed for good stays away while what it is about is the same, and a kind of card dismissed or left to expire more than half the time over 4 weeks rests for 4 weeks.",
  ),
  retro_measure: gap(
    "No model writes a retro task's measure, which comes from a fixed table, and only whoever runs this copy changes it, at most 3 a week, so there is no brand's writing here for the edit loops to learn from yet.",
    EDITS_LATER,
  ),
  consent_check: none("Whether someone may be emailed follows what they agreed to and what the law asks, so it must never bend to what got opens or clicks."),
  confirm_by_region: none("Whether a new idea asks people to confirm follows the law and where the brand's data is kept, not results, so it must never bend to sign-ups or opens."),
  idea_audience: none("Until a person picks who an idea is for, what we write uses the people on your brand map or its sentence about your brand, word for word, and nothing when neither is there, so there is no choice in it to learn."),
  idea_start_words: gap(
    "An app, a shop and a service each start with the same example words and two steps for every brand, and which of them founders keep or change is not counted yet.",
    PICKS_LATER,
  ),
  idea_yes_step: none("The first step after the waitlist is the yes until somebody picks another, which is the founder's own call about their idea and one tap to change, so results must not move it."),
  data_region: none("Where a founder's data is suggested to live is the region nearest their time zone, which they can change before they make their brand, so there is no taste or result in it to learn from."),
  page_first_draft: none(
    "The first draft, and a block added from Add a block, put what the idea or its founder already said or fixed words in the page's language into the same places for every brand, with no model call, and nothing goes live until an admin reads the checks and publishes it, so there is no taste in it to learn.",
  ),
  page_checks: none(
    "What stops a page going live follows fixed rules about the privacy link, the consent words, readable text, one heading and safe links, which keep visitors safe and the page lawful, so it must never bend to sign-ups.",
  ),
  built_page_checks: none(
    "What stops a page from your editor going live follows fixed rules about your waitlist, your privacy link, forms of its own and files that are missing or from other sites, which keep visitors safe and the page working, so it must never bend to sign-ups.",
  ),
  site_address_name: none(
    "The name offered for your pages' address is your brand's own name in plain letters, which you can change before you take it, and most brands pick one once, so there is nothing to learn from.",
  ),
  page_draft_floor: none(
    "Vizzy keeps quotes word for word from your knowledge, numbers only from your sources and links only from your settings, the same for every brand, so a page never says something your brand didn't, and that must never bend to sign-ups.",
  ),
  whats_new_presort: none(
    "Which pull requests are left out before any AI follows fixed rules and your product's own labels, and a person sees and can change every one before anything is approved, so there is no taste in it to learn.",
  ),
  whats_new_pulls: learns("WHATS_NEW_PICKS_LEARNING_ENABLED", "edits", WHATS_NEW_PULL_SCOPES),
  newsletter_home: none(
    "The programme with the newest newsletter issue is only suggested, once, and a person confirms which programme is the newsletter, so there is nothing to learn.",
  ),
  newsletter_clippings: none(
    "The opening is written from the clippings your team saved since the last issue, newest first, so your team already picks what goes in by saving it, and there is nothing to learn.",
  ),
  figures_offered: none("The figures are offered by how often each thing happened, most frequent first, and an admin approves each one before an article may state it, so there is no choice in it to learn."),
  slide_look: gap(
    "Colours, fonts and the logo come from Brand, and where things go, how large the words are and which kinds of slide are dark follow one rule for every brand, and which carousels people read to the end is not counted yet.",
    LATER,
  ),
  slide_checks: none(
    "The checks say what can't be read on a phone, what looks soft, what is cut through and what a reader should be told is made up, so they must never bend to likes, and a person decides what to do about each one.",
  ),
  release_checks: none(
    "The checks hold a press release to the numbers the brand gave, to what reads as news, to what search engines take for spam and to the law on announcing a raise, so they must never bend to what gets sent anyway, and a person decides what to do about each one.",
  ),

  // ----- Model calls with no meter (UNMETERED_CALLS above) -----
  edit_memory: none("This is Memory Bank's own learner, which picks what to remember from each member's edits, and it is judged by the Edit mode changes and the LinkedIn and X drafts those memories shape."),
  search_rerank: none("The ranking model only reorders the same search results by how well each answers the words asked, so it holds no taste of yours to learn."),
} as const satisfies Record<LoopKind, Decision>;

/**
 * Every number the loops use, each with its reason. The verdict (src/lib/loops/verdict.ts) reads
 * some, its tests hold it to falseAlarm, registry.test.ts holds gap dates to revisitMaxMonths, and
 * the rest wait for the loops to run.
 */
export const LOOP_RULES = {
  /** A rate leans toward the shipped default with the weight of 5 outputs, so a new brand starts at the default (as PRIOR_N0 does in reward.ts). */
  blendM: 5,
  /** A verdict is read only at these outputs per side, then every lookEvery up to lastLook, because reading daily turns 5% false alarms into about 26%. */
  looks: [10, 20, 40],
  /** After those looks the windows grow by 40 outputs a side, so a busy scope is read again without being read daily. */
  lookEvery: 40,
  /** The windows stop at 120 outputs a side, because every extra look adds a chance of a false same and longer windows reach back across seasons. */
  lastLook: 120,
  /** Each look reads a 97.5% range for the change, which keeps a change that did nothing near 1% false better or worse across all five looks. */
  verdictZ: 2.24,
  /** A change that did nothing may read better or worse, and a change of one band may read same, at most 5% of the time across all looks, when each output's outcome stands on its own. */
  falseAlarm: 0.05,
  /** Months until the holdback can read a band sized change are worked out at 80% power, the usual level for planning a test. */
  holdbackPowerZ: 0.84,
  /** A scope's first 10 outputs never serve as a before window, so a cold start is never what a change is judged against. */
  warmUp: 10,
  /** About 1 decision in 20 per scope leaves out defaults learned across brands and image styles adopted from votes, never a rule a person kept, so the fleet can check that learning helps. */
  holdbackOneIn: 20,
  /** At most 8 learned rule items reach a prompt, so the prompt never grows without limit. */
  ruleItems: 8,
  /** Those rule items fit in 400 tokens, which bounds what learning adds to each call's cost. */
  ruleTokens: 400,
  /** The edits learner waits for 2 edit pairs on 2 different days, so one rushed afternoon teaches nothing. */
  editsFloor: { pairs: 2, days: 2 },
  /** After its first rules, a channel learns again only once 3 more changed drafts arrive, so each change rests on fresh edits. */
  newEdits: 3,
  /** The edits learner reads at most the newest 12 changed drafts, so one call stays small and recent. */
  editPairs: 12,
  /** Each side of an article's changed passages shown to the learner fits in 1,600 characters, so 12 articles fit one call. */
  articleShownChars: 1600,
  /** Each side of a What's new draft's changed lines shown to the learner fits in 1,200 characters, about three lines, so 12 drafts fit one call. */
  whatsNewShownChars: 1200,
  /** The pull requests of a What's new draft shown to the learner fit in 1,600 characters a side, about eight with what each one does, so 12 drafts fit one call. */
  pullsShownChars: 1600,
  /** The angles suggested for one piece, shown to the learner, fit in 1,600 characters with what the piece is about, about four of them, so 12 pieces fit one call. */
  anglesShownChars: 1600,
  /** Each side of a Work task or Log note Vizzy wrote, shown to the learner where the team changed it, fits in 800 characters: a title and a few sentences. */
  workShownChars: 800,
  /** A learning from edits stands only when at least 2 of the drafts shown bear it out, so one odd edit never becomes a rule. */
  learningPairs: 2,
  /** A learned rule fits in 200 characters, so each one stays a short instruction a person can read at a glance. */
  ruleChars: 200,
  /** A version adopted without a card holds for 20 outputs, so its guard window is always read before it can change again. */
  holdAutoAdopted: 20,
  /** At most 1 learning card per kind per brand a week, so learning never floods the people it learns from. */
  cardsPerWeek: 1,
  /** At most 3 learning cards are open per brand at once, for the same reason. */
  openCards: 3,
  /** A card left for 14 days expires and counts as ignored. */
  cardDays: 14,
  /** A declined card stays away for 30 days. */
  quietDays: 30,
  /** A thing YouGrow made that is still unused 14 days later counts as unused, the guard for the edits learner. */
  unusedAfterDays: 14,
  /** A situation keeps its newest 20 choices, enough for four sittings of 5, so a team that picks in batches still shows it on 3 days; only the newest 5 say what it picks, so a change of mind shows as fast. */
  picksKept: 20,
  /** A rule over collected numbers keeps its newest 60 answers, because moving a cut off needs answers on both sides of it: 50 to read, and 10 more so those 50 are still there when a person answers what they suggested. */
  signalPicksKept: 60,
  /** The investor board keeps its newest 50 answers to quiet follow-ups, enough to see a team wait longer over time and too few to be a log of its fundraising. */
  quietAnswersKept: 50,
  /** A situation's choices go 400 days after its last one, a year and a month, so a choice made once a year still finds the one before. */
  picksDays: 400,
  /** A suggestion moves to what a team picks once 4 of its last 5 choices agree and it was picked on 3 different days, so one odd pick never moves it, and one busy afternoon alone never starts it. */
  picksFloor: { picks: 5, days: 3, same: 4 },
  /** A note rests once a person took it out of 2 different articles, since one says as much about that article as about the note. */
  noteTakenOut: 2,
  /** A journey email's AI lines are questioned once 8 of the last 10 a person decided were swapped or skipped, so an email whose lines work now and then keeps them. */
  linesTurnedDown: { of: 10, down: 8 },
  /** A search rule's number is looked at after 20 answers, then after every 10 more, over the newest 50, because looking after each one would find a pattern in chance. */
  cutoffLooks: { first: 20, every: 10, newest: 50 },
  /** A higher number needs 10 answers or more below it, 9 in 10 of them dismissed, so almost nothing a team would use is held back. */
  cutoffBelow: { answers: 10, dismissed: 0.9 },
  /** And 5 answers or more from it up, half of them used, so a team that dismisses everything is never told that a number is why. */
  cutoffFrom: { answers: 5, used: 0.5 },
  /** Three numbers are tried, 2, 4 and 8 times YouGrow's own, and the lowest that fits is offered, because each extra try adds a chance of a false pattern. */
  cutoffTimes: [2, 4, 8],
  /** 1 in 5 suggestions below a number a team accepted still show, so its answers can bring the number back down. */
  cutoffStillShown: 5,
  /** Keeping a number as it is hides the offer until 10 more answers, so the next one rests on something new. */
  offerRest: 10,
  /** A reason to refresh is questioned once 8 of the last 10 articles due for it needed no change, which a reason that is right 7 times in 10 almost never reaches. */
  reasonNothing: { of: 10, nothing: 8 },
  /** Waiting longer before a quiet follow-up is offered once 8 of the last 10 were dismissed, the same count as a reason to refresh. */
  quietDismissed: { of: 10, dismissed: 8 },
  /** A brand is stuck on a kind once 10 more of it are made while it stays at Stamped or at Signalled, so a busy brand's stall shows within days. */
  stallOutputs: 10,
  /** Or once it stays there 28 days, whichever comes first: the stages' own window, so a quiet brand's stall still shows. */
  stallDays: 28,
  /** Numbers of things across brands, shares and industry splits show only from 10 organisations, so no one brand can be picked out; counts of organisations (per step, stuck, by refusal reason and with a Go back card) show below 10 to the people who run the copy only, and never set defaults. */
  cellOrgs: 10,
  /** A gap's revisit date is at most 6 months ahead, so every gap is looked at again within two quarters. */
  revisitMaxMonths: 6,

  // ----- The votes learner (src/lib/loops/learners/votes.ts, step 4) -----
  /** A style's first look comes after 3 likes, with no share rule, because a brand that dislikes most images is the one whose default look is wrong. */
  firstLookLikes: 3,
  /** A later look needs 3 new likes since the look in use began, so each change rests on fresh votes. */
  newLikes: 3,
  /** A look holds at most until 40 of its votes count, the third look, so a quiet scope still moves on. */
  lookHoldMax: 40,
  /** A look liked at most once in its first 6 votes may change before its hold ends, so a look people plainly reject never waits 20 images. */
  rejectedLook: { liked: 1, votes: 6 },
  /** The learner proposes at most once a week per scope, so every change gets its own window. */
  learnEveryDays: 7,
  /** A look's words fit in 2000 characters, since image calls are priced per image and ruleTokens can't bound a look. */
  lookChars: 2000,
  /** A learner call starts only with 12 seconds left before the run's deadline, so it never runs past the tick it shares. */
  learnStartMs: 12_000,
  /** A learner call waits at most 15 seconds, and less when the deadline is nearer, then adopts nothing. */
  learnCallMs: 15_000,
  /** A run reads at most 2 images to profile them, one at a time, since each can hold about 16 MiB while it is read. */
  laneProfiles: 2,
  /** An image whose profile failed twice is left out of what a look learns from, so one bad file never blocks a style. */
  profileTries: 2,

  // ----- Outcomes and errors -----
  /** A vote counts toward the check, and a remake toward the guard, only within 14 days of the image being made, so each outcome is fixed in the order images were made. */
  outcomeDays: 14,
  /** The card says learning failed only after 3 failed days in a row, so one bad day never alarms anyone. */
  errorDays: 3,

  // ----- The lane (src/lib/loops/tick.ts) -----
  /** The lane visits at least 5 brands a run, so a copy with few brands is still visited about daily. */
  laneBrandsMin: 5,
  /** And at most 100, so one run never loads every brand at once. */
  laneBrandsMax: 100,
  /** At most 6 learner calls a run, a ceiling under the run's deadline, which decides first. */
  laneLearnCalls: 6,
  /** At most 2000 learner calls a day across a copy, the only bound on what learners spend, since learning is never metered. */
  learnCallsPerDay: 2000,
  /** Each verdict read takes at most 500 image rows, enough for the last look at 120 outputs with room for the images it leaves out. */
  verdictRows: 500,
  /** A run makes at most 2 verdict reads, one look's before and after windows, so it never holds more than 1000 image rows. */
  laneVerdictReads: 2,
  /** The lane logs that the fold is behind once the oldest week not yet folded is 42 days old, four weeks before its shards go. */
  foldBehindDays: 42,

  // ----- Storage (loop_days, src/lib/tenant/loops.ts) -----
  /** A week's counters are split over 5 shards, so a busy brand's writes never queue on one document. */
  shards: 5,
  /** A week's shards are kept 70 days after the week ends, time enough to fold them. */
  shardDays: 70,
  /** A folded week is kept 2 years after it ends, so checks and results can reach back across seasons. */
  foldedKeepDays: 730,
  /** Vizzy's weekly counts by version are kept 400 days after the week ends, so a week compares with the same week a year before. */
  vizzyWeekDays: 400,
  /** What went into an answer or a draft is kept 400 days after it was last used, as long as Vizzy's weeks, so the two can be read together. */
  inputsDays: 400,

  // ----- Stamps (src/lib/loops/stamp.ts) -----
  /** A stamp handed to the browser is good for 7 days, time to save a draft later that week, and a copied one soon stops counting. */
  stampTokenDays: 7,

  // ----- Counts across brands (step 5) -----
  /** An organisation counts at most 20 outputs a week for each kind and signal, however made, and each image style, scaled together so shares hold. */
  orgOutputsCap: 20,

  // ----- Cards -----
  /** A kind whose cards were ignored more than half the time for 4 weeks drops to a notice, so learning stops asking people who don't answer. */
  noticeOnly: { ignoredShare: 0.5, weeks: 4 },
  /** A brand that gives no reason on 8 of 10 or more thumbs down over 4 weeks gets the reason row closed, so asking why never becomes a chore. */
  reasonFatigue: { skipped: 0.8, downVotes: 10, weeks: 4 },

  // ----- The weekly retro (src/lib/loops/retro, step 6). It reuses cardDays, openCards, cellOrgs and noticeOnly. -----
  /** The retro suggests at most 3 tasks a week, one per family, so the people who run the copy can act on every one. */
  retroSuggestions: 3,
  /** A check failing on merges is read over the last 2 closed weeks, so one bad week alone never makes a card. */
  repoWeeks: 2,
  /** A check name failing on the merge commits of 3 or more merges in those weeks is a pattern worth a task, not one flaky run. */
  checksFailingMerges: 3,
  /** A task merged or in this copy with its switch off for more than 14 days is held off, long enough for a planned rollout to happen first. */
  heldOffDays: 14,
  /** The process check reads a change in the share of merges whose check failed only past 5 points, so ordinary noise reads the same. */
  processBand: 0.05,
  /** The retro follows a task it led to for 26 closed weeks from when it went on for users, half a year, then stops reading it. */
  followWeeks: 26,
  /** A run that doesn't finish tries again at most once an hour, so a failing source is never hammered. */
  retryHours: 1,
  /** And at most 6 times a UTC day, so a bad day costs a bounded number of reads and GitHub calls. */
  triesPerDay: 6,
  /** A resting kind wakes early once its number reaches twice its number when the rest began, since a doubled problem is news even to a team that declined it. */
  restWakeFactor: 2,
  /** The retro stops reading GitHub below 1000 calls left in the installation's hour, ten times the delivery line's slow down, so it never starves that line. */
  repoReserve: 1000,
  /** A plan stall makes a card when every organisation on a plan that reached the step is stuck there and at least 3 are, the shape of a learner the plan blocks. */
  stallAllStuck: 3,
  /** Or when at least half of those that reached the step are stuck there, from 5 organisations, so a wide stall shows before it is total. */
  stallHalf: { share: 0.5, orgs: 5 },
  /** Learning failing makes a card when refusals with reason error come in 2 closed weeks running in at least 2 organisations, so one bad run never does. */
  learnerFailing: { weeks: 2, orgs: 2 },
  /** Lost stamps make a card when a kind made in at least 10 organisations has under 95% of its saves stamped, since counts below that misread. */
  stampsLost: { coverage: 0.95, orgs: 10 },
  /** The lane is behind when it visited under 90% of listed brands, or foldBehindDays passed, 2 weeks running, so a single slow week never makes a card. */
  laneBehind: { visited: 0.9, weeks: 2 },
} as const;
