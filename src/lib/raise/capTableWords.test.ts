import { describe, expect, it } from "vitest";
import { CAP_TABLE_WORDS, capTableFigureIn, capTableLines, capTableWordIn } from "./capTableWords";

// The one list of cap table words: Vizzy's deck numbers, FAQ and room drafts, update words and Ask
// the room's answers all read it, so a cap table tool's figures never reach raise materials from the chat.
describe("the cap table words", () => {
  it("finds each word on the list, however it is spelled or hyphenated", () => {
    const said: Record<(typeof CAP_TABLE_WORDS)[number], string[]> = {
      valuation: ["Valuation", "our valuations"],
      "post money": ["Post money", "post-money", "postmoney"],
      "pre money": ["Pre-money", "pre money"],
      "fully diluted": ["Fully diluted shares", "fully-diluted"],
      "option pool": ["Option pool", "ESOP pool", "equity pool"],
      "fair market value": ["fair market value", "FMV per share"],
      "409A": ["409A", "409 A value"],
      "authorized shares": ["Authorized shares", "authorised share capital", "shares authorized"],
      "cap table": ["Cap table", "captable", "capitalisation table"],
      "share class": ["Share class", "share classes", "class of shares"],
      ownership: ["Founder ownership"],
    };
    for (const word of CAP_TABLE_WORDS) for (const text of said[word]) expect(capTableWordIn(text), text).toBe(word);
    for (const text of ["Monthly sales", "Clinics using it", "Net burn", "Seed round raised", "Paying customers"]) expect(capTableWordIn(text), text).toBeNull();
  });

  it("in free text, refuses a sentence with a word and a figure, in digits or words, and never the word alone", () => {
    expect(capTableFigureIn("We have 10,000,000 fully diluted shares.")).toBe("fully diluted");
    expect(capTableFigureIn("Hi. Our option pool is ten per cent.")).toBe("option pool");
    expect(capTableFigureIn("Founder ownership is 62%.")).toBe("ownership");
    expect(capTableFigureIn("Our latest 409A came in at $0.50 a share.")).toBe("409A");
    // 409A's own digits are no figure, and a word alone says no number.
    expect(capTableFigureIn("We have a recent 409A.")).toBeNull();
    expect(capTableFigureIn("You keep full ownership of your data.")).toBeNull();
    expect(capTableFigureIn("We value 120 homes a month. Valuations take a day.")).toBeNull();
    expect(capTableFigureIn("We value 120 homes a month.\nValuations take 2 days.")).toBe("valuation");
    expect(capTableLines(["Closed our seed round.", "Expanded the option pool to 1,000,000 shares.", "  ", "Expanded the option pool to 1,000,000 shares."])).toEqual(["Expanded the option pool to 1,000,000 shares."]);
  });
});
