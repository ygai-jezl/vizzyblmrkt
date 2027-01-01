import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeOffer } from "@/lib/ideas/offer";
import { madeUp } from "@/lib/ideas/testing/sevenIdeas";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandMap } from "@/lib/types/brandMap";
import type { Tenant } from "@/lib/types/tenant";
import { brandFacts, claimRule, ideaFacts, voiceText } from "./prompt";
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

describe("an idea's own lines (IDEA_OFFER_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const on = () => {
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
  };
  const stored = (key: string) => mergeOffer(undefined, madeUp(key).offer, { userId: "usr_ana", nowIso: "2026-12-31T10:00:00.000Z" });
  function shop(key: string, more: Record<string, unknown> = {}, idea: Record<string, unknown> = {}): FirestoreLike {
    const db = new FakeFirestore();
    db.seed("campaigns", "it", { tenantId: "ten_fern", waitlistName: madeUp(key).name, hideCounts: true, configurationStyleJson: {}, createdAt: "2026-12-31T00:00:00Z", idea: { status: "testing", offer: stored(key), ...idea }, ...more });
    return db as unknown as FirestoreLike;
  }
  const read = async (db: FirestoreLike, more: Record<string, unknown> = {}) => {
    const r = await gatherPageSources(A, "it", deps({ db, ...more }));
    if (!r.ok) throw new Error("expected ok");
    return r.value;
  };

  it("tells the page what it is, who it's for, its price and its claims, never what a yes is or the steps after", async () => {
    on();
    const knowledge = vi.fn(async () => []);
    const s = await read(shop("biscuits"), { knowledge });
    expect(ideaFacts(s)).toBe(
      [
        "Heading: Vegan dog biscuits",
        "What it is: Biscuits for dogs, baked with peas and oats",
        "Who it's for: Owners whose dogs can't eat meat",
        "What it costs, to say once on the page with the amount as written: £12 a box",
        "What it can prove, to say no more than: vegan (Every ingredient is a plant, and it's on the label.)",
      ].join("\n"),
    );
    expect(claimRule(s, "8.")).toBe("");
    expect(JSON.stringify(s.offer)).not.toMatch(/people order a box|Ordered/);
    expect(knowledge).toHaveBeenCalledWith(A, ["Vegan dog biscuits. Biscuits for dogs, baked with peas and oats", "What customers say about Fernhill Plants"]);
  });

  it("names a claim nothing proves in the rules, once", async () => {
    on();
    const s = await read(shop("milkshakes"));
    expect(claimRule(s, "8.")).toMatch(/^\n8\. Never make these claims or hint at them, in any language[^\n]*: "organic"\./);
    expect(ideaFacts(s)).not.toContain("can prove");
  });

  it("reads none of the brand's words with that claim in them, nor the join button's, and keeps the brand's name", async () => {
    on();
    const says = { hypothesis: "Cafés will pay more for organic milk.", offer: { ...stored("milkshakes"), audience: "Cafés with organic menus" } };
    const button = { configurationStyleJson: { joinButtonLabel: "Get organic milk" } };
    const organic = { ...map, identity: { ...map.identity, category: "Organic dairy", statement: "Organic Fields sells organic milk." } };
    const named = { ...tenant, tenantName: "Organic Fields" };
    const more = { loadTenant: async () => named, brandMap: async () => organic };
    const s = await read(shop("milkshakes", button, says), more);
    expect(ideaFacts(s)).toContain("Who it's for: Cafés with menus");
    expect(ideaFacts(s)).toContain("What the team expects, and for whom: Cafés will pay more for milk.");
    expect(ideaFacts(s)).not.toContain("Join words");
    expect(s.idea.joinWords).toBe("");
    expect(brandFacts(s)).toContain("Name: Organic Fields\n");
    expect(brandFacts(s)).toContain("What kind of business: dairy");
    expect(brandFacts(s)).toContain("What it is: Organic Fields sells milk.");
    // All of it is there to read while the switch is off.
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    const off = await read(shop("milkshakes", button, says), more);
    expect(ideaFacts(off)).toBe("Heading: Organic milkshakes\nWhat the team expects, and for whom: Cafés will pay more for organic milk.\nJoin words: Get organic milk");
    expect(brandFacts(off)).toContain("What it is: Organic Fields sells organic milk.");
  });

  it("reads the notes on its tone without that claim too", async () => {
    on();
    const strategy = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 1, brandTone: "BOLD_CHALLENGER", customToneInstructions: "Say organic milk often." };
    expect(voiceText(await read(shop("milkshakes", { strategy })))).toContain("Notes on this idea's tone: Say milk often.");
  });

  it("keeps a claim that has proof whole, though a word in it has none alone", async () => {
    on();
    const claims = [
      { word: "organic", proof: null, by: "usr_ana", at: "2026-12-31T10:00:00.000Z" },
      { word: "organic cotton", proof: "Our cotton is certified.", by: "usr_ana", at: "2026-12-31T10:00:00.000Z" },
    ];
    const s = await read(shop("shirts", {}, { offer: { what: "Organic shirts in organic cotton", claims } }), { brandMap: async () => null });
    expect(ideaFacts(s)).toContain("What it is: shirts in organic cotton");
  });

  it("says who the idea is for from the brand map when the idea doesn't, and the tone a person picked", async () => {
    on();
    const people = { ...map, names: [{ id: "n_1", name: "Plant lovers in flats", kind: "audience" }, { id: "n_2", name: "Offices", kind: "audience" }] } as unknown as BrandMap;
    const strategy = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 100, brandTone: "BOLD_CHALLENGER", customToneInstructions: " Say we,\nnot I. ", chosen: ["tone"] };
    const s = await read(shop("festival", { strategy }), { brandMap: async () => people });
    expect(ideaFacts(s)).toContain("Who the brand is for (this idea may be for only some of them): Plant lovers in flats; Offices");
    expect(voiceText(s).split("\n")).toEqual(["Tone picked for this idea, to keep to wherever the brand's voice differs: bold, confident and witty", "Notes on this idea's tone: Say we, not I.", expect.stringContaining("Warm and plain.")]);
    // The map's sentence is among the brand's facts already.
    const line = await read(shop("festival"), { brandMap: async () => ({ ...map, names: [] }) });
    expect(line.offer!.audience).toEqual({ from: "brand_line", words: ["A plant shop in Leeds."] });
    expect(ideaFacts(line)).not.toMatch(/for only some|Who it's for/);
  });

  it("is nothing at all while the switch is off, so the page is written as it was", async () => {
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    const s = await read(shop("milkshakes", { strategy: { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 1, brandTone: "BOLD_CHALLENGER", customToneInstructions: "Say we.", chosen: ["tone"] } }));
    expect(s.offer).toBeNull();
    expect(ideaFacts(s)).toBe("Heading: Organic milkshakes");
    expect(voiceText(s)).not.toMatch(/Tone picked|Notes on/);
    expect(claimRule(s, "8.")).toBe("");
  });
});
