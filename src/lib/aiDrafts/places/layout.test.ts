import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { deleteContentPlan } from "@/lib/tenant/workspaceContent";
import { ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";
import type { EmailLayout } from "@/lib/types/emailLayout";
import { layoutDraftId } from "@/lib/types/aiDraft";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { loopWeekOf } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { keepDraft, readDraft } from "../keep";
import { layoutParts, pairApprovedLayouts } from "./layout";

// An email's layout on a content plan, kept until the email is approved (Work task 56). Made up Hearth Bakery.

const TENANT = "ten_A";
const WS = "ws_1";
const PLAN = "plan_1";
const T = "2026-12-22T10:00:00.000Z";
/** When the plan was saved approved: after the layout was kept, as in the app. */
const SAVED = "2026-12-22T11:00:00.000Z";
const person: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
/** The stamp the layout route counts made with, read with the learning loops on. */
const stampOf = async () => (await learnedFor(person, "email_layout")).stamp as LoopStamp;
let clock = 0;
const deps = (db: FakeFirestore) => ({ db, now: () => new Date(Date.parse(T) + clock++ * 60_000) });

const AI: EmailLayout = {
  blocks: [
    { id: "b_head", kind: "heading", role: null, html: "<p>Fresh bread at seven</p>", level: 2, align: "left" },
    { id: "b_copy", kind: "text", role: "copy", html: "<p>Come early for the sourdough.</p>" },
    { id: "b_btn", kind: "button", role: null, label: "See the menu", href: "https://hearth.example.com/menu", align: "center", bg: "#111111", color: "#ffffff", radius: 8 },
    { id: "b_line", kind: "divider", role: null, color: "#e5e5e5", thickness: 1 },
    { id: "b_foot", kind: "footer", role: null, text: "You signed up at the counter." },
  ],
} as EmailLayout;
/** The team moved the button above the copy and took the divider out. */
const TEAMS: EmailLayout = { blocks: [AI.blocks[0]!, AI.blocks[2]!, AI.blocks[1]!, AI.blocks[4]!] } as EmailLayout;

function plan(status: string, layout: EmailLayout | null, updatedAt = SAVED): ContentPlan {
  return ContentPlanSchema.parse({
    id: PLAN,
    tenantId: TENANT,
    workspaceId: WS,
    name: "Week",
    strategy: { objective: "product_launch" },
    scope: {},
    knowledge: {},
    topology: {},
    graph: { nodes: [{ id: "em", type: "email", channel: "newsletter", role: "Email", position: { x: 0, y: 0 }, status, subject: "Bread", body: "Come early.", layout }], edges: [] },
    createdAt: T,
    updatedAt,
  });
}
const keep = async (db: FakeFirestore) =>
  keepDraft(person, { id: layoutDraftId(PLAN, "em"), kind: "email_layout", parts: layoutParts(AI), made: await stampOf(), workspaceId: WS, planId: PLAN, nodeId: "em" }, deps(db));

beforeEach(() => {
  clock = 0;
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("layoutParts", () => {
  it("reads each block by its id, with its words and links, never its colours, and the copy block by its place only", () => {
    expect(layoutParts(AI)).toEqual([
      { key: "block:b_head", kind: "heading", text: "Fresh bread at seven" },
      { key: "block:b_copy", kind: "text", text: "" },
      { key: "block:b_btn", kind: "button", text: "See the menu https://hearth.example.com/menu" },
      { key: "block:b_line", kind: "divider", text: "" },
      { key: "block:b_foot", kind: "footer", text: "You signed up at the counter." },
    ]);
  });
});

describe("an email layout the AI made", () => {
  it("is paired when its email is approved, with the moved and removed blocks, and counted edited once", async () => {
    const db = new FakeFirestore();
    expect(await keep(db)).toBe(true);
    expect(await readDraft(person, layoutDraftId(PLAN, "em"), { db })).toMatchObject({ kind: "email_layout", workspaceId: WS, planId: PLAN, nodeId: "em", pairs: [] });

    expect(await pairApprovedLayouts(person, { before: plan("generated", TEAMS), after: plan("approved", TEAMS) }, deps(db))).toBe(1);
    const pair = (await readDraft(person, layoutDraftId(PLAN, "em"), { db }))!.pairs[0]!;
    expect(pair).toMatchObject({ trigger: "approve", measures: { parts: 5, removed: 1, added: 0, keptAsMade: false } });
    expect(pair.changes.find((c) => c.key === "block:b_line")!.state).toBe("removed");
    expect(pair.changes.some((c) => c.state === "moved")).toBe(true);
    // Approved again later: nothing more.
    expect(await pairApprovedLayouts(person, { before: plan("generated", TEAMS), after: plan("approved", TEAMS) }, deps(db))).toBe(0);
    const counts = (sumWeek(db, TENANT, loopWeekOf(new Date())) as { c: Record<string, Record<string, { v0: { none: Record<string, number> } }>> }).c.email_layout!.email_layout!.v0.none;
    expect(counts).toEqual({ edited: 1 });
  });

  it("counts it kept when only the email's own copy was rewritten, by Regenerate or by hand", async () => {
    const db = new FakeFirestore();
    await keep(db);
    const rewritten = { blocks: AI.blocks.map((b) => (b.id === "b_copy" ? { ...b, html: "<p>Doors open at seven, come for the sourdough.</p>" } : b)) } as EmailLayout;
    expect(await pairApprovedLayouts(person, { before: plan("generated", rewritten), after: plan("approved", rewritten) }, deps(db))).toBe(1);
    const counts = (sumWeek(db, TENANT, loopWeekOf(new Date())) as { c: Record<string, Record<string, { v0: { none: Record<string, number> } }>> }).c.email_layout!.email_layout!.v0.none;
    expect(counts).toEqual({ kept: 1 });
  });

  it("waits when the layout was made again after the approval was saved", async () => {
    const db = new FakeFirestore();
    await keep(db);
    const early = "2026-12-22T09:00:00.000Z";
    expect(await pairApprovedLayouts(person, { before: plan("generated", AI, early), after: plan("approved", AI, early) }, deps(db))).toBe(0);
    expect((await readDraft(person, layoutDraftId(PLAN, "em"), { db }))!.pairs).toEqual([]);
  });

  it("stays unanswered when the email was approved without any of its blocks, or with no layout", async () => {
    const db = new FakeFirestore();
    await keep(db);
    const own = { blocks: [{ id: "b_mine", kind: "text", role: "copy", html: "<p>Our own words.</p>" }] } as EmailLayout;
    expect(await pairApprovedLayouts(person, { before: plan("generated", own), after: plan("approved", own) }, deps(db))).toBe(0);
    expect(await pairApprovedLayouts(person, { before: plan("generated", null), after: plan("approved", null) }, deps(db))).toBe(0);
    expect((await readDraft(person, layoutDraftId(PLAN, "em"), { db }))!.pairs).toEqual([]);
  });

  it("goes with its plan", async () => {
    const db = new FakeFirestore();
    db.seed(`workspaces/${WS}/content_plans`, PLAN, plan("generated", AI));
    db.seed("workspaces", WS, { tenantId: TENANT, name: "Hearth Bakery" });
    await keep(db);
    await deleteContentPlan(person, WS, PLAN, db);
    expect(db.raw("ai_drafts", layoutDraftId(PLAN, "em"))).toBeUndefined();
  });

  it("keeps nothing with the switch off", async () => {
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    const db = new FakeFirestore();
    expect(await keep(db)).toBe(false);
    expect(db.dump("ai_drafts")).toEqual([]);
  });
});
