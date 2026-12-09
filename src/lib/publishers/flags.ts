import { isBlogRefreshEnabled } from "@/lib/brandMap/flags";
import { isCompetitorsEnabled } from "@/lib/competitors/flags";

/**
 * Publishers (Brand › Who we watch › Publishers): the big independent sites writing about a
 * brand's field, watched apart from its competitors. We find each one's feed, read it every day,
 * match each new post's title to the brand map's subjects by meaning and count them per day.
 * Off unless "true": listed "false" in apphosting.yaml and turned on per deployment. Needs
 * COMPETITORS_ENABLED, whose fetching and reading helpers it shares. Off: the tab, the card's new
 * name, the APIs, the daily job and Vizzy's tool are all gone, and nothing is fetched or written.
 */
export function isPublishersEnabled(): boolean {
  return isCompetitorsEnabled() && process.env.PUBLISHERS_ENABLED === "true";
}

/**
 * Publisher reads: the posts a publisher wrote on the brand's subjects (those Publishers matched)
 * are read in full, within each plan's monthly publisher reads, and what they say is kept apart
 * from competitors: the question each answers, its main points in our words, its figures and who
 * it names. Off unless "true": listed "false" in apphosting.yaml. Needs PUBLISHERS_ENABLED. Off: no
 * article is read, no row or line about them shows anywhere, and Vizzy's tool reads as before.
 */
export function isPublisherArticlesEnabled(): boolean {
  return isPublishersEnabled() && process.env.PUBLISHER_ARTICLES_ENABLED === "true";
}

/**
 * The press in the article: research finds the publisher articles that answer a brief's question
 * (brand search's `publisher` kind, named), groups their points, and keeps as sources only the
 * originals: a publication's own research, or the page it names, read and holding the figure. Never
 * a competitor or a platform. The writer covers the points and may cite those sources; the figure
 * check accepts them. Off unless "true": listed "false" in apphosting.yaml. Needs
 * PUBLISHER_ARTICLES_ENABLED (and with it PUBLISHERS_ENABLED); per brand, the publisher_articles
 * feature. Off: research, the brief's sources, the writer's prompts, the panel and Vizzy's
 * get_brand_context are exactly as before, and nothing is fetched.
 */
export function isPublisherSourcesEnabled(): boolean {
  return isPublisherArticlesEnabled() && process.env.PUBLISHER_SOURCES_ENABLED === "true";
}

/**
 * Suggested publishers (Brand › Who we watch › Publishers › Suggested): once a week per brand (sooner
 * when its sources change, daily while none are found), the independent sites it could watch, from
 * the pages AI answers cite for its monitored prompts, Google's top 10 and AI Overview for its
 * questions, and the sites it marked Not a competitor, kept in `press_signals` (one record per brand). Off unless "true": listed "false" in
 * apphosting.yaml. Needs PUBLISHERS_ENABLED. Off: no section, no API, no work in the publishers
 * job and nothing for Vizzy, and nothing is read or written.
 */
export function isPublisherSuggestEnabled(): boolean {
  return isPublishersEnabled() && process.env.PUBLISHER_SUGGEST_ENABLED === "true";
}

/**
 * Newer sources: in the freshness watch's daily look at a brand, the publisher articles read since
 * its last look that answer a live article's question lead, through the same checks the press in the
 * article uses (the original, read and holding the figure, never a competitor or a platform), to a
 * source with a later year than any the article cites. That makes the article due, and its refresh
 * review may propose the newer figure, cited to the original. Off unless "true": listed "false" in
 * apphosting.yaml. Needs PUBLISHER_SOURCES_ENABLED and BLOG_REFRESH_ENABLED; per brand, the
 * article_refresh and publisher_articles features. Off: the look, every article's freshness, the due
 * list, the review and its prompt, and Vizzy's tools are exactly as before, and nothing is fetched.
 */
export function isPublisherRefreshEnabled(): boolean {
  return isPublisherSourcesEnabled() && isBlogRefreshEnabled() && process.env.PUBLISHER_REFRESH_ENABLED === "true";
}
