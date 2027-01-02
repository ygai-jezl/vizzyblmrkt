import { describe, expect, it } from "vitest";
import { checksOn, numbersNotGiven, stillUnsure } from "./checks";
import { wrenfold } from "./testing/wrenfold";
import type { Release } from "./types";

/** What to look at before a release goes out. Wrenfold Cycles and its numbers are made up, and so are the words against the rules. */

const on = (over: Partial<Release> = {}, with_: Partial<Parameters<typeof checksOn>[1]> = {}) => checksOn(wrenfold(over), { contact: true, today: "2027-02-03", ...with_ });
/** What somebody should look at, as they read it. */
const look = (...args: Parameters<typeof on>) => on(...args).filter((c) => !c.ok).map((c) => c.say);
const fine = (...args: Parameters<typeof on>) => on(...args).filter((c) => c.ok).map((c) => c.say);
const text = (words: string): Partial<Release> => ({ blocks: [{ kind: "words", id: "w1", text: words }] });
const quote = (words: string): Partial<Release> => ({ blocks: [{ kind: "quote", id: "q1", words, person: "Ida Marsh", role: "founder", agreed: null }] });

describe("a release with nothing to look at", () => {
  it("says what was checked", () => {
    expect(look()).toEqual([]);
    expect(fine()).toEqual(["Every number came from you", "Reads as news, not an advert", "Links are plain"]);
    // No link, so nothing to say of one.
    expect(fine(text("The van is red."))).toEqual(["Every number came from you", "Reads as news, not an advert"]);
  });

  it("says nothing of one that isn't written yet", () => {
    expect(on({ headline: "", opening: "", blocks: [] }, { contact: false })).toEqual([]);
  });
});

describe("its numbers", () => {
  const GIVEN = "A van visits 12 villages from Monday. A service costs £35. Turnover was £1,200 in 2026.";
  /** The numbers in these words alone that `given` doesn't have. */
  const own = (words: string, given = GIVEN, over: Partial<Release> = {}) => numbersNotGiven(wrenfold({ ...text(words), opening: "", about: "", ...over }), given);

  it("are the brand's own, or are found", () => {
    expect(numbersNotGiven(wrenfold(), `${GIVEN} Open since 2009.`)).toEqual([]);
    expect(numbersNotGiven(wrenfold({ opening: "The van visits 14 villages and a service costs £40." }), `${GIVEN} Open since 2009.`)).toEqual(["14", "40"]);
    // One in a quote or in the About is somebody's claim too.
    expect(numbersNotGiven(wrenfold(quote("We've mended 900 bikes.")), `${GIVEN} Open since 2009.`)).toEqual(["900"]);
    expect(numbersNotGiven(wrenfold(), GIVEN)).toEqual(["2009"]);
  });

  it("are the same ones however either is written, in any language", () => {
    for (const [words, language] of [["Twelve villages, a dozen riders, thirty-five pounds and £35.00.", "en"], ["Der Umsatz lag bei 1.200 £, ein Service kostet 35 £.", "de"], ["Le chiffre d’affaires : 1 200 £.", "fr"], ["المركبة تزور ١٢ قرية", "ar"]] as const) expect(own(words, GIVEN, { language }), words).toEqual([]);
    expect(own("バンは１２の村を回り、３００台を修理", GIVEN, { language: "ja" })).toEqual(["300"]);
    expect(own("It raised 1.5 million pounds from 20% of riders.", "We raised £1,500,000 from 20 per cent of them.")).toEqual([]);
  });

  it("count in a currency's own letters, and said without a figure", () => {
    expect(own("It costs R350, or EUR1.2m, CHF900 and Rs500.")).toEqual(["350", "1200000", "900", "500"]);
    expect(own("Hundreds of riders came, dozens of villages asked, and sales doubled.", "A van.")).toEqual(["hundreds", "dozens", "double"]);
    expect(own("Hundreds of riders came and sales doubled.", "Hundreds of riders came, twice as many as last year.")).toEqual([]);
    // A year, a price or a postcode is no reason to say how many there were.
    expect(own("Thousands of riders and dozens of villages.", "Founded in 2017, in NE46. A service costs £45.")).toEqual(["thousands", "dozens"]);
    expect(own("Half of riders are new, from 10% to 15% last year. It opens at 5pm.", "50% of riders are new, from 10-15% last year. It opens at 17:00.")).toEqual([]);
  });

  it("aren't its own day and year, an address or a name, and a number like one of those is", () => {
    expect(own("It starts on 3 February 2027. See https://wrenfold.example/van/7 or [the plan](https://wrenfold.example/24). A B2B service.", "")).toEqual([]);
    // Its year is only ever a year.
    expect(own("The plan for 2027, from 1/3/2027.", "On 1/3.")).toEqual([]);
    for (const words of ["A £2,027 grant.", "2,027 riders came.", "It raised $2027.", "It weighs 2027kg."]) expect(own(words, ""), words).toEqual(["2027"]);
    // It goes out on the 3rd, and nobody said 3 vans.
    expect(own("It has 3 vans from 3 February.", "")).toEqual(["3"]);
    expect(own("It has 3 vans.", "", { date: "" })).toEqual(["3"]);
  });

  it("are shown to somebody until they have looked, for as long as the release says them", () => {
    const unsure = ["1200", "35", "77"];
    const release = { opening: "A service costs £35. Turnover was £1,200.", unsure };
    expect(stillUnsure(wrenfold(release), unsure)).toEqual([{ number: "1200", said: "£1,200" }, { number: "35", said: "£35" }]);
    expect(on(release).filter((c) => c.name === "numbers")).toEqual([
      { name: "numbers", ok: false, say: "Check “£1,200”. The AI wrote it, and YouGrow can't tell where it came from.", number: "1200" },
      { name: "numbers", ok: false, say: "Check “£35”. The AI wrote it, and YouGrow can't tell where it came from.", number: "35" },
    ]);
    const inWords = { opening: "It has mended Nine Hundred bikes for hundreds of riders.", unsure: ["900", "hundreds"] };
    expect(look(inWords)).toEqual(["Nine Hundred", "hundreds"].map((said) => `Check “${said}”. The AI wrote it, and YouGrow can't tell where it came from.`));
  });
});

describe("what a release says already", () => {
  it("isn't new, and isn't a reason to say it another way", () => {
    const now = (words: string, stands: string) => numbersNotGiven(wrenfold({ ...text(words), opening: "", about: "" }), "", stands);
    expect(now("3,000 riders and 3000 miles", "It has 3,000 riders.")).toEqual([]);
    expect(now("Half of its riders, and 50% of its vans.", "50% of its riders.")).toEqual(["half"]);
  });
});

describe("its words", () => {
  it("are news, never an advert, in the company's own voice", () => {
    expect(look(text("Our world‑class van is Amazing. Don’t miss it, and hurry."))).toEqual(["world-class", "amazing", "don't miss"].map((w) => `“${w}” reads like an advert. Say what happened instead.`));
    expect(look({ headline: "Wrenfold Cycles Is Thrilled to Announce a Van!" })).toEqual(["“thrilled to announce” reads like an advert. Say what happened instead.", "News has no exclamation marks. Take them out."]);
    expect(look({ about: "Wrenfold Cycles is a leading provider of bike repairs." })).toEqual(["“leading provider” reads like an advert. Say what happened instead."]);
    // Somebody may be as warm as they like, and a word inside another one isn't it.
    expect(look(quote("It's an amazing day!"))).toEqual([]);
    expect(look(text("The unhurried van stops at Stunningford."))).toEqual([]);
  });

  it("say so where they can't be read, and still count what reads the same everywhere", () => {
    const german = { language: "de", headline: "Ein Reparaturwagen für Dörfer ohne Fahrradladen" };
    const unread = "In German, YouGrow can't check for advert words, numbers in words or news about raising money yet. Read it through for all three.";
    expect(look(german)).toEqual([unread]);
    expect(fine(german)).toEqual(["Every number in figures came from you", "Links are plain"]);
    expect(look({ ...german, ...text("Jetzt kaufen!") })).toEqual(["News has no exclamation marks. Take them out.", unread]);
    expect(look({ language: "ja", ...text("今すぐ購入！") })[0]).toBe("News has no exclamation marks. Take them out.");
    // American English is English.
    expect(look({ language: "en-US", ...text("An amazing van.") })).toEqual(["“amazing” reads like an advert. Say what happened instead."]);
  });
});

describe("its links", () => {
  it("stand on the company's name or show their address", () => {
    const plain = ["[Wrenfold Cycles](https://wrenfold.example/van)", "[wrenfold.example](https://www.wrenfold.example/)", "[wrenfold.example](https://wrenfold.example/van)", "[https://wrenfold.example/van](https://wrenfold.example/van)", "https://wrenfold.example"];
    for (const link of plain) expect([look(text(`See ${link} for more.`)), fine(text(`See ${link} for more.`)).at(-1)], link).toEqual([[], "Links are plain"]);
    expect(look(text("Book [cheap bike repair](https://wrenfold.example) or [a service](https://wrenfold.example/book)."))).toEqual(["cheap bike repair", "a service"].map((on) => `The link on “${on}” can count as spam. Put it on your name, or show its plain address.`));
    expect(look(quote("We love [bike repair](https://wrenfold.example).")).length).toBe(1);
  });
});

describe("its day, its headline and what it ends with", () => {
  it("warns of a day that has passed, by the brand's own today", () => {
    expect(look({}, { today: "2027-02-03" })).toEqual([]);
    expect(look({}, { today: "2027-02-04" })).toEqual(["The first line says 3 February, which has passed."]);
    expect(look({}, { today: "2028-01-01" })).toEqual(["The first line says 3 February 2027, which has passed."]);
    expect(look({ date: "" })).toEqual([]);
  });

  it("warns of a long headline, and of nobody and nothing to end with", () => {
    expect(look({ headline: "x".repeat(70) })).toEqual([]);
    expect(look({ headline: "x".repeat(71), about: "" }, { contact: false })).toEqual([
      "The headline is 71 characters. Some services refuse one over 70.",
      "Add a few lines about Wrenfold Cycles, so a journalist knows who you are.",
      "Add somebody the press can reach.",
    ]);
  });
});

describe("news about raising money", () => {
  const WARNING = "If this is about raising money from investors, check with a lawyer first. In the UK and the US, announcing it can count as advertising an investment.";
  it("gets its warning wherever it is said", () => {
    for (const words of ["Wrenfold Cycles has raised £400,000.", "It raised more than $2 million in a seed round.", "The pre-seed closes in March.", "A Series A led by Oduya Partners.", "We are raising €1m.", "A crowdfunding campaign opens today.", "Three angel investors joined."]) {
      expect(look({ ...text(words), unsure: [] }), words).toEqual([WARNING]);
    }
    expect(look(quote("New investors believed in us."))).toEqual([WARNING]);
    expect(look({ headline: "Wrenfold Cycles Closes a Funding Round" })).toEqual([WARNING]);
  });

  it("isn't seen in other news", () => {
    for (const words of ["The van raised spirits in 12 villages.", "A new series of rides starts.", "We sow a seed of hope.", "Riders raised their hands."]) expect(look(text(words)), words).toEqual([]);
  });
});
