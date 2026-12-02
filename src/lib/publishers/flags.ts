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
