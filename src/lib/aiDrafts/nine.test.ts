import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { BlogBriefSchema, ContentGraphSchema, type EbookChapter, type EbookDoc } from "@/lib/types/contentPlan";
import type { EmailLayout } from "@/lib/types/emailLayout";
import { AI_DRAFT_KINDS, chapterDraftId, launchDraftId, layoutDraftId, lifecycleDraftId, type AiDraftKind, type DraftPart } from "@/lib/types/aiDraft";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { loopWeekOf } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { COUNTED_HERE, keepDraft, pairDraft } from "./keep";
import { keepAngle, pairUsedAngle } from "./places/angle";
import { chapterParts, settleChapters } from "./places/chapter";
import { layoutParts } from "./places/layout";
import { keepResearch, pairResearch } from "./places/research";
import { keepWorkflow, pairScheduledWorkflow } from "./places/workflow";

// The nine places a draft is kept (Work task 56), walked once each through the functions their
// routes call, with the id, kind and trigger each route uses, and each final saved after its draft:
// with drafts kept, one record each, paired once at its final moment, and one kept or edited count
// for each kind a pair counts (Vizzy's two canvas kinds count through the agent record instead).
// With the switch off, nothing here keeps or counts; each route's own test checks it answers as
// before. Made up Hearth Bakery.

const TENANT = "ten_A";
const WS = "ws_1";
const T = "2026-12-22T10:00:00.000Z";
const person: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
const vizzy: TenantContext = { ...person, source: "agent" };
let clock = 0;
const deps = (db: FakeFirestore) => ({ db, now: () => new Date(Date.parse(T) + clock++ * 60_000) });
const stampOf = async (kind: AiDraftKind) => (await learnedFor(person, kind)).stamp as LoopStamp;
const after = () => new Date(Date.parse(T) + 3_600_000).toISOString();

const EMAILS: DraftPart[] = [
  { key: "email:1:subject", kind: "subject", text: "Welcome to Hearth" },
  { key: "email:1:body", kind: "body", text: "Fresh bread at seven, every morning." },
  { key: "wait:1", kind: "wait", text: "2 days" },
];
const LAYOUT = { blocks: [{ id: "b_head", kind: "heading", role: null, html: "<p>Fresh bread at seven</p>", level: 2, align: "left" }] } as EmailLayout;
const chapter = (status: EbookChapter["status"]): EbookChapter => ({ id: "c1", title: "Why sourdough", summary: "", bodyHtml: "<p>It keeps.</p>", status, images: [] }) as EbookChapter;
const book = (status: EbookChapter["status"]): EbookDoc => ({ title: "Bread at home", subtitle: "", industryLens: "", tocConfirmed: true, chapters: [chapter(status)] }) as EbookDoc;
const GRAPH = ContentGraphSchema.parse({
  nodes: [{ id: "hub", type: "hub", channel: "blog", role: "Hub: Blog", position: { x: 0, y: 0 } }],
  edges: [],
});
const BRIEF = BlogBriefSchema.parse({ sources: [{ url: "https://a.example.com/study", title: "", publisher: "", year: null, fact: "A says most buyers ask AI first.", status: "verified" }] });
const HUB = { id: "hub", body: "Most buyers ask AI first (https://a.example.com/study)." };
const ANGLE = "Bread that keeps a week starts with a slow starter.";

/** Each place: keep the AI's version as its route does, then reach its final moment as the team does. */
const PLACES: Record<AiDraftKind, (db: FakeFirestore) => Promise<unknown>> = {
  journeys: async (db) => {
    await keepDraft(person, { id: lifecycleDraftId("jr_gen"), kind: "journeys", parts: EMAILS, made: await stampOf("journeys"), journeyId: "jr_gen" }, deps(db));
    const published = EMAILS.map((p) => (p.kind === "subject" ? { ...p, text: "Welcome to Hearth Bakery" } : p));
    await pairDraft(person, { id: lifecycleDraftId("jr_gen"), parts: published, trigger: "publish", keptBefore: after() }, deps(db));
  },
  "canvas.lifecycle": async (db) => {
    await keepDraft(vizzy, { id: lifecycleDraftId("jr_vz"), kind: "canvas.lifecycle", parts: EMAILS, made: await stampOf("canvas.lifecycle"), journeyId: "jr_vz" }, deps(db));
    await pairDraft(person, { id: lifecycleDraftId("jr_vz"), parts: EMAILS, trigger: "publish", keptBefore: after() }, deps(db));
  },
  "canvas.journey": async (db) => {
    await keepDraft(vizzy, { id: launchDraftId("jr_launch"), kind: "canvas.journey", parts: EMAILS, made: await stampOf("canvas.journey"), campaignId: "cmp_1" }, deps(db));
    await pairDraft(person, { id: launchDraftId("jr_launch"), parts: EMAILS.slice(1), trigger: "turn_on", keptBefore: after() }, deps(db));
  },
  email_layout: async (db) => {
    await keepDraft(person, { id: layoutDraftId("plan_el", "em"), kind: "email_layout", parts: () => layoutParts(LAYOUT), made: await stampOf("email_layout"), workspaceId: WS, planId: "plan_el", nodeId: "em" }, deps(db));
    await pairDraft(person, { id: layoutDraftId("plan_el", "em"), parts: () => layoutParts(LAYOUT), trigger: "approve", needsOverlap: true, keptBefore: after() }, deps(db));
  },
  ebook: async (db) => {
    await keepDraft(person, { id: chapterDraftId("plan_eb", "c1"), kind: "ebook", parts: () => chapterParts(chapter("generated")), made: await stampOf("ebook"), workspaceId: WS, planId: "plan_eb", chapterId: "c1" }, deps(db));
    await settleChapters(person, { planId: "plan_eb", before: book("generated"), after: book("confirmed"), keptBefore: after() }, deps(db));
  },
  architect: async (db) => {
    await keepWorkflow(person, { workspaceId: WS, planId: "plan_wf", graph: GRAPH, made: await stampOf("architect") }, deps(db));
    await pairScheduledWorkflow(person, { planId: "plan_wf", graph: GRAPH, keptBefore: after() }, deps(db));
  },
  blog_research: async (db) => {
    await keepResearch(person, { workspaceId: WS, planId: "plan_br", brief: BRIEF, made: await stampOf("blog_research"), kind: "blog_research" }, deps(db));
    await pairResearch(person, { planId: "plan_br", brief: BRIEF, hub: HUB, trigger: "approve", keptBefore: after() }, deps(db));
  },
  autopilot_research: async (db) => {
    await keepResearch({ ...person, source: "system" }, { workspaceId: WS, planId: "plan_ar", brief: BRIEF, made: await stampOf("autopilot_research"), kind: "autopilot_research" }, deps(db));
    await pairResearch(person, { planId: "plan_ar", brief: BRIEF, hub: HUB, trigger: "found_live", keptBefore: after() }, deps(db));
  },
  content_angle: async (db) => {
    const id = await keepAngle(person, { workspaceId: WS, spark: ANGLE, made: await stampOf("content_angle") }, deps(db));
    await pairUsedAngle(person, { id, spark: ANGLE, plan: { id: "plan_an", about: "Keeping bread" } }, deps(db));
  },
};

type Counts = { c?: Record<string, Record<string, { v0?: { none?: Record<string, number> } }>> };
const countsOf = (db: FakeFirestore, kind: string) => (sumWeek(db, TENANT, loopWeekOf(new Date())) as Counts).c?.[kind]?.[kind]?.v0?.none ?? {};

beforeEach(() => {
  clock = 0;
  vi.stubEnv("LOOPS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the nine places a draft is kept", () => {
  it("walks every kind there is", () => {
    expect(Object.keys(PLACES).sort()).toEqual([...AI_DRAFT_KINDS].sort());
  });

  it("with drafts kept: one record each, paired once, and one count for each kind a pair counts", async () => {
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
    const db = new FakeFirestore();
    for (const walk of Object.values(PLACES)) await walk(db);
    const records = db.dump("ai_drafts") as Array<{ kind: AiDraftKind; pairs: unknown[] }>;
    expect(records.map((r) => r.kind).sort()).toEqual([...AI_DRAFT_KINDS].sort());
    for (const r of records) expect(r.pairs, r.kind).toHaveLength(1);
    for (const kind of AI_DRAFT_KINDS) {
      const { kept = 0, edited = 0 } = countsOf(db, kind);
      expect(kept + edited, kind).toBe(COUNTED_HERE[kind] ? 1 : 0);
    }
    // What the team changed reads as an edit, and what it used as made reads as kept.
    expect(countsOf(db, "journeys")).toEqual({ edited: 1 });
    expect(countsOf(db, "content_angle")).toEqual({ kept: 1 });
    expect(countsOf(db, "email_layout")).toEqual({ kept: 1 });
  });

  it("with the switch off: no record and no count anywhere", async () => {
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    const db = new FakeFirestore();
    for (const walk of Object.values(PLACES)) await walk(db);
    expect(db.dump("ai_drafts")).toEqual([]);
    for (const kind of AI_DRAFT_KINDS) expect(countsOf(db, kind), kind).toEqual({});
  });
});
