import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { IdeaSchema, OFFER_LIMITS, type Campaign, type IdeaOffer } from "@/lib/types/campaign";
import { ideasRun, mergeOffer, OfferChangeSchema, offerOf, offerToTell, type OfferChange } from "./offer";
import { startWords, thenLine, yesLine } from "./offerWords";
import { IdeaChangeSchema, setIdea } from "./service";
import { madeUp, SEVEN_IDEAS } from "./testing/sevenIdeas";
import { isUnchecked, wordsKey } from "./wordsKey";

const admin: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const T1 = "2026-12-31T10:00:00.000Z";
const T2 = "2027-01-04T09:00:00.000Z";
const who = { userId: "usr_admin", nowIso: T1 };

function world(idea: Record<string, unknown> = { status: "testing" }): FakeFirestore {
  const db = new FakeFirestore();
  db.seed("campaigns", "the-idea", { tenantId: "ten_A", waitlistName: "The idea", createdAt: T1, idea });
  return db;
}
const storedOffer = (db: FakeFirestore) => (db.raw("campaigns", "the-idea")?.idea as { offer?: IdeaOffer } | undefined)?.offer;
const save = (db: FakeFirestore, offer: unknown, nowIso = T1) => setIdea(admin, "the-idea", IdeaChangeSchema.parse({ offer }), { db, nowIso });

beforeEach(() => {
  vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
  vi.stubEnv("IDEA_OFFER_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("saving what an idea is", () => {
  it.each(SEVEN_IDEAS)("keeps every line of the $key as it was typed", async ({ offer }) => {
    const db = world();
    expect(await save(db, offer)).toMatchObject({ ok: true, changed: true });
    const kept = storedOffer(db)!;
    expect(kept).toMatchObject({ run: offer.run, what: offer.what, audience: offer.audience, price: offer.price, yes: offer.yes });
    expect(kept.then!.map((s) => s.label)).toEqual(offer.then!.map((s) => s.label));
    expect(new Set(kept.then!.map((s) => s.id)).size).toBe(offer.then!.length);
    expect(kept.claims ?? []).toEqual((offer.claims ?? []).map((c) => ({ ...c, by: "usr_admin", at: T1 })));
    // What is kept is what the stored shape allows, and what readers are given.
    expect(IdeaSchema.parse(db.raw("campaigns", "the-idea")!.idea).offer).toEqual(kept);
    expect(offerOf(db.raw("campaigns", "the-idea") as unknown as Campaign)).toEqual(kept);
  });

  it("changes one line and leaves the rest, and its steps keep their ids", async () => {
    const db = world();
    await save(db, madeUp("biscuits").offer);
    const before = storedOffer(db)!;
    await save(db, { price: "£14 a box", claims: [{ word: "Vegan", proof: "Every ingredient is a plant, and it's on the label." }] }, T2);
    expect(storedOffer(db)).toEqual({ ...before, price: "£14 a box", claims: [{ ...before.claims![0]!, word: "Vegan" }] });
    const [ordered] = before.then!;
    await save(db, { then: [{ label: "Tasted" }, { id: ordered!.id, label: "Bought a box" }] }, T2);
    const steps = storedOffer(db)!.then!;
    expect(steps[1]).toEqual({ id: ordered!.id, label: "Bought a box" });
    expect(before.then!.map((s) => s.id)).not.toContain(steps[0]!.id);
    expect(storedOffer(db)).toMatchObject({ what: before.what, audience: before.audience, yes: before.yes });
  });

  it("clears a line with null or blanks, and never leaves an old one behind", async () => {
    const db = world();
    await save(db, madeUp("shirts").offer);
    await save(db, { what: "Shirts", price: "   ", audience: null, yes: null, then: [], claimsOff: madeUp("shirts").offer.claims!.map(({ word, proof }) => ({ word, proof })) }, T2);
    expect(storedOffer(db)).toMatchObject({ what: "Shirts", price: null, audience: null, yes: null, then: null, claims: null });
  });

  it("writes nothing when nothing moved", async () => {
    const db = world();
    await save(db, madeUp("app").offer);
    const steps = storedOffer(db)!.then!;
    expect(await save(db, { ...madeUp("app").offer, then: steps }, T2)).toMatchObject({ ok: true, changed: false });
  });

  it("keeps the status, hypothesis and outcome when only the lines change, and makes no event for them", async () => {
    const db = world({ status: "testing", hypothesis: "They'll pay.", outcome: "Not yet." });
    await save(db, { what: "Dog biscuits" });
    expect(db.raw("campaigns", "the-idea")!.idea).toMatchObject({ status: "testing", hypothesis: "They'll pay.", outcome: "Not yet." });
    expect(db.dump("ontology_events")).toHaveLength(0);
  });

  it("stores nothing, and reads nothing, while the switch is off", async () => {
    const db = world({ status: "testing", offer: { what: "Dog biscuits" } });
    for (const off of ["", "false", "1"]) {
      vi.stubEnv("IDEA_OFFER_ENABLED", off);
      expect(await save(db, { what: "Something else" })).toEqual({ ok: false, status: 400, error: "offer_off" });
      expect(offerOf(db.raw("campaigns", "the-idea") as unknown as Campaign)).toBeNull();
    }
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "");
    expect(await save(db, { what: "Something else" })).toMatchObject({ error: "offer_off" });
    expect(storedOffer(db)).toEqual({ what: "Dog biscuits" });
  });

  it("never reaches another brand's idea", async () => {
    const db = world();
    expect(await setIdea({ ...admin, tenantId: "ten_B" }, "the-idea", { offer: { what: "Theirs" } }, { db })).toMatchObject({ status: 404 });
    expect(storedOffer(db)).toBeUndefined();
  });
});

describe("a word that needs proof", () => {
  const claim = (word: string, proof: string | null) => ({ word, proof });

  it("keeps who answered and when until the proof changes", () => {
    const first = mergeOffer(undefined, { claims: [claim("organic", null)] }, who);
    const same = mergeOffer(first, { claims: [claim("organic", null)] }, { userId: "usr_other", nowIso: T2 });
    expect(same.claims).toEqual([{ word: "organic", proof: null, by: "usr_admin", at: T1 }]);
    const proven = mergeOffer(first, { claims: [claim("Organic", "Certified in 2026")] }, { userId: "usr_other", nowIso: T2 });
    expect(proven.claims).toEqual([{ word: "Organic", proof: "Certified in 2026", by: "usr_other", at: T2 }]);
  });

  it("keeps a word once, however it is written", () => {
    expect(mergeOffer(undefined, { claims: [claim("organic", null), claim("Organic", "Certified")] }, who).claims).toHaveLength(1);
  });

  it("a word only found joins the list, and never replaces an answer somebody gave", () => {
    const answered = mergeOffer({ what: "Organic milkshakes" }, { claims: [claim("organic", "Certified in 2026")] }, who);
    const found = mergeOffer(answered, { claimsFound: ["Organic", "award winning"] }, { userId: "usr_other", nowIso: T2 });
    expect(found.claims).toEqual([
      { word: "organic", proof: "Certified in 2026", by: "usr_admin", at: T1 },
      { word: "award winning", proof: null, by: "usr_other", at: T2 },
    ]);
  });

  it("a word taken off the list needs another look when it is typed again", () => {
    const name = "Shakes";
    const key = wordsKey({ what: "Organic milkshakes" }, name);
    const start = mergeOffer(undefined, { what: "Organic milkshakes", claimsFound: ["organic"], looked: key }, who, name);
    expect(isUnchecked(start, name)).toBe(false);
    const off = mergeOffer(start, { what: "Milkshakes", claimsOff: [claim("organic", null)] }, who, name);
    expect(off.claims).toBeNull();
    const again = mergeOffer(off, { what: "Organic milkshakes" }, who, name);
    expect(isUnchecked(again, name)).toBe(true);
  });

  it("a word stays on the list while the lines or the name say it, whatever an older page shows", () => {
    const start = mergeOffer(undefined, { what: "Milkshakes", claimsFound: ["organic"] }, who, "Shakes");
    const theirs = { what: "Organic milkshakes", looked: wordsKey({ what: "Organic milkshakes" }, "Shakes") };
    const both = mergeOffer(mergeOffer(start, theirs, who, "Shakes"), { claimsOff: [claim("organic", null)] }, { userId: "usr_other", nowIso: T2 }, "Shakes");
    expect(both.claims).toMatchObject([{ word: "organic", proof: null }]);
    expect(isUnchecked(both, "Shakes")).toBe(false);
    expect(mergeOffer(start, { claimsOff: [claim("organic", null)] }, who, "Organic shakes").claims).toHaveLength(1);
    expect(mergeOffer(start, { claimsOff: [claim("organic", null)] }, who, "Shakes").claims).toBeNull();
  });

  it("a word somebody has proved since stays, though an older page takes it off", () => {
    const start = mergeOffer(undefined, { what: "Milkshakes", claimsFound: ["vegan"] }, who, "Shakes");
    const proved = mergeOffer(start, { claims: [claim("vegan", "On the label")] }, { userId: "usr_other", nowIso: T2 }, "Shakes");
    expect(mergeOffer(proved, { claimsOff: [claim("vegan", null)] }, who, "Shakes").claims).toEqual(proved.claims);
    expect(mergeOffer(proved, { claimsOff: [claim("Vegan", "On the label")] }, who, "Shakes").claims).toBeNull();
  });

  it("says the words haven't been looked at once they, or the idea's name, are any others", () => {
    const name = "Shakes";
    const looked = mergeOffer(undefined, { what: "Milkshakes", looked: wordsKey({ what: "Milkshakes" }, name) }, who, name);
    expect(isUnchecked(looked, name)).toBe(false);
    expect(isUnchecked(looked, "Organic shakes")).toBe(true);
    expect(isUnchecked(mergeOffer(looked, { what: "Organic milkshakes" }, who, name), name)).toBe(true);
    expect(isUnchecked(mergeOffer(looked, { yes: { count: 5, words: "cafés take a crate" } }, who, name), name)).toBe(false);
    // Nothing there to look at, and the words back as they were when somebody looked.
    expect(isUnchecked(mergeOffer(looked, { what: null }, who, name), name)).toBe(false);
    expect(isUnchecked(mergeOffer(mergeOffer(looked, { what: "Crates" }, who, name), { what: "milkshakes" }, who, name), name)).toBe(false);
  });

  it("an answer given while nobody could look is kept, and the words still count as not looked at", () => {
    const kept = mergeOffer({ what: "Milkshakes", claims: null }, { what: "Organic milkshakes", claims: [claim("organic", "Certified in 2026")] }, who);
    expect(kept.claims).toMatchObject([{ word: "organic", proof: "Certified in 2026" }]);
    expect(isUnchecked(kept, "")).toBe(true);
  });

  it("two people changing different things both keep theirs, and words neither looked at aren't passed", () => {
    const start = mergeOffer(undefined, { what: "Milkshakes", price: "£42 a crate", claims: [claim("organic", null), claim("vegan", null)] }, who);
    const first = mergeOffer(start, { what: "Organic milkshakes", claims: [claim("organic", "Certified in 2026")], looked: wordsKey({ what: "Organic milkshakes", price: "£42 a crate" }, "") }, who);
    expect(isUnchecked(first, "")).toBe(false);
    // The second page still shows the first words. Vizzy looked at those, with another price.
    const second = mergeOffer(first, { price: "£40, the best in town", claims: [claim("vegan", "On the label")], looked: wordsKey({ what: "Milkshakes", price: "£40, the best in town" }, "") }, { userId: "usr_other", nowIso: T2 });
    expect(second).toMatchObject({ what: "Organic milkshakes", price: "£40, the best in town" });
    expect(second.claims).toEqual([
      { word: "organic", proof: "Certified in 2026", by: "usr_admin", at: T1 },
      { word: "vegan", proof: "On the label", by: "usr_other", at: T2 },
    ]);
    expect(isUnchecked(second, "")).toBe(true);
  });

  it("with more words than there is room for, keeps the first and never says they were all looked at", () => {
    const many = (n: number, from = 0) => Array.from({ length: n }, (_, i) => claim(`word ${i + from}`, null));
    const looked = wordsKey({ what: "Milkshakes" }, "");
    const full = mergeOffer(undefined, { what: "Milkshakes", claims: many(OFFER_LIMITS.claims), looked }, who);
    expect(isUnchecked(full, "")).toBe(false);
    const over = mergeOffer(full, { claims: many(2, 100), looked }, who);
    expect(over.claims).toHaveLength(OFFER_LIMITS.claims);
    expect(isUnchecked(over, "")).toBe(true);
    // One taken off makes room again.
    expect(isUnchecked(mergeOffer(over, { claimsOff: [claim("Word 0", null)], claims: many(1, 100), looked }, who), "")).toBe(false);
  });
});

describe("what a change may set", () => {
  const ok = (offer: unknown) => OfferChangeSchema.safeParse(offer).success;

  it("makes every line one line, and counts its letters after that", () => {
    expect(OfferChangeSchema.parse({ what: "  Milkshakes\n\nin   bottles " })).toEqual({ what: "Milkshakes in bottles" });
    expect(ok({ what: `${"a".repeat(OFFER_LIMITS.what)}   ` })).toBe(true);
    expect(ok({ what: "a".repeat(OFFER_LIMITS.what + 1) })).toBe(false);
  });

  it("refuses what no screen sends", () => {
    for (const bad of [
      {},
      { kind: "app" },
      { run: "charity" },
      { yes: { count: 0, words: "people" } },
      { yes: { count: 2.5, words: "people" } },
      { yes: { count: 3, words: " " } },
      { then: [{ label: "" }] },
      { then: [{ id: "somebody-elses", label: "Ordered" }] },
      { then: Array.from({ length: OFFER_LIMITS.steps + 1 }, (_, i) => ({ label: `Step ${i}` })) },
      { claims: [{ word: "organic", proof: null, by: "usr_other" }] },
      { claims: null },
      { unchecked: false },
    ])
      expect(ok(bad), JSON.stringify(bad)).toBe(false);
  });

  it("gives a step it doesn't know a new id, and never keeps one twice", () => {
    const was = mergeOffer(undefined, { then: [{ label: "Booked" }] }, who);
    const id = was.then![0]!.id;
    const asked: OfferChange = { then: [{ id, label: "Booked" }, { id, label: "Came back" }, { id: "st_00000000", label: "Told a friend" }] };
    const ids = mergeOffer(was, asked, who).then!.map((s) => s.id);
    expect(ids[0]).toBe(id);
    expect(new Set([...ids, "st_00000000"]).size).toBe(4);
  });
});

describe("who reads the lines", () => {
  it("a plain list has none, and nor does an idea with nothing filled in", () => {
    const idea = (i: Record<string, unknown>) => ({ idea: i }) as unknown as Campaign;
    expect(offerOf(idea({ justAList: true, offer: { what: "Our newsletter" } }))).toBeNull();
    expect(offerOf(idea({ offer: { run: "shop", what: null, then: null, looked: "|||" } }))).toBeNull();
    expect(offerOf({} as Campaign)).toBeNull();
  });

  it("starts an app, a shop and a service with their own words, and offers a festival no steps", () => {
    expect([startWords("app"), startWords("shop"), startWords("service")].map((w) => thenLine(w.steps.map((label, i) => ({ id: `${i}`, label }))))).toEqual([
      "Signed up, then Activated",
      "Ordered, then Ordered again",
      "Booked, then Came back",
    ]);
    expect(startWords(null).steps).toEqual([]);
    expect(yesLine({ count: 1200, words: "people say they'll come" })).toBe("1,200 people say they'll come");
  });
});

describe("what a writer is told of the lines", () => {
  const stored = (offer: OfferChange, more: object = {}) => ({ idea: { status: "testing", offer: mergeOffer(undefined, offer, who), ...more } }) as unknown as Campaign;

  it.each(SEVEN_IDEAS)("is what the $key is, its price and its claims, never what a yes is or the steps after", ({ offer }) => {
    const told = offerToTell(stored(offer))!;
    expect(Object.keys(told).sort()).toEqual(["price", "proven", "unproven", "what"]);
    expect(told).toMatchObject({ what: offer.what, price: offer.price });
    const text = JSON.stringify(told);
    expect(text).not.toContain(offer.yes!.words);
    for (const step of offer.then!) expect(text).not.toContain(step.label);
  });

  it("keeps the words with proof apart from the words with none", () => {
    expect(offerToTell(stored({ what: "Biscuits", claims: [{ word: "vegan", proof: "Every ingredient is a plant." }, { word: "organic", proof: null }] }))).toEqual({
      what: "Biscuits",
      price: null,
      proven: [{ word: "vegan", proof: "Every ingredient is a plant." }],
      unproven: ["organic"],
    });
  });

  it("is nothing for an idea that says nothing a writer needs, a plain list, or with the switch off", () => {
    expect(offerToTell({} as Campaign)).toBeNull();
    expect(offerToTell(stored({ audience: "Cafés", yes: { count: 5, words: "cafés take a crate" } }))).toBeNull();
    expect(offerToTell(stored(madeUp("milkshakes").offer, { justAList: true }))).toBeNull();
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    expect(offerToTell(stored(madeUp("milkshakes").offer))).toBeNull();
  });
});

describe("what the brand's ideas say they are", () => {
  const idea = (key: string, more: object = {}) => ({ idea: { status: "testing", offer: mergeOffer(undefined, madeUp(key).offer, who), ...more } }) as unknown as Campaign;

  it("is the one they agree on, whatever an idea that hasn't said, is parked or is a plain list says", () => {
    expect(ideasRun([idea("biscuits"), idea("shirts")])).toBe("shop");
    expect(ideasRun([idea("groomer"), {} as Campaign, idea("app", { offer: { what: "An app" } }), idea("app", { status: "killed" }), idea("app", { status: "parked" }), idea("app", { justAList: true })])).toBe("service");
  });

  it("counts an idea that has said only that", () => {
    const only = { idea: { status: "testing", offer: { run: "shop" } } } as unknown as Campaign;
    expect(offerOf(only)).toBeNull();
    expect(ideasRun([only])).toBe("shop");
  });

  it("agrees there is no app when one is none of the three, such as a festival", () => {
    expect(ideasRun([idea("biscuits"), idea("festival")])).toBe("shop");
    expect(ideasRun([idea("festival"), idea("charity")])).toBe("none");
    expect(ideasRun([idea("festival"), idea("app")])).toBeUndefined();
  });

  it("is nothing where one is an app and another isn't, or with the switch off", () => {
    expect(ideasRun([idea("biscuits"), idea("app")])).toBeUndefined();
    expect(ideasRun([])).toBeUndefined();
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    expect(ideasRun([idea("biscuits")])).toBeUndefined();
  });
});
