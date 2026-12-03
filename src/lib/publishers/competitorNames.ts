import { listCompetitors } from "@/lib/competitors/store";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";

/**
 * The names of the competitors a brand watches, so a publisher article that names one is said to
 * (PUBLISHER_ARTICLES_ENABLED). The one place Publishers read the competitors' list: read only,
 * names only, never written (eslint.config.mjs allows listCompetitors and nothing else of the
 * competitors' store). A list that can't be read gives no names: nothing is said rather than a guess.
 */
export async function watchedCompetitorNames(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<string[]> {
  const list = await listCompetitors(ctx, { db: deps.db }).catch(() => []);
  return [...new Set(list.map((c) => (typeof c.name === "string" ? c.name.trim() : "")).filter((n) => n.length >= 3))];
}

/** The names among `names` that are watched competitors, compared as written apart from case. Pure. */
export function competitorsAmong(names: readonly string[], competitors: readonly string[]): string[] {
  const watched = new Map(competitors.map((c) => [c.trim().toLowerCase(), c.trim()]));
  return [...new Set(names.flatMap((n) => (watched.has(n.trim().toLowerCase()) ? [watched.get(n.trim().toLowerCase())!] : [])))];
}
