import { listCompetitors } from "@/lib/competitors/store";
import { siteOf } from "@/lib/knowledge/site";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";

/**
 * The names of the competitors a brand watches, so a publisher article that names one is said to
 * (PUBLISHER_ARTICLES_ENABLED), and their sites, so the press never leads to one of them
 * (PUBLISHER_SOURCES_ENABLED). The one place Publishers read the competitors' list: read only, names
 * and sites only, never written (eslint.config.mjs allows listCompetitors and nothing else of the
 * competitors' store). A list that can't be read gives no names: nothing is said rather than a guess.
 */
export async function watchedCompetitorNames(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<string[]> {
  const list = await listCompetitors(ctx, { db: deps.db }).catch(() => []);
  return [...new Set(list.map((c) => (typeof c.name === "string" ? c.name.trim() : "")).filter((n) => n.length >= 3))];
}

/** A competitor the brand watches, by its site (registrable domain) and name. */
export interface WatchedCompetitorSite {
  site: string;
  name: string;
}

/**
 * The sites of the competitors a brand watches, each with its name (PUBLISHER_SOURCES_ENABLED). Null
 * when the list can't be read, so a caller keeps nothing new rather than risk citing a competitor.
 */
export async function watchedCompetitorSites(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<WatchedCompetitorSite[] | null> {
  const list = await listCompetitors(ctx, { db: deps.db }).catch(() => null);
  if (!list) return null;
  return list.flatMap((c) => {
    // Its website first: one kept before its platform was in SUBDOMAIN_SITES has the whole platform as its site.
    const site = siteOf(typeof c.website === "string" && c.website ? c.website : typeof c.site === "string" ? c.site : "");
    const name = typeof c.name === "string" ? c.name.trim() : "";
    return site ? [{ site, name: name || site }] : [];
  });
}
