import { isoWeekOf } from "@/lib/connectors/period";
import { textKey } from "@/lib/content/blog/brief";
import type { BrandMapPage } from "@/lib/types/brandMapPage";
import {
  CONTENT_STAGES,
  CONTENT_STRATEGY_LIMITS as L,
  NOT_ARTICLE_KINDS,
  type ContentPillar,
  type ContentPlan,
  type ContentSlot,
  type ContentStage,
  type FocusBlock,
  type Funnel,
  type RoadmapAction,
  type RoadmapEntry,
} from "@/lib/types/contentStrategy";

/**
 * The 12 week roadmap, worked out in code. Pure and client safe.
 *
 *  - Three blocks of four weeks, each with one focus pillar (two when the plan has more than 3),
 *    the pillars taking turns, the strongest first (the sum of its best open slots' scores).
 *  - In each block the focus pillars' hubs come first, then their open slots, best score first,
 *    keeping the funnel mix: each write takes the stage furthest under its share so far.
 *  - `perWeek` entries a week: the autopilot's articles a week.
 *  - The refresh share of entries fix a live article: combines first (live articles of one slot
 *    that repeat each other, Next up's repeats first), then refreshes (articles the freshness watch says are
 *    due first, then live articles that don't answer all their slot's questions yet).
 *  - One entry per slot; never a tool page or a video (done by hand for now), never a slot an
 *    article is being written for, and never one a person skipped in the last 30 days.
 */

const DAY_MS = 86_400_000;

/** The ISO weeks from the one `now` falls in, with the Monday each starts on. Pure. */
export function weeksFrom(now: Date, count: number = L.weeks): Array<{ week: string; monday: string }> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monday = new Date(day.getTime() - ((day.getUTCDay() || 7) - 1) * DAY_MS);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(monday.getTime() + i * 7 * DAY_MS).toISOString().slice(0, 10);
    return { week: isoWeekOf(d), monday: d };
  });
}

export interface RoadmapInput {
  slots: ReadonlyArray<Pick<ContentSlot, "id" | "questionIds" | "stage" | "kind" | "pillarId" | "coveredBy" | "inProgress" | "hub" | "scores">>;
  pillars: ReadonlyArray<Pick<ContentPillar, "id" | "hub">>;
  weeks: ReadonlyArray<{ week: string; monday: string }>;
  perWeek: number;
  funnel: Funnel;
  /** The share of entries that refresh or combine a live article. */
  refreshShare: number;
  /** Live article pages due a refresh, most due first. */
  duePageIds?: readonly string[];
  /** Slots Next up found two live articles repeating. */
  repeatSlotIds?: ReadonlySet<string>;
  /** Question ids, `combine:<question id>` or `refresh:<planId>` a person skipped lately. */
  skipped?: ReadonlySet<string>;
}

/** Whether a slot can be written as a new article. */
export const isOpenSlot = (s: Pick<ContentSlot, "coveredBy" | "inProgress" | "kind">) => !s.coveredBy.length && !s.inProgress && !NOT_ARTICLE_KINDS.has(s.kind);

/** The id Next up gives a combine pick: stable across plans, so a skip holds. */
export const combineId = (s: Pick<ContentSlot, "questionIds">) => `combine:${s.questionIds[0] ?? ""}`;

/** The plan of an article page (`p_<planId>`), or null for a page of the brand's site. */
export const planIdOfPage = (pageId: string) => (pageId.startsWith("p_") ? pageId.slice(2) : null);

/** The ids Next up gives refreshing a slot's live articles (`refresh:<planId>`). */
export const refreshIdsOf = (s: Pick<ContentSlot, "coveredBy">) => s.coveredBy.flatMap((p) => (planIdOf(p) ? [`refresh:${planIdOf(p)}`] : []));
const planIdOf = planIdOfPage;

/**
 * Whether a person skipped any pick of this slot lately: one of its questions, its combine or a
 * refresh of its live article. Skipping a pick skips the slot (one article per slot). Pure.
 */
export function isSlotSkipped(s: Pick<ContentSlot, "questionIds" | "coveredBy">, skipped: ReadonlySet<string>): boolean {
  return s.questionIds.some((q) => skipped.has(q)) || skipped.has(combineId(s)) || refreshIdsOf(s).some((r) => skipped.has(r));
}

/** A live article as the combine rule reads it. */
export type RepeatPage = Pick<BrandMapPage, "id" | "primaryRef" | "primaryQuestion" | "planId">;

/** A pair of live articles Next up's repeat check found by meaning, by their plans, and the question it was checking. */
export interface RepeatPairOfPlans {
  question?: string;
  pages: ReadonlyArray<{ planId: string | null }>;
}

/** A slot's own questions, as the combine rule reads them: their map ids and their words. */
export interface OwnQuestions {
  ids: ReadonlySet<string>;
  words: ReadonlySet<string>;
}

/**
 * A slot's own questions, from its question ids and the words read for them; undefined when none
 * of their words was read, so the combine rule can't tell whose slot it is and reads it as before
 * (a moment's failed read never turns a real combine into something else). Pure.
 */
export function ownQuestions(questionIds: readonly string[], textOf: (id: string) => string | undefined): OwnQuestions | undefined {
  const words = new Set(questionIds.map((id) => textKey(textOf(id) ?? "")).filter(Boolean));
  return words.size ? { ids: new Set(questionIds), words } : undefined;
}

/** Whether a live article's main question (the map question it was written for, else its words) is one of the slot's own. Pure. */
export function isOwnPage(p: Pick<RepeatPage, "primaryRef" | "primaryQuestion">, here: OwnQuestions): boolean {
  return (p.primaryRef ? here.ids.has(p.primaryRef) : false) || here.words.has(textKey(p.primaryQuestion ?? ""));
}

/**
 * The articles a slot's refresh is for: those whose main question is one of the slot's own, else
 * all of them but a repeat that isn't the slot's (none is own, or the slot's questions weren't
 * read: then all). A plan made before the combine rule stored a repeat pair on a slot that holds
 * another question, and its refresh is for the slot's own article, not the pair, even when that
 * article was written for other words. Call it where the pages don't repeat as the slot's own
 * (a demoted combine). Pure.
 */
export function ownPages<T extends RepeatPage>(pages: readonly T[], here: OwnQuestions | undefined, pairs: readonly RepeatPairOfPlans[] = []): T[] {
  if (!here) return [...pages];
  const own = pages.filter((p) => isOwnPage(p, here));
  if (own.length) return own;
  const repeat = new Set(repeatingPages(pages, pairs));
  const rest = pages.filter((p) => !repeat.has(p.id));
  return rest.length ? rest : [...pages];
}

/**
 * The live articles that repeat each other, so combining them is real: two or more with the same
 * main question (the map question each was written for, else its words, as the Content map's
 * overlaps read it), or a pair Next up's repeat check found by meaning. Two live articles that
 * answer different questions of one slot don't repeat. With `here`, a slot's own questions, only a
 * repeat of one of them counts: the same main question when it is the slot's, a pair when the
 * question it was checking is the slot's or both articles' main questions are, so a pair counts
 * on its own slot and on no other. The biggest group, in `live`'s order; empty when none repeat.
 * Pure.
 */
export function repeatingPages(live: readonly RepeatPage[], pairs: readonly RepeatPairOfPlans[] = [], here?: OwnQuestions): string[] {
  const parent = new Map(live.map((p) => [p.id, p.id] as const));
  const root = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  const join = (a: string, b: string) => {
    const [x, y] = [root(a), root(b)];
    if (x !== y) parent.set(y, x);
  };
  const byKey = new Map<string, string>();
  for (const p of live) {
    const words = textKey(p.primaryQuestion ?? "");
    const ref = p.primaryRef && (!here || here.ids.has(p.primaryRef)) ? `ref:${p.primaryRef}` : "";
    const said = words && (!here || here.words.has(words)) ? `words:${words}` : "";
    for (const key of [ref, said]) {
      if (!key) continue;
      const first = byKey.get(key);
      if (first) join(first, p.id);
      else byKey.set(key, p.id);
    }
  }
  const byPlan = new Map(live.flatMap((p) => (p.planId ? [[p.planId, p] as const] : [])));
  for (const pair of pairs) {
    const mine = pair.pages.flatMap((x) => (x.planId && byPlan.has(x.planId) ? [byPlan.get(x.planId)!] : []));
    if (mine.length < 2) continue;
    if (here && !here.words.has(textKey(pair.question ?? "")) && !mine.every((p) => isOwnPage(p, here))) continue;
    for (const p of mine.slice(1)) join(mine[0]!.id, p.id);
  }
  const groups = new Map<string, string[]>();
  for (const p of live) groups.set(root(p.id), [...(groups.get(root(p.id)) ?? []), p.id]);
  return [...groups.values()].filter((g) => g.length >= 2).sort((a, b) => b.length - a.length)[0] ?? [];
}

/**
 * The roadmap action a slot needs now, from the live articles that answer it: live articles that
 * repeat each other (its kind is combine), combine; any live article, refresh when its kind says
 * there is something to add or it is due; none, write (when it is an article). Null: nothing to put
 * on the roadmap. Pure.
 */
export function entryActionOf(s: Pick<ContentSlot, "coveredBy" | "kind">): RoadmapAction | null {
  if (s.coveredBy.length >= 2 && s.kind === "combine") return "combine";
  if (s.coveredBy.length >= 1) return s.kind === "refresh" ? "refresh" : null;
  return NOT_ARTICLE_KINDS.has(s.kind) ? null : "write";
}

/** The plan's weeks, in order. Pure. */
export const weeksOf = (plan: Pick<ContentPlan, "blocks" | "roadmap">) => [...new Set([...plan.blocks.flatMap((b) => b.weeks), ...plan.roadmap.map((e) => e.week)])].sort();

/** The funnel stage furthest under its share if one more is added, in funnel order on a tie. Pure. */
export function stagesByNeed(counts: Record<ContentStage, number>, funnel: Funnel): ContentStage[] {
  const n = CONTENT_STAGES.reduce((t, s) => t + counts[s], 0) + 1;
  return [...CONTENT_STAGES].sort((a, b) => (funnel[b] / 100) * n - counts[b] - ((funnel[a] / 100) * n - counts[a]) || CONTENT_STAGES.indexOf(a) - CONTENT_STAGES.indexOf(b));
}

/** The roadmap and its focus blocks. Pure. */
export function makeRoadmap(input: RoadmapInput): { roadmap: RoadmapEntry[]; blocks: FocusBlock[] } {
  const skipped = input.skipped ?? new Set<string>();
  const isSkipped = (s: Pick<ContentSlot, "questionIds" | "coveredBy">) => isSlotSkipped(s, skipped);
  const byScore = <T extends { scores: { total: number } }>(list: T[]) => list.map((s, i) => ({ s, i })).sort((a, b) => b.s.scores.total - a.s.scores.total || a.i - b.i).map((x) => x.s);

  const open = byScore(input.slots.filter((s) => isOpenSlot(s) && !isSkipped(s)));
  // Pillars, strongest first: the sum of their best three open slots.
  const strength = (pid: string) =>
    open
      .filter((s) => s.pillarId === pid)
      .slice(0, 3)
      .reduce((t, s) => t + s.scores.total, 0);
  const ranked = input.pillars.map((p, i) => ({ p, i })).sort((a, b) => strength(b.p.id) - strength(a.p.id) || a.i - b.i).map((x) => x.p);
  const perBlock = ranked.length > 3 ? 2 : 1;
  const blocks: FocusBlock[] = [];
  for (let b = 0; b * 4 < input.weeks.length && b < 3; b += 1) {
    const weeks = input.weeks.slice(b * 4, b * 4 + 4);
    const pillarIds = ranked.length ? [...new Set(Array.from({ length: perBlock }, (_, k) => ranked[(b * perBlock + k) % ranked.length]!.id))] : [];
    blocks.push({ month: weeks[0]!.monday.slice(0, 7), weeks: weeks.map((w) => w.week), pillarIds });
  }

  // What fixes a live article: combines (repeats first), then refreshes (due first).
  const due = input.duePageIds ?? [];
  const dueRank = (s: Pick<ContentSlot, "coveredBy">) => {
    const k = Math.min(...s.coveredBy.map((p) => (due.includes(p) ? due.indexOf(p) : Number.POSITIVE_INFINITY)));
    return Number.isFinite(k) ? k : due.length + 1;
  };
  const combines = byScore(input.slots.filter((s) => s.kind === "combine" && !isSkipped(s))).sort(
    (a, b) => Number(input.repeatSlotIds?.has(b.id) ?? false) - Number(input.repeatSlotIds?.has(a.id) ?? false),
  );
  const refreshes = byScore(input.slots.filter((s) => s.kind === "refresh" && !isSkipped(s))).sort((a, b) => dueRank(a) - dueRank(b));
  const fixes: Array<{ id: string; action: "combine" | "refresh" }> = [...combines.map((s) => ({ id: s.id, action: "combine" as const })), ...refreshes.map((s) => ({ id: s.id, action: "refresh" as const }))];

  const used = new Set<string>();
  const counts = { learn: 0, consider: 0, choose: 0 } as Record<ContentStage, number>;
  const hubOf = new Map(input.pillars.flatMap((p) => (p.hub?.kind === "slot" ? [[p.id, p.hub.slotId] as const] : [])));
  const roadmap: RoadmapEntry[] = [];
  const perWeek = Math.max(1, Math.min(10, Math.floor(input.perWeek)));
  const share = Math.max(0, Math.min(1, input.refreshShare));
  let fixed = 0;

  const nextWrite = (focus: readonly string[]) => {
    // The hub first.
    for (const pid of focus) {
      const hub = open.find((s) => s.id === hubOf.get(pid) && !used.has(s.id));
      if (hub) return hub;
    }
    const left = open.filter((s) => !used.has(s.id));
    for (const pool of [left.filter((s) => s.pillarId && focus.includes(s.pillarId)), left]) {
      for (const stage of stagesByNeed(counts, input.funnel)) {
        const pick = pool.find((s) => s.stage === stage);
        if (pick) return pick;
      }
    }
    return null;
  };

  for (const block of blocks) {
    for (const week of block.weeks) {
      for (let k = 0; k < perWeek && roadmap.length < L.roadmap; k += 1) {
        const i = roadmap.length;
        const fixDue = fixed < fixes.length && fixed < Math.ceil((i + 1) * share - 1e-9);
        const write = fixDue ? null : nextWrite(block.pillarIds);
        if (write) {
          used.add(write.id);
          counts[write.stage] += 1;
          roadmap.push({ week, slotId: write.id, action: "write" });
        } else if (fixed < fixes.length && (fixDue || share > 0)) {
          const f = fixes[fixed++]!;
          roadmap.push({ week, slotId: f.id, action: f.action });
        }
      }
    }
  }
  return { roadmap, blocks };
}
