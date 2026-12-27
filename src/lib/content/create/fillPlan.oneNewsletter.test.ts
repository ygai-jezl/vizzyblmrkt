import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./activeBrandVoice", () => ({ activeBrandVoiceText: vi.fn(async () => null) }));

import { fillPlanNode } from "./fillPlan";
import type { generateNode } from "./generateNode";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";
import type { TenantContext } from "@/lib/tenant/types";
import { WHATS_NEW_ON, whatsNewDraftRow } from "@/lib/whatsNew/testing/drafts";
import { seedClipping, seedNewsletter, seedProgramme } from "@/lib/newsletter/testing/seed";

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

async function fill(db: FakeFirestore, ws: string, hub: Record<string, unknown> = { brief: "Say hello." }) {
  const p = plan(ws, "plan_1", { graph: { nodes: [{ id: "hub", type: "hub", channel: "newsletter", role: "Hub: Newsletter", position: { x: 0, y: 0 }, ...hub }], edges: [] } });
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

  it("is written from the clippings saved in the newsletter, handed over as data", async () => {
    const db = seeded();
    seedClipping(db, TENANT, NL, "c1", { title: "Bakers sell out by ten" });
    const { node, generate } = await fill(db, NL, {});
    expect(node.body.startsWith(WRITTEN)).toBe(true);
    expect(node.warnings).toEqual([]);
    const { issue } = vi.mocked(generate).mock.calls[0]![0];
    expect(issue).toMatchObject({ newsletterName: "Acme weekly", titles: "Bakers sell out by ten" });
    expect(issue!.clippings).toContain("Three bakers told us they sell out by ten.");
  });

  it("makes up nothing with no clipping and no brief: no model call, the sections in place, the opening left with why", async () => {
    const { node, generate } = await fill(seeded(), NL, {});
    expect(generate).not.toHaveBeenCalled();
    expect(node).toMatchObject({ status: "generated", warnings: ["opening_no_clippings"] });
    expect(node.body).toBe(
      ["# Weekly", "## Shipped\n\n- **CSV export**: Download any report as a CSV file.", "## From the blog\n\n[How we price](https://acme.example.com/blog/pricing)"].join("\n\n"),
    );
  });

  it("stays to do when there is nothing at all to put in it, and says why for each section", async () => {
    const db = new FakeFirestore();
    seedNewsletter(db, TENANT, NL);
    const { node } = await fill(db, NL, {});
    expect(node).toMatchObject({ status: "empty", body: "", warnings: ["opening_no_clippings", "whats_new_no_product", "from_blog_none_live"] });
  });

  it("keeps a person's own words when generated again with nothing new to write from", async () => {
    const mine = "# My headline\n\nMy own opening.";
    const { node, generate } = await fill(seeded(), NL, { body: mine, status: "generated" });
    expect(generate).not.toHaveBeenCalled();
    expect(node.body.startsWith(`${mine}\n\n## Shipped`)).toBe(true);
  });

  it("keeps the words, who made them and what was left out when the writer doesn't answer", async () => {
    const db = seeded();
    const mine = "# My headline\n\nMy own opening.";
    const hub = { brief: "Say hello.", body: mine, status: "approved", warnings: ["from_blog_none_live"] };
    const p = plan(NL, "plan_1", { graph: { nodes: [{ id: "hub", type: "hub", channel: "newsletter", role: "Hub: Newsletter", position: { x: 0, y: 0 }, ...hub }], edges: [] } });
    db.seed(`workspaces/${NL}/content_plans`, "plan_1", p);
    const generate = vi.fn(async () => ({ body: "", placeholderValues: {}, status: "error" as const, warnings: ["generation_failed"], format: "newsletter" })) as unknown as typeof generateNode;
    for (let i = 0; i < 2; i++) {
      const r = await fillPlanNode(ctx, { workspace: { id: NL }, plan: p, nodeId: "hub" }, { db, generate, preferences: vi.fn(async () => []) });
      expect(r).toMatchObject({ ok: true, node: { body: mine, status: "approved", warnings: ["from_blog_none_live", "not_rewritten"] } });
    }
    // A first try that fails has nothing to keep, and says so as any other piece does.
    const blank = plan(NL, "plan_1", { graph: { nodes: [{ id: "hub", type: "hub", channel: "newsletter", role: "Hub: Newsletter", position: { x: 0, y: 0 }, brief: "Say hello." }], edges: [] } });
    db.seed(`workspaces/${NL}/content_plans`, "plan_1", blank);
    const r = await fillPlanNode(ctx, { workspace: { id: NL }, plan: blank, nodeId: "hub" }, { db, generate, preferences: vi.fn(async () => []) });
    expect(r).toMatchObject({ ok: true, node: { body: "", status: "error", warnings: ["generation_failed"] } });
  });

  it("keeps when its clippings were read, for the next issue to start from", async () => {
    const before = new Date().toISOString();
    const { node } = await fill(seeded(), NL);
    expect(node.clippingsReadAt! >= before).toBe(true);
    expect((await fill(seeded(), NL, {})).node.clippingsReadAt).toBeTruthy();
    expect((await fill(seeded(), "ws_other")).node.clippingsReadAt).toBeUndefined();
  });

  it("names a section it left out next to the words it wrote", async () => {
    const db = seeded({ whatsNew: { productIds: ["pcn_other"] } });
    const { node } = await fill(db, NL);
    expect(node.warnings).toEqual(["whats_new_none_approved"]);
    expect(node.body).toContain("## From the blog");
  });

  it("refuses to write an issue when the newsletter can't be read, rather than drop its sections", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = seeded();
    const p = plan(NL, "plan_1");
    db.seed(`workspaces/${NL}/content_plans`, "plan_1", p);
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "tenants") throw new Error("down");
      return real(name);
    });
    const generate = writer();
    const r = await fillPlanNode(ctx, { workspace: { id: NL }, plan: p, nodeId: "hub" }, { db, generate, preferences: vi.fn(async () => []) });
    expect(r).toEqual({ ok: false, status: 503, error: "newsletter_unreadable" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("changes nothing in another programme, or with the switch off", async () => {
    expect((await fill(seeded(), "ws_other")).node.body).toBe(WRITTEN);
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "false");
    expect((await fill(seeded(), NL)).node.body).toBe(WRITTEN);
  });
});
