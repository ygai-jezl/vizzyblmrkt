import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./activeBrandVoice", () => ({ activeBrandVoiceText: vi.fn(async () => null) }));

import { fillPlanNode } from "./fillPlan";
import type { generateNode } from "./generateNode";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";
import type { TenantContext } from "@/lib/tenant/types";
import { WHATS_NEW_ON, whatsNewDraftRow } from "@/lib/whatsNew/testing/drafts";

/** A newsletter hub takes its product's approved What's new section (Work task 39, piece 2), word
 *  for word after the opening the writer made, and notes which draft it came from. */

const TENANT = "ten_A";
const WS = "ws_1";
const PLAN = "plan_1";
const PATH = `workspaces/${WS}/content_plans`;
const T = "2026-12-01T00:00:00.000Z";
const ctx: TenantContext = { tenantId: TENANT, region: "eu", source: "idtoken", userId: "usr_a", role: "admin" };
const SECTION = "## What's new\n\n- **CSV export**: Download any report as a CSV file.";
const WRITTEN = "# This week at Acme\n\nHello all, here is the week.\n\n## The story\n\nWe spoke to three teams.";

function seed(opts: { channel?: string; whatsNewFrom?: string | null; approvedDaysAgo?: number; setting?: unknown } = {}): { db: FakeFirestore; plan: ContentPlan } {
  const db = new FakeFirestore();
  const plan = ContentPlanSchema.parse({
    id: PLAN,
    tenantId: TENANT,
    workspaceId: WS,
    name: "Weekly",
    strategy: { objective: "newsletter_signups" },
    scope: {},
    knowledge: {},
    topology: { hubChannel: opts.channel ?? "newsletter" },
    graph: { nodes: [{ id: "hub", type: "hub", channel: opts.channel ?? "newsletter", role: "Hub: Newsletter", position: { x: 0, y: 0 } }], edges: [] },
    ...(opts.whatsNewFrom !== undefined ? { whatsNewFrom: opts.whatsNewFrom } : { whatsNewFrom: "pcn_app" }),
    createdAt: T,
    updatedAt: T,
  });
  db.seed(PATH, PLAN, plan);
  db.seed("product_connections", "pcn_app", { tenantId: TENANT, name: "Acme app", kind: "custom", status: "active", whatsNew: opts.setting ?? WHATS_NEW_ON, catalog: {} });
  const approvedAt = new Date(Date.now() - (opts.approvedDaysAgo ?? 1) * 86_400_000).toISOString();
  db.seed("whats_new_drafts", "wnd_1", whatsNewDraftRow({ status: "approved", approvedAt, createdAt: approvedAt, markdown: SECTION }) as unknown as Record<string, unknown>);
  return { db, plan };
}

const writer = (body = WRITTEN) =>
  vi.fn(async () => ({ body, placeholderValues: {}, status: "generated" as const, warnings: [], format: "newsletter" })) as unknown as typeof generateNode;

async function fill(opts: Parameters<typeof seed>[0] = {}, body?: string) {
  const { db, plan } = seed(opts);
  const generate = writer(body);
  const r = await fillPlanNode(ctx, { workspace: { id: WS }, plan, nodeId: "hub" }, { db, generate, preferences: vi.fn(async () => []) });
  if (!r.ok) throw new Error(`fill failed: ${r.error}`);
  return { node: r.node, generate };
}

beforeEach(() => vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("a newsletter hub and What's new", () => {
  it("puts the approved section after the writer's opening, word for word, and notes the draft", async () => {
    const { node, generate } = await fill();
    expect(node.body).toBe(`# This week at Acme\n\nHello all, here is the week.\n\n${SECTION}\n\n## The story\n\nWe spoke to three teams.`);
    expect(node.whatsNewDraftId).toBe("wnd_1");
    // The writer never saw the section.
    expect(JSON.stringify(vi.mocked(generate).mock.calls[0]![0])).not.toContain("CSV export");
  });

  it("adds nothing with no product chosen, the switch or the product's setting off, or no section approved in 14 days", async () => {
    for (const opts of [{ whatsNewFrom: null }, { approvedDaysAgo: 15 }, { setting: { ...WHATS_NEW_ON, enabled: false } }]) {
      const { node } = await fill(opts);
      expect(node.body).toBe(WRITTEN);
      expect(node.whatsNewDraftId ?? null).toBeNull();
    }
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    expect((await fill()).node.body).toBe(WRITTEN);
  });

  it("leaves a blog hub alone, and a newsletter the section would make too long", async () => {
    const blog = await fill({ channel: "blog" });
    expect(blog.node.body).toBe(WRITTEN);
    expect(blog.node).not.toHaveProperty("whatsNewDraftId");
    const long = "# Long\n\n" + "word ".repeat(3_995);
    const full = await fill({}, long);
    expect(full.node.body).toBe(long);
    expect(full.node.whatsNewDraftId).toBeNull();
  });
});
