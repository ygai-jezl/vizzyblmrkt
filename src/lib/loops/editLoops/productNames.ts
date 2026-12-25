import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { knownNames, vocabularyOf } from "@/lib/whatsNew/vocabulary";

/**
 * Each product's own words, for the products these What's new drafts are for (Work tasks 55 and
 * 54): its name, onboarding steps and glossary, as its draft was made with them. A product gone
 * since gives none. A failed read throws, so the learner tries again rather than refusing a
 * learning that holds them. Server only.
 */
export async function productNames(ctx: TenantContext, pairs: ReadonlyArray<{ connectionId: string }>, db?: FirestoreLike): Promise<string[]> {
  const ids = [...new Set(pairs.map((p) => p.connectionId))];
  const repo = forTenant(ctx, db).productConnections;
  const names = await Promise.all(
    ids.map(async (id) => {
      const conn = await repo.getById(id);
      if (!conn) return [];
      // Only the product's own words: knownNames reads no Learn from repo map.
      return knownNames(vocabularyOf(conn, null));
    }),
  );
  return names.flat();
}
