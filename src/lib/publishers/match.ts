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
import { PUBLISHER_LIMITS as LIMITS, SUBJECT_FAILS_TO_SET_ASIDE, SUBJECT_RETRY_AFTER_MS } from "@/lib/types/publisher";
import { patchBrandState, readBrandState } from "./brandState";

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
 *   most), use their stored brand search vectors (SEARCH_FAMILY_INDEX_ENABLED); up to
 *   MAX_EMBEDDED_SUBJECTS without one are embedded by name, the rest set aside until brand search
 *   keeps theirs. Titles are matched only once every subject not set aside has its vector, so no
 *   match is made against part of the map; a subject that failed to embed on 3 separate runs is set
 *   aside (logged, and counted on the brand's state), and tried again 7 days on, its count started
 *   over.
 *
 * Up to SUBJECTS_PER_POST subjects per title, at TITLE_MATCH or closer, nearest first. No map, no
 * subject with a vector, or no time: the post stays pending (null), never matched by a guess.
 */

/**
 * A title is about a subject at this closeness or more. Measured on 3 Dec 2026, with titles
 * embedded as questions and subjects as titled documents, as matchTitles does:
 * - scripts/measure-title-match.ts (made-up titles from four kinds of business): a title about
 *   its subject scored 0.583 to 0.710, one about another subject 0.442 to 0.570;
 * - 20 real titles from one trade publisher against a brand's 4 decided subjects, with their stored
 *   brand search vectors: titles plainly about a subject scored 0.605 to 0.678, the closest title
 *   about something else 0.616, then 0.590 and below.
 * Set just above the closest unrelated real title, so a post is rarely counted on a subject it
 * isn't about (a wrong match inflates a subject's count and uses a read); a few borderline titles
 * stay unmatched. The first guess, 0.7, matched almost nothing. Measure again once more brands have
 * a month of publisher titles.
 */
export const TITLE_MATCH = 0.62;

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
/**
 * Subjects without a vector in brand search embedded here at most, newest first, so the subject
 * phase fits a check's time; on a moved map the rest are set aside until brand search keeps theirs.
 */
export const MAX_EMBEDDED_SUBJECTS = 60;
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

/** The brand's subjects as matching holds them in a run: those with vectors, those still to embed, and those set aside. */
export interface SubjectVectors {
  vectors: Array<{ id: string; vector: number[] }>;
  missing: MapSubject[];
  /** Left out of matching: failed to embed on SUBJECT_FAILS_TO_SET_ASIDE runs, or past MAX_EMBEDDED_SUBJECTS without a vector in brand search. */
  setAside: string[];
  /** Runs each subject failed to embed, as kept on the brand's state. */
  fails: Record<string, number>;
  /** When each subject was set aside, as kept on the brand's state. */
  asideAt: Record<string, string>;
  /** Subjects whose failure this run has already counted. */
  failedThisRun: Set<string>;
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

/** A wave's answer: its vectors, or why there are none (it threw, or ran past the deadline). */
type WaveAnswer = { ok: true; vectors: unknown } | { ok: false; why: "threw" | "late" };

/** Some work's answer if it comes within `ms` (it isn't stopped; a late wave is simply not used). */
async function within(work: Promise<unknown>, ms: number): Promise<WaveAnswer> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<WaveAnswer>((resolve) => (timer = setTimeout(() => resolve({ ok: false, why: "late" }), Math.max(0, ms))));
  try {
    return await Promise.race([work.then((vectors): WaveAnswer => ({ ok: true, vectors })).catch((): WaveAnswer => ({ ok: false, why: "threw" })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Each text after embedInWaves: its vector, a failure (its wave threw, or it came back empty), or never tried (no time). */
export type Embedded = { vector: number[] } | "failed" | "skipped";

/**
 * Texts embedded in waves of WAVE until `stopBy`: a wave starts only with WAVE_MS left, and one
 * that throws or doesn't answer in time ends the run. Every slot of a wave that finished is kept.
 * A text whose wave threw, or that came back empty, failed; one never tried (no time, or after a
 * late wave) was skipped. No meter: the caller opens the batch.
 */
export async function embedInWaves(
  region: Region,
  items: ReadonlyArray<{ content: string; title?: string }>,
  task: EmbeddingTaskType,
  stopBy: number,
  opts: { embed?: typeof embedForSearch; clock?: () => number } = {},
): Promise<Embedded[]> {
  const clock = opts.clock ?? Date.now;
  const embed = opts.embed ?? embedForSearch;
  const out: Embedded[] = items.map(() => "skipped");
  for (let i = 0; i < items.length; i += WAVE) {
    const left = stopBy - clock();
    if (left < WAVE_MS) break;
    const wave = items.slice(i, i + WAVE);
    const got = await within(embed([...wave], region, task), left);
    if (!got.ok) {
      if (got.why === "threw") wave.forEach((_, j) => (out[i + j] = "failed"));
      break;
    }
    const vectors = Array.isArray(got.vectors) ? (got.vectors as Array<number[] | null>) : [];
    wave.forEach((_, j) => {
      const v = vectors[j];
      out[i + j] = Array.isArray(v) && v.length ? { vector: v } : "failed";
    });
  }
  return out;
}

const vectorOf = (e: Embedded | undefined): number[] | null => (e && typeof e === "object" ? e.vector : null);

/**
 * The brand's subjects for this run: from `deps.cache`, else read once (and kept there) with the
 * brand's count of runs each subject failed to embed, so one that failed on
 * SUBJECT_FAILS_TO_SET_ASIDE separate runs is set aside (logged and counted) rather than holding
 * every title back. One set aside SUBJECT_RETRY_AFTER_MS ago is tried again, its count started over.
 * A subject's record is cleared once it leaves the map (or brand search keeps its vector).
 */
async function subjectsOf(ctx: TenantContext, deps: MatchDeps): Promise<SubjectVectors> {
  const cached = deps.cache?.get(ctx.tenantId);
  if (cached) return cached;
  const nowMs = (deps.clock ?? Date.now)();
  let mapRead = true;
  const [set, state] = await Promise.all([
    brandSubjects(ctx, deps).catch((): SubjectSet => {
      mapRead = false;
      return { subjects: [], stored: new Map() };
    }),
    readBrandState(ctx, deps).catch(() => null),
  ]);
  const without = set.subjects.filter((s) => !set.stored.has(s.id));
  const kept = new Set(without.map((s) => s.id));
  const fails: Record<string, number> = {};
  const asideAt: Record<string, string> = {};
  let changed = false;
  for (const [id, n] of Object.entries(state?.subjectFails ?? {})) {
    // Off the map, or brand search keeps its vector now: its record goes (only when the map was read).
    if (mapRead && !kept.has(id)) {
      changed = true;
      continue;
    }
    const at = state?.subjectSetAsideAt[id];
    if (n >= SUBJECT_FAILS_TO_SET_ASIDE) {
      // Set aside long enough: tried again from nothing.
      if (at && nowMs - Date.parse(at) >= SUBJECT_RETRY_AFTER_MS) {
        changed = true;
        continue;
      }
      // Set aside with no time kept: its 7 days start now.
      asideAt[id] = at ?? new Date(nowMs).toISOString();
      if (!at) changed = true;
    }
    fails[id] = n;
  }
  if (Object.keys(state?.subjectSetAsideAt ?? {}).some((id) => !(id in asideAt))) changed = true;
  // A moved map with many subjects not yet in brand search: only so many are embedded here.
  const waitingForSearch = without.slice(MAX_EMBEDDED_SUBJECTS);
  const failedOften = without.slice(0, MAX_EMBEDDED_SUBJECTS).filter((s) => (fails[s.id] ?? 0) >= SUBJECT_FAILS_TO_SET_ASIDE);
  const have: SubjectVectors = {
    vectors: set.subjects.flatMap((s) => (set.stored.has(s.id) ? [{ id: s.id, vector: set.stored.get(s.id)! }] : [])),
    missing: without.slice(0, MAX_EMBEDDED_SUBJECTS).filter((s) => (fails[s.id] ?? 0) < SUBJECT_FAILS_TO_SET_ASIDE),
    setAside: [...failedOften, ...waitingForSearch].map((s) => s.id),
    fails,
    asideAt,
    failedThisRun: new Set(),
  };
  if (have.setAside.length) {
    console.warn(`[publishers] ${ctx.tenantId}: ${have.setAside.length} subjects set aside (${failedOften.length} failed to embed on ${SUBJECT_FAILS_TO_SET_ASIDE} runs, ${waitingForSearch.length} not in brand search yet)`);
  }
  if (changed && state) await patchBrandState(ctx, { subjectFails: { ...fails }, subjectSetAsideAt: { ...asideAt } }, deps).catch(() => undefined);
  deps.cache?.set(ctx.tenantId, have);
  return have;
}

/** Whether the brand has subjects to match against (with vectors, or still to embed). One map read a run. */
export async function subjectsReady(ctx: TenantContext, deps: MatchDeps = {}): Promise<boolean> {
  const s = await subjectsOf(ctx, deps);
  return s.vectors.length > 0 || s.missing.length > 0;
}

/**
 * The subject phase: every subject still without a vector, embedded with all the time there is.
 * A subject that failed is counted once per run on the brand's state, and set aside once it has
 * failed on SUBJECT_FAILS_TO_SET_ASIDE separate runs, with the time kept for its retry; one that
 * succeeded is forgotten there.
 */
async function embedMissing(ctx: TenantContext, subjects: SubjectVectors, stopBy: number, deps: MatchDeps): Promise<void> {
  const clock = deps.clock ?? Date.now;
  const made = await embedInWaves(ctx.region, subjects.missing.map(subjectDocument), SUBJECT_TASK, stopBy, { embed: deps.embed, clock });
  const still: MapSubject[] = [];
  let changed = false;
  subjects.missing.forEach((s, i) => {
    const got = made[i];
    const v = vectorOf(got);
    if (v) {
      subjects.vectors.push({ id: s.id, vector: v });
      if (subjects.fails[s.id] || subjects.asideAt[s.id]) {
        delete subjects.fails[s.id];
        delete subjects.asideAt[s.id];
        changed = true;
      }
      return;
    }
    if (got === "failed" && !subjects.failedThisRun.has(s.id)) {
      subjects.failedThisRun.add(s.id);
      subjects.fails[s.id] = (subjects.fails[s.id] ?? 0) + 1;
      changed = true;
      if (subjects.fails[s.id]! >= SUBJECT_FAILS_TO_SET_ASIDE) {
        subjects.setAside.push(s.id);
        subjects.asideAt[s.id] = new Date(clock()).toISOString();
        console.warn(`[publishers] ${ctx.tenantId}: a subject failed to embed on ${SUBJECT_FAILS_TO_SET_ASIDE} runs and is set aside`);
        return;
      }
    }
    still.push(s);
  });
  subjects.missing = still;
  if (changed) {
    // Only subjects still on the map are kept, so the record stays small.
    const onMap = new Set([...subjects.missing, ...subjects.vectors].map((s) => s.id).concat(subjects.setAside));
    const keep = <V>(r: Record<string, V>) => Object.fromEntries(Object.entries(r).filter(([id]) => onMap.has(id)));
    await patchBrandState(ctx, { subjectFails: keep(subjects.fails), subjectSetAsideAt: keep(subjects.asideAt) }, deps).catch(() => undefined);
  }
}

/**
 * Each title's subjects, in order (titles come newest first): `[]` when matched to none, `null`
 * while it waits. It waits when the brand has no map or no subject with a vector, when any subject
 * is still to be embedded after the subject phase (a match against part of the map would be final
 * and wrong), or when time runs out before its wave. One batch on the meter for everything embedded
 * here. The brand's subject vectors are kept in `deps.cache` for the rest of a run or a request.
 */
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
    async (): Promise<Embedded[]> => {
      if (subjects.missing.length) await embedMissing(ctx, subjects, stopBy, deps);
      // Every subject must have its vector before any title is matched for good.
      if (subjects.missing.length || !subjects.vectors.length) return titles.map(() => "skipped");
      return embedInWaves(ctx.region, titles.map((content) => ({ content: content.slice(0, LIMITS.TITLE) })), TITLE_TASK, stopBy, { embed: deps.embed, clock });
    },
    { db: deps.db },
  ).catch((): Embedded[] => titles.map(() => "skipped"));
  if (subjects.missing.length || !subjects.vectors.length) return pending();
  return titles.map((_, i) => {
    const v = vectorOf(titleVectors[i]);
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
