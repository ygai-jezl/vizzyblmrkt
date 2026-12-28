import { describe, expect, it } from "vitest";
import type { BrandFigure } from "@/lib/types/brandFigure";
import { asWriterFigures } from "./forWriting";
import { renderFigures, type OwnStated, type WriterFigure } from "./render";
import { figureSwaps, saidElsewhere, statedAfter, stillStated, withoutOwnNumbers, withStated, withSwaps } from "./stated";
import { approvedFigure } from "./testing/product";

const DEC = { from: "2026-12-01", to: "2026-12-31" };
const clinics = approvedFigure();
const clinicsDec = approvedFigure({ id: "bfg_clinics_dec", value: 1502, period: DEC });
const setup = approvedFigure({ id: "bfg_setup", kind: "first_week", event: null, step: "add_clinic", thing: null, words: "of new clinics finished setup in their first week", value: 38, unit: "percent", part: 24, base: 64, period: { from: "2026-10-01", to: "2026-11-30" } });
const setupDec = approvedFigure({ ...setup, id: "bfg_setup_dec", value: 45, part: 36, base: 80, period: { from: "2026-11-01", to: "2026-12-31" } });
const bookings = approvedFigure({ id: "bfg_bookings", kind: "often", thing: null, words: "bookings were made", value: 4310 });
/** A number that turns up in other sentences too. */
const small = approvedFigure({ value: 24 });
const smallDec = approvedFigure({ id: "bfg_clinics_dec", value: 31, period: DEC });

interface Options {
  language?: string;
  figures?: BrandFigure[];
  /** What a person did to the article since. */
  edit?: (body: string) => string;
}

/** An article as the writer's references make it, and one change to it. */
function change(written: string, from: BrandFigure, to: BrandFigure | null, o: Options = {}) {
  const language = o.language ?? "en";
  const figures = asWriterFigures(o.figures ?? [from, ...[clinics, setup, bookings].filter((f) => f.id !== from.id)]);
  const { body: made, stated } = renderFigures(written, { brand: "Acme", language, figures });
  const body = o.edit?.(made) ?? made;
  const got = figureSwaps(body, {
    brand: "Acme", language, stated: stated!, from: from.id,
    records: new Map(figures.map((f) => [f.id, f] as const)),
    to: to ? (asWriterFigures([to])[0] as WriterFigure) : null,
  });
  const after = got && withSwaps(body, got.swaps, language);
  const record = got && stillStated(after!, statedAfter(stated!, [{ swaps: got.swaps, figure: got }]), language);
  return { body, stated: stated!, got, after, record, news: got?.swaps.map((s) => s.new), olds: got?.swaps.map((s) => s.old) };
}

describe("what an article still states", () => {
  const { body, stated } = renderFigures("{{F1}} clinics took a booking. Few called.\n\nThe {{F2}} who did were quick. Of those {{F1}} clinics, most wrote.", { brand: "Acme", language: "en", figures: asWriterFigures([small, setup]) });
  const ids = (md: string) => stillStated(md, stated, "en")?.figures.map((f) => f.id) ?? [];

  it("is each figure with a line still there, or changed by a person with its number still in", () => {
    expect(stillStated(body, stated, "en")).toEqual(stated);
    expect(ids(body.replace("Few called.", "Few of them called us."))).toEqual(["bfg_clinics_nov", "bfg_setup"]);
    expect(ids("In all, 24 clinics took a booking last autumn.")).toEqual(["bfg_clinics_nov"]);
    expect(ids("Some clinics took a booking.")).toEqual([]);
    expect(stillStated("Nothing", undefined, "en")).toBeNull();
  });

  it("is never a number that is about something else, or part of another one", () => {
    expect(ids("We answer within 24 hours, 24/7, for $24. See [the guide](https://a.example/24/clinics-took-a-booking), 2026-11-24.")).toEqual([]);
    // Its number in words about something else, and its words with only a year beside them.
    expect(ids("Doctors saw 24 people. Some clinics took a booking in 2025.")).toEqual([]);
  });

  it("is still a figure whose number a person changed, so a withdrawal isn't silent about it", () => {
    for (const edit of ["Over 20 clinics took a booking.", "Clinics took a booking: around 25 of them.", "About 24% of clinics took a booking."]) expect(ids(edit)).toEqual(["bfg_clinics_nov"]);
    // A share, or a number that long, is known by itself.
    expect(ids("Setup is quick for 38%.")).toEqual(["bfg_setup"]);
  });

  it("lets a line go with its figure, and keeps a gone figure's dates as words", () => {
    const own = { brand: "Acme", language: "en", figures: asWriterFigures([clinics, setup]) };
    const both = renderFigures("{{F2}} did. In {{F2:period}} we grew, and {{F1}} clinics took a booking.", own);
    const cut = both.body.replace(/^38% did \([^)]*\)\. /, "");
    expect(stillStated(cut, both.stated, "en")).toMatchObject({
      figures: [{ id: "bfg_clinics_nov" }],
      lines: [{ source: "In October and November 2026 we grew, and {{F1}} clinics took a booking{{F1:note}}." }],
    });
  });

  it("is no field at all once it states none", () => {
    expect(withStated({ slug: "a", ownFigures: stated! }, null)).toEqual({ slug: "a" });
    const none: { slug: string; ownFigures?: OwnStated } = { slug: "a" };
    expect("ownFigures" in withStated(none, undefined)).toBe(false);
  });
});

describe("a newer month", () => {
  it("changes the number, its dates and its note everywhere the article says it, and its record", () => {
    const r = change("In {{F1:period}}, {{F1}} clinics took a booking. Few called.\n\n- Of those {{F1}} clinics, most used the web form.", clinics, clinicsDec);
    expect(r.got).toMatchObject({ from: "bfg_clinics_nov", to: { id: "bfg_clinics_dec", said: "1,502", dates: "December 2026" } });
    expect(r.got!.swaps).toEqual([
      { old: "In November 2026, 1,437 clinics took a booking (Acme's own data).", new: "In December 2026, 1,502 clinics took a booking (Acme's own data)." },
      { old: "Of those 1,437 clinics, most used the web form.", new: "Of those 1,502 clinics, most used the web form." },
    ]);
    expect(r.record).toEqual({
      figures: [{ id: "bfg_clinics_dec", said: "1,502", dates: "December 2026", ref: "F1" }],
      lines: r.stated.lines.map((l, i) => ({ source: l.source, text: r.news![i] })),
    });
  });

  it("changes nothing else that has the same digits", () => {
    const others = "We answer within 24 hours, 24/7, for $24. See [24 ways](https://a.example/24/x). Clinics called 24 times, on 2026-03-24.";
    const r = change(`${others}\n\n{{F1}} clinics took a booking. Then 24 of 38 left.`, small, smallDec);
    expect(r.after).toBe(`${others}\n\n31 clinics took a booking (Acme's own data, December 2026). Then 24 of 38 left.`);
    expect(saidElsewhere(r.body, r.stated, "24", "en")).toEqual(["We answer within 24 hours, 24/7, for $24.", "See [24 ways](https://a.example/24/x)."]);
  });

  it("changes a line that shares no word with the figure", () => {
    expect(change("{{F1}} clinics took a booking.\n\nThat {{F1}} is up on last year.", small, smallDec).news).toEqual([
      "31 clinics took a booking (Acme's own data, December 2026).",
      "That 31 is up on last year.",
    ]);
  });

  it("gives a share its new base and dates", () => {
    expect(change("{{F1}} of new clinics finished setup in their first week.", setup, setupDec).news).toEqual([
      "45% of new clinics finished setup in their first week (Acme's own data, 80 sign ups in November and December 2026).",
    ]);
  });

  it("leaves the other figure of the sentence as it was", () => {
    expect(change("{{F1}} clinics took a booking and {{F2}} finished setup.", clinics, clinicsDec).news).toEqual([
      "1,502 clinics took a booking and 38% finished setup (Acme's own data, December 2026, 64 sign ups in October and November 2026).",
    ]);
    // The dates only in the note: each figure keeps its own.
    expect(change("{{F1}} clinics made {{F3}} bookings.", clinics, clinicsDec).news).toEqual(["1,502 clinics made 4,310 bookings (Acme's own data, December 2026, November 2026)."]);
  });

  it("changes a table's row whole, whichever cells say it, with or without pipes at its edges", () => {
    const r = change("| What | Count |\n| --- | --- |\n| Clinics with a booking | {{F1}} |\n| Total clinics: {{F1}} | {{F1}} |", clinics, clinicsDec);
    expect(r.olds).toEqual(["| Clinics with a booking | 1,437 (Acme's own data, November 2026) |", "| Total clinics: 1,437 | 1,437 |"]);
    expect(r.news).toEqual(["| Clinics with a booking | 1,502 (Acme's own data, December 2026) |", "| Total clinics: 1,502 | 1,502 |"]);
    expect(change("What | Count\n--- | ---\nClinics | {{F1}}\nWeeks | 4", clinics, clinicsDec).after).toBe("What | Count\n--- | ---\nClinics | 1,502 (Acme's own data, December 2026)\nWeeks | 4");
  });

  it("changes a heading and the note beneath it", () => {
    expect(change("## Why {{F1}} clinics book\n\nThey all like it a lot more.", clinics, clinicsDec).after).toBe(
      "## Why 1,502 clinics book\n\nThey all like it a lot more (1,502: Acme's own data, December 2026).",
    );
  });

  it("works in any language, with words of ours or without, and with no space round a number", () => {
    expect(change("Im {{F1:period}} hatten {{F1}} Praxen eine Buchung.", clinics, clinicsDec, { language: "de" }).news).toEqual(["Im Dezember 2026 hatten 1.502 Praxen eine Buchung (eigene Daten von Acme)."]);
    const pl = change("{{F1}} clinics took a booking.", clinics, clinicsDec, { language: "pl" });
    expect(pl.body).toContain("(Acme, listopad 2026)");
    expect(pl.news![0]).toMatch(/\(Acme, grudzień 2026\)\.$/);
    const ja = change("{{F1:period}}に予約を受けた診療所は{{F1}}件でした。次です。\n\n全{{F1}}件のうち多くはウェブでした。", small, smallDec, { language: "ja" });
    expect(ja.after).toBe("2026年12月に予約を受けた診療所は31件でした (Acmeの自社データ)。次です。\n\n全31件のうち多くはウェブでした。");
    expect(stillStated(ja.body.replace("全24件のうち多くはウェブでした。", "全24件のうち多くはウェブからでした。"), ja.stated, "ja")!.lines).toHaveLength(2);
  });

  it("counts a figure approved again for its own month", () => {
    const again = asWriterFigures([approvedFigure({ value: 1444 })]);
    const { body, stated } = renderFigures("{{F1}} clinics took a booking.", { brand: "Acme", language: "en", figures: asWriterFigures([clinics]) });
    expect(figureSwaps(body, { brand: "Acme", language: "en", stated: stated!, records: new Map([[clinics.id, again[0]!]]), from: clinics.id, to: again[0]! })!.swaps).toEqual([
      { old: "1,437 clinics took a booking (Acme's own data, November 2026).", new: "1,444 clinics took a booking (Acme's own data, November 2026)." },
    ]);
  });

  it("is a person's to make when its line isn't as code wrote it", () => {
    const line = "1,437 clinics took a booking (Acme's own data, November 2026).";
    const edited = (edit: (b: string) => string) => change("Most do. {{F1}} clinics took a booking. Few called.", clinics, clinicsDec, { edit }).got;
    expect(edited((b) => b)).not.toBeNull();
    expect(edited((b) => b.replace("took a booking", "took at least one booking"))).toBeNull();
    // Longer at one end or the other: the line is still in it, letter for letter.
    expect(edited((b) => b.replace(line, `Last autumn, ${line}`))).toBeNull();
    expect(edited((b) => `${b}\n\n${line}`)).toBeNull();
    const item = (edit: (b: string) => string) => change("{{F2}} did.\n\n- {{F1}} clinics booked\n- Two", clinics, clinicsDec, { edit }).got;
    expect(item((b) => b)).not.toBeNull();
    expect(item((b) => b.replace("\n- Two", " and came back\n- Two"))).toBeNull();
    // Taken out by a person: nothing to change, and nothing in the way of the rest.
    const gone = change("{{F1}} clinics took a booking.\n\nOf those {{F1}}, most wrote to us.", clinics, clinicsDec, { edit: (b) => b.replace("\n\nOf those 1,437, most wrote to us.", "") });
    expect(gone.news).toHaveLength(1);
  });

  it("is a person's to make when the old month is still named beside it in other words", () => {
    const by = (md: string, o: Options = {}) => change(md, clinics, clinicsDec, o).got;
    expect(by("Back in November, {{F1}} clinics took a booking.")).toBeNull();
    expect(by("{{F1}} clinics took a booking. November is a busy month.")).toBeNull();
    expect(by("| Clinic | November 2026 |\n| --- | --- |\n| With a booking | {{F1}} |")).toBeNull();
    expect(by("## What happened in November\n\n{{F1}} clinics took a booking.")).toBeNull();
    expect(by("# Booking in November 2026\n\n## Who books\n\n{{F1}} clinics took a booking.")).toBeNull();
    expect(by("Im Nov. hatten {{F1}} Praxen eine Buchung.", { language: "de" })).toBeNull();
    expect(by("W listopadzie {{F1}} klinik.", { language: "pl" })).toBeNull();
    expect(by("{{F1}} clinics took a booking.\n\nThat was November, a busy month.")).toBeNull();
    expect(by("November was busy.\n\n{{F1}} clinics took a booking.")).toBeNull();
    expect(by("# Booking in November\n\n{{F1}} is the count.\n\n## Who books\n\nMany words here.\n\nThose {{F1}} clinics did.")).toBeNull();
    // As digits, and typed out in full.
    for (const typed of ["11/2026", "30.11.2026", "2026-11-30", "November 2026"]) expect(by(`On ${typed}, {{F1}} clinics took a booking.`)).toBeNull();
    expect(by("On 11/2025, {{F1}} clinics took a booking.")).not.toBeNull();
    // Further away in the article, it is about something else. So is the day the article was updated.
    expect(by("{{F1}} clinics took a booking.\n\nMost of them did it online.\n\nWe opened in November.")).not.toBeNull();
    expect(by("# Booking\n\n*Last updated: 2026-11-28*\n\n{{F1}} clinics took a booking.")).not.toBeNull();
    // One date said for two figures.
    expect(by("In {{F1:period}}, {{F1}} clinics made {{F3}} bookings.")).toBeNull();
  });

  it("is a person's to make when the year typed beside it is no longer its own", () => {
    const jan = approvedFigure({ id: "bfg_clinics_jan", value: 1600, period: { from: "2027-01-01", to: "2027-01-31" } });
    expect(change("In 2026, {{F1}} clinics took a booking.", clinics, jan).got).toBeNull();
    expect(change("In 2026, {{F1}} clinics took a booking.", clinics, clinicsDec).got).not.toBeNull();
  });

  it("is a person's to make when another figure in the line isn't as it was written", () => {
    const figures = asWriterFigures([clinics, bookings]);
    const { body, stated } = renderFigures("{{F1}} clinics made {{F2}} bookings.", { brand: "Acme", language: "en", figures });
    const ask = (records: WriterFigure[]) => figureSwaps(body, { brand: "Acme", language: "en", stated: stated!, records: new Map(records.map((f) => [f.id, f])), from: clinics.id, to: asWriterFigures([clinicsDec])[0]! });
    expect(ask(figures)).not.toBeNull();
    expect(ask([figures[0]!])).toBeNull();
    expect(ask([figures[0]!, { ...figures[1]!, value: 4400 }])).toBeNull();
  });
});

describe("a withdrawn figure", () => {
  it("takes out each sentence that says it, and the row of a table", () => {
    const r = change("Most use the web. {{F1}} clinics took a booking. Few called.\n\n| What | Count |\n| --- | --- |\n| Clinics | {{F1}} |\n| Weeks | 4 |", clinics, null);
    expect(r.got!.to).toBeNull();
    expect(r.got!.swaps).toEqual([
      { old: "1,437 clinics took a booking (Acme's own data, November 2026).", new: "" },
      { old: "| Clinics | 1,437 |", new: "" },
    ]);
    expect(r.after).toBe("Most use the web. Few called.\n\n| What | Count |\n| --- | --- |\n| Weeks | 4 |");
    expect(r.record).toBeNull();
  });

  it("leaves words that only have its dates", () => {
    const r = change("{{F1}} clinics took a booking. Few called.\n\nWe opened a second office in {{F1:period}}, and {{F2}} finished setup.", clinics, null);
    expect(r.after).toContain("We opened a second office in November 2026, and 38% finished setup");
    expect(r.record).toMatchObject({ figures: [{ id: "bfg_setup" }], lines: [{ source: "We opened a second office in November 2026, and {{F2}} finished setup{{F2:note}}." }] });
  });

  it("is a person's to take out when what is left wouldn't read", () => {
    const by = (md: string) => change(md, clinics, null).got;
    expect(by("## Why {{F1}} clinics book online\n\nThey like it a lot more.")).toBeNull();
    expect(by("{{F1}} clinics took a booking and {{F2}} finished setup.")).toBeNull();
    expect(by("## How many book?\n\n{{F1}} clinics took a booking.\n\n## Next\n\nMore text.")).toBeNull();
    expect(by("**How many book?**\n\n{{F1}} clinics took a booking.\n\n**Why?**\n\nIt is quick.")).toBeNull();
    expect(by("- {{F1}} clinics took a booking:\n  - by phone\n  - by post")).toBeNull();
    expect(by("| {{F1}} clinics | Count |\n| --- | --- |\n| A | 4 |")).toBeNull();
  });

  it("is a person's to take out when code can't be sure where its sentence ends, or a mark opens in it", () => {
    const by = (md: string, o: Options = {}) => change(md, clinics, null, o).got;
    for (const md of [
      "**Bookings.** {{F1}} clinics took one.",
      "What we saw:\n\n{{F1}} clinics took a booking.\n\nMore text.",
      "Around 9 a.m. {{F1}} clinics open. Next.",
      "In Leeds, Bristol, etc. {{F1}} clinics did it. Next.",
      "{{F1}} clinics did it.[1] Next.\n\n[1]: Our app",
      "{{F1}} clinics did it. [1] Next.\n\n[1]: Our app",
      "“{{F1}} clinics booked. Few called.” Next.",
      "({{F1}} clinics booked. Few called.) Next.",
      "> Most of them wrote and\n> {{F1}} clinics booked\n> by phone. Next.",
    ]) expect([md, by(md)]).toEqual([md, null]);
    // Thai puts no stop between sentences, so a whole paragraph reads as one.
    expect(by(`${"คลินิกส่วนใหญ่รับจองออนไลน์ ".repeat(18)}{{F1}} คลินิกรับจอง`, { language: "th" })).toBeNull();
    // A quote or a bracket that holds the whole sentence goes with it.
    expect(change("Most do. ({{F1}} clinics booked.) Few called.", clinics, null).after).toBe("Most do. Few called.");
    // So does its label.
    expect(change("Most do.\n\n- **Bookings:** {{F1}} clinics took one.\n- Two", clinics, null).after).toBe("Most do.\n\n- Two");
  });

  it("finds nothing to change once the article no longer says it, and never guesses at one it has no record of", () => {
    const { stated } = renderFigures("{{F1}} clinics took a booking.", { brand: "Acme", language: "en", figures: asWriterFigures([clinics]) });
    const ask = { brand: "Acme", language: "en", stated: stated!, from: clinics.id, to: null };
    expect(figureSwaps("Nothing here.", { ...ask, records: new Map([[clinics.id, asWriterFigures([clinics])[0]!]]) })!.swaps).toEqual([]);
    expect(figureSwaps("Nothing here.", { ...ask, records: new Map() })).toBeNull();
  });
});

describe("the article without its own numbers", () => {
  const own = { brand: "Acme", language: "en", figures: asWriterFigures([clinics, setup]) };
  const { body, stated } = renderFigures("{{F1}} clinics took a booking. Our rival has 1,437 clinics.\n\n{{F2}} finished setup.", own);

  it("leaves the same digits in where they are about something else", () => {
    const bare = withoutOwnNumbers(body, stated, "en");
    expect(bare).toContain("Our rival has 1,437 clinics.");
    expect(bare.match(/1,437/g)).toHaveLength(1);
    expect(bare).not.toContain("38%");
  });

  it("knows a line a person edited, and can be asked about some figures only", () => {
    expect(withoutOwnNumbers(body.replace("clinics took a booking", "clinics took at least one booking"), stated, "en").match(/1,437/g)).toHaveLength(1);
    const some = withoutOwnNumbers(body, stated, "en", new Set([setup.id]));
    expect(some.match(/1,437/g)).toHaveLength(2);
    expect(some).not.toContain("38%");
    expect(withoutOwnNumbers(body, null, "en")).toBe(body);
  });
});

describe("a change to the words round a figure", () => {
  it("is kept in its line, so the figure is still known", () => {
    const own = { brand: "Acme", language: "en", figures: asWriterFigures([clinics]) };
    const { body, stated } = renderFigures("Of {{F1}} clinics, most used [the web form](https://gone.example.com/form).", own);
    const link = { old: "[the web form](https://gone.example.com/form)", new: "the web form" };
    const after = statedAfter(stated!, [{ swaps: [link] }]);
    expect(after.lines[0]!.source).toBe("Of {{F1}} clinics, most used the web form{{F1:note}}.");
    expect(body.replace(link.old, link.new)).toBe(after.lines[0]!.text);
  });
});
