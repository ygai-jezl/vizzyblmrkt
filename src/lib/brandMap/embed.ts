import { close, meaningWords, wordingCloseness } from "@/lib/content/blog/coverage";
import { situationSearchSource, subjectSearchSource } from "@/lib/search/family";
import { embedForFamily, indexFamily, nearestFamily, removeFamily, type FamilyDeps } from "@/lib/search/familyIndex";
import { isSearchFamilyIndexEnabled } from "@/lib/search/flags";
import { isSearchStatus, type NearestHit, type SearchSource, type SearchStatus } from "@/lib/search/types";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandMapSituation } from "@/lib/types/brandMapRecords";
import { parseSubject, subjectIndex, subjectQuestions } from "./records";

/**
 * Meaning for the map at any size (BRAND_MAP_SCALE_ENABLED): each subject and buying situation is
 * kept in brand search as it is written (a subject by its name, description and first questions,
 * src/lib/search/family.ts), so the part of the map close to an article, a situation or a PDF's
 * question can be found among thousands. Best effort: a subject brand search doesn't hold is still
 * on the map, and when meaning can't be had the nearest subjects are found by shared words instead.
 *
 * Brand search only (ADR-0025, ADR-0040). Writes are awaited, so a duplicate check right after sees
 * a new proposal. Each reader keeps its task type: nearestSubjects and nearestSituations ask as a
 * query; nearestSubjectsMany and the "looks like" check compare documents with documents.
 *
 * Without the family in brand search (SEARCH_FAMILY_INDEX_ENABLED off, as on any copy without the
 * search add-on), nothing is embedded and the duplicate checks work by shared words (decision 43):
 * a proposal looks like a decided subject whose name is close in wording to its own, and the nearest
 * subjects are those sharing the most of their name's words. Buying situations, which are found by
 * meaning only, then find none.
 */

export interface EmbedDeps extends FamilyDeps {
  db?: FirestoreLike;
  nowMs?: number;
}

/** A subject or situation near some text, most similar first. */
export interface BrandMapNeighbour {
  ref: string;
  status: string;
  /** How close, 0 to 1: brand search's score, or with `byWords` the share of the name's words the text has. */
  sim: number;
  /** Set when the match is by shared words (a share of the name's words), not by meaning. */
  byWords?: true;
}

/**
 * A proposal at least this close in meaning to a subject on the map is shown as "looks like" it.
 * Measured with scripts/measure-question-dupes.ts on gemini-embedding-001 on 2026-11-27
 * (ADR-0025): the same subject reworded scored 0.928 to 0.972, a different subject 0.750 to 0.885.
 * By shared words (decision 43) a proposal looks like a subject whose name is close in wording
 * instead (`close` in src/lib/content/blog/coverage.ts: two meaning words each, most of them shared).
 */
export const LOOKS_LIKE = 0.91;

/** A family hit as the brand map's readers return it. */
const neighbour = (h: NearestHit): BrandMapNeighbour => ({ ref: h.ref, status: h.status, sim: h.score });
const searchStatuses = (statuses: string[]): SearchStatus[] => statuses.filter(isSearchStatus);

/**
 * Records written through to brand search (SEARCH_FAMILY_INDEX_ENABLED), and those no longer on the
 * map taken out: each written one's first vector, by id. Off: nothing, and no vectors.
 */
async function indexOrRemove(ctx: TenantContext, kind: "subject" | "situation", ids: string[], sources: Array<SearchSource | null>, deps: EmbedDeps): Promise<Map<string, number[] | null>> {
  if (!isSearchFamilyIndexEnabled()) return new Map();
  const present = sources.filter((src): src is SearchSource => src !== null);
  const results = await indexFamily(ctx, present, deps);
  const gone = ids.filter((_, i) => !sources[i]);
  if (gone.length) await removeFamily(ctx, kind, gone, deps);
  return new Map(present.map((src, i) => [src.ref, results[i]?.vector ?? null]));
}

/**
 * The decided subject a proposal's name is closest to in wording, when it is close (decision 43's
 * fallback for "looks like"). Never the proposal itself.
 */
export function looksLikeByWords(proposal: { id: string; name: string }, names: Array<{ id: string; name: string; status: string }>): string | null {
  let best: { id: string; share: number } | null = null;
  for (const n of names) {
    if (n.id === proposal.id || n.status !== "decided" || !close(proposal.name, n.name)) continue;
    const share = wordingCloseness(proposal.name, n.name);
    if (!best || share > best.share || (share === best.share && n.id < best.id)) best = { id: n.id, share };
  }
  return best?.id ?? null;
}

/**
 * Write these subjects to brand search (by name, description and first questions), and mark a
 * proposal that looks like one on the map. Without the family in brand search, the mark comes from
 * shared words (decision 43). Returns how many brand search holds now.
 */
export async function embedSubjects(ctx: TenantContext, ids: string[], deps: EmbedDeps = {}): Promise<number> {
  const unique = [...new Set(ids)];
  if (!unique.length) return 0;
  const store = brandMapRecords(ctx, deps.db);
  const raws = await store.getMany("sub", unique);
  const subjects = raws.flatMap((r) => {
    const s = parseSubject(r);
    return s ? [{ s, raw: r }] : [];
  });
  const onIndex = isSearchFamilyIndexEnabled();
  const questions = onIndex ? await Promise.all(subjects.map(async ({ s }) => (await subjectQuestions(ctx, s.id, deps)).filter((q) => q.status !== "dismissed"))) : [];

  // Brand search: the text the sweep makes too. A subject no longer on the map leaves it.
  const fresh = await indexOrRemove(ctx, "subject", subjects.map(({ s }) => s.id), subjects.map(({ raw }, i) => subjectSearchSource(raw, questions[i] ?? [])), deps);
  // Shared words: every name read once, only when a proposal needs checking.
  const names = !onIndex && subjects.some(({ s }) => s.status === "proposed") ? await subjectIndex(ctx, deps).catch(() => null) : null;

  let done = 0;
  for (const { s } of subjects) {
    const indexVector = fresh.get(s.id) ?? null;
    if (indexVector) done += 1;
    if (s.status !== "proposed") continue;
    // A proposal close to a subject already on the map says so; a person decides.
    let like: string | null;
    if (onIndex) {
      if (!indexVector) continue;
      const near = await nearestFamily(ctx, ["subject"], indexVector, { statuses: ["decided"], limit: 2, minScore: LOOKS_LIKE }, deps).catch(() => null);
      // Couldn't look: the mark stays as it is.
      if (!near) continue;
      like = near.find((n) => n.ref !== s.id)?.ref ?? null;
    } else {
      if (!names) continue;
      like = looksLikeByWords(s, names);
    }
    if (like !== (s.looksLike ?? null)) await store.claim("sub", s.id, () => ({ looksLike: like }));
  }
  return done;
}

/** Write these buying situations to brand search. A dismissed one leaves it. Returns how many it holds now. */
export async function embedSituations(ctx: TenantContext, situations: BrandMapSituation[], deps: EmbedDeps = {}): Promise<number> {
  if (!situations.length) return 0;
  const fresh = await indexOrRemove(ctx, "situation", situations.map((s) => s.id), situations.map((s) => situationSearchSource({ ...s, ref: s.id })), deps);
  return situations.filter((s) => fresh.get(s.id)).length;
}

/** A buying situation's words, who, what they write and what they want, as text to find subjects near it. */
export const situationText = (s: Pick<BrandMapSituation, "text" | "who" | "wText" | "want">) => [s.text, s.who, s.wText, s.want].filter(Boolean).join("\n");

/**
 * Names by the share of their meaningful words the text has, most first. With `fill`, the
 * rest of the names follow them up to the limit: placing a question needs to see the map,
 * and on a small one few names share a word with it.
 */
function byWords(names: Array<{ id: string; status: string; name: string }>, text: string, limit: number, fill: boolean): BrandMapNeighbour[] {
  const words = new Set(meaningWords(text));
  const scored = names.map((n) => {
    const own = meaningWords(n.name);
    return { ref: n.id, status: n.status, sim: own.length ? own.filter((w) => words.has(w)).length / own.length : 0, byWords: true as const };
  });
  const near = scored.filter((n) => n.sim > 0).sort((a, b) => b.sim - a.sim || a.ref.localeCompare(b.ref)).slice(0, limit);
  if (!fill || near.length >= limit) return near;
  const taken = new Set(near.map((n) => n.ref));
  return [...near, ...scored.filter((n) => !taken.has(n.ref)).sort((a, b) => a.ref.localeCompare(b.ref))].slice(0, limit);
}

/** By shared meaningful words, when meaning can't be had: every name is read once. */
async function nearestByWords(ctx: TenantContext, text: string, limit: number, statuses: string[], fill: boolean, deps: EmbedDeps): Promise<BrandMapNeighbour[]> {
  if (!meaningWords(text).length && !fill) return [];
  const names = await subjectIndex(ctx, deps);
  return byWords(names.filter((n) => statuses.includes(n.status)), text, limit, fill);
}

/**
 * The subjects nearest a piece of text, most similar first: by meaning in brand search, else by
 * shared words (with `fill`, the rest of the map after them, up to the limit).
 */
export async function nearestSubjects(
  ctx: TenantContext,
  text: string,
  opts: { limit: number; statuses?: string[]; fill?: boolean },
  deps: EmbedDeps = {},
): Promise<BrandMapNeighbour[]> {
  const statuses = opts.statuses ?? ["decided"];
  if (isSearchFamilyIndexEnabled()) {
    // An error, or nothing near, falls back to shared words.
    const [vector] = await embedForFamily(ctx, [text], { query: true }, deps);
    if (vector) {
      const found = await nearestFamily(ctx, ["subject"], vector, { statuses: searchStatuses(statuses), limit: opts.limit }, deps).catch(() => null);
      if (found?.length) return found.map(neighbour);
    }
  }
  return nearestByWords(ctx, text, opts.limit, statuses, Boolean(opts.fill), deps);
}

/**
 * The subjects nearest each of many short texts (a PDF's questions, a batch at a time): one
 * embedding call for them all, then one lookup each; when meaning can't be had, by shared
 * words, every name read once.
 */
export async function nearestSubjectsMany(
  ctx: TenantContext,
  texts: string[],
  opts: { limit: number; statuses?: string[]; fill?: boolean },
  deps: EmbedDeps = {},
): Promise<BrandMapNeighbour[][]> {
  if (!texts.length) return [];
  const statuses = opts.statuses ?? ["decided"];
  if (isSearchFamilyIndexEnabled()) {
    // Documents compared with documents, as the indexer embeds subjects.
    const vectors = await embedForFamily(ctx, texts, { title: () => "Question" }, deps);
    if (vectors.some(Boolean)) {
      return Promise.all(
        vectors.map((vector) =>
          vector
            ? nearestFamily(ctx, ["subject"], vector, { statuses: searchStatuses(statuses), limit: opts.limit }, deps).then((hits) => hits.map(neighbour)).catch(() => [])
            : Promise.resolve([]),
        ),
      );
    }
  }
  const names = (await subjectIndex(ctx, deps).catch(() => [])).filter((n) => statuses.includes(n.status));
  return texts.map((text) => byWords(names, text, opts.limit, Boolean(opts.fill)));
}

/**
 * The buying situations nearest a piece of text (by meaning only: a brand has far fewer). None
 * without the family in brand search, or when it can't answer.
 */
export async function nearestSituations(
  ctx: TenantContext,
  text: string,
  opts: { limit: number; statuses?: string[] },
  deps: EmbedDeps = {},
): Promise<BrandMapNeighbour[]> {
  if (!isSearchFamilyIndexEnabled()) return [];
  const statuses = opts.statuses ?? ["decided"];
  const [vector] = await embedForFamily(ctx, [text], { query: true }, deps);
  if (!vector) return [];
  return nearestFamily(ctx, ["situation"], vector, { statuses: searchStatuses(statuses), limit: opts.limit }, deps).then((hits) => hits.map(neighbour)).catch(() => []);
}
