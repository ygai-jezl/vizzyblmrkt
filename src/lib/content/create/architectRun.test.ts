import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import type { ContentPlan } from "@/lib/types/contentPlan";

/**
 * A LinkedIn post on its own (CAROUSELS_ENABLED) is laid out in code: no model is asked, nothing is
 * looked up for one, and nothing is counted made. Any other workflow goes to the model as before.
 */

const gemini = vi.hoisted(() => ({ generateText: vi.fn(async () => null), generateTextWithDeadline: vi.fn(async () => null) }));
vi.mock("@/lib/agents/gemini", async (importOriginal) => ({ ...(await importOriginal<object>()), ...gemini }));
const knowledge = vi.hoisted(() => ({ retrieveSemanticKnowledgeContext: vi.fn(async () => null) }));
vi.mock("@/lib/agents/knowledgeRetrieval", () => knowledge);
const content = vi.hoisted(() => ({ listTemplates: vi.fn(async (): Promise<unknown[]> => []) }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
vi.mock("./activeBrandVoice", () => ({ activeBrandVoiceText: async () => null }));
const loops = vi.hoisted(() => ({ countMade: vi.fn(async () => undefined) }));
vi.mock("@/lib/loops/count", () => loops);
vi.mock("@/lib/loops/read", () => ({ learnedFor: async () => ({ stamp: { unstamped: "loops_off" } }) }));

import { runArchitect } from "./architectRun";

const ctx: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken" };
const workspace = { id: "ws_1", brandVoice: null, audience: null } as never;
const planOf = (hubChannel: string, topics: string[] = []) =>
  ({
    id: "plan_1",
    name: "Why our ovens open at 4am",
    strategy: { objective: "brand_visibility", sequenceType: null },
    scope: { topics, spark: "", industryLens: "" },
    knowledge: { groundingScope: "global", proofAssets: [] },
    topology: { hubChannel, spokeChannels: [] },
  }) as unknown as ContentPlan;

beforeEach(() => vi.clearAllMocks());

describe("laying out a LinkedIn post on its own", () => {
  it("asks no model, looks nothing up and counts nothing made", async () => {
    content.listTemplates.mockResolvedValueOnce([{ id: "t_own", channel: "linkedin", blockType: "full-post", tier: "standalone", title: "Ours", body: "x" }]);
    const built = await runArchitect(ctx, { workspace, plan: planOf("linkedin", ["Bread"]) });
    if (!built.ok) throw new Error("expected a graph");
    expect(built.graph.nodes).toMatchObject([{ type: "hub", channel: "linkedin", templateId: "t_own", brief: "One LinkedIn post about “Why our ovens open at 4am”. Topics: Bread." }]);
    expect(built).not.toHaveProperty("made");
    expect(gemini.generateText).not.toHaveBeenCalled();
    expect(knowledge.retrieveSemanticKnowledgeContext).not.toHaveBeenCalled();
    expect(loops.countMade).not.toHaveBeenCalled();
  });

  it("is still laid out when the templates can't be read", async () => {
    content.listTemplates.mockRejectedValueOnce(new Error("unavailable"));
    expect(await runArchitect(ctx, { workspace, plan: planOf("linkedin") })).toMatchObject({ ok: true, graph: { nodes: [{ templateId: null }] } });
  });

  it("lays out a press release the same way, and looks for no template", async () => {
    const built = await runArchitect(ctx, { workspace, plan: { ...planOf("press_release", ["Bread"]), scope: { topics: ["Bread"], spark: "A second oven opens in March.", industryLens: "" } } as ContentPlan });
    if (!built.ok) throw new Error("expected a graph");
    expect(built.graph).toMatchObject({ nodes: [{ type: "hub", channel: "press_release", id: "hub_release", role: "Press release", brief: "A second oven opens in March.", status: "empty" }], edges: [] });
    expect(built).not.toHaveProperty("made");
    for (const asked of [gemini.generateText, knowledge.retrieveSemanticKnowledgeContext, content.listTemplates, loops.countMade]) expect(asked).not.toHaveBeenCalled();
  });

  it("leaves a newsletter to the model, as before", async () => {
    const built = await runArchitect(ctx, { workspace, plan: planOf("newsletter") });
    expect(built).toMatchObject({ ok: true, made: { unstamped: "loops_off" } });
    expect(gemini.generateText).toHaveBeenCalledTimes(1);
    expect(knowledge.retrieveSemanticKnowledgeContext).toHaveBeenCalledTimes(1);
    expect(loops.countMade).toHaveBeenCalledTimes(1);
  });
});
