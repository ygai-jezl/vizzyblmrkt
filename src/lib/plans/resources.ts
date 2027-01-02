/**
 * The paid things YouGrow uses on a brand's behalf, counted per brand per calendar month by the
 * usage meter (src/lib/plans/meter.ts). A resource is not a feature: nobody is granted it, every
 * brand that uses a feature uses it. A capped one stops at the brand's cap
 * (src/lib/plans/limits.ts); the others are counted only, for AI credits and the tiers.
 *
 * Adding one: an entry here and a meter at each place that spends it. Plan and usage lists it
 * with no page change. Pure and client safe, so pages can read it.
 */

export const RESOURCES = {
  /** Google searches Gemini runs to ground an answer (billed per search). */
  web_searches: {
    label: "Web searches for research",
    unit: "searches",
    capped: true,
    shownAs: null,
    purposes: [
      "brand_map_research",
      "situations",
      "situation_questions",
      "competitor_find",
      "blog_research",
      "autopilot_research",
      "blog_refresh",
      "competitor_site",
      "trending",
      "enrichment",
    ],
  },
  /** Tokens every Gemini call uses (what AI credits will be worked out from), split by model too. */
  model_tokens: {
    label: "AI model use",
    unit: "tokens",
    capped: false,
    shownAs: null,
    purposes: [
      "brand_map_research",
      "situations",
      "situation_questions",
      "brand_strategy",
      "content_strategy",
      "competitor_find",
      "blog_research",
      "autopilot_research",
      "competitor_site",
      "trending",
      "enrichment",
      "blog_outline",
      "blog_write",
      "blog_refresh",
      "fact_check",
      "seen_notes",
      "architect",
      "content_write",
      "content_email",
      "content_hub",
      "press_release_write",
      "content_brief",
      "content_angle",
      "edit_mode",
      "ebook",
      "templates",
      "brand_voice",
      "brand_kit",
      "brand_notes",
      "skill_adapt",
      "skill_pick",
      "email_layout",
      "email_copy",
      "journeys",
      "lifecycle_lines",
      "translation",
      "competitor_analysis",
      "competitor_articles",
      "next_up",
      "judge",
      "post_feedback",
      "images",
      "loop_learn",
      "vizzy_chat",
      "product_map",
      "onboarding",
      "idea_offer",
      "next_action",
      "raise_write",
      "raise_intro",
      "raise_follow_up",
      "voice_insights",
      "paste_fields",
      "publisher_site",
      "publisher_articles",
      "room_chat",
      "site_write",
      "carousel_write",
      "carousel_crops",
      "whats_new",
      "other",
    ],
  },
  /**
   * Tokens the embedding models read to turn text into search vectors (search by meaning): records
   * as they are saved or checked, questions as they are looked up, and the knowledge a brand adds.
   * Counted once per batch of requests (src/lib/plans/meter.ts, embeddingBatch), split by model.
   */
  embedding_tokens: {
    label: "Search vectors",
    unit: "tokens",
    capped: false,
    shownAs: null,
    purposes: ["search_index", "search_lookup", "knowledge", "publisher_titles"],
  },
  /** Images a model draws (blog heroes, post art, email images, ebook images, carousels). */
  images: {
    label: "Images made",
    unit: "images",
    capped: true,
    shownAs: null,
    // loop_learn: the first remake of a held back image (learning loops step 4), counted here but
    // never toward the cap (UNCAPPED_PURPOSES in src/lib/plans/meter.ts).
    purposes: ["blog_hero", "post_image", "email_block_image", "email_hero", "ebook_image", "customize_image", "carousel", "loop_learn"],
  },
  /** Google results looked up through DataForSEO: shown, and capped, on the Next up row. */
  google_lookups: {
    label: "Google lookups",
    unit: "lookups",
    capped: false,
    shownAs: "next_up",
    purposes: ["get_from_google", "autopilot", "content_strategy"],
  },
  /** Competitor articles a model read: shown, and capped, on the Competitor articles row. */
  competitor_reads: {
    label: "Competitor articles read",
    unit: "reads",
    capped: false,
    shownAs: "competitor_articles",
    purposes: ["competitor_articles"],
  },
  /** Publisher articles a model read (PUBLISHER_ARTICLES_ENABLED): shown, and capped, on the Publisher articles row. */
  publisher_reads: {
    label: "Publisher articles read",
    unit: "reads",
    capped: false,
    shownAs: "publisher_articles",
    purposes: ["publisher_articles"],
  },
  /** Workflows the autopilot drafted: shown, and capped, on the Article autopilot row. */
  autopilot_drafts: {
    label: "Autopilot drafts",
    unit: "drafts",
    capped: false,
    shownAs: "article_autopilot",
    purposes: ["autopilot"],
  },
  /**
   * Seconds of Gemini Live audio, billed by the second: Talk with Vizzy calls, counted once as each
   * ends, and sign-up voice chats on waitlist pages, counted once per sign-up when the chat is saved
   * (the length the browser reported, at most 5 minutes).
   */
  voice_seconds: {
    label: "Voice conversations",
    unit: "seconds",
    capped: false,
    shownAs: null,
    purposes: ["onboarding_voice", "waitlist_voice"],
  },
} as const;

export type ResourceId = keyof typeof RESOURCES;
export const RESOURCE_IDS = Object.keys(RESOURCES) as ResourceId[];

/** What a resource was spent on: the feature that used it. */
export type ResourcePurpose<R extends ResourceId = ResourceId> = (typeof RESOURCES)[R]["purposes"][number];

/**
 * The features that spend resources, as people know them. A month's counts keep the purpose
 * they were stored under, so a purpose is never removed or renamed here: a split adds new ones.
 * Counts stored before content_write was split (November 2026) hold workflow emails, hub
 * content, briefs and angles under it too.
 */
export const PURPOSE_LABELS: Record<ResourcePurpose, string> = {
  brand_map_research: "Brand map research",
  situations: "Finding buying situations",
  situation_questions: "Questions for a buying situation",
  brand_strategy: "Proposing the brand strategy",
  content_strategy: "Making the content plan",
  competitor_find: "Finding competitors",
  blog_research: "Blog research",
  autopilot_research: "Autopilot research",
  competitor_site: "Finding a competitor's sitemap",
  trending: "Trending topics",
  enrichment: "Company enrichment",
  blog_outline: "Planning articles",
  blog_write: "Writing blog articles",
  blog_refresh: "Article refresh reviews",
  fact_check: "Fact checks",
  seen_notes: "What we've seen",
  architect: "Laying out workflows",
  content_write: "Writing posts",
  content_email: "Writing workflow emails",
  content_hub: "Writing hub content",
  press_release_write: "Writing press releases",
  content_brief: "Writing briefs",
  content_angle: "Suggesting angles",
  edit_mode: "Edit mode",
  ebook: "eBooks",
  templates: "Templates",
  brand_voice: "Brand voice",
  brand_kit: "Brand kit",
  brand_notes: "Brand notes",
  skill_adapt: "Adapting skills",
  skill_pick: "Choosing a skill for a draft",
  email_layout: "Email layouts",
  email_copy: "Email copy",
  journeys: "Journeys",
  lifecycle_lines: "AI lines in emails",
  translation: "Translations",
  competitor_analysis: "Competitor analysis",
  competitor_articles: "Competitor articles",
  next_up: "Next up",
  judge: "Sorting what buyers ask",
  post_feedback: "Learning from posts",
  images: "Images",
  loop_learn: "Learning and checking it helps",
  vizzy_chat: "Vizzy chat",
  product_map: "Learning your product",
  onboarding: "Getting to know you",
  idea_offer: "Reading what an idea is",
  next_action: "Your next action",
  raise_write: "Writing decks",
  raise_intro: "Writing intros",
  raise_follow_up: "Writing follow-ups",
  voice_insights: "Voice chat insights",
  paste_fields: "Matching pasted columns to your fields",
  publisher_site: "Reading a publisher's feed through Google",
  publisher_articles: "Publisher articles",
  other: "Other",
  blog_hero: "Blog hero images",
  post_image: "Post images",
  email_block_image: "Email images",
  email_hero: "Email hero images",
  ebook_image: "eBook images",
  customize_image: "Customised images",
  carousel: "Carousels",
  get_from_google: "Get from Google",
  autopilot: "Autopilot",
  onboarding_voice: "Talk with Vizzy",
  search_index: "Keeping search up to date",
  search_lookup: "Finding by meaning",
  knowledge: "Reading your knowledge",
  publisher_titles: "Sorting publishers' posts by subject",
  waitlist_voice: "Sign-up voice chat",
  room_chat: "Ask the room",
  site_write: "Writing idea pages",
  carousel_write: "Writing carousels",
  carousel_crops: "Choosing what slides show",
  whats_new: "What's new drafts",
};

/**
 * The label for a purpose as a month's counts stored it. A key this copy no longer knows (an
 * old count, or one written by a newer copy) shows as itself, never dropped.
 */
export function purposeLabel(purpose: string): string {
  return Object.prototype.hasOwnProperty.call(PURPOSE_LABELS, purpose) ? PURPOSE_LABELS[purpose as ResourcePurpose] : purpose;
}

/** What every place that would search says once a brand has used its web searches for the month. */
export const WEB_SEARCH_LIMIT_MESSAGE = "This brand has used its web searches for research this month.";

/** What every place that would draw says once a brand has used its images for the month. */
export const IMAGE_LIMIT_MESSAGE = "This brand has used its images for this month.";

export function isResourceId(r: string): r is ResourceId {
  return (RESOURCE_IDS as string[]).includes(r);
}
