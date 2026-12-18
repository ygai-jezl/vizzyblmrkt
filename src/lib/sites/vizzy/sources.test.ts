import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandMap } from "@/lib/types/brandMap";
import type { Tenant } from "@/lib/types/tenant";
import { gatherPageSources, knowledgeQueries, SOURCE_LIMITS } from "./sources";

// What Vizzy writes a page from: this brand's idea, saved brand map, voice and knowledge only.

const A: TenantContext = { tenantId: "ten_fern", region: "us", source: "idtoken", userId: "usr_ana", role: "admin" };
const B: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_bo", role: "admin" };

function world(): FirestoreLike {
  const db = new FakeFirestore();
  db.seed("campaigns", "box", {
    tenantId: "ten_fern",
    waitlistName: "Rare plant box",
    productName: "Rare plant box",
    idea: { hypothesis: "Plant lovers in flats will pay monthly for one rare plant." },
    hideCounts: true,
    configurationStyleJson: { joinButtonLabel: "Join the list" },
    createdAt: "2026-12-01T00:00:00Z",
  });
  db.seed("campaigns", "updates", { tenantId: "ten_fern", waitlistName: "Investor updates", linkOnly: true, hideCounts: true, configurationStyleJson: {}, createdAt: "2026-12-01T00:00:00Z" });
  return db as unknown as FirestoreLike;
}

const tenant = {
  id: "ten_fern",
  tenantName: "Fernhill Plants",
  brandVoice: { summary: "Warm and plain.", guidelines: "Short sentences." },
  emailSenderConfig: { replyTo: "hello@fernhill.example.com", domains: [] },
} as unknown as Tenant;

const map = {
  identity: { name: "Fernhill", category: "Plant shop", statement: "A plant shop in Leeds.", isNot: ["A garden centre"], avoid: [{ term: "cheap", useInstead: "good value" }] },
  subjects: [{ id: "sub_1", name: "Care", questions: [{ id: "q_1", text: "How do I keep a calathea alive?" }] }],
} as unknown as BrandMap;

const deps = (more: Record<string, unknown> = {}) => ({ db: world(), loadTenant: async () => tenant, brandMap: async () => map, knowledge: async () => [], ...more });

describe("gatherPageSources", () => {
  it("reads the idea, the saved brand map, the voice and the reply address", async () => {
    const r = await gatherPageSources(A, "box", deps());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.idea).toEqual({ name: "Rare plant box", product: "", hypothesis: "Plant lovers in flats will pay monthly for one rare plant.", joinWords: "Join the list", hideCounts: true });
    expect(r.value.brand).toEqual({
      name: "Fernhill Plants",
      category: "Plant shop",
      statement: "A plant shop in Leeds.",
      isNot: ["A garden centre"],
      avoid: [{ term: "cheap", useInstead: "good value" }],
      questions: ["How do I keep a calathea alive?"],
    });
    expect(r.value.voice).toContain("Warm and plain.");
    expect(r.value.contact).toBe("hello@fernhill.example.com");
    expect(r.value.locale).toBe("en");
  });

  it("numbers the passages it read, once each, up to the limit", async () => {
    const knowledge = vi.fn(async () => Array.from({ length: 14 }, (_, i) => ({ text: `Passage ${i % 12}`, title: `Page ${i}` })));
    const r = await gatherPageSources(A, "box", deps({ knowledge }));
    if (!r.ok) throw new Error("expected ok");
    expect(r.value.knowledge).toHaveLength(SOURCE_LIMITS.passages);
    expect(r.value.knowledge[0]).toEqual({ id: "K1", text: "Passage 0", title: "Page 0" });
    expect(new Set(r.value.knowledge.map((k) => k.text)).size).toBe(SOURCE_LIMITS.passages);
    expect(knowledge).toHaveBeenCalledWith(A, ["Rare plant box. Plant lovers in flats will pay monthly for one rare plant.", "What customers say about Fernhill Plants"]);
  });

  it("keeps a reply address only when it is an email address", async () => {
    const odd = { ...tenant, emailSenderConfig: { replyTo: "https://fernhill.example.com", domains: [] } } as unknown as Tenant;
    const r = await gatherPageSources(A, "box", deps({ loadTenant: async () => odd }));
    expect(r.ok && r.value.contact).toBe("");
  });

  it("reads on without a brand map or knowledge", async () => {
    const r = await gatherPageSources(A, "box", deps({ brandMap: async () => null, knowledge: async () => { throw new Error("down"); } }));
    if (!r.ok) throw new Error("expected ok");
    expect(r.value.brand.questions).toEqual([]);
    expect(r.value.knowledge).toEqual([]);
  });

  it("never reads another brand's idea, and gives a link only list no page", async () => {
    const db = world();
    expect(await gatherPageSources(B, "box", { ...deps(), db })).toMatchObject({ ok: false, status: 404 });
    expect(await gatherPageSources(A, "updates", { ...deps(), db })).toMatchObject({ ok: false, status: 409, error: "link_only" });
  });
});

describe("knowledgeQueries", () => {
  it("searches for the idea and for what people said", () => {
    expect(knowledgeQueries({ name: "Rare plant box", product: "Fern box", hypothesis: "", joinWords: "", hideCounts: false }, "Fernhill")).toEqual(["Rare plant box. Fern box", "What customers say about Fern box"]);
  });
});
