import { describe, expect, it } from "vitest";
import { NO_DASHES } from "@/lib/content/writingRules";
import { BRAND_FIGURE_KINDS, FigureWordsSchema } from "@/lib/types/brandFigure";
import { countedLine, defaultWords, exampleSentence, figureLine, figureNumber, ownDataNote, periodWords, roughSize, type FigureFacts } from "./words";

const NOV = { from: "2026-11-01", to: "2026-11-30" };
const OCT_NOV = { from: "2026-10-01", to: "2026-11-30" };
const DAY = { from: "2026-12-28", to: "2026-12-28" };

const clinics: FigureFacts = {
  kind: "who", event: "booking_made", step: null, label: "Booking made", thing: "clinics", value: 140, unit: "count",
  part: null, base: null, people: 212, clockDays: null, period: NOV, productName: "Acme app",
};
const week: FigureFacts = { ...clinics, kind: "first_week", thing: null, value: 38, unit: "percent", part: 24, base: 64, people: 24, period: OCT_NOV };

describe("the number and the period", () => {
  it("writes the number the way the language does, always in digits the figure check reads", () => {
    expect(figureNumber({ value: 4310, unit: "count" })).toBe("4,310");
    expect(figureNumber({ value: 4310, unit: "count" }, "de")).toBe("4.310");
    expect(figureNumber({ value: 38, unit: "percent" })).toBe("38%");
    expect(figureNumber({ value: 4310, unit: "count" }, "ar")).toMatch(/4\D?310/);
  });

  it("names a month, two months and a day, saying the year once", () => {
    expect(periodWords(NOV)).toBe("November 2026");
    expect(periodWords(OCT_NOV)).toBe("October and November 2026");
    expect(periodWords({ from: "2026-12-01", to: "2027-01-31" })).toBe("December 2026 and January 2027");
    expect(periodWords(DAY)).toBe("28 December 2026");
    expect(periodWords(OCT_NOV, "fr")).toBe("octobre et novembre 2026");
    expect(periodWords(OCT_NOV, "ja")).toBe("2026年10月、11月");
    // The end of February is a whole month too, and a month cut short is not one.
    expect(periodWords({ from: "2027-02-01", to: "2027-02-28" })).toBe("February 2027");
    expect(periodWords({ from: "2026-11-01", to: "2026-11-29" })).toBe("29 November 2026");
  });
});

describe("the note an article carries", () => {
  it("says whose data it is, and the month only when the sentence doesn't", () => {
    expect(ownDataNote(clinics, { brand: "Acme", sayPeriod: false })).toBe("Acme's own data");
    expect(ownDataNote(clinics, { brand: "Acme", sayPeriod: true })).toBe("Acme's own data, November 2026");
  });

  it("always says what a share is out of", () => {
    for (const sayPeriod of [true, false]) {
      expect(ownDataNote(week, { brand: "Acme", sayPeriod })).toBe("Acme's own data, 64 sign ups in October and November 2026");
    }
  });

  it("speaks the article's language, and falls back to the name, the base and the dates in one we have no words for", () => {
    expect(ownDataNote(week, { brand: "Acme", language: "fr", sayPeriod: true })).toBe("données propres à Acme, 64 inscriptions en octobre et novembre 2026");
    const pt = ownDataNote(week, { brand: "Acme", language: "pt", sayPeriod: true });
    expect(pt).toBe("Acme, n = 64, outubro e novembro de 2026");
    expect(ownDataNote(clinics, { brand: "Acme", language: "pt", sayPeriod: false })).toBe("Acme");
  });

  it("shows an admin the sentence before they approve it", () => {
    expect(exampleSentence(week, { words: "of new clinics took a booking in their first week", brand: "Acme" })).toBe(
      "38% of new clinics took a booking in their first week (Acme's own data, 64 sign ups in October and November 2026).",
    );
  });
});

describe("how it was counted", () => {
  it("says it plainly for every kind", () => {
    expect(countedLine(clinics)).toBe("Different clinics with a booking_made event, 1 to 30 November 2026 (UTC). Deleted accounts aren't counted.");
    expect(countedLine({ ...clinics, kind: "often", value: 4310 })).toBe("Times booking_made happened, 1 to 30 November 2026 (UTC), across 212 people. Deleted accounts aren't counted.");
    expect(countedLine(week)).toBe("24 of the 64 people who signed up in October and November 2026 (UTC) had a booking_made event within 7 days. Deleted accounts aren't counted.");
    expect(countedLine({ ...week, event: null, step: "add_clinic", label: "Add a clinic" })).toBe(
      "24 of the 64 people who signed up in October and November 2026 (UTC) finished the step “Add a clinic” within 7 days. Deleted accounts aren't counted.",
    );
    expect(countedLine({ ...clinics, kind: "signed_up", period: DAY })).toBe("Everyone Acme app has sent YouGrow, read on 28 December 2026. Staff and test accounts count too, and deleted accounts don't. People it never sent are missing.");
    expect(countedLine({ ...clinics, kind: "active", clockDays: 14, period: DAY })).toBe("People active in Acme app in the last 14 days, read on 28 December 2026. Staff and test accounts count too, and deleted accounts don't.");
  });

  it("gives the figure in one line, with its month", () => {
    expect(figureLine(clinics, "clinics took a booking")).toBe("140 clinics took a booking in November 2026");
    expect(figureLine(week, "of new clinics took a booking in their first week")).toBe("38% of new clinics took a booking in their first week");
    expect(figureLine({ ...clinics, kind: "signed_up", value: 1204, period: DAY }, "people signed up")).toBe("1,204 people signed up, 28 December 2026");
  });

  it("uses no dash as punctuation in any words it makes", () => {
    expect(NO_DASHES).toBeTruthy();
    const made = BRAND_FIGURE_KINDS.flatMap((kind) => [
      countedLine({ ...week, kind }),
      defaultWords({ kind, step: null, label: "Booking made", thing: null, productName: "Acme app" }),
    ]);
    for (const line of made) expect(line).not.toMatch(/[–—]| - /);
  });
});

describe("what the writer is told", () => {
  it("gives a rough size and never a number", () => {
    const sizes = [12, 140, 4310, 43_100, 431_000, 4_310_000].map((value) => roughSize({ value, unit: "count" }));
    expect(sizes).toEqual(["tens", "hundreds", "thousands", "tens of thousands", "hundreds of thousands", "millions"]);
    const shares = [12, 38, 50, 62, 91].map((value) => roughSize({ value, unit: "percent" }));
    expect(shares).toEqual(["a small share", "less than half", "about half", "more than half", "most of them"]);
    for (const s of [...sizes, ...shares]) expect(s).not.toMatch(/\d/);
  });
});

describe("the admin's words", () => {
  it("keeps one line with no full stop, and refuses none or too many", () => {
    expect(FigureWordsSchema.parse("  clinics took\n a booking. ")).toBe("clinics took a booking");
    expect(FigureWordsSchema.safeParse(" . ").success).toBe(false);
    expect(FigureWordsSchema.safeParse("x".repeat(161)).success).toBe(false);
  });
});
