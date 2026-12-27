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
    expect(old("Hi Jo, 1,100 people are waiting for Acme.", [LIST, MRR], [{ ...LIST, display: "1,240" }, MRR])).toEqual([{ name: "People on the waitlist", was: "1,100", now: "1,240", beside: false }]);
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
    expect(old("100 people are waiting.", [{ ...LIST, display: "100" }, paying], [{ ...LIST, display: "200" }, { ...paying, display: "100" }])).toMatchObject([{ name: "People on the waitlist", was: "100", now: "200" }]);
  });

  it("is followed by name when a rewrite made it a new block, on one slide or two", () => {
    const [a, b] = [{ ...LIST, id: "mb_new00001" }, { ...LIST, id: "mb_new00002" }];
    const now = (...deck: DeckNumber[]) => old("1,100 people are waiting.", [LIST], deck).map((o) => o.now);
    expect(now({ ...a, display: "1,240" })).toEqual(["1,240"]);
    expect(now(a, b)).toEqual([]);
    expect(now({ ...a, display: "1,240" }, { ...b, display: "1,240" })).toEqual(["1,240"]);
    // The deck still shows the old one on a slide: it stands.
    expect(now({ ...a, display: "1,240" }, b)).toEqual([]);
  });

  it("isn't a length of time that happens to have its figure", () => {
    const paying = num("mb_paying01", "Paying customers", "12");
    const more = [{ ...paying, display: "15" }];
    for (const body of ["1,100 sign-ups in the 12 weeks to 26 Nov.", "Do you have 12 minutes next week?", "12 minutes of your time?", "A 12-month plan, 6 to 12 hours a week."]) expect(old(body, [paying], more), body).toEqual([]);
    expect(old("Support is 24/7.", [{ ...paying, display: "7" }], more)).toEqual([]);
    expect(old("12 paying customers in the last 12 weeks.", [paying], more).map((o) => o.now)).toEqual(["15"]);
  });

  it("is one that counts time only where the words count the same time", () => {
    const runway = num("mb_runway01", "Months of runway", "12");
    const saved = num("mb_saved001", "Average hours saved a week", "6 hours");
    expect(old("We have 12 months of runway.", [runway], [{ ...runway, display: "9" }]).map((o) => o.now)).toEqual(["9"]);
    expect(old("12 paying customers in 12 weeks.", [runway], [{ ...runway, display: "9" }])).toEqual([]);
    expect(old("It saves a clinic 6 hours a week.", [saved], [{ ...saved, display: "8 hours" }])).toHaveLength(1);
  });

  it("isn't hidden by a small new figure that means something else", () => {
    const paying = num("mb_paying01", "Paying customers", "8");
    const now = [{ ...paying, display: "15" }];
    expect(old("8 paying customers and a team of 15.", [paying], now)).toHaveLength(1);
    expect(old("From 8 to 15 paying customers this year.", [paying], now)).toEqual([]);
    expect(old("8 paying customers, up 40% in the last 12 weeks.", [paying], [{ ...paying, display: "12" }])).toHaveLength(1);
  });

  it("isn't hidden by another number with its figure when the words are about this one", () => {
    const paying = num("mb_paying01", "Paying customers", "12");
    const team = num("mb_team0001", "People in the team", "12");
    const runway = num("mb_runway01", "Months of runway", "12");
    expect(old("12 paying customers so far.", [paying, team, runway], [{ ...paying, display: "15" }, team, runway])).toHaveLength(1);
    expect(old("We're 12 people in the team.", [paying, team, runway], [{ ...paying, display: "15" }, team, runway])).toEqual([]);
  });

  it("goes once a small new figure is beside its name, whatever else has the old one", () => {
    const paying = num("mb_paying01", "Paying customers", "8");
    const now = [{ ...paying, display: "15" }];
    for (const body of ["We have 15 paying customers and a team of 8.", "15 paying customers, live within 8 working days.", "We had 8 paying customers in June and have 15 now."]) expect(old(body, [paying], now), body).toEqual([]);
    expect(old("We have 8 paying customers.", [paying], now)).toHaveLength(1);
  });

  it("reads a change in a number that counts time", () => {
    const runway = num("mb_runway01", "Months of runway", "12");
    const now = [{ ...runway, display: "9" }];
    for (const body of ["Runway went from 12 to 9 months.", "Runway went from 12 months to 9 months.", "We have 9 months of runway."]) expect(old(body, [runway], now), body).toEqual([]);
    expect(old("We have 12 months of runway, and 9 clinics.", [runway], now)).toHaveLength(1);
  });

  it("knows a number that counts time by any name for it, with its figure before or after", () => {
    for (const name of ["Runway", "Cash runway (months)", "Months of runway"]) {
      const g = num("mb_runway01", name, "14");
      expect(old("We have 14 months of runway.", [g], [{ ...g, display: "9" }]), name).toHaveLength(1);
      expect(old("14 paying customers in 14 weeks.", [g], [{ ...g, display: "9" }]), name).toEqual([]);
    }
    const saved = num("mb_saved001", "Clinic hours saved", "2,400");
    expect(old("We saved clinics 2,400 hours.", [saved], [{ ...saved, display: "3,100" }])).toHaveLength(1);
    expect(old("- Runway: 14\n- Team: 3", [num("mb_runway01", "Runway", "14")], [num("mb_runway01", "Runway", "9")])).toHaveLength(1);
    // A period in a name doesn't make it one.
    const recent = num("mb_recent01", "Sign-ups in recent weeks", "1,100");
    expect(old("1,100 people signed up.", [recent], [{ ...recent, display: "1,240" }])).toHaveLength(1);
  });

  it("keeps lines apart, so a figure at the end of one isn't a length of time", () => {
    const paying = num("mb_paying01", "Paying customers", "8");
    expect(old("- On the waitlist: 1,100\n- 12 weeks since launch", [{ ...LIST }], [{ ...LIST, display: "1,240" }])).toHaveLength(1);
    expect(old("- Paying customers: 8\n- Months of runway: 14", [paying], [{ ...paying, display: "15" }])).toHaveLength(1);
    expect(old("Paying customers: 8 - Months of runway: 14", [paying], [{ ...paying, display: "15" }])).toHaveLength(1);
    expect(old("Waitlist: 1,100\nMonth on month: up 18%", [LIST], [{ ...LIST, display: "1,240" }])).toHaveLength(1);
  });

  it("tells a number that counts time from one that doesn't when both have its figure", () => {
    const paying = num("mb_paying01", "Paying customers", "12");
    const runway = num("mb_runway01", "Months of runway", "12");
    const both = "We have 12 paying customers and 12 months of runway.";
    expect(old(both, [paying, runway], [paying, { ...runway, display: "9" }]).map((o) => o.name)).toEqual(["Months of runway"]);
    expect(old(both, [paying, runway], [{ ...paying, display: "15" }, runway]).map((o) => o.name)).toEqual(["Paying customers"]);
  });

  it("isn't a length of time about something else than the number", () => {
    const runway = num("mb_runway01", "Months of runway", "12");
    const now = [{ ...runway, display: "11" }];
    for (const body of ["Revenue doubled in the last 12 months.", "We launched 12 months ago.", "We want to be in 40 clinics in the next 12 months."]) expect(old(body, [runway], now), body).toEqual([]);
    for (const body of ["We have 12 months of runway.", "Our runway is 12 months.", "Runway of 12.", "12-month runway", "We have 12 months of cash left."]) expect(old(body, [runway], now), body).toHaveLength(1);
  });

  it("is a small one only beside its own name, in any form of it", () => {
    const paying = num("mb_paying01", "Paying customers", "8");
    const now = [{ ...paying, display: "15" }];
    for (const body of ["We're a team of 8 building for clinics.", "Could you do Thursday at 8:30?", "Your 8 health investments caught my eye.", "15 clinics pay for Acme and we're a team of 8.", "Could we meet at 8 pm on Tuesday?"]) expect(old(body, [paying], now), body).toEqual([]);
    for (const body of ["8 clinics pay us.", "We have 8 customers.", "Paying customers: 8"]) expect(old(body, [paying], now), body).toHaveLength(1);
  });

  it("goes when the words say what it went up from", () => {
    const paying = num("mb_paying01", "Paying customers", "8");
    for (const body of ["We have 15 clinics, up from 8.", "15 clinics now pay us, up from 8 in October.", "15 clinics pay us today (8 in October).", "15 paying customers, up from 8."]) expect(old(body, [paying], [{ ...paying, display: "15" }]), body).toEqual([]);
    const nps = num("mb_nps00001", "NPS", "62");
    expect(old("Our NPS is 70, up from 62.", [nps], [{ ...nps, display: "70" }])).toEqual([]);
    expect(old("Our NPS is 62.", [nps], [{ ...nps, display: "70" }])).toHaveLength(1);
  });

  it("is read in a length of time written with a plus, short, or with a dash between", () => {
    const paying = num("mb_paying01", "Paying customers", "12");
    const runway = num("mb_runway01", "Months of runway", "14");
    const now = [{ ...runway, display: "9" }];
    for (const body of ["We have 14+ months of runway.", "14 mo of runway", "14\u201316 months of runway", "We have 14 more months of runway."]) expect(old(body, [runway], now), body).toHaveLength(1);
    expect(old("14 clinics pay us and we have 12+ months of runway.", [paying], [{ ...paying, display: "14" }])).toEqual([]);
  });

  it("is a count when the word after it only looks like time", () => {
    const paying = num("mb_paying01", "Paying customers", "140");
    for (const body of ["140 HR teams pay for Acme.", "140 Year 6 teachers pay for Acme."]) expect(old(body, [paying], [{ ...paying, display: "146" }]), body).toHaveLength(1);
    for (const body of ["1,100 day-one sign-ups.", "Sign-ups are at 1,100 year to date."]) expect(old(body, [LIST], [{ ...LIST, display: "1,240" }]), body).toHaveLength(1);
  });

  it("is money or a share, whatever time its name spells out", () => {
    const cases: Array<[string, string, string, string]> = [
      ["Revenue, trailing twelve months", "£170,000", "£185,000", "We made £170,000 over the last year."],
      ["Retention after six months", "41%", "38%", "41% of clinics still use Acme after six months."],
      ["Active people on Office Hours", "312", "402", "312 active people on Office Hours."],
    ];
    for (const [name, was, now, body] of cases) expect(old(body, [num("mb_named001", name, was)], [num("mb_named001", name, now)]), body).toHaveLength(1);
  });

  it("isn't one the deck still shows under another name", () => {
    expect(old("1,100 sign-ups so far.", [num("mb_signups1", "Sign-ups to your launches", "1,100")], [num("mb_weekly01", "Sign-ups a week", "1,100")])).toEqual([]);
  });

  it("reads which number is meant from the words beside the figure, not the whole sentence", () => {
    const users = num("mb_users001", "People using it weekly", "1,100");
    expect(old("1,100 people use Acme every week, and our waitlist is growing.", [LIST, users], [{ ...LIST, display: "1,240" }, users])).toEqual([]);
  });

  it("minds up and down", () => {
    const growth = num("mb_growth01", "Sign-ups against the 12 weeks before", "+18%");
    const down = [{ ...growth, display: "-18%" }];
    expect(old("Sign-ups are up 18%.", [growth], down).map((o) => o.now)).toEqual(["-18%"]);
    expect(old("Sign-ups are down 18%.", [growth], down)).toEqual([]);
  });

  it("says the deck doesn't show it any more when it was taken out", () => {
    expect(old("1,100 people are waiting.", [LIST], [MRR])).toMatchObject([{ name: "People on the waitlist", was: "1,100", now: null }]);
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

describe("a draft that goes with another deck now", () => {
  const body = says("1,100 people are waiting and we make £14,200 a month.");
  it("is checked on that deck for the numbers it shows, and on its own for the rest", () => {
    // The fund's copy moved on, the main deck didn't.
    expect(checkNumbers(body, [LIST, MRR], [LIST, MRR], [{ ...LIST, id: "mb_copy0001", display: "1,240" }])).toEqual({ old: [{ name: "People on the waitlist", was: "1,100", now: "1,240", beside: true }], unchecked: false });
    // The main deck moved on, the fund's copy still shows what the draft says.
    expect(checkNumbers(body, [LIST, MRR], [{ ...LIST, display: "1,240" }, { ...MRR, display: "£15,800 a month" }], [LIST])).toEqual({ old: [{ name: "Monthly recurring revenue", was: "£14,200 a month", now: "£15,800 a month", beside: false }], unchecked: false });
  });

  it("leaves everything it says unchecked when that deck can't be read, never checked on the other alone", () => {
    expect(checkNumbers(body, [LIST], [LIST], null)).toEqual({ old: [], unchecked: true });
    expect(checkNumbers(body, [LIST], [{ ...LIST, display: "1,240" }], null)).toEqual({ old: [], unchecked: true });
    expect(checkNumbers(says("Could I send you our deck?"), [LIST], [LIST], null)).toEqual({ old: [], unchecked: false });
  });

  it("leaves only what that deck doesn't show unchecked when its own can't be read", () => {
    expect(checkNumbers(body, [LIST], null, [LIST])).toEqual({ old: [], unchecked: false });
    expect(checkNumbers(body, [LIST, MRR], null, [{ ...LIST, display: "1,240" }])).toMatchObject({ old: [{ now: "1,240" }], unchecked: true });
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
