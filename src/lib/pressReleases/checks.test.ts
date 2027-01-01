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

  it("are the brand's own, or are found", () => {
    expect(numbersNotGiven(wrenfold(), `${GIVEN} Open since 2009.`)).toEqual([]);
    expect(numbersNotGiven(wrenfold({ opening: "The van visits 14 villages and a service costs £40." }), `${GIVEN} Open since 2009.`)).toEqual(["14", "40"]);
    // One in a quote or in the About is somebody's claim too.
    expect(numbersNotGiven(wrenfold(quote("We've mended 900 bikes.")), `${GIVEN} Open since 2009.`)).toEqual(["900"]);
    expect(numbersNotGiven(wrenfold(), GIVEN)).toEqual(["2009"]);
  });

  it("count however they are written, in any language", () => {
    const own = (words: string) => numbersNotGiven(wrenfold({ ...text(words), opening: "", about: "" }), GIVEN);
    expect(own("Der Umsatz lag bei 1.200 £, ein Service kostet 35 £.")).toEqual([]);
    expect(own("Le chiffre d’affaires : 1 200 £.")).toEqual([]);
    expect(own("المركبة تزور ١٢ قرية")).toEqual([]);
    expect(own("バンは１２の村を回り、３００台を修理")).toEqual(["300"]);
  });

  it("count in words too, where it is in English", () => {
    const own = (words: string, given: string, language = "en") => numbersNotGiven(wrenfold({ ...text(words), opening: "", about: "", language }), given);
    expect(own("Twelve villages, a dozen riders and Thirty-five pounds.", GIVEN)).toEqual([]);
    expect(own("It has 12 stops and 2,000 riders.", "Twelve stops, two thousand riders.")).toEqual([]);
    expect(own("Fourteen villages, forty bikes, twenty two riders and a million miles.", GIVEN)).toEqual(["14", "40", "22", "1000000"]);
    // "One" and "a" alone are seldom a number, and a word with a number in it isn't one.
    expect(own("One of the riders has a van, and no one else does. He often tends a hundredweight of parts.", "")).toEqual([]);
    expect(own("Douze villages et dix vélos.", GIVEN, "fr")).toEqual([]);
  });

  it("don't count in its own day, an address or a name", () => {
    expect(numbersNotGiven(wrenfold({ ...text("It starts on 3 February 2027. See https://wrenfold.example/van/7 or [the plan](https://wrenfold.example/24). A B2B service."), opening: "", about: "" }), "")).toEqual([]);
  });

  it("are shown to somebody until they have looked, for as long as the release says them", () => {
    const unsure = ["1200", "35", "77"];
    const release = { opening: "A service costs £35. Turnover was £1,200.", unsure };
    expect(stillUnsure(wrenfold(release), unsure)).toEqual(["1200", "35"]);
    expect(on(release).filter((c) => c.name === "numbers")).toEqual([
      { name: "numbers", ok: false, say: "Check “£1,200”. The AI wrote it, and YouGrow can't tell where it came from.", number: "1200" },
      { name: "numbers", ok: false, say: "Check “£35”. The AI wrote it, and YouGrow can't tell where it came from.", number: "35" },
    ]);
    const inWords = { opening: "It has mended Nine Hundred bikes.", unsure: ["900"] };
    expect(on(inWords).filter((c) => c.name === "numbers")).toMatchObject([{ say: "Check “Nine Hundred”. The AI wrote it, and YouGrow can't tell where it came from.", number: "900" }]);
    expect(stillUnsure(wrenfold(inWords), ["900"])).toEqual(["900"]);
  });

  it("come with the words beside them when they are short", () => {
    const shown = (words: string, number: string) => on({ ...text(words), opening: "A van.", unsure: [number] }).find((c) => c.number === number)?.say.match(/“(.+)”/)?.[1];
    expect(shown("Booking opens on Monday 1 February.", "1")).toBe("Monday 1 February");
    expect(shown("Am 12. Februar geht es los.", "12")).toBe("Am 12. Februar");
    expect(shown("The van has 7.", "7")).toBe("has 7");
    // Not the one in a name, and a longer number says enough alone.
    expect(shown("In Q1 it had 1 van.", "1")).toBe("had 1 van");
    expect(shown("It mended 300 bikes.", "300")).toBe("300");
    expect(shown("バンは１２の村を回る", "12")).toBe("１２");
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
    const unread = "YouGrow can't check for advert words, or for news about raising money, in German yet. Read it through for both.";
    expect(look(german)).toEqual([unread]);
    expect(fine(german)).toEqual(["Every number came from you", "Links are plain"]);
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
