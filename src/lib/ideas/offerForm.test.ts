import { describe, expect, it } from "vitest";
import { OFFER_LIMITS, type IdeaOffer } from "@/lib/types/campaign";
import type { OfferDraft } from "./draftOffer";
import { mergeOffer, OfferChangeSchema } from "./offer";
import { changeOf, EMPTY_FORM, formOf, saysSomething, stillSaid, withClaims, withDraft, yesCountOf, yesNeedsNumber, type OfferForm } from "./offerForm";
import { SEVEN_IDEAS } from "./testing/sevenIdeas";
import { isUnchecked, wordsKey } from "./wordsKey";

const who = { userId: "usr_admin", nowIso: "2026-12-31T10:00:00.000Z" };
const typed = (over: Partial<OfferForm>): OfferForm => ({ ...EMPTY_FORM, ...over });
const DRAFT: OfferDraft = { run: "shop", what: "Milkshakes in glass bottles", audience: "Cafés", price: null, yes: null, then: ["Ordered", "Ordered again"], claims: ["organic"] };

describe("the lines while they're typed", () => {
  it.each(SEVEN_IDEAS)("$key: open the lines, change nothing, and there is nothing to save", ({ offer, name }) => {
    const kept = mergeOffer(undefined, OfferChangeSchema.parse(offer), who, name);
    expect(changeOf(formOf(kept), name, kept)).toEqual({});
    // Filled in from nothing, the same lines are the whole change. One left empty isn't in it.
    const filled = Object.fromEntries((["what", "audience", "price", "yes"] as const).flatMap((k) => (kept[k] ? [[k, kept[k]]] : [])));
    const all = OfferChangeSchema.parse(changeOf({ ...formOf(kept), then: kept.then!.map(({ label }) => ({ label })) }, name));
    expect(mergeOffer(undefined, all, who, name)).toMatchObject({ run: kept.run, ...filled, then: kept.then?.map(({ label }) => ({ label })) ?? {} });
  });

  it("saves only what differs from the lines as they were opened", () => {
    const was: IdeaOffer = { run: "shop", what: "Milkshakes", price: "£42 a crate", claims: [{ word: "organic", proof: null, by: null, at: "" }, { word: "vegan", proof: "On the label", by: null, at: "" }] };
    const form = formOf(was);
    expect(changeOf({ ...form, price: "£40 a crate" }, "", was)).toEqual({ price: "£40 a crate" });
    expect(changeOf({ ...form, price: "" }, "", was)).toEqual({ price: null });
    expect(changeOf({ ...form, claims: [{ word: "Organic", has: true, proof: "Certified" }] }, "", was)).toEqual({ claims: [{ word: "Organic", proof: "Certified" }], claimsOff: ["vegan"] });
    expect(changeOf({ ...form, run: null }, "", was)).toEqual({ run: null });
  });

  it("everything left empty is nothing to save, and None of these goes with the lines it was left on", () => {
    expect(saysSomething(changeOf(EMPTY_FORM, "Shakes"))).toBe(false);
    expect(changeOf(typed({ what: "A food festival" }), "")).toEqual({ what: "A food festival", run: null });
    expect(changeOf(typed({ run: "app" }), "")).toEqual({ run: "app" });
  });

  it("everything it makes is something a save takes, however little is typed", () => {
    for (const form of [typed({ what: "  Dog\nbiscuits " }), typed({ yesCount: "30" }), typed({ then: [{ label: " " }, { label: "Ordered" }] }), typed({ claims: [{ word: "organic", has: true, proof: " " }] })]) {
      expect(OfferChangeSchema.safeParse(changeOf(form, "")).success, JSON.stringify(form)).toBe(true);
    }
    expect(changeOf(typed({ then: [{ label: " " }, { label: "Ordered" }] }), "").then).toEqual([{ label: "Ordered" }]);
    expect(changeOf(typed({ what: "Dog biscuits", yesCount: "1,200" }), "").yes).toEqual({ count: 1200, words: "people" });
  });

  it("keeps a yes only with a number, and says when one is missing", () => {
    expect(["30", "1,200", "1 200", "0", "30 people", "1.5", "-3", ""].map((yesCount) => yesCountOf({ yesCount }))).toEqual([30, 1200, 1200, null, null, null, null, null]);
    expect(yesNeedsNumber(typed({ yesWords: "people order" }))).toBe(true);
    expect(yesNeedsNumber(typed({ yesCount: "lots" }))).toBe(true);
    expect(yesNeedsNumber(typed({ yesCount: "30" }))).toBe(false);
    expect(yesNeedsNumber(EMPTY_FORM)).toBe(false);
  });
});

describe("words that need proof", () => {
  it("always go with the save, which says they were looked at only when these very words were", () => {
    const form = typed({ what: "Milkshakes", claims: [{ word: "organic", has: true, proof: "Certified" }] });
    const answer = [{ word: "organic", proof: "Certified" }];
    expect(changeOf(form, "Shakes")).toMatchObject({ claims: answer });
    expect(changeOf(form, "Shakes")).not.toHaveProperty("looked");
    const looked = { ...form, looked: wordsKey(form, "Shakes") };
    expect(changeOf(looked, "Shakes")).toMatchObject({ claims: answer, looked: looked.looked });
    expect(changeOf({ ...looked, what: "Milkshakes!" }, "shakes")).toHaveProperty("looked");
    expect(changeOf({ ...looked, what: "Creamy milkshakes" }, "Shakes")).not.toHaveProperty("looked");
    expect(changeOf(looked, "Organic shakes")).not.toHaveProperty("looked");
  });

  it("past the room there is, the rest aren't sent and the words don't count as looked at", () => {
    const claims = Array.from({ length: OFFER_LIMITS.claims + 3 }, (_, i) => ({ word: `word ${i}`, has: false, proof: "" }));
    const form = typed({ what: "Milkshakes", claims });
    const change = changeOf({ ...form, looked: wordsKey(form, "") }, "");
    expect(change.claims).toHaveLength(OFFER_LIMITS.claims);
    expect(change).not.toHaveProperty("looked");
    expect(OfferChangeSchema.safeParse(change).success).toBe(true);
  });

  it("a yes with no proof typed is still no proof", () => {
    const form = typed({ claims: [{ word: "organic", has: true, proof: "  " }] });
    expect(changeOf(form, "").claims).toEqual([{ word: "organic", proof: null }]);
  });

  it("an answer is never lost when Vizzy looks again, and a new word starts with none", () => {
    const answered = [{ word: "Organic", has: true, proof: "Certified" }];
    expect(withClaims(answered, ["organic", "award winning"])).toEqual([...answered, { word: "award winning", has: false, proof: "" }]);
  });

  it("can be taken off only once they are in neither the lines nor the name", () => {
    const form = typed({ what: "Milkshakes" });
    expect(stillSaid("organic", form, "Organic milkshakes")).toBe(true);
    expect(stillSaid("organic", form, "Milkshakes")).toBe(false);
  });
});

describe("what Vizzy read, in the form", () => {
  it("fills the lines and counts as looked at", () => {
    const form = withDraft(EMPTY_FORM, DRAFT, "Shakes");
    expect(form).toMatchObject({ run: "shop", what: "Milkshakes in glass bottles", audience: "Cafés", price: "", yesCount: "", then: [{ label: "Ordered" }, { label: "Ordered again" }], claims: [{ word: "organic", has: false, proof: "" }] });
    expect(changeOf(form, "Shakes").claims).toEqual([{ word: "organic", proof: null }]);
  });

  it("keeps what was typed where it found nothing, which then hasn't been looked at", () => {
    const form = withDraft(typed({ price: "£42, certified", then: [{ id: "st_aaaaaaaa", label: "First crate" }] }), DRAFT, "Shakes");
    expect(form).toMatchObject({ price: "£42, certified", then: [{ id: "st_aaaaaaaa", label: "First crate" }], looked: null });
  });

  it("an idea nobody has looked at since its words changed starts as not looked at", () => {
    const offer: IdeaOffer = { what: "Milkshakes" };
    expect(formOf(offer).looked).toBeNull();
    expect(isUnchecked(offer, "Shakes")).toBe(true);
    const looked = { ...offer, looked: wordsKey(offer, "Shakes") };
    expect(formOf(looked).looked).toBe(wordsKey(formOf(looked), "Shakes"));
    expect(isUnchecked(looked, "Shakes")).toBe(false);
  });
});
