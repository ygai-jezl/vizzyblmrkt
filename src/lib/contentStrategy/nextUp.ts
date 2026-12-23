import type { Candidate } from "@/lib/nextUp/candidates";
import { CLOSE_SIM } from "@/lib/nextUp/repeats";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { CloseTo, PassedOver, PassedOverReason, RepeatPair } from "@/lib/types/autopilot";
import { BrandMapPageSchema, type BrandMapPage } from "@/lib/types/brandMapPage";
import { NOT_ARTICLE_KINDS, type ContentPlan, type ContentSlot, type PickSlot, type RoadmapEntry } from "@/lib/types/contentStrategy";
import { isContentPlanActionsEnabled, isContentStrategyNextUpEnabled } from "./flags";
import { questionsNow, questionTexts, type QuestionDeps } from "./questions";
import { combineId, isSlotSkipped, ownPages, ownQuestions, repeatingPages, type RepeatPairOfPlans } from "./roadmap";
import { readContentStrategy } from "./store";

/**
 * Next up and the approved content plan (CONTENT_STRATEGY_NEXT_UP_ENABLED). The roadmap's next
 * open entries become candidates, each carrying its slot: a write is the slot's first open
 * question; a refresh is the freshness watch's candidate for its live article, or its first open
 * question offered as an addition to that article; a combine is the slot's two live articles,
 * for a person to keep one. They are mixed 3 to every 1 free candidate from today's ordering
 * (decision 5), and at most one of Next up's three picks is free.
 */

/** Roadmap entries read for one pick, in order. */
const ENTRIES_READ = 24;
/** Roadmap candidates offered at most. */
export const MAX_ROADMAP = 12;

export interface RoadmapDeps extends QuestionDeps {
  db?: FirestoreLike;
}

/** The approved plan Next up reads, or null with its switch off or none approved. */
export async function planForNextUp(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<ContentPlan | null> {
  if (!isContentStrategyNextUpEnabled()) return null;
  return readContentStrategy(ctx, deps).catch(() => null);
}

/** What a pick says of its slot. Pure. */
export function pickSlotOf(plan: ContentPlan, slot: ContentSlot, entry: RoadmapEntry): PickSlot {
  return { id: slot.id, title: slot.title, pillar: plan.pillars.find((p) => p.id === slot.pillarId)?.name ?? null, kind: slot.kind, stage: slot.stage, action: entry.action, week: entry.week };
}

/** The brand map page rows named, parsed; a row that is gone or unreadable is left out. */
export async function pageRows(ctx: TenantContext, ids: string[], deps: RoadmapDeps): Promise<Map<string, BrandMapPage>> {
  const repo = forTenant(ctx, deps.db).brandMapPages;
  const out = new Map<string, BrandMapPage>();
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      const raw = await repo.getById(id).catch(() => null);
      const parsed = raw ? BrandMapPageSchema.safeParse(raw) : null;
      if (parsed?.success) out.set(id, parsed.data);
    }),
  );
  return out;
}

export const titleOf = (p: BrandMapPage) => (p.title || p.primaryQuestion || p.url || "Untitled").slice(0, 200);

/**
 * The question ids of every slot a person skipped a pick of lately, or that an active run holds
 * (`exclude`): skipping a pick skips its slot, so neither the roadmap nor the free list offers the
 * slot again through another of its questions. Pure.
 */
export function skippedSlotQuestions(plan: Pick<ContentPlan, "slots">, exclude: ReadonlySet<string>): Set<string> {
  return new Set(plan.slots.filter((s) => isSlotSkipped(s, exclude)).flatMap((s) => s.questionIds));
}

/**
 * The roadmap's next open entries as candidates, in roadmap order, each with its slot. An entry
 * whose slot is written, being written, no longer on the map, or had any of its picks skipped
 * lately (`exclude`: one of its questions, its combine or a refresh of its live article) is passed
 * over. `refreshes` are the freshness watch's candidates, matched by their live article.
 *
 * With `skipped` (the Learned list's skips alone; `exclude` also holds the questions of the
 * autopilot's runs of the last 30 days), an entry held only by a run comes back marked `held`, in
 * its place, so Next up can say why it passed it over; it is never offered. A combine isn't held
 * by a run: the run that wrote the second article is often why it is needed.
 */
export async function roadmapCandidates(
  ctx: TenantContext,
  plan: ContentPlan,
  opts: { exclude: ReadonlySet<string>; skipped?: ReadonlySet<string>; refreshes: Candidate[]; max?: number; pairs?: readonly RepeatPairOfPlans[] },
  deps: RoadmapDeps = {},
): Promise<Candidate[]> {
  const max = opts.max ?? MAX_ROADMAP;
  const oneArticle = isContentPlanActionsEnabled();
  const slots = new Map(plan.slots.map((s) => [s.id, s] as const));
  const entries = plan.roadmap.filter((e) => slots.has(e.slotId) && !NOT_ARTICLE_KINDS.has(slots.get(e.slotId)!.kind)).slice(0, ENTRIES_READ);
  const mine = entries.map((e) => slots.get(e.slotId)!);
  const [questions, pages] = await Promise.all([
    questionsNow(ctx, mine.flatMap((s) => s.questionIds), deps).catch(() => new Map()),
    pageRows(ctx, mine.flatMap((s) => s.coveredBy), deps),
  ]);
  const refreshOf = new Map<string, Candidate>(opts.refreshes.flatMap((c) => (c.refresh ? [[`p_${c.refresh.planId}`, c] as const] : [])));
  const out: Candidate[] = [];
  const seen = new Set<string>();
  let offered = 0;
  const add = (c: Candidate) => {
    if (seen.has(c.questionId) || opts.exclude.has(c.questionId)) return;
    seen.add(c.questionId);
    out.push(c);
    offered += 1;
  };
  const skipped = opts.skipped ?? opts.exclude;
  for (const e of entries) {
    if (offered >= max) break;
    const s = slots.get(e.slotId)!;
    // One article per slot: a skip of any of its picks holds the slot, and so does a run holding
    // one of its questions (with `skipped` given, that entry comes back marked, below).
    if (isSlotSkipped(s, skipped)) continue;
    const runHeld = opts.skipped !== undefined && isSlotSkipped(s, opts.exclude);
    // One article per slot (CONTENT_PLAN_ACTIONS_ENABLED): once one of a write's questions is planned
    // or drafted, its article is under way and briefed with the rest, so none is offered on its own.
    if (e.action === "write" && oneArticle && s.questionIds.some((id) => ["planned", "drafted"].includes(questions.get(id)?.state ?? ""))) continue;
    // A combine only while its live articles repeat each other; a plan made before that rule reads
    // the rest as a refresh, the slot being covered by articles that answer different questions.
    // Only a repeat of the slot's own question counts, so a pair stored on a slot about another
    // question is not combined there; that slot's refresh is for its own article.
    const live = s.coveredBy.map((id) => pages.get(id)).filter((p): p is BrandMapPage => Boolean(p && p.state === "live"));
    const here = e.action === "combine" ? ownQuestions(s.questionIds, (id) => questions.get(id)?.text) : undefined;
    const repeating = e.action === "combine" ? new Set(repeatingPages(live, opts.pairs ?? [], here)) : new Set<string>();
    const action = e.action === "combine" && live.length >= 2 && repeating.size < 2 ? "refresh" : e.action;
    const covered = action === e.action ? s.coveredBy : ownPages(s.coveredBy.flatMap((id) => (pages.has(id) ? [pages.get(id)!] : [])), here, opts.pairs).map((p) => p.id);
    const slot = pickSlotOf(plan, s, { ...e, action });
    // Held by a run: what it would offer comes back marked, never offered (a combine isn't held).
    const held = runHeld && action !== "combine";
    const put = (c: Candidate) => {
      if (!held) return add(c);
      if (seen.has(c.questionId)) return;
      seen.add(c.questionId);
      out.push({ ...c, held: true });
    };
    const firstOpen = s.questionIds.map((id) => questions.get(id)).find((q) => q && q.state === "open" && !(held ? skipped : opts.exclude).has(q.id));
    const asCandidate = (q: NonNullable<typeof firstOpen>, closeTo?: CloseTo): Candidate => ({
      questionId: q.id,
      question: q.text,
      subjectId: q.subjectId,
      subjectName: q.subjectName,
      answered: q.answered,
      total: q.total,
      lastArticleAt: null,
      focus: s.facts.focus > 0,
      slot,
      ...(closeTo ? { closeTo } : {}),
    });
    if (action === "combine") {
      if (live.length < 2) continue;
      const combinePages: RepeatPair["pages"] = live.filter((p) => repeating.has(p.id)).map((p) => ({ title: titleOf(p), url: p.url, planId: p.planId, workspaceId: p.workspaceId }));
      put({ questionId: combineId(s), question: s.title, subjectId: s.subjectIds[0] ?? "", subjectName: "two live articles", answered: 0, total: 0, lastArticleAt: null, focus: false, slot, combine: { pages: combinePages } });
      continue;
    }
    if (action === "refresh") {
      const due = covered.map((id) => refreshOf.get(id)).find(Boolean);
      if (due) {
        put({ ...due, slot });
        continue;
      }
      const page = covered.map((id) => pages.get(id)).find((p) => p?.state === "live");
      if (firstOpen && page) {
        put(asCandidate(firstOpen, { planId: page.planId, workspaceId: page.workspaceId, title: titleOf(page), url: page.url, liveAt: page.liveAt, sim: CLOSE_SIM }));
        continue;
      }
    }
    if (firstOpen) put(asCandidate(firstOpen));
  }
  return out;
}

/** 3 of every 4 from the roadmap (`share`), the rest free, while both last; each candidate once. Pure. */
export function mixRoadmap(roadmap: Candidate[], free: Candidate[], share: number, max: number): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  let r = 0;
  let f = 0;
  let fromRoadmap = 0;
  while (out.length < max && (r < roadmap.length || f < free.length)) {
    const wantRoadmap = fromRoadmap < Math.ceil(share * (out.length + 1) - 1e-9);
    const takeRoadmap = r < roadmap.length && (wantRoadmap || f >= free.length);
    const c = takeRoadmap ? roadmap[r++]! : free[f++]!;
    if (seen.has(c.questionId)) continue;
    seen.add(c.questionId);
    if (takeRoadmap) fromRoadmap += 1;
    out.push(c);
  }
  return out;
}

/**
 * The plan's candidates Next up takes, in plan order (CONTENT_PLAN_ACTIONS_ENABLED): the first
 * `take`, passing over a second combine and a refresh past the brand's share, with why. Pure.
 */
export function planInOrder(roadmap: readonly Candidate[], opts: { take: number; refreshShare: number }): { take: Candidate[]; passed: Map<string, Extract<PassedOverReason, "one_combine" | "refresh_share">> } {
  const take: Candidate[] = [];
  const passed = new Map<string, Extract<PassedOverReason, "one_combine" | "refresh_share">>();
  for (const c of roadmap) {
    if (take.length >= opts.take) break;
    if (c.combine && take.some((t) => t.combine)) passed.set(c.questionId, "one_combine");
    else if (c.refresh && take.filter((t) => t.refresh).length >= opts.refreshShare) passed.set(c.questionId, "refresh_share");
    else take.push(c);
  }
  return { take, passed };
}

/** Most entries a Next up doc says it passed over. */
export const MAX_PASSED_OVER = 12;

/**
 * The plan's entries passed over before the last one taken, in plan order, with why; an entry
 * with no reason given (written, skipped, under way: the plan says so itself) is left out. Pure.
 */
export function passedOverOf(fromPlan: readonly Candidate[], takenIds: ReadonlySet<string>, reasons: ReadonlyMap<string, PassedOverReason>): PassedOver[] {
  const last = Math.max(-1, ...fromPlan.flatMap((c, i) => (takenIds.has(c.questionId) ? [i] : [])));
  const upTo = takenIds.size && last >= 0 ? last : fromPlan.length;
  return fromPlan
    .slice(0, upTo)
    .flatMap((c) => (c.slot && !takenIds.has(c.questionId) && reasons.has(c.questionId) ? [{ slotId: c.slot.id, reason: reasons.get(c.questionId)! }] : []))
    .slice(0, MAX_PASSED_OVER);
}

/** How many of Next up's picks may be free when the roadmap has candidates: 1 of 3 at 0.75. Pure. */
export const freePicksOf = (picks: number, share: number) => Math.max(0, picks - Math.round(picks * share));

/**
 * The other questions of the approved slot a question is in (CONTENT_STRATEGY_NEXT_UP_ENABLED),
 * so an article written for it is briefed with all of them. Empty with the switch off, no
 * approved plan, or a question in no slot.
 */
export async function slotQuestionsFor(ctx: TenantContext, questionId: string, deps: { db?: FirestoreLike } = {}): Promise<string[]> {
  const plan = await planForNextUp(ctx, deps);
  const slot = plan?.slots.find((s) => s.questionIds.includes(questionId));
  if (!slot || slot.questionIds.length < 2) return [];
  const others = slot.questionIds.filter((id) => id !== questionId);
  const texts = await questionTexts(ctx, others, deps).catch(() => new Map<string, string>());
  return others.flatMap((id) => (texts.has(id) ? [texts.get(id)!] : []));
}
