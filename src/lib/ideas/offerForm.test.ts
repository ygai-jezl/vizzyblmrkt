import { describe, expect, it } from "vitest";
import type { IdeaOffer } from "@/lib/types/campaign";
import type { OfferDraft } from "./draftOffer";
import { mergeOffer, OfferChangeSchema } from "./offer";
import { changeOf, EMPTY_FORM, formOf, stillSaid, withClaims, withDraft, wordsKey, yesCountOf, yesNeedsNumber, type OfferForm } from "./offerForm";
import { SEVEN_IDEAS } from "./testing/sevenIdeas";

const who = { userId: "usr_admin", nowIso: "2026-12-31T10:00:00.000Z" };
const typed = (over: Partial<OfferForm>): OfferForm => ({ ...EMPTY_FORM, ...over });
const DRAFT: OfferDraft = { run: "shop", what: "Milkshakes in glass bottles", audience: "Cafés", price: null, yes: null, then: ["Ordered", "Ordered again"], claims: ["organic"] };

describe("the lines while they're typed", () => {
  it.each(SEVEN_IDEAS)("$key: open the lines, change nothing, and the same is saved", ({ offer, name }) => {
    const kept = mergeOffer(undefined, OfferChangeSchema.parse(offer), who);
    const change = OfferChangeSchema.parse(changeOf(formOf(kept, name), name));
    expect(mergeOffer(kept, change, { userId: "usr_other", nowIso: "2027-01-04T00:00:00.000Z" })).toEqual({ ...kept, claims: kept.claims ?? null });
  });

  it("everything it makes is something a save takes, however little is typed", () => {
    for (const form of [EMPTY_FORM, typed({ what: "  Dog\nbiscuits " }), typed({ yesWords: "people order" }), typed({ yesCount: "30" }), typed({ then: [{ label: " " }, { label: "Ordered" }] }), typed({ claims: [{ word: "organic", has: true, proof: " " }] })]) {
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
  it("go with the save only once these words have been looked at", () => {
    const form = typed({ what: "Milkshakes", claims: [{ word: "organic", has: true, proof: "Certified" }] });
    expect(changeOf(form, "Shakes")).not.toHaveProperty("claims");
    const looked = { ...form, looked: wordsKey(form, "Shakes") };
    expect(changeOf(looked, "Shakes").claims).toEqual([{ word: "organic", proof: "Certified" }]);
    expect(changeOf({ ...looked, what: "Milkshakes!" }, "shakes")).toHaveProperty("claims");
    expect(changeOf({ ...looked, what: "Creamy milkshakes" }, "Shakes")).not.toHaveProperty("claims");
    expect(changeOf(looked, "Organic shakes")).not.toHaveProperty("claims");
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
    expect(formOf(offer, "Shakes").looked).toBeNull();
    expect(formOf({ ...offer, unchecked: true }, "Shakes").looked).toBeNull();
    expect(formOf({ ...offer, unchecked: false }, "Shakes").looked).not.toBeNull();
  });
});
