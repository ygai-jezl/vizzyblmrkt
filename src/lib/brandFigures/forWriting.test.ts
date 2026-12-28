import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import { makeOutline, outlinePrompt, readOutline } from "@/lib/content/blog/articleOutline";
import { EMPTY_BLOG_BRIEF } from "@/lib/content/blog/brief";
import { sectionChips } from "@/lib/content/blog/outlineView";
import { evidenceItems } from "@/lib/content/blog/outlineEvidence";
import { generateNode } from "@/lib/content/create/generateNode";
import type { TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { BlogArticleMetaSchema, ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";
import { figuresForWriting } from "./forWriting";
import { figureKey } from "./store";
import { acmeApp, ACME_APP, approvedFigure, FIGURES_NOW, madeUpBrand, seedFigure } from "./testing/product";

/** Who gets the brand's figures: the outline and the writer, from what is approved now, in this brand only. */

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const OTHER: TenantContext = { ...ACME, tenantId: "ten_other" };
const KEY = figureKey(approvedFigure());
const T = "2026-12-28T09:00:00.000Z";

let db: FakeFirestore;
const deps = () => ({ db, now: () => FIGURES_NOW });
const plan = (): ContentPlan =>
  ContentPlanSchema.parse({
    id: "plan_1", tenantId: "ten_acme", workspaceId: "ws_1", name: "Online booking",
    strategy: { objective: "brand_visibility" }, scope: { spark: "People want to book online." }, knowledge: { proofAssets: [] }, topology: { hubChannel: "blog" },
    graph: { nodes: [{ id: "hub", type: "hub", channel: "blog", role: "Hub", position: { x: 0, y: 0 }, body: "", status: "empty", brief: "For clinic owners" }], edges: [] },
    blog: { ...EMPTY_BLOG_BRIEF, primaryQuestion: "Do clinics need online booking?" }, createdAt: T, updatedAt: T,
  });

beforeEach(() => {
  db = new FakeFirestore();
  db.seed("tenants", "ten_acme", madeUpBrand("Acme"));
  db.seed("tenants", "ten_other", madeUpBrand("Other"));
  db.seed("product_connections", ACME_APP, acmeApp() as unknown as Record<string, unknown>);
  vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
  vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("what a writer is given", () => {
  it("is every figure approved and in date, by reference, oldest approval first", async () => {
    seedFigure(db, { id: "bfg_b", event: "report_shared", words: "clinics shared a report", approvedAt: "2026-12-21T09:00:00.000Z" });
    seedFigure(db);
    seedFigure(db, { id: "bfg_w", status: "withdrawn" });
    seedFigure(db, { id: "bfg_r", status: "replaced" });
    seedFigure(db, { id: "bfg_old", period: { from: "2025-10-01", to: "2025-10-31" } });
    const own = await figuresForWriting(ACME, deps());
    expect(own).toMatchObject({ brand: "Acme", language: "en" });
    expect(own!.figures.map((f) => [f.ref, f.id])).toEqual([["F1", "bfg_clinics_nov"], ["F2", "bfg_b"]]);
  });

  it("is nothing with the switch off, none approved, another brand, or a read that failed", async () => {
    expect(await figuresForWriting(ACME, deps())).toBeNull();
    seedFigure(db);
    expect(await figuresForWriting(OTHER, deps())).toBeNull();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken = { collection: () => { throw new Error("down"); } } as never;
    expect(await figuresForWriting(ACME, { db: broken })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    vi.stubEnv("BRAND_FIGURES_ENABLED", "false");
    expect(await figuresForWriting(ACME, { db: broken })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("an outline", () => {
  it("is offered the figure with no number, and keeps it as what backs a section", async () => {
    seedFigure(db);
    const { prompt, byTag } = await outlinePrompt(ACME, { workspaceId: "ws_1", plan: plan() }, deps());
    expect(prompt).toContain("F1 (the brand's own figure, counted from its product): “clinics took a booking”, how many different clinics did it in the latest period counted: thousands");
    expect(prompt).toContain("never guess the number");
    expect(prompt).not.toMatch(/1,?437|1,?923/);
    const raw = JSON.stringify({ question: "Q?", answer: "Yes.", format: "guide", sections: [{ heading: "Who books online", claim: "Most do.", evidence: ["F1"], missing: "How many book online" }, { heading: "What to do", claim: "Start.", evidence: ["F2"] }], missing: [] });
    const outline = readOutline(raw, { byTag, question: "Q?", at: T })!;
    expect(outline.sections[0]).toMatchObject({ evidence: [{ kind: "figure", ref: KEY }], missing: "" });
    expect(outline.sections[1]!.evidence).toEqual([]);
    expect(await makeOutline(ACME, { workspaceId: "ws_1", plan: plan() }, { ...deps(), generate: async () => raw, usage: NO_USAGE })).toMatchObject({ sections: [{ evidence: [{ kind: "figure" }] }, {}] });
  });

  it("reads as before with none", async () => {
    const none = await outlinePrompt(ACME, { workspaceId: "ws_1", plan: plan() }, deps());
    vi.stubEnv("BRAND_FIGURES_ENABLED", "");
    seedFigure(db);
    const off = await outlinePrompt(ACME, { workspaceId: "ws_1", plan: plan() }, deps());
    expect(off.prompt).toBe(none.prompt);
    expect(off.prompt).toContain("[] is an honest answer.\n  - missing:");
  });

  it("shows Your figure on the section while it is approved, whatever month", () => {
    const section = { evidence: [{ kind: "figure" as const, ref: KEY }], missing: "" };
    const figures = [{ key: KEY, text: "“clinics took a booking”" }];
    expect(sectionChips(section, evidenceItems(EMPTY_BLOG_BRIEF, [], { figures }))).toEqual([{ label: "Your figure" }]);
    expect(sectionChips(section, evidenceItems(EMPTY_BLOG_BRIEF, []))).toEqual([]);
  });
});

describe("the writer", () => {
  const meta = BlogArticleMetaSchema.parse({ metaTitle: "T" });
  const draftBlog = vi.fn(async (_input: unknown) => ({ body: "# T\n\nText.", meta, warnings: [], report: {}, promptId: "content.blog_draft" }));
  const write = () => {
    const p = plan();
    return generateNode({ ctx: ACME, workspaceId: "ws_1", plan: p, node: p.graph.nodes[0]!, db }, (async () => ({ formatted: "", chunks: [] })) as never, undefined, draftBlog as never);
  };
  beforeEach(() => draftBlog.mockClear());

  it("gets them for an article, and the record says it read them", async () => {
    vi.useFakeTimers({ now: FIGURES_NOW, toFake: ["Date"] });
    seedFigure(db);
    const patch = await write();
    vi.useRealTimers();
    expect(draftBlog.mock.calls[0]![0]).toMatchObject({ ownFigures: { brand: "Acme", figures: [{ ref: "F1", id: "bfg_clinics_nov" }] } });
    expect(patch.madeBy!.sources).toContain("own_figures");
  });

  it("gets nothing new with none", async () => {
    const patch = await write();
    expect(draftBlog.mock.calls[0]![0]).not.toHaveProperty("ownFigures");
    expect(patch.madeBy!.sources).not.toContain("own_figures");
  });
});
