import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./activeBrandVoice", () => ({ activeBrandVoiceText: vi.fn(async () => null) }));

import { fillPlanNode } from "./fillPlan";
import type { generateNode } from "./generateNode";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";
import type { TenantContext } from "@/lib/tenant/types";
import { WHATS_NEW_ON, whatsNewDraftRow } from "@/lib/whatsNew/testing/drafts";
import { seedNewsletter, seedProgramme } from "@/lib/newsletter/testing/seed";

/** In the brand's one newsletter (Work task 57) an issue takes its sections from the newsletter's
 *  Settings: each ticked product's approved What's new and the blog's newest live article, in order. */

const TENANT = "ten_A";
const NL = "ws_nl";
const T = "2026-12-01T00:00:00.000Z";
const ctx: TenantContext = { tenantId: TENANT, region: "eu", source: "idtoken", userId: "usr_a", role: "admin" };
const WRITTEN = "# This week at Acme\n\nHello all, here is the week.";
const APP_SECTION = "## What's new\n\n- **CSV export**: Download any report as a CSV file.";

function plan(ws: string, id: string, over: Record<string, unknown> = {}): ContentPlan {
  return ContentPlanSchema.parse({
    id,
    tenantId: TENANT,
    workspaceId: ws,
    name: "Weekly",
    strategy: { objective: "newsletter_signups" },
    scope: {},
    knowledge: {},
    topology: { hubChannel: "newsletter" },
    graph: { nodes: [{ id: "hub", type: "hub", channel: "newsletter", role: "Hub: Newsletter", position: { x: 0, y: 0 } }], edges: [] },
    createdAt: T,
    updatedAt: T,
    ...over,
  });
}

function seeded(settings: Record<string, unknown> = { whatsNew: { productIds: ["pcn_app"], heading: "Shipped" } }) {
  const db = new FakeFirestore();
  seedNewsletter(db, TENANT, NL, settings);
  seedProgramme(db, TENANT, "ws_blog");
  seedProgramme(db, TENANT, "ws_other");
  db.seed("product_connections", "pcn_app", { tenantId: TENANT, name: "Acme App", kind: "custom", status: "active", whatsNew: WHATS_NEW_ON, catalog: {} });
  const approvedAt = new Date(Date.now() - 86_400_000).toISOString();
  db.seed("whats_new_drafts", "wnd_1", whatsNewDraftRow({ status: "approved", approvedAt, createdAt: approvedAt, markdown: APP_SECTION }) as unknown as Record<string, unknown>);
  const article = plan("ws_blog", "plan_blog", {
    topology: { hubChannel: "blog" },
    strategy: { objective: "brand_visibility", hubUrl: "https://acme.example.com/blog/pricing" },
    graph: {
      nodes: [
        {
          id: "hub",
          type: "hub",
          channel: "blog",
          role: "Hub: Blog",
          position: { x: 0, y: 0 },
          body: "# How we price\n\nText.",
          status: "approved",
          blog: { live: { url: "https://acme.example.com/blog/pricing", at: "2026-12-10T00:00:00.000Z", by: "operator" } },
        },
      ],
      edges: [],
    },
  });
  db.seed("workspaces/ws_blog/content_plans", "plan_blog", article);
  return db;
}

const writer = () => vi.fn(async () => ({ body: WRITTEN, placeholderValues: {}, status: "generated" as const, warnings: [], format: "newsletter" })) as unknown as typeof generateNode;

async function fill(db: FakeFirestore, ws: string) {
  const p = plan(ws, "plan_1");
  db.seed(`workspaces/${ws}/content_plans`, "plan_1", p);
  const generate = writer();
  const r = await fillPlanNode(ctx, { workspace: { id: ws }, plan: p, nodeId: "hub" }, { db, generate, preferences: vi.fn(async () => []) });
  if (!r.ok) throw new Error(`fill failed: ${r.error}`);
  return { node: r.node, generate };
}

beforeEach(() => {
  vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("an issue of the brand's newsletter", () => {
  it("takes What's new from the ticked product and the newest live article, in Settings' order, unseen by the writer", async () => {
    const { node, generate } = await fill(seeded(), NL);
    expect(node.body).toBe(
      [
        WRITTEN,
        "## Shipped\n\n- **CSV export**: Download any report as a CSV file.",
        "## From the blog\n\n[How we price](https://acme.example.com/blog/pricing)",
      ].join("\n\n"),
    );
    expect(node.whatsNewDraftId ?? null).toBeNull();
    expect(JSON.stringify(vi.mocked(generate).mock.calls[0]![0])).not.toContain("CSV export");
  });

  it("leaves out sections that are off, and a product no longer ticked", async () => {
    const db = seeded({ sections: [{ kind: "opening", on: true }, { kind: "whats_new", on: true }, { kind: "from_blog", on: false }] });
    expect((await fill(db, NL)).node.body).toBe(WRITTEN);
  });

  it("changes nothing in another programme, or with the switch off", async () => {
    expect((await fill(seeded(), "ws_other")).node.body).toBe(WRITTEN);
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "false");
    expect((await fill(seeded(), NL)).node.body).toBe(WRITTEN);
  });
});
