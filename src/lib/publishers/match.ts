import { embedForSearch, type EmbeddingTaskType } from "@/lib/agents/embeddings";
import { isBrandMapScaleEnabled } from "@/lib/brandMap/flags";
import { subjectIndex } from "@/lib/brandMap/records";
import { decidedBrandMap } from "@/lib/brandMap/store";
import { closeness, inTime } from "@/lib/competitors/points";
import { embeddingBatch } from "@/lib/plans/meter";
import { isSearchFamilyIndexEnabled } from "@/lib/search/flags";
import { storedSourceKey } from "@/lib/search/indexer";
import type { SearchStore } from "@/lib/search/types";
import { searchStoreFor } from "@/lib/tenant/searchIndex";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import { PUBLISHER_LIMITS as LIMITS } from "@/lib/types/publisher";

/**
 * Which of the brand map's subjects each new post is about, by meaning, with no model call.
 *
 * The cheapest way that holds at any map size: the subjects' vectors are had once per check (or
 * once per brand in a scheduled run, `cache`) and every title is compared with them in memory,
 * never one vector query per title. All of a check's titles are embedded in one batch on the meter
 * (`publisher_titles`), with any subject vectors that have to be made in the same batch.
 *
 * - A title is embedded as a question (TITLE_TASK, RETRIEVAL_QUERY), as brand search asks for the
 *   subjects nearest a search or an article (nearestSubjects).
 * - A subject is a document (SUBJECT_TASK, RETRIEVAL_DOCUMENT) titled with its name, its text its
 *   name and first questions: the brand map family's own form (src/lib/search/family.ts
 *   subjectSearchSource), so a moved map's stored vectors and the ones made here compare alike.
 * - On a moved map (BRAND_MAP_SCALE_ENABLED) the subjects' stored brand search vectors are read
 *   (SEARCH_FAMILY_INDEX_ENABLED), so a big map costs reads, not embeddings; a subject without one
 *   is embedded by its name. A small map's subjects (8 at most) are embedded each time.
 *
 * Up to SUBJECTS_PER_POST subjects per title, at TITLE_MATCH or closer, nearest first. When meaning
 * can't be had, or comes too late, a post keeps no subjects rather than a guess.
 */

/**
 * A title is about a subject at this closeness or more. PROVISIONAL, not measured yet: it starts
 * where a search's words sit against a subject on brand search (NEAR_SUBJECT's 0.7 in
 * src/lib/connectors/signals/detect.ts, where a search about the subject scored 0.870 to 0.916 and
 * one about something else 0.599 to 0.662), since a post title is a short line like a search.
 * Measure it with scripts/measure-title-match.ts before relying on the counts, and again once dev
 * has real publisher titles.
 */
export const TITLE_MATCH = 0.7;

/** How a title is embedded: as a question, with no title of its own. */
export const TITLE_TASK: EmbeddingTaskType = "RETRIEVAL_QUERY";
/** How a subject is embedded: as a document titled with its name. */
export const SUBJECT_TASK: EmbeddingTaskType = "RETRIEVAL_DOCUMENT";
/** A subject's first questions in its text, as the brand map family keeps it. */
const SUBJECT_QUESTIONS = 10;
/** Subjects compared on a moved map at most. */
export const MAX_SUBJECTS = 300;
/** Subjects embedded in one check at most, when their stored vectors can't be read. */
const MAX_EMBEDDED_SUBJECTS = 60;
/** Stored vectors read at once. */
const READ_AT_ONCE = 20;

/** A subject on the brand map, as matching reads it. */
export interface MapSubject {
  id: string;
  name: string;
  questions: string[];
}

/** The text a subject is embedded with: its name, then its first questions. Pure. */
export function subjectDocument(s: Pick<MapSubject, "name" | "questions">): { content: string; title: string } {
  const content = [s.name, ...s.questions.slice(0, SUBJECT_QUESTIONS)].filter((x) => x.trim()).join("\n\n");
  return { content, title: s.name };
}

/** Vectors for titles (as questions) and subjects (as documents), in order; a slot is null when that text failed. No meter: callers open the batch. */
export async function embedTitlesAndSubjects(
  region: Region,
  titles: readonly string[],
  subjects: ReadonlyArray<Pick<MapSubject, "name" | "questions">>,
  embed: typeof embedForSearch = embedForSearch,
): Promise<{ titles: Array<number[] | null>; subjects: Array<number[] | null> }> {
  const [t, s] = await Promise.all([
    titles.length ? embed(titles.map((content) => ({ content: content.slice(0, LIMITS.TITLE) })), region, TITLE_TASK) : Promise.resolve([]),
    subjects.length ? embed(subjects.map(subjectDocument), region, SUBJECT_TASK) : Promise.resolve([]),
  ]);
  return { titles: Array.isArray(t) ? t : titles.map(() => null), subjects: Array.isArray(s) ? s : subjects.map(() => null) };
}

/** The subjects a title's vector is about: up to `max` at `cut` or closer, nearest first. Pure. */
export function subjectsFor(vector: readonly number[] | null, subjects: ReadonlyArray<{ id: string; vector: readonly number[] }>, cut = TITLE_MATCH, max: number = LIMITS.SUBJECTS_PER_POST): string[] {
  if (!vector) return [];
  return subjects
    .map((s) => ({ id: s.id, score: closeness(vector, s.vector) }))
    .filter((s) => s.score >= cut)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, max)
    .map((s) => s.id);
}

export interface MatchDeps {
  db?: FirestoreLike;
  /** Test seams: brand search's embedder, the brand's search store, the map. */
  embed?: typeof embedForSearch;
  search?: SearchStore;
  /** The brand's subjects (tests); otherwise read from its brand map. */
  loadSubjects?: (ctx: TenantContext) => Promise<SubjectSet>;
  /** Subject vectors already had in this run, by brand. */
  cache?: Map<string, SubjectVectors>;
}

/** The brand's subjects to match against, with the stored vectors read for them so far. */
export interface SubjectSet {
  subjects: MapSubject[];
  /** Vectors read from brand search, by subject id (a moved map). */
  stored: Map<string, number[]>;
}

/** Subject vectors ready to compare with. */
export type SubjectVectors = Array<{ id: string; vector: number[] }>;

/**
 * The decided subjects on the brand's map. A small map gives each subject's questions; a moved map
 * (BRAND_MAP_SCALE_ENABLED) gives names, with their stored brand search vectors read when the
 * family index is on. No map, or one nobody has saved: no subjects, so nothing is matched.
 */
export async function brandSubjects(ctx: TenantContext, deps: MatchDeps = {}): Promise<SubjectSet> {
  if (deps.loadSubjects) return deps.loadSubjects(ctx);
  const map = await decidedBrandMap(ctx, deps.db).catch(() => null);
  if (!map) return { subjects: [], stored: new Map() };
  if (!(isBrandMapScaleEnabled() && map.moved)) {
    return { subjects: map.subjects.map((s) => ({ id: s.id, name: s.name, questions: s.questions.map((q) => q.text) })), stored: new Map() };
  }
  const index = await subjectIndex(ctx, { db: deps.db }).catch(() => []);
  const subjects = index
    .filter((s) => s.status === "decided")
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .slice(0, MAX_SUBJECTS)
    .map((s) => ({ id: s.id, name: s.name, questions: [] }));
  const stored = new Map<string, number[]>();
  if (isSearchFamilyIndexEnabled() && subjects.length) {
    const store = deps.search ?? searchStoreFor(ctx);
    for (let i = 0; i < subjects.length; i += READ_AT_ONCE) {
      const part = subjects.slice(i, i + READ_AT_ONCE);
      const vectors = await Promise.all(part.map((s) => store.vectorOf(storedSourceKey("subject", s.id)).catch(() => null)));
      part.forEach((s, j) => {
        const v = vectors[j];
        if (v) stored.set(s.id, v);
      });
    }
  }
  return { subjects, stored };
}

/**
 * Each title's subjects, in order: one embedding batch on the meter for the titles and any
 * subject vectors still to make, then compared in memory. Within `ms`, else (or when meaning
 * can't be had) every title keeps no subjects. The brand's subject vectors are kept in
 * `deps.cache` for the rest of a run.
 */
export async function matchTitles(ctx: TenantContext, titles: readonly string[], ms: number, deps: MatchDeps = {}): Promise<string[][]> {
  const none = () => titles.map(() => [] as string[]);
  if (!titles.length) return [];
  const cached = deps.cache?.get(ctx.tenantId);
  const set = cached ? null : await brandSubjects(ctx, deps).catch((): SubjectSet => ({ subjects: [], stored: new Map() }));
  if (set && !set.subjects.length) {
    deps.cache?.set(ctx.tenantId, []);
    return none();
  }
  if (cached && !cached.length) return none();
  const toMake = set ? set.subjects.filter((s) => !set.stored.has(s.id)).slice(0, MAX_EMBEDDED_SUBJECTS) : [];
  const run = () =>
    embeddingBatch(ctx, "publisher_titles", () => embedTitlesAndSubjects(ctx.region, titles, toMake, deps.embed), { db: deps.db });
  const made = await inTime(run, ms);
  if (!made) return none();
  let vectors: SubjectVectors;
  if (cached) vectors = cached;
  else {
    vectors = set!.subjects.flatMap((s) => {
      const stored = set!.stored.get(s.id);
      if (stored) return [{ id: s.id, vector: stored }];
      const i = toMake.indexOf(s);
      const v = i >= 0 ? made.subjects[i] : null;
      return v ? [{ id: s.id, vector: v }] : [];
    });
    // Kept for the run only once every subject had its vector, so a failed one is tried again.
    if (vectors.length === set!.subjects.length || toMake.length === MAX_EMBEDDED_SUBJECTS) deps.cache?.set(ctx.tenantId, vectors);
  }
  return titles.map((_, i) => subjectsFor(made.titles[i] ?? null, vectors));
}

/** The names of the brand map's subjects, by id, for the screens (no vectors read). */
export async function subjectNames(ctx: TenantContext, deps: Pick<MatchDeps, "db"> = {}): Promise<Map<string, string>> {
  const map = await decidedBrandMap(ctx, deps.db).catch(() => null);
  if (!map) return new Map();
  if (!(isBrandMapScaleEnabled() && map.moved)) return new Map(map.subjects.map((s) => [s.id, s.name]));
  const index = await subjectIndex(ctx, { db: deps.db }).catch(() => []);
  return new Map(index.map((s) => [s.id, s.name]));
}
