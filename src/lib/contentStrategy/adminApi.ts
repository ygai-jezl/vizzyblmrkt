import { NextResponse } from "next/server";
import { z } from "zod";
import { addLearned } from "@/lib/autopilot/learned";
import { dropPick, readNextUp } from "@/lib/nextUp/pick";
import { brandMapAdmin, brandMapReader } from "@/lib/brandMap/adminApi";
import { isoWeekOf } from "@/lib/connectors/period";
import { forTenant, isRateLimited } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { PassedOverReason } from "@/lib/types/autopilot";
import {
  COMBINED_REASON,
  NOT_ARTICLE_KINDS,
  PLAN_SOURCE_LABEL,
  PillarId,
  PlanEditSchema,
  SlotId,
  type ContentPlan,
  type ContentSlot,
  type ContentStage,
  type ContentStrategyDoc,
  type PageKind,
  type RoadmapAction,
} from "@/lib/types/contentStrategy";
import { isContentPlanActionsEnabled, isContentStrategyEnabled, isContentStrategyNextUpEnabled } from "./flags";
import { entriesNow, refOf, slotNow, startRefreshFor, type EntryNow, type StartDeps } from "./entryActions";
import { makeContentPlan, questionFactsFor, type MakeDeps } from "./make";
import { pageRows } from "./nextUp";
import { questionTexts } from "./questions";
import { combineId, isOpenSlot, refreshIdsOf, weeksOf } from "./roadmap";
import { mixOf, slotWhy } from "./scores";
import { approvePlan, deleteContentStrategy, readContentStrategyDoc, savePlanEdit, type PlanResult } from "./store";
import { settlePlanSuggestion } from "@/lib/brandStrategy/store";

/**
 * The Content plan's APIs (Brand › Brand map › Strategy › Content plan): origin, switch, sign-in
 * and admin, in that order, as the brand map's. Members read it; admins make it, change it,
 * approve it and start over.
 */

export const planReader = (req: Request) => brandMapReader(req, { on: isContentStrategyEnabled, offError: "content_strategy_disabled" });
export const planAdmin = (req: Request) => brandMapAdmin(req, { on: isContentStrategyEnabled, offError: "content_strategy_disabled" });

/** Make the plan: embeddings, at most one model call and a few Google lookups, a few an hour per brand. */
export const MAKE_LIMIT = { prefix: "content_plan_make", burstLimit: 2, hourlyLimit: 6 };

const noStore = { "cache-control": "no-store" };
/** The weeks the section shows ahead. */
export const NEXT_WEEKS = 3;

export interface ViewDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

/** A live article as the section shows it. */
export interface ViewPage {
  title: string;
  url: string | null;
}

export interface ViewEntry {
  week: string;
  slotId: string;
  action: RoadmapAction;
  title: string;
  kind: PageKind;
  stage: ContentStage;
  pillar: string | null;
  why: string[];
  live: ViewPage[];
  /** Where it stands now, and so its button (CONTENT_PLAN_ACTIONS_ENABLED, an approved plan). */
  now?: EntryNow;
  /** One of Next up's current picks fills this slot. */
  inNextUp?: boolean;
  /** Why Next up passed over this entry on its way to the ones it took, when it did. */
  passedOver?: PassedOverReason;
}

export interface ViewPillar {
  id: string;
  name: string;
  about: string;
  from: string;
  slots: number;
  live: number;
  open: number;
  hub: { kind: "home"; url: string } | { kind: "slot"; title: string; live: boolean } | null;
  focus: string[];
}

export interface ViewSlot {
  id: string;
  title: string;
  pillarId: string | null;
  kind: PageKind;
  stage: ContentStage;
  questions: number;
  live: number;
  hub: boolean;
  score: number;
  week: string | null;
}

export interface ContentPlanView {
  rev: number;
  /** none: no plan yet; draft: never approved; approved: what Next up reads; changed: a draft waits beside the approved one. */
  state: "none" | "draft" | "approved" | "changed";
  approved: { at: string; by: string | null } | null;
  /** Next up takes 3 of 4 picks from the approved plan here (CONTENT_STRATEGY_NEXT_UP_ENABLED). */
  feedsNextUp: boolean;
  /** Each coming entry shows where it stands and one button (CONTENT_PLAN_ACTIONS_ENABLED). */
  actions: boolean;
  /** This week, as the roadmap names weeks. */
  thisWeek: string;
  madeAt: string | null;
  firstWeek: string | null;
  weeks: string[];
  pillars: ViewPillar[];
  next: ViewEntry[];
  slots: ViewSlot[];
  funnel: { target: Record<ContentStage, number>; questions: Record<ContentStage, number>; roadmap: Record<ContentStage, number> };
  notArticles: Array<{ title: string; kind: PageKind }>;
  counts: { slots: number; live: number; open: number; questions: number; leftOut: number; roadmap: number };
  sources: string[];
}

function stateOf(doc: ContentStrategyDoc | null): ContentPlanView["state"] {
  if (!doc || (!doc.draft && !doc.approved)) return "none";
  if (!doc.approved) return "draft";
  return doc.draft ? "changed" : "approved";
}


/** The roadmap's entries from this week on, for the next few weeks that have any. Pure. */
export function nextEntries(plan: ContentPlan, thisWeek: string, weeks = NEXT_WEEKS) {
  const ahead = plan.roadmap.filter((e) => e.week >= thisWeek);
  const shown = [...new Set(ahead.map((e) => e.week))].slice(0, weeks);
  return ahead.filter((e) => shown.includes(e.week));
}

/** A pillar's counts and hub, for the section and Vizzy. Pure. */
export function pillarSummary(plan: ContentPlan): Array<ViewPillar & { slotIds: string[] }> {
  return plan.pillars.map((p) => {
    const mine = plan.slots.filter((s) => s.pillarId === p.id);
    const hub = p.hub;
    const hubSlot = hub?.kind === "slot" ? plan.slots.find((s) => s.id === hub.slotId) : undefined;
    return {
      id: p.id,
      name: p.name,
      about: p.about,
      from: p.from,
      slots: mine.length,
      live: mine.filter((s) => s.coveredBy.length).length,
      open: mine.filter(isOpenSlot).length,
      hub: hub?.kind === "home" ? { kind: "home", url: hub.url } : hubSlot ? { kind: "slot", title: hubSlot.title, live: hubSlot.coveredBy.length > 0 } : null,
      focus: plan.blocks.filter((b) => b.pillarIds.includes(p.id)).map((b) => b.month),
      slotIds: mine.map((s) => s.id),
    };
  });
}


/** The live articles named by page id, with their titles (a few reads). */
export async function livePages(ctx: TenantContext, ids: string[], deps: ViewDeps): Promise<Map<string, ViewPage>> {
  const repo = forTenant(ctx, deps.db).brandMapPages;
  const out = new Map<string, ViewPage>();
  await Promise.all(
    [...new Set(ids)].slice(0, 30).map(async (id) => {
      const row = await repo.getById(id).catch(() => null);
      if (row) out.set(id, { title: (row.title || row.primaryQuestion || row.url || "Untitled").slice(0, 160), url: row.url ?? null });
    }),
  );
  return out;
}

/** This week, as the roadmap names weeks. */
export const thisWeekOf = (now: Date) => isoWeekOf(now.toISOString().slice(0, 10));

/** Everything the Content plan section shows, for any member of the brand. */
export async function planView(ctx: TenantContext, deps: ViewDeps = {}): Promise<ContentPlanView> {
  const doc = await readContentStrategyDoc(ctx, deps).catch(() => null);
  const plan = doc?.draft ?? doc?.approved ?? null;
  const state = stateOf(doc);
  const now = (deps.now ?? (() => new Date()))();
  const actions = isContentPlanActionsEnabled();
  const base = {
    rev: doc?.rev ?? 0,
    state,
    approved: doc?.approved ? { at: doc.approved.at, by: doc.approved.by } : null,
    feedsNextUp: isContentStrategyNextUpEnabled(),
    actions,
    thisWeek: thisWeekOf(now),
  };
  if (!plan) {
    return {
      ...base,
      madeAt: null,
      firstWeek: null,
      weeks: [],
      pillars: [],
      next: [],
      slots: [],
      funnel: { target: { learn: 50, consider: 30, choose: 20 }, questions: { learn: 0, consider: 0, choose: 0 }, roadmap: { learn: 0, consider: 0, choose: 0 } },
      notArticles: [],
      counts: { slots: 0, live: 0, open: 0, questions: 0, leftOut: 0, roadmap: 0 },
      sources: [],
    };
  }
  const pillars = pillarSummary(plan);
  const pillarName = new Map(plan.pillars.map((p) => [p.id, p.name] as const));
  const pillarLive = new Map(pillars.map((p) => [p.id, p.live] as const));
  const slotById = new Map(plan.slots.map((s) => [s.id, s] as const));
  const entries = nextEntries(plan, thisWeekOf(now));
  const pages = await livePages(ctx, entries.flatMap((e) => slotById.get(e.slotId)?.coveredBy ?? []), deps);
  const weekOf = new Map(plan.roadmap.map((e) => [e.slotId, e.week] as const));
  // Where each coming entry stands, once a plan is approved (a draft beside it keeps the approved slots' ids).
  const standing = actions && doc?.approved ? await entriesNow(ctx, plan, entries, deps).catch(() => null) : null;
  return {
    ...base,
    madeAt: plan.at,
    firstWeek: plan.blocks[0]?.weeks[0] ?? null,
    weeks: weeksOf(plan),
    pillars: pillars.map(({ slotIds: _ids, ...p }) => {
      void _ids;
      return p;
    }),
    next: entries.flatMap((e) => {
      const planned = slotById.get(e.slotId);
      if (!planned) return [];
      // As it reads now: a combine that reads as a refresh gives a refresh's why and its own articles.
      const s = slotNow(planned, standing);
      const pillar = s.pillarId ? { name: pillarName.get(s.pillarId) ?? "", live: pillarLive.get(s.pillarId) ?? 0 } : null;
      const now = standing?.now.get(s.id);
      return [
        {
          week: e.week,
          slotId: s.id,
          action: standing?.actions.get(s.id) ?? e.action,
          title: s.title,
          kind: s.kind,
          stage: s.stage,
          pillar: pillar?.name ?? null,
          why: slotWhy(s, pillar, plan.rules.funnel),
          // A combine lists just the articles that repeat each other.
          live: now?.status === "combine" ? now.pages.map((c) => ({ title: c.title, url: c.url })) : s.coveredBy.flatMap((p) => (pages.has(p) ? [pages.get(p)!] : [])),
          ...(now ? { now, inNextUp: standing!.inNextUp.has(s.id) } : {}),
          ...(now && !standing!.inNextUp.has(s.id) && standing!.passedOver.has(s.id) ? { passedOver: standing!.passedOver.get(s.id)! } : {}),
        },
      ];
    }),
    slots: plan.slots.map((s) => ({ id: s.id, title: s.title, pillarId: s.pillarId, kind: s.kind, stage: s.stage, questions: s.questionIds.length, live: s.coveredBy.length, hub: s.hub, score: s.scores.total, week: weekOf.get(s.id) ?? null })),
    funnel: {
      target: plan.rules.funnel,
      questions: plan.stageMix,
      roadmap: mixOf(plan.roadmap.filter((e) => e.action === "write").flatMap((e) => (slotById.has(e.slotId) ? [slotById.get(e.slotId)!.stage] : []))),
    },
    notArticles: plan.slots.filter((s) => NOT_ARTICLE_KINDS.has(s.kind) && !s.coveredBy.length).slice(0, 12).map((s) => ({ title: s.title, kind: s.kind })),
    counts: {
      slots: plan.slots.length,
      live: plan.slots.filter((s) => s.coveredBy.length).length,
      open: plan.slots.filter(isOpenSlot).length,
      questions: plan.questions,
      leftOut: plan.leftOut,
      roadmap: plan.roadmap.length,
    },
    sources: plan.sources.map((s) => PLAN_SOURCE_LABEL[s]),
  };
}

/** One pillar's slots with their questions' words, for splitting and joining. */
export async function pillarSlots(ctx: TenantContext, pillarId: string | null, deps: ViewDeps = {}): Promise<Array<{ id: string; title: string; kind: PageKind; stage: ContentStage; live: number; questions: Array<{ id: string; text: string }> }>> {
  const doc = await readContentStrategyDoc(ctx, deps).catch(() => null);
  const plan = doc?.draft ?? doc?.approved ?? null;
  if (!plan) return [];
  const mine = plan.slots.filter((s) => s.pillarId === pillarId).slice(0, 120);
  const texts = await questionTexts(ctx, mine.flatMap((s) => s.questionIds), deps);
  return mine.map((s) => ({ id: s.id, title: s.title, kind: s.kind, stage: s.stage, live: s.coveredBy.length, questions: s.questionIds.map((id) => ({ id, text: texts.get(id) ?? "A question no longer on the map" })) }));
}

function fail(r: { status: number; error: string }): Response {
  return NextResponse.json({ error: r.error }, { status: r.status });
}

async function answer(ctx: TenantContext, r: PlanResult<unknown>, deps: ViewDeps, extra: Record<string, unknown> = {}): Promise<Response> {
  if (!r.ok) return fail(r);
  return NextResponse.json({ ok: true, ...extra, plan: await planView(ctx, deps) }, { headers: noStore });
}

const PillarQuery = z.union([PillarId, z.literal("none")]);

/** GET: the section, or with `pillar` one pillar's slots and their questions. */
export async function viewFromRequest(ctx: TenantContext, url: string, deps: ViewDeps = {}): Promise<Response> {
  const pillar = new URL(url).searchParams.get("pillar");
  if (pillar !== null) {
    const parsed = PillarQuery.safeParse(pillar);
    if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    return NextResponse.json({ slots: await pillarSlots(ctx, parsed.data === "none" ? null : parsed.data, deps) }, { headers: noStore });
  }
  return NextResponse.json({ plan: await planView(ctx, deps) }, { headers: noStore });
}

/**
 * PUT: one change to the draft. A skipped pick also goes on the Learned list, as a skip in Next
 * up does, so the next plan and Next up pass over it for 30 days.
 */
export async function editFromRequest(ctx: TenantContext, body: unknown, deps: ViewDeps = {}): Promise<Response> {
  const parsed = PlanEditSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const edit = parsed.data;
  const doc = await readContentStrategyDoc(ctx, deps).catch(() => null);
  const plan = doc?.draft ?? doc?.approved ?? null;
  const slot = "slotId" in edit ? plan?.slots.find((s) => s.id === edit.slotId) : undefined;
  // A split works both slots out again from their own questions, so it reads what is known of them now.
  const facts = edit.op === "split" && slot ? await questionFactsFor(ctx, slot.questionIds, slot.coveredBy, deps).catch(() => null) : null;
  const texts = new Map([...(facts?.questions.values() ?? [])].map((q) => [q.id, q.text] as const));
  if (edit.op === "split" && slot && !texts.size) for (const [id, t] of await questionTexts(ctx, slot.questionIds, deps)) texts.set(id, t);
  const r = await savePlanEdit(ctx, edit, { questionText: (id) => texts.get(id) ?? null, ...(facts ? { questions: facts.questions, due: facts.due } : {}) }, deps);
  if (r.ok && edit.op === "skip" && slot) {
    const entry = plan?.roadmap.find((e) => e.slotId === slot.id);
    await addLearned(ctx, { kind: "skipped_pick", text: slot.title, reason: edit.reason, questionId: skipIdOf(slot, entry?.action ?? "write"), from: "person" }, deps).catch(() => null);
  }
  return answer(ctx, r, deps);
}

/**
 * The id a skipped roadmap entry goes on the Learned list under, as Next up names the same pick:
 * `combine:<first question>` for a combine, `refresh:<planId>` for a refresh of an article written
 * here, the slot's first question otherwise. Pure.
 */
export function skipIdOf(slot: Pick<ContentSlot, "questionIds" | "coveredBy">, action: RoadmapAction): string | null {
  if (action === "combine") return combineId(slot);
  if (action === "refresh") return refreshIdsOf(slot)[0] ?? slot.questionIds[0] ?? null;
  return slot.questionIds[0] ?? null;
}

const ApproveBody = z.object({ baseRev: z.number().int().min(0) }).strict();

/** POST approve: the draft becomes what Next up, the autopilot and Vizzy read. */
export async function approveFromRequest(ctx: TenantContext, body: unknown, deps: ViewDeps = {}): Promise<Response> {
  const parsed = ApproveBody.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const r = await approvePlan(ctx, parsed.data, deps);
  // The strategy's month suggestion that the plan was behind was about the plan before this one
  // (STRATEGY_SUGGEST_ENABLED): it goes. A failure here never fails the approval.
  if (r.ok && r.value.approved) await settlePlanSuggestion(ctx, r.value.approved.at, { db: deps.db }).catch(() => false);
  return answer(ctx, r, deps);
}

/** POST make: a new draft from the brand map and the approved strategy. Nothing approved changes. */
export async function makeFromRequest(ctx: TenantContext, deps: MakeDeps & ViewDeps = {}): Promise<Response> {
  const r = await makeContentPlan(ctx, deps);
  if (!r.ok) return fail(r);
  return NextResponse.json({ ok: true, notes: r.notes, plan: await planView(ctx, deps) }, { headers: noStore });
}

/** DELETE: start over. The plan, its history and its decisions go; the brand map and the strategy stay. */
export async function deleteFromRequest(ctx: TenantContext, deps: ViewDeps = {}): Promise<Response> {
  await deleteContentStrategy(ctx, deps);
  return NextResponse.json({ ok: true, plan: await planView(ctx, deps) }, { headers: noStore });
}

/** The brand's own limit for Make the plan. */
export async function overLimit(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<boolean> {
  return isRateLimited(`tenant:${ctx.tenantId}`, MAKE_LIMIT, { db: deps.db });
}

// ---- From plan to article: the entry route (CONTENT_PLAN_ACTIONS_ENABLED) --------------------------

/**
 * A combine marked done: kept on the Learned list under the combine's own id with reason
 * "Combined", so Next up and the plan pass over it for good, and off Next up when it is a pick there.
 */
export async function markCombined(ctx: TenantContext, slot: Pick<ContentSlot, "questionIds" | "title">, deps: { db?: FirestoreLike } = {}): Promise<void> {
  const id = combineId(slot);
  await addLearned(ctx, { kind: "skipped_pick", text: slot.title, reason: COMBINED_REASON, questionId: id, from: "person" }, { db: deps.db });
  const doc = await readNextUp(ctx, deps).catch(() => null);
  if (doc?.picks.some((p) => p.questionId === id)) await dropPick(ctx, id, "kept", { db: deps.db }).catch(() => null);
}

const EntryBody = z
  .object({
    slotId: SlotId,
    action: z.enum(["refresh", "combined"]),
  })
  .strict();

/**
 * POST: Start refresh, or Done for a combine, on an entry of the approved plan. The slot and its
 * article are read on the server from the brand's own plan, never taken from the request.
 */
export async function entryFromRequest(ctx: TenantContext, body: unknown, deps: StartDeps = {}): Promise<Response> {
  if (!isContentPlanActionsEnabled()) return NextResponse.json({ error: "content_plan_actions_disabled" }, { status: 503 });
  const parsed = EntryBody.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const doc = await readContentStrategyDoc(ctx, deps).catch(() => null);
  const plan = doc?.approved ?? null;
  const slot = plan?.slots.find((s) => s.id === parsed.data.slotId);
  const entry = plan?.roadmap.find((e) => e.slotId === parsed.data.slotId);
  if (!plan || !slot || !entry) return NextResponse.json({ error: "not_found" }, { status: 404 });

  if (parsed.data.action === "combined") {
    if (entry.action !== "combine") return NextResponse.json({ error: "not_a_combine" }, { status: 409 });
    await markCombined(ctx, slot, deps);
    return NextResponse.json({ ok: true });
  }
  // A combine whose live articles don't repeat each other reads as a refresh of the slot's own
  // article (a plan made before the combine rule), never of the other one.
  const standing = entry.action === "combine" ? await entriesNow(ctx, plan, [entry], deps).catch(() => null) : null;
  if ((standing?.actions.get(slot.id) ?? entry.action) !== "refresh") return NextResponse.json({ error: "not_a_refresh" }, { status: 409 });
  const { coveredBy } = slotNow(slot, standing);
  const pages = await pageRows(ctx, coveredBy, deps);
  const page = coveredBy.map((id) => pages.get(id)).find((p) => p?.state === "live");
  const article = refOf(page);
  if (!article) return NextResponse.json({ error: "not_written_here" }, { status: 409 });
  const r = await startRefreshFor(ctx, article, deps);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, link: r.link, started: r.started });
}
