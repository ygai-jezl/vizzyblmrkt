import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { readBrandMap } from "@/lib/brandMap/store";
import { isBrandMapEnabled } from "@/lib/brandMap/flags";
import { isMapSaved, type BrandMap } from "@/lib/types/brandMap";
import type { AiOriginalDoc } from "@/lib/types/aiOriginal";
import { isArticleLearningOn } from "@/lib/content/create/flags";
import { LEARN_MIN_WORDS, PAIRS_READ_MAX } from "@/lib/raise/said/introPairs";
import { ARTICLE_FACTS } from "./facts";
import { articleNames, articleNamesSomeone, changedPassages, shownArticle, type ArticleNames, type ArticlePassage } from "./articleText";
import type { EditEvidence, EditLoop, EditPair, PreparedPairs } from "./types";

/**
 * Articles as an edit loop (Work task 55): the blog articles YouGrow drafted (purpose blog_write)
 * that the team changed before approving them, read from the brand's AI originals
 * (`ai_originals`, CONTENT_AI_ORIGINALS_ENABLED), newest pair first on the (tenantId,
 * articlePairedAt desc) index, which only those articles carry. Only the passages that changed
 * reach the model, cleaned by ./articleText.ts. Server only.
 */

export interface ArticlePair extends EditPair {
  planId: string;
  workspaceId: string;
  /** The AI original and the approved copy of the newest approval. */
  original: string;
  final: string;
  wordsChanged: number;
}

/** A piece's newest approval, when it is an article YouGrow wrote under blog_write. */
function pairOf(doc: AiOriginalDoc | null): ArticlePair | null {
  const p = doc?.pairs?.[0];
  if (!doc || !p || doc.nodeType !== "hub" || doc.channel !== "blog" || p.original.stamp?.purpose !== "blog_write") return null;
  return { id: doc.id, at: p.final.at, planId: doc.planId, workspaceId: doc.workspaceId, original: p.original.body, final: p.final.body, wordsChanged: p.measures.wordsChanged };
}

/** The brand's articles with a pair, newest first, that a person changed. */
async function readChangedArticles(ctx: TenantContext, db?: FirestoreLike): Promise<ArticlePair[]> {
  const docs = await forTenant(ctx, db).aiOriginals.find({ where: [], orderBy: [["articlePairedAt", "desc"]], limit: PAIRS_READ_MAX });
  return docs.map(pairOf).filter((p): p is ArticlePair => p !== null && p.wordsChanged > 0);
}

/** Every name on the brand map: the brand, its products and other names with their spellings, its subjects, and the words it says instead of others. */
function brandTermsOf(map: BrandMap | null): string[] {
  if (!map) return [];
  return [
    map.identity.name,
    map.identity.category,
    ...map.identity.avoid.flatMap((a) => [a.term, a.useInstead]),
    ...map.names.flatMap((n) => [n.name, ...n.aliases]),
    ...map.subjects.map((s) => s.name),
  ].filter((t) => t && t.trim());
}

/**
 * The brand's saved map, as an article is written from it (decidedBrandMap), except that a failed
 * read throws: without the map the brand's own names would read as names, and a rule that holds
 * them would be refused and remembered, when the learner should only try again.
 */
async function brandMapOf(ctx: TenantContext, db?: FirestoreLike): Promise<BrandMap | null> {
  if (!isBrandMapEnabled()) return null;
  const read = await readBrandMap(ctx, db);
  return read.state === "ok" && isMapSaved(read.map) ? read.map : null;
}

/** Each pair's author, from its plan's brief (the byline); null for a pair whose plan is gone, which is left out. A failed read throws, so the learner tries again. */
async function authorsOf(ctx: TenantContext, pairs: readonly ArticlePair[], db?: FirestoreLike): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  await Promise.all(
    pairs.map(async (p) => {
      const plan = await getContentPlan(ctx, p.workspaceId, p.planId, db);
      out.set(p.id, plan ? (plan.blog?.author ?? "") : null);
    }),
  );
  return out;
}

/** The names for these pairs and their changed passages: the brand map's terms stay, authors and other names go. */
async function namesFor(ctx: TenantContext, pairs: readonly ArticlePair[], db?: FirestoreLike): Promise<{ kept: ArticlePair[]; passages: Map<string, ArticlePassage[]>; names: ArticleNames }> {
  const [map, authors] = await Promise.all([brandMapOf(ctx, db), authorsOf(ctx, pairs, db)]);
  const kept = pairs.filter((p) => authors.get(p.id) !== null);
  const passages = new Map(kept.map((p) => [p.id, changedPassages(p.original, p.final)] as const));
  const names = articleNames(
    kept.flatMap((p) => [p.original, p.final]),
    brandTermsOf(map),
    kept.map((p) => authors.get(p.id) ?? "").filter(Boolean),
  );
  return { kept, passages, names };
}

async function prepare(ctx: TenantContext, pairs: readonly ArticlePair[], db?: FirestoreLike): Promise<PreparedPairs<ArticlePair>> {
  const { kept, passages, names } = await namesFor(ctx, pairs, db);
  const shown = kept.map((p) => shownArticle(passages.get(p.id) ?? [], names));
  return { kept, shown, namesSomeone: (text) => articleNamesSomeone(text, names) };
}

/** Each id must be this brand's article YouGrow wrote that a person changed before approving it, its plan still there; then no learning may name its authors or a name the articles hold. */
async function readEvidence(ctx: TenantContext, scope: string, ids: readonly string[], db?: FirestoreLike): Promise<EditEvidence | { code: string }> {
  if (scope !== "article") return { code: "evidence" };
  const repo = forTenant(ctx, db).aiOriginals;
  // getById checks each row is this brand's: another brand's id reads as missing. A failed read
  // throws, so the writer counts an error the learner tries again, never a refusal it remembers.
  const pairs = (await Promise.all(ids.map((id) => repo.getById(id)))).map(pairOf);
  if (pairs.some((p) => !p || p.wordsChanged <= 0)) return { code: "evidence" };
  const evidence = pairs as ArticlePair[];
  const { kept, names } = await namesFor(ctx, evidence, db);
  // Without its plan an article's author is unknown, so no learning can be checked against it.
  if (kept.length !== evidence.length) return { code: "evidence" };
  const newestAt = evidence.reduce<string | null>((n, e) => (!n || e.at > n ? e.at : n), null);
  return { changed: evidence.length, newestAt, namesSomeone: (text) => articleNamesSomeone(text, names) };
}

export const ARTICLE_EDIT_LOOP: EditLoop<ArticlePair> = {
  ...ARTICLE_FACTS,
  isOn: isArticleLearningOn,
  readPairs: (ctx, scope, db) => (scope === "article" ? readChangedArticles(ctx, db) : Promise.resolve([])),
  changedEnough: (p) => p.wordsChanged >= LEARN_MIN_WORDS && changedPassages(p.original, p.final).length > 0,
  prepare,
  readEvidence,
  words: () =>
    "blog articles, shown only where the team changed them: each numbered passage of YouGrow's draft beside the same passage as the team approved it, with (nothing) on the side where a passage was added or cut",
  async readAt(ctx, ids, db) {
    const repo = forTenant(ctx, db).aiOriginals;
    // getById checks each row is this brand's: another brand's id reads as missing.
    const docs = await Promise.all(ids.map((id) => repo.getById(id).catch(() => null)));
    return docs.flatMap((d) => (d?.pairs?.[0] ? [{ id: d.id, at: d.pairs[0].final.at }] : []));
  },
};
