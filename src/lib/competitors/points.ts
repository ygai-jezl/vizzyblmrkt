import { embedForSearch } from "@/lib/agents/embeddings";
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
 * Both checks embed every text at once, in one batch on the meter, with brand search's model and
 * one task type (documents, each with a fixed title), so the cut offs below always compare like
 * with like. No model call: a point is the same as another, or covered by a part, by a cut off.
 * When meaning can't be read, points are grouped only when their words are the same, and the
 * covered check says nothing rather than guess.
 */

/**
 * Two points are the same point at this closeness or more. PROVISIONAL: to be measured with
 * scripts/measure-point-match.ts (the same point reworded against different points on the same
 * subject, across kinds of business) and set from what it prints before this ships.
 */
export const SAME_POINT = 0.87;
/**
 * A part of an article covers a point at this closeness or more. PROVISIONAL: to be measured with
 * scripts/measure-point-match.ts (a point against a part that makes it and a part on the same
 * subject that doesn't) and set from what it prints before this ships.
 */
export const COVERED = 0.74;

/** The fixed title each point is embedded with. */
export const POINT_TITLE = "A point an article makes";
/** The fixed title each part of our article is embedded with. */
export const PART_TITLE = "A part of an article";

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

/** Every text embedded in one batch on the meter; a slot is null when that text couldn't be. */
export async function embedTexts(ctx: TenantContext, items: Array<{ content: string; title: string }>, deps: PointDeps = {}): Promise<Array<number[] | null>> {
  if (!items.length) return [];
  const embed = deps.embed ?? embedForSearch;
  return embeddingBatch(ctx, "search_lookup", () => embed(items, ctx.region, "RETRIEVAL_DOCUMENT"), { db: deps.db }).catch(() => items.map(() => null));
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
  const vectors = await embedTexts(ctx, kept.map((p) => ({ content: p.text, title: POINT_TITLE })), deps);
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
 * Which of their points our article covers: each point against every part of the article, in one
 * embedding batch, covered at COVERED or closer. Null when meaning can't be read for every point,
 * or the article has no parts, so nothing is called missing by mistake.
 */
export async function coveredIn(ctx: TenantContext, points: readonly string[], markdown: string, deps: PointDeps = {}): Promise<{ covered: string[]; missing: string[] } | null> {
  const parts = articleParts(markdown);
  if (!points.length || !parts.length) return null;
  const vectors = await embedTexts(ctx, [...points.map((content) => ({ content, title: POINT_TITLE })), ...parts.map((content) => ({ content, title: PART_TITLE }))], deps);
  const partVectors = vectors.slice(points.length).filter((v): v is number[] => Array.isArray(v));
  if (!partVectors.length || vectors.slice(0, points.length).some((v) => !v)) return null;
  const covered: string[] = [];
  const missing: string[] = [];
  points.forEach((point, i) => {
    const v = vectors[i]!;
    (partVectors.some((p) => closeness(v, p) >= COVERED) ? covered : missing).push(point);
  });
  return { covered, missing };
}
