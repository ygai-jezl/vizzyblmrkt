import { embedForSearch, type EmbeddingTaskType } from "@/lib/agents/embeddings";
import { isBrandMapScaleEnabled } from "@/lib/brandMap/flags";
import { subjectIndex } from "@/lib/brandMap/records";
import { decidedBrandMap } from "@/lib/brandMap/store";
import { closeness } from "@/lib/competitors/points";
import { embeddingBatch } from "@/lib/plans/meter";
import { isSearchFamilyIndexEnabled } from "@/lib/search/flags";
import { storedSourceKey } from "@/lib/search/indexer";
import type { SearchStore } from "@/lib/search/types";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import { searchStoreFor } from "@/lib/tenant/searchIndex";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import { PUBLISHER_LIMITS as LIMITS } from "@/lib/types/publisher";

/**
 * Which of the brand map's subjects each new post is about, by meaning, with no model call.
 *
 * The cheapest way that holds at any map size: the subjects' vectors are had once per check (or
 * once per brand in a scheduled run, `cache`) and every title is compared with them in memory,
 * never one vector query per title.
 *
 * Brand search's model embeds one text per request, a few at a time, so a check's texts are
 * embedded in waves of WAVE, inside one batch on the meter (`publisher_titles`, one write): the
 * subjects still without a vector first, then the titles, newest first. A wave is started only with
 * time left to finish it, and every wave that finished is kept, so a deadline loses only what wasn't
 * started: those titles stay pending (null) and a later check or spare scheduled time matches them.
 *
 * - A title is embedded as a question (TITLE_TASK, RETRIEVAL_QUERY), as brand search asks for the
 *   subjects nearest a search or an article (nearestSubjects).
 * - A subject is a document (SUBJECT_TASK, RETRIEVAL_DOCUMENT) titled with its name, its text its
 *   name and first questions: the brand map family's own form (src/lib/search/family.ts
 *   subjectSearchSource), so a moved map's stored vectors and the ones made here compare alike.
 * - On a moved map (BRAND_MAP_SCALE_ENABLED) its decided subjects, newest first (MAX_SUBJECTS at
 *   most), use their stored brand search vectors (SEARCH_FAMILY_INDEX_ENABLED); one without is
 *   embedded by its name, as many a check as half its time allows, the rest on later checks. Titles
 *   are matched against the subjects that have vectors, and stay pending only while none has.
 *
 * Up to SUBJECTS_PER_POST subjects per title, at TITLE_MATCH or closer, nearest first. No map, no
 * subject with a vector, or no time: the post stays pending (null), never matched by a guess.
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
/** Stored vectors read at once. */
const READ_AT_ONCE = 20;
/** Texts embedded in one wave: brand search's model takes one text per request, this many at once. */
export const WAVE = 4;
/** Time a wave needs before it is started; one that runs past the deadline is given up on. */
export const WAVE_MS = 2_500;
/** No matching is started with less than this left. */
export const MATCH_FLOOR_MS = 3_000;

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

/** Vectors for titles (as questions) and subjects (as documents), in order; a slot is null when that text failed. No meter and no deadline: the measuring script's helper. */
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

/** The brand's subjects as matching holds them in a run: those with vectors, and those still to embed. */
export interface SubjectVectors {
  vectors: Array<{ id: string; vector: number[] }>;
  missing: MapSubject[];
}

export interface MatchDeps {
  db?: FirestoreLike;
  /** Test seams: brand search's embedder, the brand's search store, the subjects, the clock. */
  embed?: typeof embedForSearch;
  search?: SearchStore;
  loadSubjects?: (ctx: TenantContext) => Promise<SubjectSet>;
  clock?: () => number;
  /** Subject vectors had in this run, by brand. */
  cache?: Map<string, SubjectVectors>;
}

/** The brand's subjects to match against, with the stored vectors read for them. */
export interface SubjectSet {
  subjects: MapSubject[];
  /** Vectors read from brand search, by subject id (a moved map). */
  stored: Map<string, number[]>;
}

/** A moved map's decided subjects, newest first, MAX_SUBJECTS at most (names only). */
async function movedSubjects(ctx: TenantContext, deps: MatchDeps): Promise<MapSubject[]> {
  const rows = await brandMapRecords(ctx, deps.db).pageAll("sub", { fields: ["name", "status", "mergedInto", "createdAt"] });
  return rows
    .map((r) => r as unknown as Record<string, unknown> & { id: string })
    .filter((r) => typeof r.name === "string" && r.status === "decided" && !r.mergedInto)
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")) || a.id.localeCompare(b.id))
    .slice(0, MAX_SUBJECTS)
    .map((r) => ({ id: r.id, name: r.name as string, questions: [] }));
}

/**
 * The decided subjects on the brand's map. A small map gives each subject's questions; a moved map
 * (BRAND_MAP_SCALE_ENABLED) gives names, newest first, with their stored brand search vectors read
 * when the family index is on. No map, or one nobody has saved: no subjects.
 */
export async function brandSubjects(ctx: TenantContext, deps: MatchDeps = {}): Promise<SubjectSet> {
  if (deps.loadSubjects) return deps.loadSubjects(ctx);
  const map = await decidedBrandMap(ctx, deps.db).catch(() => null);
  if (!map) return { subjects: [], stored: new Map() };
  if (!(isBrandMapScaleEnabled() && map.moved)) {
    return { subjects: map.subjects.map((s) => ({ id: s.id, name: s.name, questions: s.questions.map((q) => q.text) })), stored: new Map() };
  }
  const subjects = await movedSubjects(ctx, deps).catch(() => []);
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

/** Some work's answer if it comes within `ms`, else null (it isn't stopped; a late wave is simply not used). */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), Math.max(0, ms))));
  try {
    return await Promise.race([work.catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Texts embedded in waves of WAVE until `stopBy`: a wave starts only with WAVE_MS left, and one
 * that doesn't answer in time ends the run. Every slot of a wave that finished is kept; the rest
 * are null. No meter: the caller opens the batch.
 */
export async function embedInWaves(
  region: Region,
  items: ReadonlyArray<{ content: string; title?: string }>,
  task: EmbeddingTaskType,
  stopBy: number,
  opts: { embed?: typeof embedForSearch; clock?: () => number } = {},
): Promise<Array<number[] | null>> {
  const clock = opts.clock ?? Date.now;
  const embed = opts.embed ?? embedForSearch;
  const out: Array<number[] | null> = items.map(() => null);
  for (let i = 0; i < items.length; i += WAVE) {
    const left = stopBy - clock();
    if (left < WAVE_MS) break;
    const wave = items.slice(i, i + WAVE);
    const got = await within(embed([...wave], region, task), left);
    if (!got || !Array.isArray(got)) break;
    wave.forEach((_, j) => (out[i + j] = got[j] ?? null));
  }
  return out;
}

/**
 * Each title's subjects, in order (titles come newest first): `[]` when matched to none, `null`
 * while it waits (no map, no subject with a vector yet, or no time left before `stopBy`). One batch
 * on the meter for everything embedded here. The brand's subject vectors are kept in `deps.cache`
 * for the rest of a run, with the subjects still to embed.
 */
/** The brand's subjects for this run: from `deps.cache`, else read once (and kept there). */
async function subjectsOf(ctx: TenantContext, deps: MatchDeps): Promise<SubjectVectors> {
  const cached = deps.cache?.get(ctx.tenantId);
  if (cached) return cached;
  const set = await brandSubjects(ctx, deps).catch((): SubjectSet => ({ subjects: [], stored: new Map() }));
  const have: SubjectVectors = {
    vectors: set.subjects.flatMap((s) => (set.stored.has(s.id) ? [{ id: s.id, vector: set.stored.get(s.id)! }] : [])),
    missing: set.subjects.filter((s) => !set.stored.has(s.id)),
  };
  deps.cache?.set(ctx.tenantId, have);
  return have;
}

/** Whether the brand has subjects to match against (with vectors, or still to embed). One map read a run. */
export async function subjectsReady(ctx: TenantContext, deps: MatchDeps = {}): Promise<boolean> {
  const s = await subjectsOf(ctx, deps);
  return s.vectors.length > 0 || s.missing.length > 0;
}

export async function matchTitles(ctx: TenantContext, titles: readonly string[], stopBy: number, deps: MatchDeps = {}): Promise<Array<string[] | null>> {
  const pending = () => titles.map(() => null);
  if (!titles.length) return [];
  const clock = deps.clock ?? Date.now;
  const subjects = await subjectsOf(ctx, deps);
  if (!subjects.vectors.length && !subjects.missing.length) return pending();
  if (stopBy - clock() < MATCH_FLOOR_MS) return pending();

  const titleVectors = await embeddingBatch(
    ctx,
    "publisher_titles",
    async () => {
      // The subjects still without a vector first: with none yet, nothing can be matched, so they may
      // take all the time; once some have vectors, at most half of it, so titles are matched too.
      if (subjects.missing.length) {
        const now = clock();
        const until = subjects.vectors.length ? now + Math.floor((stopBy - now) / 2) : stopBy;
        const made = await embedInWaves(ctx.region, subjects.missing.map(subjectDocument), SUBJECT_TASK, until, { embed: deps.embed, clock });
        const still: MapSubject[] = [];
        subjects.missing.forEach((s, i) => {
          const v = made[i];
          if (v) subjects.vectors.push({ id: s.id, vector: v });
          else still.push(s);
        });
        subjects.missing = still;
      }
      if (!subjects.vectors.length) return titles.map(() => null);
      return embedInWaves(ctx.region, titles.map((content) => ({ content: content.slice(0, LIMITS.TITLE) })), TITLE_TASK, stopBy, { embed: deps.embed, clock });
    },
    { db: deps.db },
  ).catch(() => titles.map(() => null));
  if (!subjects.vectors.length) return pending();
  return titles.map((_, i) => {
    const v = titleVectors[i];
    return v ? subjectsFor(v, subjects.vectors) : null;
  });
}

/** The names of the brand map's subjects, by id, for the screens (no vectors read). */
export async function subjectNames(ctx: TenantContext, deps: Pick<MatchDeps, "db"> = {}): Promise<Map<string, string>> {
  const map = await decidedBrandMap(ctx, deps.db).catch(() => null);
  if (!map) return new Map();
  if (!(isBrandMapScaleEnabled() && map.moved)) return new Map(map.subjects.map((s) => [s.id, s.name]));
  const index = await subjectIndex(ctx, { db: deps.db }).catch(() => []);
  return new Map(index.map((s) => [s.id, s.name]));
}
