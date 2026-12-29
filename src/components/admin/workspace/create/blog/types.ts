import type { ArticleLanguagesHandle } from "./ArticleLanguages";
import type { AiOriginalView } from "@/lib/content/create/aiOriginalView";
import type { BlogBrief, BlogTheirPoints } from "@/lib/types/contentPlan";
import type { VersionsControls } from "./VersionsCard";
import type { RefreshControls } from "./RefreshReviewCard";
import type { ArticleMap } from "@/lib/content/blog/articleMap";
import type { AddressSaved } from "@/lib/content/blog/address";
import type { LiveAction, LiveCheck } from "@/lib/content/blog/live";
import type { FormatInputs, ImageFormatId } from "@/lib/types/imageStyle";
import type { SeenAnswers } from "./useSeenAnswers";
import type { FigureEvidence, OutlineSkillNews } from "@/lib/content/blog/outlineEvidence";
import type { OutlineEdit } from "@/lib/content/blog/outlineView";

/** What a Make again asks for: this article's own style ("brand" = the brand's), a format and its words. */
export interface HeroMakeOptions {
  styleId?: string;
  format?: ImageFormatId;
  formatInputs?: FormatInputs;
}

/** How a live check, or a person's word on it, went. */
export type LiveResult = { ok: true; check: LiveCheck | null } | { ok: false; error: string };

/**
 * What the canvas hands the inspector for a blog hub written to the CITABLE structure:
 * the plan's brief (the canvas owns it and saves it with the plan), and the two actions
 * that run on the server — research, and the fact check.
 */
export interface BlogHubControls {
  brief: BlogBrief;
  onBriefChange: (next: BlogBrief) => void;
  /** Research the brief: the questions buyers ask, pages to link to, sources to cite. */
  onResearch: () => void;
  /** Check the copy's claims against the brand's own material and the checked sources. */
  onCheckFacts: () => void;
  /** What is running now, if anything. */
  busy: null | "research" | "write" | "check" | "seen" | "outline";
  /** One line on how the last research, check or outline went ("Found 6 questions…"), or what went wrong. */
  note: string | null;
  /** Which action the note is about, so it is shown beside that action's button. */
  noteFor: "research" | "check" | "outline";
  /** The article's own URL (the plan's hub URL), when the operator has set one. */
  pageUrl: string | null;
  /** The programme's name — the publisher when the brief names none. */
  brandName: string;
  /** Absolute URL of the brand's primary logo, or null. */
  logoUrl: string | null;
  /**
   * Keep a source on the brief as one of the brand's cite sources, so every later
   * article can draw on it (it is added to the programme's knowledge, read as one page).
   * Left out while cite sources are off — and then nothing offers to.
   */
  onKeepSource?: (url: string) => Promise<"kept" | "failed">;
  /** The brand map the article is written from (its switch on and a map saved); absent = none. */
  map?: ArticleMap | null;
  /** Set the article's address (the plan's hub URL; null clears it). Left out while the brand
   *  map's pages switch is off, and then the address cannot be changed here. */
  onSetAddress?: (url: string | null) => Promise<AddressSaved>;
  /** Look again for the brand's notes that fit the article (What we've seen). Left out while
   *  BRAND_NOTES_ENABLED or the editorial writer is off, and then the box isn't shown. */
  onFindSeen?: () => void;
  /** Answers to the article's questions for its team, each saved as it is typed
   *  (BRAND_NOTES_QUESTIONS_ENABLED). Left out while that is off, and then the questions share
   *  one box, saved with the plan. */
  answers?: SeenAnswers;
  /** Notes rest after use, and every article asks its team new questions
   *  (BRAND_NOTES_REST_ENABLED, with answers). Left out while that is off. */
  seenRest?: boolean;
  /** The article's outline (CREATE_BLOG_OUTLINE_ENABLED, and the brand's plan has it): what it
   *  argues, section by section, with what backs each. Left out while that is off, or while the
   *  article fills a template, and then the box isn't shown. */
  outline?: OutlineControls;
  /** Articles are written in the editorial shape (CREATE_BLOG_EDITORIAL_ENABLED): the author's role and bio can be set. */
  editorial?: boolean;
  /**
   * What competitors' articles on its question cover (COMPETITOR_COVERAGE_ENABLED, and the brand has
   * competitor articles), with which of their points the copy covers as last written. Left out while
   * that is off, and then the section isn't shown. `bar`: the bar their articles set shows above it
   * (CREATE_BLOG_BAR_ENABLED); left out while that is off.
   */
  theirCoverage?: { checked: BlogTheirPoints | null; bar?: boolean };
  /**
   * What the press says on its question (PUBLISHER_SOURCES_ENABLED, and the brand has publisher
   * articles), with which of the press's points the copy covers as last written. Left out while that
   * is off, and then the section isn't shown.
   */
  press?: { checked: BlogTheirPoints | null };
  /** Check, mark or clear that the article is live at its address. Present with onSetAddress. */
  onLive?: (nodeId: string, action: LiveAction, day?: string) => Promise<LiveResult>;
  /** True dates (BLOG_DATES_ENABLED): the brand's time zone for the date line, the copy and the markup. */
  datesTimeZone?: string;
  /** Article freshness (BLOG_FRESHNESS_ENABLED): "Checked, nothing to change" on a live article. */
  onChecked?: (nodeId: string) => Promise<{ ok: boolean; error?: string }>;
  /** Opened from Review, Next up or a Search Console row (?freshness=1): bring the Freshness card into view. */
  focusFreshness?: boolean;
  /** Keep up with them is on for the brand (REFRESH_THEIR_POINTS_ENABLED and both grants): the Freshness card shows its reason. */
  theirPointsReason?: boolean;
  /** Newer sources are on for the brand (PUBLISHER_REFRESH_ENABLED and both grants): the Freshness card shows their reason. */
  newerSourceReason?: boolean;
  /** Article refresh (BLOG_REFRESH_ENABLED): the article's earlier versions, with Restore. */
  versions?: VersionsControls;
  /** The article's AI draft and how a person changed it (CONTENT_AI_ORIGINALS_ENABLED). */
  aiDraft?: { read: (nodeId: string) => Promise<AiOriginalView | null | undefined> };
  /** Article refresh (BLOG_REFRESH_ENABLED): a live article's review, its proposals and Apply. */
  refresh?: RefreshControls;
  /** Found live (BLOG_LIVE_WATCH_ENABLED): YouGrow checks the address on its own, or finds the article on the sitemap. */
  liveWatch?: boolean;
  /** The hero image (BLOG_HERO_ENABLED); absent = no hero card. */
  hero?: BlogHeroControls;
  /** The article's versions in other languages (PAGE_LANGUAGES_ENABLED); absent = no Languages card or tabs. */
  languages?: { handle: ArticleLanguagesHandle; canAct: boolean };
}

/** The outline box's actions. */
export interface OutlineControls {
  /** The plan's proof, which a section can stand on. */
  proofAssets: readonly string[];
  /** The brand's own approved figures, which a section can stand on too (BRAND_FIGURES_ENABLED). */
  figures?: readonly FigureEvidence[];
  /** What happened to the skills it was planned with (BRAND_SKILLS_WRITERS_ENABLED). */
  skills?: OutlineSkillNews;
  /** The autopilot or a refresh review is working on the article: the outline is only shown. */
  held?: boolean;
  /** Make it from the brief as it is on screen, over the one there. */
  onMake: () => void;
  /** Keep a person's change. Resolves to a line saying what went wrong, or null. */
  onSave: (edit: OutlineEdit) => Promise<string | null>;
  /** Write the article from it. */
  onWrite: () => void;
}

/** The hero card's actions. Each resolves to a line saying what went wrong, or null. */
export interface BlogHeroControls {
  /** Make (or make again) the hero, in this article's own style or format when asked. */
  make: (nodeId: string, opts?: HeroMakeOptions) => Promise<string | null>;
  upload: (nodeId: string, file: File) => Promise<string | null>;
  setAlt: (nodeId: string, alt: string) => Promise<string | null>;
  /** The article whose hero is being made now, if any. */
  busyId: string | null;
  /** A stored file's address (the workspace's private asset proxy). */
  assetUrl: (ref: string) => string;
}
