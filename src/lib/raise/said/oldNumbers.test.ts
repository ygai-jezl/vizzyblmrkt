import { describe, expect, it } from "vitest";
import { block, slide } from "@/lib/raise/docs/testing/fixtures";
import { checkNumbers, numbersFrom, numbersOn, type DeckNumber } from "./oldNumbers";

/** Which figures an intro still says that its deck has changed since. Made-up brands and numbers. */

const num = (id: string, name: string, display: string): DeckNumber => ({ id, name, display });
const LIST = num("mb_waitlist", "People on the waitlist", "1,100");
const MRR = num("mb_revenue1", "Monthly recurring revenue", "£14,200 a month");
const says = (body: string, subject = "Acme") => ({ subject, body });
const old = (body: string, given: DeckNumber[], deck: DeckNumber[]) => checkNumbers(says(body), given, deck).old;

describe("an old number", () => {
  it("is one the words still say and the deck shows otherwise now", () => {
    expect(old("Hi Jo, 1,100 people are waiting for Acme.", [LIST, MRR], [{ ...LIST, display: "1,240" }, MRR])).toEqual([{ name: "People on the waitlist", was: "1,100", now: "1,240" }]);
  });

  it("is found in the subject too, and however it was written", () => {
    expect(checkNumbers(says("Hi Jo.", "1100 people want Acme"), [LIST], [{ ...LIST, display: "1,240" }]).old).toHaveLength(1);
    for (const body of ["We make £14.2k a month.", "We make £14,200.", "Revenue is 14,200 a month."]) expect(old(body, [MRR], [{ ...MRR, display: "£15,800 a month" }]), body).toHaveLength(1);
  });

  it("isn't one the words never said, or say no more", () => {
    expect(old("Hi Jo, could I send you our deck?", [LIST], [{ ...LIST, display: "1,240" }])).toEqual([]);
    expect(old("Hi Jo, 1,240 people are waiting.", [LIST], [{ ...LIST, display: "1,240" }])).toEqual([]);
    expect(old("From 1,100 to 1,240 people in a month.", [LIST], [{ ...LIST, display: "1,240" }])).toEqual([]);
  });

  it("isn't one that only reads differently on the deck", () => {
    expect(old("We make £14,200 a month.", [MRR], [{ ...MRR, display: "£14.2k a month" }])).toEqual([]);
  });

  it("isn't a part of another figure, a date or a year", () => {
    const day = num("mb_twentysix", "Clinics using it", "26");
    expect(old("4,126 people since 26 Nov.", [day], [{ ...day, display: "31" }])).toEqual([]);
  });

  it("isn't said to be old while another number with that figure still stands", () => {
    const users = num("mb_users001", "People using it weekly", "1,100");
    expect(old("1,100 people use Acme every week.", [LIST, users], [{ ...LIST, display: "1,240" }, users])).toEqual([]);
    // Both moved: both are named.
    expect(old("1,100 people use Acme.", [LIST, users], [{ ...LIST, display: "1,240" }, { ...users, display: "1,300" }]).map((o) => o.now)).toEqual(["1,240", "1,300"]);
  });

  it("keeps to its own number when two swap figures", () => {
    const paying = num("mb_paying01", "Paying shops", "50");
    expect(old("100 people are waiting.", [{ ...LIST, display: "100" }, paying], [{ ...LIST, display: "200" }, { ...paying, display: "100" }])).toEqual([{ name: "People on the waitlist", was: "100", now: "200" }]);
  });

  it("is followed by name when a rewrite made it a new block, but not when two have that name", () => {
    expect(old("1,100 people are waiting.", [LIST], [{ ...LIST, id: "mb_new00001", display: "1,240" }])).toEqual([{ name: "People on the waitlist", was: "1,100", now: "1,240" }]);
    expect(old("1,100 people are waiting.", [LIST], [{ ...LIST, id: "mb_new00001", display: "1,240" }, { ...LIST, id: "mb_new00002", display: "300" }])).toEqual([{ name: "People on the waitlist", was: "1,100", now: null }]);
  });

  it("says the deck doesn't show it any more when it was taken out", () => {
    expect(old("1,100 people are waiting.", [LIST], [MRR])).toEqual([{ name: "People on the waitlist", was: "1,100", now: null }]);
  });

  it("is named once when the deck had it twice", () => {
    expect(old("1,100 people are waiting.", [LIST, { ...LIST, id: "mb_again001" }], [{ ...LIST, display: "1,240" }, { ...LIST, id: "mb_again001", display: "1,240" }])).toHaveLength(1);
  });

  it("minds the currency, and any of the ones a deck can be in", () => {
    const cad = num("mb_revenue2", "Monthly recurring revenue", "C$14,200 a month");
    expect(old("We make C$14,200 a month.", [cad], [{ ...cad, display: "C$15,000 a month" }])).toHaveLength(1);
    expect(old("You write cheques from £14,200.", [cad], [{ ...cad, display: "C$15,000 a month" }])).toEqual([]);
  });

  it("needs every part of a figure written in two parts, as with a space between thousands", () => {
    const fr = num("mb_waitlist", "Personnes inscrites", "1 100");
    expect(old("1 personne nous a écrit.", [fr], [{ ...fr, display: "1 240" }])).toEqual([]);
    expect(old("1 100 personnes attendent.", [fr], [{ ...fr, display: "1 240" }])).toHaveLength(1);
  });
});

describe("a deck that can't be read", () => {
  it("leaves the numbers unchecked, but only when the draft says one", () => {
    expect(checkNumbers(says("1,100 people are waiting."), [LIST], null)).toEqual({ old: [], unchecked: true });
    expect(checkNumbers(says("Could I send you our deck?"), [LIST], null)).toEqual({ old: [], unchecked: false });
  });
});

describe("what a draft keeps", () => {
  const deck = (blocks: Parameters<typeof block>[0][]) => ({ id: "rd_seed00000001", version: 3, current: { title: "Acme", slides: [slide({ blocks: blocks.map(block) })] } }) as never;
  it("is the deck, its version and the numbers it was given, with no value or None left out", () => {
    expect(numbersFrom(deck([{ id: "mb_aaaaaaa1", name: "A", display: "1" }, { id: "mb_aaaaaaa2", value: null, display: "No data" }, { id: "mb_aaaaaaa3", none: true, value: 0, display: "None" }, { id: "mb_aaaaaaa4", name: "B", display: "2" }]), 4)).toEqual({
      docId: "rd_seed00000001",
      n: 3,
      numbers: [
        { id: "mb_aaaaaaa1", name: "A", display: "1" },
        { id: "mb_aaaaaaa4", name: "B", display: "2" },
      ],
    });
  });
  it("is nothing with no deck or no numbers, and never more than asked for", () => {
    expect(numbersFrom(null, 4)).toBeUndefined();
    expect(numbersFrom(deck([]), 4)).toBeUndefined();
    const five = deck([1, 2, 3, 4, 5].map((i) => ({ id: `mb_aaaaaaa${i}`, display: String(i) })));
    expect(numbersFrom(five, 4)!.numbers).toHaveLength(4);
    expect(numbersOn(five)).toHaveLength(5);
  });
});
