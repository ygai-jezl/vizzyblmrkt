import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveBrandMap } from "@/lib/brandMap/store";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { BrandMapDecidedSchema, brandMapDocId } from "@/lib/types/brandMap";
import { BrandToneType, CampaignGoalType, TargetAudienceType, type Campaign, type Strategy } from "@/lib/types/campaign";
import { MAX_PEOPLE, audienceWith, brandAudience, ideaAudience, ownWords, readIdeaAudience } from "./audience";
import { AUDIENCE_WORDS, GOAL_WORDS, TONE_WORDS } from "./strategyWords";
import { SEVEN_IDEAS } from "./testing/sevenIdeas";

// What Settings shows reads the tenant and the default store.
const store = vi.hoisted(() => ({ db: null as unknown, voice: null as { summary: string } | null }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/tenant/registry", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant/registry")>()),
  getTenantById: async (tenantId: string) => ({ tenantId, brandVoice: store.voice }),
}));

const brand = (id: string): TenantContext => ({ tenantId: `ten_${id}`, region: "us", source: "idtoken", userId: "usr_1", email: "admin@example.com", role: "admin" });
const ACME = brand("acme");
const OTHER = brand("other");
/** An idea as every one made before this was stored: for developers, picked by nobody. */
const OLD: Strategy = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER" };

let db: FakeFirestore;
let made = 0;
/** Save a brand map with these people and this sentence, as a person does on the Brand map page. */
async function saveMap(ctx: TenantContext, map: { people?: string[]; line?: string; products?: string[] }) {
  const named = (kind: "audience" | "product") => (name: string) => ({ id: `n_${String((made += 1)).padStart(8, "0")}`, name, kind });
  const decided = BrandMapDecidedSchema.parse({
    identity: { name: "Acme", statement: map.line ?? "" },
    names: [...(map.products ?? []).map(named("product")), ...(map.people ?? []).map(named("audience"))],
  });
  const r = await saveBrandMap(ctx, { baseRev: 0, decided }, { db });
  expect(r.ok).toBe(true);
}

beforeEach(() => {
  db = new FakeFirestore();
  store.db = db;
  store.voice = null;
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("who an idea is for", () => {
  it("takes what a person picked for the idea first, in plain words, and doesn't read the brand map", async () => {
    await saveMap(ACME, { people: ["Dog owners"], line: "Acme bakes biscuits for dogs." });
    const read = vi.spyOn(db, "collection");
    const strategy: Strategy = { ...OLD, chosen: ["audience"] };
    expect(await ideaAudience(ACME, { strategy }, db)).toEqual({ from: "idea", words: ["developers and technical founders"] });
    expect(await ideaAudience(ACME, { strategy: { ...OLD, targetAudience: "GENERAL_CONSUMERS" } }, db)).toEqual({ from: "idea", words: ["the general public"] });
    expect(read).not.toHaveBeenCalled();
  });

  it("takes the idea's own line before anything else, once ideas say who they're for", async () => {
    await saveMap(ACME, { people: ["Dog owners"] });
    const picked: Strategy = { ...OLD, chosen: ["audience"] };
    const says = (more: object = {}) => ({ strategy: picked, idea: { status: "testing", offer: { audience: "Owners whose dogs can't eat meat" }, ...more } }) as unknown as Campaign;
    const fallsBack = { from: "idea", words: ["developers and technical founders"] };
    // Off, the line is read by nothing.
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    expect(await ideaAudience(ACME, says(), db)).toEqual(fallsBack);
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    const line = { from: "idea_line", words: ["Owners whose dogs can't eat meat"] };
    expect(await readIdeaAudience(ACME, says(), db)).toEqual({ audience: line, unread: false });
    expect(audienceWith(says(), null)).toEqual(line);
    // With no line, or on a plain list, whoever stood in still does.
    expect(await ideaAudience(ACME, says({ offer: { what: "Biscuits for dogs" } }), db)).toEqual(fallsBack);
    expect(await ideaAudience(ACME, says({ justAList: true }), db)).toEqual(fallsBack);
    expect(await ideaAudience(ACME, { strategy: OLD, idea: { status: "testing", offer: { audience: null } } } as unknown as Campaign, db)).toEqual({ from: "brand_map", words: ["Dog owners"] });
  });

  it("then takes the people on the brand map, for every kind of idea", async () => {
    for (const idea of SEVEN_IDEAS) {
      const ctx = brand(idea.key);
      await saveMap(ctx, { people: idea.people, line: idea.line, products: [idea.name] });
      expect(await ideaAudience(ctx, { strategy: OLD }, db), idea.key).toEqual({ from: "brand_map", words: idea.people });
      expect(await ideaAudience(ctx, {}, db), idea.key).toEqual({ from: "brand_map", words: idea.people });
    }
  });

  it("then the brand map's sentence about the brand", async () => {
    await saveMap(ACME, { line: "Acme bakes biscuits for dogs that can't eat meat.", products: ["Vegan dog biscuits"] });
    expect(await ideaAudience(ACME, { strategy: OLD }, db)).toEqual({ from: "brand_line", words: ["Acme bakes biscuits for dogs that can't eat meat."] });
  });

  it("says nothing when nobody has said", async () => {
    expect(await ideaAudience(ACME, { strategy: OLD }, db)).toBeNull();
    await saveMap(ACME, { products: ["Vegan dog biscuits"] });
    expect(await ideaAudience(ACME, { strategy: OLD }, db)).toBeNull();
  });

  it("never gives another brand's words", async () => {
    await saveMap(OTHER, { people: ["Tax advisers"], line: "A tax return service." });
    expect(await ideaAudience(ACME, { strategy: OLD }, db)).toBeNull();
    await saveMap(ACME, { people: ["Dog owners"] });
    expect(await ideaAudience(ACME, { strategy: OLD }, db)).toEqual({ from: "brand_map", words: ["Dog owners"] });
  });

  it("leaves out a brand map that is switched off or that nobody saved", async () => {
    await saveMap(ACME, { people: ["Dog owners"] });
    vi.stubEnv("BRAND_MAP_ENABLED", "");
    expect(await brandAudience(ACME, db)).toEqual({ audience: null, unread: false });
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    const stored = db.raw("brand_maps", brandMapDocId(ACME.tenantId))!;
    db.seed("brand_maps", brandMapDocId(ACME.tenantId), { ...stored, rev: 0 });
    expect(await brandAudience(ACME, db)).toEqual({ audience: null, unread: false });
  });

  it("says when the brand map couldn't be read, never throws for it, and still takes a person's pick", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const picked = { strategy: { ...OLD, chosen: ["audience" as const] } };
    const couldNotLook = async (from: FakeFirestore) => {
      store.db = from;
      expect(await readIdeaAudience(ACME, { strategy: OLD }, from)).toEqual({ audience: null, unread: true });
      expect(await ideaAudience(ACME, { strategy: OLD }, from)).toBeNull();
      expect(await ownWords(ACME)).toMatchObject({ audience: null, unread: true, mapOn: true });
      expect(await readIdeaAudience(ACME, picked, from)).toEqual({ audience: { from: "idea", words: ["developers and technical founders"] }, unread: false });
    };
    // A map that doesn't read as one.
    db.seed("brand_maps", brandMapDocId(ACME.tenantId), { tenantId: ACME.tenantId, names: "not a map" });
    await couldNotLook(db);
    // The database is down.
    const down = new FakeFirestore();
    vi.spyOn(down, "collection").mockImplementation(() => {
      throw new Error("unavailable");
    });
    await couldNotLook(down);
    expect(warn).toHaveBeenCalledWith("[ideas] the brand map couldn't be read, so what we write leaves out who the idea is for");
    warn.mockRestore();
  });

  it("passes on up to 8 kinds of people, as the brand strategy does", async () => {
    const people = Array.from({ length: 12 }, (_, i) => `People ${i + 1}`);
    await saveMap(ACME, { people });
    expect((await ideaAudience(ACME, {}, db))!.words).toEqual(people.slice(0, MAX_PEOPLE));
  });
});

describe("what Settings says stands in for a pick", () => {
  it("gives the brand's words, whether there is a brand map to point to, and whether its voice is written", async () => {
    expect(await ownWords(ACME)).toEqual({ audience: null, unread: false, mapOn: true, voice: false });
    await saveMap(ACME, { people: ["Dog owners"] });
    store.voice = { summary: "Warm and plain" };
    expect(await ownWords(ACME)).toEqual({ audience: { from: "brand_map", words: ["Dog owners"] }, unread: false, mapOn: true, voice: true });
    vi.stubEnv("BRAND_MAP_ENABLED", "");
    expect(await ownWords(ACME)).toEqual({ audience: null, unread: false, mapOn: false, voice: true });
  });
});

describe("a goal, an audience and a tone in words", () => {
  it("has words for every one, and never a code", () => {
    expect(Object.keys(GOAL_WORDS).sort()).toEqual([...CampaignGoalType.options].sort());
    expect(Object.keys(AUDIENCE_WORDS).sort()).toEqual([...TargetAudienceType.options].sort());
    expect(Object.keys(TONE_WORDS).sort()).toEqual([...BrandToneType.options].sort());
    for (const words of [GOAL_WORDS, AUDIENCE_WORDS, TONE_WORDS].flatMap((w) => Object.values(w))) expect(words).toMatch(/^[a-z][a-z ,]+$/);
  });
});
