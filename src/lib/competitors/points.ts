import { embedForSearch, type EmbeddingTaskType } from "@/lib/agents/embeddings";
import type { Region } from "@/lib/types/tenant";
import { figureSet } from "@/lib/content/blog/figures";
import { blockPlain, plainInline } from "@/lib/content/blog/markdown";
import { outlineArticle } from "@/lib/content/blog/outline";
import { embeddingBatch } from "@/lib/plans/meter";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";

/**
 * Their points, by meaning (COMPETITOR_COVERAGE_ENABLED). Each competitor article read keeps up to
 * 8 of its main points in our words (articleRead.ts). For one question, the points of the articles
 * that answer it are grouped when two say the same thing, so each becomes one point with who makes
 * it. Once an article is written, each point is matched against its parts to say which it covers.
 *
 * Both checks embed in one batch on the meter, with brand search's model, as embedPointsAndParts
 * does for the code and for scripts/measure-point-match.ts alike, so the cut offs below were
 * measured the way they are used: a point is embedded as a question (RETRIEVAL_QUERY, no title),
 * and a part of our article as a document titled PART_TITLE (RETRIEVAL_DOCUMENT). No model call:
 * a point is the same as another, or covered by a part, by a cut off. When meaning can't be read,
 * points are grouped only when their words are the same, and the covered check says nothing
 * rather than guess.
 */

/**
 * Two points are the same point at this closeness or more. Measured with
 * scripts/measure-point-match.ts on 30 Nov 2026 (gemini-embedding-001, both points as questions,
 * made up points from a physio clinic, a bakery, a software tool and an accountant): the same point
 * reworded scored 0.735 to 0.895, a different point on the same subject 0.565 to 0.767 (the highest
 * "Strengthen the quads and glutes" against "Warm up before deep squats"). Set above the highest
 * pair that must stay apart, so a point is never wrongly merged or marked covered: 0.78 keeps 7 of
 * 11 rewordings together (the lowest kept 0.782) and merges no different points. Measure again once
 * dev has reader v4 points from real articles.
 */
export const SAME_POINT = 0.78;
/**
 * A part of an article covers a point at this closeness or more. Measured with
 * scripts/measure-point-match.ts on 30 Nov 2026 (gemini-embedding-001, the point as a question,
 * the part as a document titled PART_TITLE): a part that makes the point scored 0.675 to 0.781, a
 * part on the same subject that doesn't 0.581 to 0.709. Set above the highest pair that must stay
 * apart, so a point is never wrongly merged or marked covered: 0.72 marks 7 of 8 covered (the one
 * missed, "Whipped cream does not freeze well" against "Which icings freeze", 0.675) and none
 * wrongly. Measure again once dev has reader v4 points from real articles.
 */
export const COVERED = 0.72;

/** How a point is embedded: as a question, with no title. */
export const POINT_TASK: EmbeddingTaskType = "RETRIEVAL_QUERY";
/** How a part of our article is embedded: as a document, with PART_TITLE. */
export const PART_TASK: EmbeddingTaskType = "RETRIEVAL_DOCUMENT";
/** The fixed title each part of our article is embedded with. */
export const PART_TITLE = "A part of an article";

/** The least time a meaning check is started with, by default: with less, it isn't started at all. */
export const IN_TIME_FLOOR_MS = 4_000;

/**
 * Some work's answer if it comes within `ms`, else null; null too when it fails. For the meaning
 * checks on the way to an article, research, a pick or the freshness watch: a slow one is never
 * waited on past its time, and its answer, when late, is never a failure, only "not known". The work
 * is started only here, and only with `floor` or more of `ms`, so a metered batch never starts
 * without the time to use it. Once started it isn't stopped.
 */
export async function inTime<T>(work: () => Promise<T>, ms: number, floor: number = IN_TIME_FLOOR_MS): Promise<T | null> {
  if (!(ms > 0) || ms < floor) return null;
  let running: Promise<T>;
  try {
    running = work();
  } catch {
    return null;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  try {
    return await Promise.race([running.catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Points kept for one question, at most, after grouping. */
export const MAX_POINTS = 12;
/** Parts of our article read, at most, and the characters of each. */
const MAX_PARTS = 24;
const PART_CHARS = 1_500;

export interface PointDeps {
  db?: FirestoreLike;
  /** Test seam: brand search's embedder. */
  embed?: typeof embedForSearch;
}

/** A point one competitor's article makes. */
export interface MadePoint {
  text: string;
  /** The competitor's name. */
  by: string;
}

/** A point after grouping: the words of its first maker, and every competitor that makes it, once each. */
export interface GroupedPoint {
  text: string;
  by: string[];
}

/** Cosine closeness of two vectors (brand search's are unit length, so this is their dot product). Pure. */
export function closeness(x: readonly number[], y: readonly number[]): number {
  let dot = 0;
  let nx = 0;
  let ny = 0;
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    dot += x[i]! * y[i]!;
    nx += x[i]! * x[i]!;
    ny += y[i]! * y[i]!;
  }
  return nx && ny ? dot / Math.sqrt(nx * ny) : 0;
}

const wordsKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Vectors for points and parts, in order; a slot is null when that text couldn't be embedded. */
export interface PointVectors {
  points: Array<number[] | null>;
  parts: Array<number[] | null>;
}

/**
 * Points embedded as questions (POINT_TASK, no title) and parts of an article as documents
 * (PART_TASK, PART_TITLE): the one setup the code and scripts/measure-point-match.ts share, so the
 * cut offs above always compare what they were measured on. No meter: callers open the batch.
 */
export async function embedPointsAndParts(region: Region, points: readonly string[], parts: readonly string[] = [], embed: typeof embedForSearch = embedForSearch): Promise<PointVectors> {
  const [p, q] = await Promise.all([
    points.length ? embed(points.map((content) => ({ content })), region, POINT_TASK) : Promise.resolve([]),
    parts.length ? embed(parts.map((content) => ({ content, title: PART_TITLE })), region, PART_TASK) : Promise.resolve([]),
  ]);
  return { points: p, parts: q };
}

/** Points and parts embedded in one batch on the meter (one write); every slot null when that fails. */
export async function embedTexts(ctx: TenantContext, texts: { points: readonly string[]; parts?: readonly string[] }, deps: PointDeps = {}): Promise<PointVectors> {
  const parts = texts.parts ?? [];
  const none = (): PointVectors => ({ points: texts.points.map(() => null), parts: parts.map(() => null) });
  if (!texts.points.length && !parts.length) return none();
  return embeddingBatch(ctx, "search_lookup", () => embedPointsAndParts(ctx.region, texts.points, parts, deps.embed), { db: deps.db }).catch(none);
}

/**
 * Points grouped by meaning, given each one's vector: a point joins the first group whose first
 * point is at SAME_POINT or closer, else starts its own; without a vector, only a point in the same
 * words joins. A point holding a number is dropped. Most makers first, then in the order met
 * (the articles nearest the question first); MAX_POINTS at most. Pure.
 */
export function groupPoints(made: readonly MadePoint[], vectors: ReadonlyArray<number[] | null>, cut = SAME_POINT): GroupedPoint[] {
  const groups: Array<{ text: string; by: string[]; vector: number[] | null; key: string }> = [];
  made.forEach((p, i) => {
    const text = p.text.replace(/\s+/g, " ").trim();
    if (!text || figureSet(text).size) return;
    const vector = vectors[i] ?? null;
    const key = wordsKey(text);
    const same = groups.find((g) => g.key === key || (vector && g.vector && closeness(vector, g.vector) >= cut));
    if (same) {
      if (!same.by.includes(p.by)) same.by.push(p.by);
      return;
    }
    groups.push({ text, by: [p.by], vector, key });
  });
  return groups
    .map((g, order) => ({ g, order }))
    .sort((a, b) => b.g.by.length - a.g.by.length || a.order - b.order)
    .slice(0, MAX_POINTS)
    .map(({ g }) => ({ text: g.text, by: g.by }));
}

/** Their points for one question, grouped by meaning in one embedding batch. */
export async function groupByMeaning(ctx: TenantContext, made: readonly MadePoint[], deps: PointDeps = {}): Promise<GroupedPoint[]> {
  const kept = made.filter((p) => p.text.trim() && !figureSet(p.text).size);
  if (!kept.length) return [];
  const { points: vectors } = await embedTexts(ctx, { points: kept.map((p) => p.text) }, deps);
  return groupPoints(kept, vectors);
}

/**
 * The parts of our article a point may be covered in, as plain text: the opening answer, each
 * section with its heading, each question it answers with its answer, and its key facts and
 * takeaways. Pure.
 */
export function articleParts(markdown: string): string[] {
  const o = outlineArticle(markdown);
  const parts = [
    o.bluf,
    ...o.sections.map((s) => [s.heading, ...s.blocks.map(blockPlain)].filter(Boolean).join("\n")),
    ...o.faq.map((f) => `${f.question}\n${f.answer}`),
    [...(o.keyFacts ?? []), ...(o.tldr ?? [])].map(plainInline).join("\n"),
  ];
  return parts
    .map((p) => p.replace(/[ \t]+/g, " ").trim().slice(0, PART_CHARS))
    .filter(Boolean)
    .slice(0, MAX_PARTS);
}

/**
 * Which of their points our article covers: each point (as a question) against every part of the
 * article (as a titled document), in one embedding batch, covered at COVERED or closer. Null when
 * meaning can't be read for any point or any part (one part lost could hold the only match), or the
 * article has no parts, so nothing is called missing by mistake.
 */
export async function coveredIn(ctx: TenantContext, points: readonly string[], markdown: string, deps: PointDeps = {}): Promise<{ covered: string[]; missing: string[] } | null> {
  const parts = articleParts(markdown);
  if (!points.length || !parts.length) return null;
  const vectors = await embedTexts(ctx, { points, parts }, deps);
  if (points.some((_, i) => !vectors.points[i]) || parts.some((_, i) => !vectors.parts[i])) return null;
  const partVectors = vectors.parts as number[][];
  const covered: string[] = [];
  const missing: string[] = [];
  points.forEach((point, i) => {
    const v = vectors.points[i]!;
    (partVectors.some((p) => closeness(v, p) >= COVERED) ? covered : missing).push(point);
  });
  return { covered, missing };
}
