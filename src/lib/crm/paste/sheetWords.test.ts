import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { SHEET_MESSAGES, sheetErrorText } from "./sheetErrors";
import { ALL_SHEET_STRINGS, nextWords, partLine } from "./sheetWords";
import { PASTE_MESSAGES } from "./words";

/** What Pick a Google Sheet says. */
describe("a picked sheet's words", () => {
  it("say which rows these were, and how many come after", () => {
    expect(partLine({ first: 2, last: 51, left: 1_250 })).toBe("Rows 2 to 51 of the sheet. 1,250 more after these.");
    expect(partLine({ first: 52, last: 63, left: 0 })).toBe("Rows 52 to 63 of the sheet, the last ones.");
    expect(partLine({ first: 9, last: 9, left: 1 })).toBe("Row 9 of the sheet. 1 more after it.");
    expect(partLine({ first: 9, last: 9, left: 0 })).toBe("Row 9 of the sheet, the last one.");
  });

  it("offer what is next: 50 rows, or the last ones", () => {
    expect([1_250, 51, 50, 12, 1].map(nextWords)).toEqual(["Next 50 rows", "Next 50 rows", "Last 50 rows", "Last 12 rows", "Last row"]);
  });

  it("say why it can't be read, with a paste's own words for what they share", () => {
    expect(sheetErrorText("sheet_gone")).toBe(SHEET_MESSAGES.sheet_gone);
    expect(sheetErrorText("not_signer")).toBe(SHEET_MESSAGES.not_signer);
    expect(sheetErrorText("no_header")).not.toBe(PASTE_MESSAGES.no_header);
    expect(sheetErrorText("source_needed")).toBe(PASTE_MESSAGES.source_needed);
    expect(sheetErrorText("toString")).toBe(PASTE_MESSAGES.failed);
  });

  it("keep to the house style", () => {
    for (const s of [...ALL_SHEET_STRINGS, ...Object.values(SHEET_MESSAGES)]) expect([s, dashesIn(s), aiTellsIn(s)]).toEqual([s, [], []]);
  });
});
