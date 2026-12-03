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
 * Suggested publishers (Brand › Who we watch › Publishers › Suggested): once a week per brand, the
 * independent sites it could watch, from the pages AI answers cite for its monitored prompts,
 * Google's top 10 and AI Overview for its questions, and the sites it marked Not a competitor,
 * kept in `press_signals` (one record per brand). Off unless "true": listed "false" in
 * apphosting.yaml. Needs PUBLISHERS_ENABLED. Off: no section, no API, no work in the publishers
 * job and nothing for Vizzy, and nothing is read or written.
 */
export function isPublisherSuggestEnabled(): boolean {
  return isPublishersEnabled() && process.env.PUBLISHER_SUGGEST_ENABLED === "true";
}
