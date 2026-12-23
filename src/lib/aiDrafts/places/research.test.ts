import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { BlogBriefSchema, ContentPlanSchema, type BlogBrief, type ContentPlan } from "@/lib/types/contentPlan";
import { aiOriginalId } from "@/lib/types/aiOriginal";
import { researchDraftId } from "@/lib/types/aiDraft";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { loopWeekOf } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { readDraft } from "../keep";
import { keepResearch, linksIn, normUrl, pairApprovedResearch, pairResearch, researchParts } from "./research";

// The sources research found for an article, marked at approval (Work task 56). Made up sites at example.com.

const TENANT = "ten_A";
const WS = "ws_1";
const PLAN = "plan_1";
const T = "2026-12-22T10:00:00.000Z";
/** When the plan was saved approved: after the research was kept, as in the app. */
const SAVED = "2026-12-22T11:00:00.000Z";
const person: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
const autopilot: TenantContext = { tenantId: TENANT, region: "us", source: "system" };
let clock = 0;
const deps = (db: FakeFirestore) => ({ db, now: () => new Date(Date.parse(T) + clock++ * 60_000) });

const src = (url: string, fact: string, status: "verified" | "operator" = "verified") => ({ url, title: "", publisher: "", year: null, fact, status });
const RESEARCHED: BlogBrief = BlogBriefSchema.parse({
  sources: [
    src("https://www.a.example.com/study/", "A says 40% of buyers ask AI first."),
    src("https://b.example.com/report", "B counted 12 engines."),
    src("https://c.example.com/survey", "C asked 300 teams."),
    src("https://d.example.com/post", "D tracked one brand."),
    src("https://mine.example.com/old", "A row a person added before.", "operator"),
  ],
  links: [{ url: "https://hearth.example.com/menu", label: "Our menu", intent: "learn", by: "research" }],
});
/** The team took D off the brief and added E. */
const APPROVED_BRIEF: BlogBrief = BlogBriefSchema.parse({
  ...RESEARCHED,
  sources: [...RESEARCHED.sources.filter((s) => !s.url.includes("d.example")), src("https://e.example.com/guide", "E has a guide.", "operator")],
});
const AI_ARTICLE = "Most buyers ask AI first ([A](https://a.example.com/study)). B counted twelve engines (https://b.example.com/report).";
const APPROVED_ARTICLE = "Most buyers ask AI first ([A](http://a.example.com/study/)). See the guide (https://e.example.com/guide). Our [menu](https://hearth.example.com/menu).";

function plan(status: string, blog: BlogBrief): ContentPlan {
  return ContentPlanSchema.parse({
    id: PLAN,
    tenantId: TENANT,
    workspaceId: WS,
    name: "AI search",
    strategy: { objective: "brand_visibility" },
    scope: {},
    knowledge: {},
    topology: {},
    blog,
    graph: { nodes: [{ id: "hub", type: "hub", channel: "blog", role: "Hub: Blog", position: { x: 0, y: 0 }, status, body: APPROVED_ARTICLE }], edges: [] },
    createdAt: T,
    updatedAt: SAVED,
  });
}
async function research(db: FakeFirestore, ctx = person, kind: "blog_research" | "autopilot_research" = "blog_research") {
  const made = (await learnedFor(ctx, kind, ctx.source === "system" ? { by: "autopilot" } : {})).stamp as LoopStamp;
  return keepResearch(ctx, { workspaceId: WS, planId: PLAN, brief: RESEARCHED, made, kind }, deps(db));
}
const seedAiArticle = (db: FakeFirestore) => db.seed("ai_originals", aiOriginalId(PLAN, "hub"), { tenantId: TENANT, planId: PLAN, workspaceId: WS, nodeId: "hub", original: { body: AI_ARTICLE, at: T }, pairs: [], regenerations: 0 });
const marksOf = async (db: FakeFirestore) => Object.fromEntries((await readDraft(person, researchDraftId(PLAN), { db }))!.pairs[0]!.changes.map((c) => [c.key, c.mark]));

beforeEach(() => {
  clock = 0;
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("links", () => {
  it("are one source across http or https, www and a closing slash", () => {
    expect(normUrl("https://www.A.example.com/study/")).toBe("a.example.com/study");
    expect(normUrl("http://a.example.com/study")).toBe("a.example.com/study");
    expect(normUrl("https://a.example.com/study?x=1")).toBe("a.example.com/study?x=1");
    expect([...linksIn("See ([A](https://www.a.example.com/study/)), and https://b.example.com/report.")]).toEqual(["a.example.com/study", "b.example.com/report"]);
  });

  it("keeps what research offered, never a row a person added", () => {
    expect(researchParts(RESEARCHED, "research").map((p) => p.key)).toEqual([
      "page:hearth.example.com/menu",
      "source:a.example.com/study",
      "source:b.example.com/report",
      "source:c.example.com/survey",
      "source:d.example.com/post",
    ]);
  });
});

describe("research for an article", () => {
  it("marks each source kept, cut, removed on the brief, never used or added when the article is approved, and counts it edited", async () => {
    const db = new FakeFirestore();
    seedAiArticle(db);
    expect(await research(db)).toBe(true);
    expect(await pairApprovedResearch(person, { before: plan("generated", APPROVED_BRIEF), after: plan("approved", APPROVED_BRIEF) }, deps(db))).toBe(true);
    expect(await marksOf(db)).toEqual({
      "page:hearth.example.com/menu": "kept",
      "source:a.example.com/study": "kept",
      "source:b.example.com/report": "cut",
      "source:c.example.com/survey": "never_used",
      "source:d.example.com/post": "removed",
      "source:e.example.com/guide": "added",
      "source:mine.example.com/old": "added",
    });
    const pair = (await readDraft(person, researchDraftId(PLAN), { db }))!.pairs[0]!;
    expect(pair).toMatchObject({ trigger: "approve", measures: { marks: { kept: 2, cut: 1, never_used: 1, removed: 1, added: 2 }, keptAsMade: false } });
    const counts = (sumWeek(db, TENANT, loopWeekOf(new Date())) as { c: Record<string, Record<string, { v0: { none: Record<string, number> } }>> }).c.blog_research!.blog_research!.v0.none;
    expect(counts).toEqual({ edited: 1 });
    // Found live later: already paired, nothing more.
    expect(await pairResearch(person, { planId: PLAN, brief: APPROVED_BRIEF, hub: { id: "hub", body: APPROVED_ARTICLE }, trigger: "found_live" }, deps(db))).toBe(false);
  });

  it("can't tell cut from never used without the AI's article", async () => {
    const db = new FakeFirestore();
    await research(db);
    expect(await pairResearch(person, { planId: PLAN, brief: APPROVED_BRIEF, hub: { id: "hub", body: APPROVED_ARTICLE }, trigger: "found_live" }, deps(db))).toBe(true);
    const marks = await marksOf(db);
    expect(marks["source:b.example.com/report"]).toBe("not_in_article");
    expect(marks["source:c.example.com/survey"]).toBe("not_in_article");
    expect(marks["source:a.example.com/study"]).toBe("kept");
  });

  it("keeps the autopilot's run under its own kind", async () => {
    const db = new FakeFirestore();
    await research(db, autopilot, "autopilot_research");
    expect(await readDraft(person, researchDraftId(PLAN), { db })).toMatchObject({ kind: "autopilot_research", original: { by: "autopilot", made: { kind: "autopilot_research" } } });
    await pairResearch(person, { planId: PLAN, brief: RESEARCHED, hub: { id: "hub", body: "No links at all." }, trigger: "approve" }, deps(db));
    const week = sumWeek(db, TENANT, loopWeekOf(new Date())) as { c: Record<string, unknown> };
    expect(Object.keys(week.c)).toEqual(["autopilot_research"]);
  });

  it("pairs nothing for a save that approved no blog article, or with the switch off", async () => {
    const db = new FakeFirestore();
    await research(db);
    expect(await pairApprovedResearch(person, { before: plan("approved", APPROVED_BRIEF), after: plan("approved", APPROVED_BRIEF) }, deps(db))).toBe(false);
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    expect(await pairApprovedResearch(person, { before: plan("generated", APPROVED_BRIEF), after: plan("approved", APPROVED_BRIEF) }, deps(db))).toBe(false);
    expect((await readDraft(person, researchDraftId(PLAN), { db }))!.pairs).toEqual([]);
  });
});
