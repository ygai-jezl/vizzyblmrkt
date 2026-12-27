import { isCompetitorCoverageEnabled } from "@/lib/competitors/flags";
/**
 * Flags for the CITABLE blog hub: a blog hub is researched (the questions buyers ask,
 * pages it may link to, sources it may cite), written to a structure answer engines can
 * retrieve and quote, checked against that structure, and handed over with suggested
 * schema markup. Off = a blog hub is written exactly as before. Pure + client-safe.
 */

/**
 * Server flag: a number in competitors' words an article was shown (their questions, angles,
 * titles, cited numbers) never counts as checked when only a question, a suggested Spark or other
 * text a model or a competitor wrote states it; the brand's own material, a checked source or what
 * a person typed still does. Off: the figure check reads one reference, exactly as before.
 */
export function isTheirFiguresEnabled(): boolean {
  return process.env.CONTENT_THEIR_FIGURES_ENABLED === "true";
}

/** Server flag — research and the CITABLE writer run only when this is on. */
export function isBlogCitableEnabled(): boolean {
  return process.env.CREATE_BLOG_CITABLE_ENABLED === "true";
}

/** Client mirror — the brief, checklist, export and article preview render only when this is on. */
export function isBlogCitableUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_BLOG_CITABLE_ENABLED === "true";
}

/**
 * Server flag — articles are written from the brand map (needs the brand map itself, and a
 * map a person has saved). Off, or no saved map: research, the writer, the fact check, the
 * checklist and the markup are exactly as before (pins.test.ts). Pages pass the map's
 * projection to the browser; there is no client mirror.
 */
export function isBlogBrandMapEnabled(): boolean {
  return process.env.CREATE_BLOG_BRAND_MAP_ENABLED === "true" && process.env.BRAND_MAP_ENABLED === "true";
}

/**
 * Server flag: a CITABLE blog hub is researched on its own question and written as an
 * editorial article (no answer boxes, Key facts or TL;DR; trade-offs, mistakes and a
 * closing that makes the point), checked against that shape, with a byline and an author
 * box. The article records the shape it was written in (`meta.style`), so its checklist
 * follows the article, not the switch. Off: everything is exactly as before (pins.test.ts).
 */
export function isBlogEditorialEnabled(): boolean {
  return isBlogCitableEnabled() && process.env.CREATE_BLOG_EDITORIAL_ENABLED === "true";
}

/**
 * Server flag: the bar. Research reads competitors' articles on an article's question for what they
 * argue, what evidence they use and how deep they go (in our words, no figures or names), keeps it in
 * the brief's theirCoverage, shows it on the brief and gives it to the writer. Needs what they cover
 * (COMPETITOR_COVERAGE_ENABLED, competitors' flags, which read the env alone). Off: research, the
 * brief and the writer's prompt are exactly as before.
 */
export function isBlogBarEnabled(): boolean {
  return process.env.CREATE_BLOG_BAR_ENABLED === "true" && isCompetitorCoverageEnabled();
}

/**
 * Outline, then write (Work task 72, piece 2): before a CITABLE article is written, one call plans
 * it (the question it argues and its answer, a format, a claim per section with what backs it, the
 * figures that would make it stronger), a person may change it in the brief, autopilot makes its own
 * in a step of its own, and the writer writes from it. It costs more, so each brand also needs the
 * article_outline grant (brandCanUse). Needs CREATE_BLOG_CITABLE_ENABLED. Off: the brief, autopilot
 * and the writer's prompt are exactly as before.
 */
export function isBlogOutlineEnabled(): boolean {
  return process.env.CREATE_BLOG_OUTLINE_ENABLED === "true" && isBlogCitableEnabled();
}

/**
 * Client flag: an approved article with an address gets "Summarize with AI" links for its
 * page, each opening an answer engine with a prompt built from the article. Nothing runs on
 * the server. Off: the export is exactly as before.
 */
export function isBlogAiSummaryUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_BLOG_AI_SUMMARY_LINKS_ENABLED === "true";
}

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * How much the writer and the fact checker may "think" before answering, in tokens.
 * Thinking is most of each call's time: uncapped, an article takes 55-90 seconds to
 * write; capped here, about 35, to the same structure (measured on the live model). The
 * checker gets more, because finding an unsupported claim is the careful part. Server
 * only; each can be set per environment (BLOG_WRITER_THINKING_BUDGET,
 * BLOG_CHECKER_THINKING_BUDGET).
 */
export function blogWriterThinkingBudget(): number {
  return envInt("BLOG_WRITER_THINKING_BUDGET", 2048);
}

export function blogCheckerThinkingBudget(): number {
  return envInt("BLOG_CHECKER_THINKING_BUDGET", 4096);
}

/** The outline decides the article's argument, so it thinks more than the writer
 *  (BLOG_OUTLINE_THINKING_BUDGET, server only). */
export function blogOutlineThinkingBudget(): number {
  return envInt("BLOG_OUTLINE_THINKING_BUDGET", 4096);
}

/** The research searches: the searching is the work, so little thinking is needed —
 *  about 22 seconds a search against 35-45 uncapped (BLOG_RESEARCH_THINKING_BUDGET). */
export function blogResearchThinkingBudget(): number {
  return envInt("BLOG_RESEARCH_THINKING_BUDGET", 1024);
}
