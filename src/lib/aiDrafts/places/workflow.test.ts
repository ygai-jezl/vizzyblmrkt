import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentGraphSchema, type ContentGraph } from "@/lib/types/contentPlan";
import { workflowDraftId } from "@/lib/types/aiDraft";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { loopWeekOf } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { readDraft } from "../keep";
import { keepWorkflow, pairScheduledWorkflow, workflowParts } from "./workflow";

// A workflow the AI laid out for a content plan, paired when its first piece is scheduled (Work task 56). Made up Hearth Bakery.

const TENANT = "ten_A";
const T = "2026-12-22T10:00:00.000Z";
const person: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
let clock = 0;
const deps = (db: FakeFirestore) => ({ db, now: () => new Date(Date.parse(T) + clock++ * 60_000) });

const node = (id: string, type: string, channel: string, role: string, extra: Record<string, unknown> = {}) => ({ id, type, channel, role, position: { x: 0, y: 0 }, ...extra });
const LAID_OUT: ContentGraph = ContentGraphSchema.parse({
  nodes: [node("hub", "hub", "blog", "Hub: Blog"), node("li", "spoke", "linkedin", "Spoke (LinkedIn)", { framework: "pas" }), node("x", "spoke", "x", "Spoke (X)")],
  edges: [
    { id: "e1", source: "hub", target: "li" },
    { id: "e2", source: "hub", target: "x" },
  ],
});
/** The team deleted the X post, added an email, and saved the list in another order. */
const USED: ContentGraph = ContentGraphSchema.parse({
  nodes: [node("em", "email", "newsletter", "Email: Newsletter"), node("li", "spoke", "linkedin", "Spoke (LinkedIn)", { framework: "pas", body: "Our words." }), node("hub", "hub", "blog", "Hub: Blog")],
  edges: [
    { id: "e3", source: "hub", target: "em" },
    { id: "e1", source: "hub", target: "li" },
  ],
});

beforeEach(() => {
  clock = 0;
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("workflowParts", () => {
  it("reads each piece and link by id, sorted, with what the piece is and never its words", () => {
    expect(workflowParts(LAID_OUT)).toEqual([
      { key: "piece:hub", kind: "hub:blog", text: "Hub: Blog blog" },
      { key: "piece:li", kind: "spoke:linkedin", text: "Spoke (LinkedIn) linkedin pas" },
      { key: "piece:x", kind: "spoke:x", text: "Spoke (X) x" },
      { key: "link:hub>li", kind: "link", text: "" },
      { key: "link:hub>x", kind: "link", text: "" },
    ]);
    expect(workflowParts(USED).find((p) => p.key === "piece:li")!.text).toBe("Spoke (LinkedIn) linkedin pas");
  });
});

describe("a workflow the AI laid out", () => {
  it("is paired when its first piece is scheduled, with the post removed and the email added, and once only", async () => {
    const db = new FakeFirestore();
    const made = (await learnedFor(person, "architect")).stamp as LoopStamp;
    expect(await keepWorkflow(person, { workspaceId: "ws_1", planId: "p1", graph: LAID_OUT, made }, deps(db))).toBe(true);
    expect(await pairScheduledWorkflow(person, { planId: "p1", graph: USED, keptBefore: "2026-12-22T11:00:00.000Z" }, deps(db))).toBe(true);
    const pair = (await readDraft(person, workflowDraftId("p1"), { db }))!.pairs[0]!;
    expect(pair).toMatchObject({ trigger: "schedule", measures: { parts: 5, kept: 3, moved: 0, removed: 2, added: 2, keptAsMade: false } });
    expect(pair.changes.filter((c) => c.state === "removed").map((c) => c.key)).toEqual(["piece:x", "link:hub>x"]);
    expect(pair.changes.filter((c) => c.state === "added").map((c) => c.key)).toEqual(["piece:em", "link:hub>em"]);
    // A second piece scheduled adds nothing.
    expect(await pairScheduledWorkflow(person, { planId: "p1", graph: USED, keptBefore: "2026-12-22T12:00:00.000Z" }, deps(db))).toBe(false);
    const counts = (sumWeek(db, TENANT, loopWeekOf(new Date())) as { c: Record<string, Record<string, { v0: { none: Record<string, number> } }>> }).c.architect!.architect!.v0.none;
    expect(counts).toEqual({ edited: 1 });
  });

  it("keeps nothing for a graph the model didn't lay out (an eBook's), or with the switch off", async () => {
    const db = new FakeFirestore();
    expect(await keepWorkflow(person, { workspaceId: "ws_1", planId: "p1", graph: LAID_OUT, made: undefined }, deps(db))).toBe(false);
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    expect(await keepWorkflow(person, { workspaceId: "ws_1", planId: "p1", graph: LAID_OUT, made: { unstamped: "loops_off" } }, deps(db))).toBe(false);
    expect(db.dump("ai_drafts")).toEqual([]);
  });
});
