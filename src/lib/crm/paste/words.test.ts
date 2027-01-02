import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import {
  addedWords,
  addWords,
  agentSummary,
  ALL_PASTE_STRINGS,
  alreadyAtAdd,
  batchCountWords,
  cardStats,
  companyPastedLine,
  fromReview,
  investorsHereWords,
  keepAddedLines,
  pasteErrorText,
  personPastedLine,
  readSummary,
  reviewDetail,
  showInvestorsWords,
  timelineDetail,
} from "./words";

describe("paste words", () => {
  it("keep to house style: no dashes as punctuation and no AI tells", () => {
    const made = [
      readSummary(13, 10, 3, 1),
      agentSummary(13, 10, 3, 1),
      addedWords({ people: 10, companies: 3 }),
      alreadyAtAdd(2),
      fromReview(3),
      reviewDetail({ people: 10, companies: 3 }, "A friend's sheet"),
      personPastedLine("Jo Example", "26 Nov", "An event"),
      companyPastedLine("26 Nov", "An event"),
    ];
    for (const s of [...ALL_PASTE_STRINGS, ...made]) expect([...dashesIn(s), ...aiTellsIn(s)], s).toEqual([]);
  });

  it("count people and companies for one, many and none", () => {
    expect(batchCountWords({ people: 10, companies: 3 })).toBe("10 people and 3 companies");
    expect(batchCountWords({ people: 1, companies: 0 })).toBe("1 person");
    expect(batchCountWords({ people: 0, companies: 1 })).toBe("1 company");
    expect(batchCountWords({ people: 0, companies: 0 })).toBe("nobody");
    expect(addWords({ people: 10, companies: 3 })).toBe("Add 10 people and 3 companies");
    expect(addedWords({ people: 1, companies: 2 })).toBe("Added 1 person and 2 companies. Each timeline says where the list is from.");
  });

  it("give the card's stats only when not zero, in the singular for one", () => {
    expect(cardStats({ people: 10, companies: 3, skipped: 2 })).toEqual([
      { label: "people", value: 10 },
      { label: "companies", value: 3 },
      { label: "left out", value: 2 },
    ]);
    expect(cardStats({ people: 1, companies: 1, skipped: 0 })).toEqual([
      { label: "person", value: 1 },
      { label: "company", value: 1 },
    ]);
    expect(cardStats({ people: 0, companies: 2, skipped: 1 })).toEqual([
      { label: "companies", value: 2 },
      { label: "left out", value: 1 },
    ]);
  });

  it("sum up a read list, each part only when not zero", () => {
    expect(readSummary(14, 10, 3, 1)).toBe("Read 14 rows: 10 people and 3 companies to add, 1 left out.");
    expect(readSummary(3, 0, 3, 0)).toBe("Read 3 rows: 3 companies to add.");
    expect(readSummary(1, 0, 0, 1)).toBe("Read 1 row: 1 left out.");
    expect(agentSummary(14, 10, 3, 1)).toBe(
      "Read 14 rows: 10 people and 3 companies to add, 1 left out. Nobody is added until an admin opens the card and adds them. It waits in Review for 7 days.",
    );
  });

  it("say what Review, the timeline and the record pages say", () => {
    expect(reviewDetail({ people: 10, companies: 3 }, "A friend's sheet")).toBe("10 people and 3 companies. Where it's from: A friend's sheet. It goes after 7 days.");
    expect(timelineDetail("Jo Example", "An event")).toBe("By Jo Example. Where it's from: An event");
    expect(timelineDetail(null, "An event")).toBe("Where it's from: An event");
    expect(personPastedLine("Jo Example", "26 Nov", "An event")).toBe("Added from a pasted list by Jo Example on 26 Nov. Where it's from: An event.");
    expect(companyPastedLine("26 Nov", "An event")).toBe("Added from a pasted list on 26 Nov. Where it's from: An event.");
    expect(alreadyAtAdd(1)).toBe("1 was already here, so it was left as it is.");
    expect(fromReview(1)).toBe("1 row was left out when the list was read.");
  });

  it("say what a list of investors does for firms already in Companies", () => {
    expect([investorsHereWords(1), investorsHereWords(12)]).toEqual(["1 firm already in Companies will show in Find investors too.", "12 firms already in Companies will show in Find investors too."]);
    expect([showInvestorsWords(1), showInvestorsWords(12)]).toEqual(["Show it in Find investors", "Show them in Find investors"]);
    const none = { fieldsMade: 0, optionsAdded: 0, filled: { values: 0 }, joined: 0 };
    expect([keepAddedLines({ ...none, investors: 1 }), keepAddedLines({ ...none, investors: 12 }), keepAddedLines(none)]).toEqual([["1 firm already in Companies now shows in Find investors."], ["12 firms already in Companies now show in Find investors."], []]);
    // In Review, firms here already are said only when they are all it is about.
    expect(reviewDetail({ people: 0, companies: 0, investors: 1 }, "An event")).toBe("1 firm already in Companies, to show in Find investors. Where it's from: An event. It goes after 7 days.");
    expect(reviewDetail({ people: 0, companies: 3, investors: 12 }, "An event")).toBe("3 companies. Where it's from: An event. It goes after 7 days.");
  });

  it("fall back to a plain failure for an unknown code", () => {
    expect(pasteErrorText({ error: "too_many_rows" })).toBe("That's more than 50 rows. Paste up to 50 at a time.");
    expect(pasteErrorText({ error: "toString" })).toBe("That didn't work. Try again.");
    expect(pasteErrorText(null)).toBe("That didn't work. Try again.");
  });
});
