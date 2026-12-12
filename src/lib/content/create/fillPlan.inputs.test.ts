import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./activeBrandVoice", () => ({ activeBrandVoiceText: vi.fn(async () => null) }));

import { fillPlanNode } from "./fillPlan";
import type { generateNode } from "./generateNode";
import { readOriginal } from "./aiOriginals";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import type { TenantContext } from "@/lib/tenant/types";
import type { MadeBy } from "@/lib/types/aiOriginal";

// What went into a draft (STAMP_INPUTS_ENABLED): the writer's pack rides on the node's stamp and on
// its AI original, through fillPlanNode, the one path every writer fills a node through.

const TENANT = "ten_test";
const WS = "ws_1";
const PLAN = "plan_1";
const T = "2020-01-01T00:00:00.000Z";
const ctx: TenantContext = { tenantId: TENANT, region: "us", source: "system", userId: "uid_1" };

function seed(db: FakeFirestore) {
  const plan = ContentPlanSchema.parse({
    id: PLAN,
    tenantId: TENANT,
    workspaceId: WS,
    name: "P",
    strategy: { objective: "product_launch" },
    scope: {},
    knowledge: {},
    topology: {},
    graph: { nodes: [{ id: "n1", type: "spoke", channel: "linkedin", role: "Post", position: { x: 0, y: 0 } }], edges: [] },
    createdAt: T,
    updatedAt: T,
  });
  db.seed(`workspaces/${WS}/content_plans`, PLAN, plan);
  return plan;
}

const writer = (madeBy: MadeBy) =>
  vi.fn(async () => ({ body: "The post.", placeholderValues: {}, status: "generated" as const, warnings: [], format: "linkedin-post", madeBy })) as unknown as typeof generateNode;
const madeBy: MadeBy = { purpose: "content_write", promptId: "content.fill", sources: ["brief"] };

async function fill(by: MadeBy) {
  const db = new FakeFirestore();
  const plan = seed(db);
  const r = await fillPlanNode(ctx, { workspace: { id: WS }, plan, nodeId: "n1" }, { db, generate: writer(by), preferences: vi.fn(async () => []) });
  if (!r.ok) throw new Error(r.error);
  return { node: r.node, original: await readOriginal(ctx, PLAN, "n1", { db }) };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("the pack of what went in, on a draft", () => {
  it("rides on the node's stamp and the AI original when the writer kept one", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    vi.stubEnv("CONTENT_AI_ORIGINALS_ENABLED", "true");
    const { node, original } = await fill({ ...madeBy, pack: "0123456789ab" });
    expect(node.made).toMatchObject({ kind: "content_write", pack: "0123456789ab" });
    expect(original?.original.pack).toBe("0123456789ab");
  });

  it("is left off both when the writer kept none (the switch off), as before", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    vi.stubEnv("CONTENT_AI_ORIGINALS_ENABLED", "true");
    const { node, original } = await fill(madeBy);
    expect(node.made).not.toHaveProperty("pack");
    expect(original?.original).not.toHaveProperty("pack");
  });

  it("never goes on a node with no stamp", async () => {
    const { node } = await fill({ ...madeBy, pack: "0123456789ab" });
    expect(JSON.stringify(node.made ?? null)).not.toContain("0123456789ab");
  });
});
