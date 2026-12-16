import { describe, expect, it } from "vitest";
import { MEANINGS } from "@/lib/metrics/meanings";
import { CAP_TABLE_WORDS, capTableFigureIn, capTableLines, capTableUnitsOf, capTableWordIn, foldForMatch } from "./capTableWords";

// The one list of cap table words: Vizzy's deck changes, FAQ and room drafts, update words and Ask
// the room's answers all read it, so a cap table tool's figures never reach raise materials from the chat.
describe("the cap table words", () => {
  it("names every cap table meaning but money raised, which is left out on purpose", () => {
    const cap = Object.entries(MEANINGS).filter(([key]) => /^cap[A-Z]/.test(key));
    expect(cap.length).toBeGreaterThan(5);
    for (const [key, m] of cap) {
      if (key === "capCashRaised") expect(capTableWordIn(m.name), m.name).toBeNull();
      else expect(capTableWordIn(m.name), `${key}: ${m.name}`).not.toBeNull();
    }
  });

  it("finds Carta's own measure names and the words people use for them", () => {
    const said: Array<[string, string]> = [
      ["Price per share", "price per share"],
      ["SAFEs", "SAFE"],
      ["Notes outstanding", "notes outstanding"],
      ["Invested in SAFEs and notes", "SAFE"],
      ["Shares outstanding", "shares outstanding"],
      ["Founder stake", "founder stake"],
      ["Founders' equity", "founders' equity"],
      ["ESOP", "option pool"],
      ["Strike price", "strike price"],
      ["Dilution", "dilution"],
      ["diluted shares", "fully diluted"],
      ["convertible notes", "convertible note"],
      ["SAFE cap or discount", "SAFE"],
      ["Post money", "post money"],
      ["postmoney", "post money"],
      ["Pre-money", "pre money"],
      ["Fully diluted shares", "fully diluted"],
      ["FMV per share", "fair market value"],
      ["409 A value", "409A"],
      ["authorised share capital", "authorized shares"],
      ["captable", "cap table"],
      ["class of shares", "share class"],
      ["Founder ownership", "ownership"],
      ["Valuation", "valuation"],
      ["Company valuation", "valuation"],
    ];
    for (const [text, word] of said) expect(capTableWordIn(text), text).toBe(word);
    for (const word of CAP_TABLE_WORDS) expect(typeof word).toBe("string");
    for (const text of ["Monthly sales", "Clinics using it", "Net burn", "Seed round raised", "Paying customers", "Cash raised", "Home ownership rate", "Valuations completed", "Safe deliveries"]) {
      expect(capTableWordIn(text), text).toBeNull();
    }
  });

  it("reads a typed number by its name and its quote", () => {
    expect(capTableWordIn("SAFEs raised")).toBe("SAFE");
    expect(capTableWordIn("we have $1,200,000 in SAFEs")).toBe("SAFE");
  });

  // Every example from review, both ways. null means the text passes; a word means it is refused.
  const cases: Array<[string, string | null]> = [
    // Must pass: a word with no figure near it, a year, a quarter or a date, or a word that isn't a company's.
    ["Since 2019, every clinic keeps full ownership of its records.", null],
    ["We will agree the valuation with our lead investor in Q1.", null],
    ["We are 12 people, and the option pool is [Add: option pool size].", null],
    ["Customers cut total cost of ownership by 40%.", null],
    ["Home ownership rose 12% this year.", null],
    ["Our option pool was set up on 26 Nov 2025.", null],
    ["We set up the option pool in 2024.", null],
    ["You keep full ownership of your data.", null],
    ["We have a recent 409A.", null],
    ["We value 120 homes a month. Valuations take a day.", null],
    ["Property valuations rose 8% in March.", null],
    ["We ran 1:10 sessions on the cap table.", null],
    // Must be caught: a word and a figure, in digits or words, however the sentence is cut.
    ["Valuation? $20M.", "valuation"],
    ["Our 409A is done. It came in at $0.50 a share.", "409A"],
    ["Founder ownership is approx. 62%.", "ownership"],
    ["Our valuation vs. peers is $20M.", "valuation"],
    ["Ownership after the round:\n- Founders: 62%", "ownership"],
    ["Our option pool is twelve per cent of the company.", "option pool"],
    ["Investors hold a fifth of the cap table.", "cap table"],
    ["After the round, founder ownership is half.", "ownership"],
    ["We have 10,000,000 fully diluted shares.", "fully diluted"],
    ["Hi. Our option pool is ten per cent.", "option pool"],
    ["Founder ownership is 62%.", "ownership"],
    ["Our latest 409A came in at $0.50 a share.", "409A"],
    ["Valuation: $20M", "valuation"],
    ["We raised $500k on SAFEs.", "SAFE"],
    ["The post money valuation is $12M.", "post money"],
  ];

  it.each(cases)("free text %j gives %j", (text, word) => {
    expect(capTableFigureIn(text)).toBe(word);
  });

  it("folds dashes, invisible characters and look-alike letters before it reads", () => {
    const hidden: Array<[string, string]> = [
      ["Post\u2011money is $20M.", "post money"],
      ["We have 10,000,000 fully\u2013diluted shares.", "fully diluted"],
      ["Our post\u00admoney is $20M.", "post money"],
      ["Our option\u200b pool is 10%.", "option pool"],
      ["Our v\u0430luation cap is $8M.", "valuation"],
      ["Founder owner\u0455hip is 62%.", "ownership"],
    ];
    for (const [text, word] of hidden) expect(capTableFigureIn(text), JSON.stringify(text)).toBe(word);
    expect(foldForMatch("a\u2212b\u2014c\u00add")).toBe("a-b-cd");
  });

  it("never reads a closed gap, and reads a heading with its list and a short question with its answer", () => {
    expect(capTableUnitsOf("Valuation? $20M. Thanks.")).toEqual(["Valuation? $20M.", "Thanks."]);
    expect(capTableUnitsOf("Ownership after the round:\n- Founders: 62%\n- Investors: 38%")).toEqual(["Ownership after the round: Founders: 62%, Investors: 38%"]);
    expect(capTableUnitsOf("Founder ownership is approx. 62%.")).toEqual(["Founder ownership is approx. 62%."]);
    expect(capTableFigureIn("Our post money valuation is [Add: post money valuation, such as $20M].")).toBeNull();
  });

  it("refuses lines one by one", () => {
    expect(capTableLines(["Closed our seed round.", "Expanded the option pool to 1,000,000 shares.", "  ", "Expanded the option pool to 1,000,000 shares."])).toEqual(["Expanded the option pool to 1,000,000 shares."]);
  });
});
