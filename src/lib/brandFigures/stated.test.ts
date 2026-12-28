import { describe, expect, it } from "vitest";
import type { BrandFigure } from "@/lib/types/brandFigure";
import { asWriterFigures } from "./forWriting";
import { renderFigures, type OwnStated, type WriterFigure } from "./render";
import { figureSwaps, movedByHand, ownNumbersIn, respelled, saidElsewhere, saidTogether, statedAfter, stillStated, withoutOwnNumbers, withStated, withSwaps } from "./stated";
import { approvedFigure } from "./testing/product";

const DEC = { from: "2026-12-01", to: "2026-12-31" };
const clinics = approvedFigure();
const clinicsDec = approvedFigure({ id: "bfg_clinics_dec", value: 1502, period: DEC });
const setup = approvedFigure({ id: "bfg_setup", kind: "first_week", event: null, step: "add_clinic", thing: null, words: "of new clinics finished setup in their first week", value: 38, unit: "percent", part: 24, base: 64, period: { from: "2026-10-01", to: "2026-11-30" } });
const setupDec = approvedFigure({ ...setup, id: "bfg_setup_dec", value: 45, part: 36, base: 80, period: { from: "2026-11-01", to: "2026-12-31" } });
const bookings = approvedFigure({ id: "bfg_bookings", kind: "often", thing: null, words: "bookings were made", value: 4310 });
const bookingsDec = approvedFigure({ ...bookings, id: "bfg_bookings_dec", value: 4405, period: DEC });
/** A number that turns up in other sentences too. */
const small = approvedFigure({ value: 24 });
const smallDec = approvedFigure({ id: "bfg_clinics_dec", value: 31, period: DEC });

interface Options {
  language?: string;
  figures?: BrandFigure[];
  /** Another figure that has a newer month at the same time. */
  and?: [BrandFigure, BrandFigure];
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
    brand: "Acme", language, stated: stated!,
    records: new Map(figures.map((f) => [f.id, f] as const)),
    changes: [[from, to] as const, ...(o.and ? [o.and] : [])].map(([was, now]) => ({ from: was.id, to: now ? (asWriterFigures([now])[0] as WriterFigure) : null })),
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
    // A share is known with few of its own words beside it.
    expect(ids("Setup is quick for 38%.")).toEqual(["bfg_setup"]);
    const long = renderFigures("{{F1}} clinics took a booking.", { brand: "Acme", language: "en", figures: asWriterFigures([clinics]) });
    for (const edit of ["Over 1,400 clinics took a booking.", "Some 1.4k clinics took a booking.", "Nearly 1 440 clinics took a booking.", "That is 1,437."]) expect([edit, stillStated(edit, long.stated, "en")?.figures.length]).toEqual([edit, 1]);
  });

  it("is still a figure beside its own dates or note, however few of its words are left", () => {
    for (const edit of ["In our own product, 24 practices had an appointment made online (Acme's own data, November 2026).", "We saw 24 of them switch in November 2026.", "Two dozen clinics took a booking (Acme's own data, November 2026)."]) {
      expect([edit, ids(edit)]).toEqual([edit, ["bfg_clinics_nov"]]);
    }
  });

  it("is never a price, or a share a sentence links another source for", () => {
    const share = renderFigures("{{F1}} of new clinics finished setup in their first week.", { brand: "Acme", language: "en", figures: asWriterFigures([setup]) });
    expect(stillStated("About 38% of clinics in England still take bookings only by phone, says the [CQC](https://cqc.example/r).", share.stated, "en")).toBeNull();
    const many = renderFigures("{{F1}} clinics took a booking.", { brand: "Acme", language: "en", figures: asWriterFigures([approvedFigure({ value: 140 })]) });
    for (const price of ["Booking tools for clinics cost from $140 a month.", "Booking tools for clinics cost 140 € a month."]) expect(stillStated(price, many.stated, "en")).toBeNull();
    expect(stillStated("140 clinics made a booking.", many.stated, "en")).not.toBeNull();
  });

  it("is no longer one once its number is out, whatever other numbers its sentence keeps", () => {
    const own = { brand: "Acme", language: "en", figures: asWriterFigures([clinics, setup]) };
    const twelve = renderFigures("{{F1}} clinics took a booking and 12 of them wrote to us.", own);
    expect(stillStated("Many clinics took a booking and 12 of them wrote to us.", twelve.stated, "en")).toBeNull();
    const two = renderFigures("{{F1}} clinics took a booking and {{F2}} of new ones finished setup.", own);
    expect(stillStated("1,437 clinics took a booking (Acme's own data, November 2026).", two.stated, "en")!.figures.map((f) => f.id)).toEqual(["bfg_clinics_nov"]);
    // The same share said of something else keeps nothing.
    const share = renderFigures("Only {{F2}} of new clinics finished setup in their first week.", own);
    expect(stillStated("A Gartner survey found that 38% of buyers read reviews first.", share.stated, "en")).toBeNull();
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
  });

  it("never sets two months side by side: two counts of one month move together, or a person writes it", () => {
    const line = "{{F1}} clinics made {{F3}} bookings.";
    expect(change(line, clinics, clinicsDec).got).toBeNull();
    const both = change(`${line} Few called.\n\nIn {{F3:period}} most of the {{F3}} came by the web.`, clinics, clinicsDec, { and: [bookings, bookingsDec] });
    expect(both.news).toEqual(["1,502 clinics made 4,405 bookings (Acme's own data, December 2026).", "In December 2026 most of the 4,405 came by the web."]);
    expect(both.got).toMatchObject({ from: "bfg_clinics_nov", to: { said: "1,502" }, with: [{ from: "bfg_bookings", to: { said: "4,405", dates: "December 2026" } }] });
    expect(both.record).toMatchObject({ figures: [{ id: "bfg_clinics_dec", ref: "F1" }, { id: "bfg_bookings_dec", ref: "F3" }], lines: [{ source: "{{F1}} clinics made {{F3}} bookings{{F1,F3:note}}." }, {}] });
    // Each with a newer month, but not the same one.
    const jan = approvedFigure({ ...bookings, id: "bfg_bookings_jan", value: 4500, period: { from: "2027-01-01", to: "2027-01-31" } });
    expect(change(line, clinics, clinicsDec, { and: [bookings, jan] }).got).toBeNull();
    // A share of the two months before never read as the same month's.
    expect(change("{{F1}} clinics took a booking and {{F2}} finished setup.", clinics, clinicsDec, { and: [setup, setupDec] }).news).toEqual([
      "1,502 clinics took a booking and 45% finished setup (Acme's own data, December 2026, 80 sign ups in November and December 2026).",
    ]);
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
    expect(figureSwaps(body, { brand: "Acme", language: "en", stated: stated!, records: new Map([[clinics.id, again[0]!]]), changes: [{ from: clinics.id, to: again[0]! }] })!.swaps).toEqual([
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
  });

  it("knows the old month with a capital, and with the ending its language gives it", () => {
    const month = (id: string, m: string, last: string, value: number) => approvedFigure({ id, value, period: { from: `2026-${m}-01`, to: `2026-${m}-${last}` } });
    const [may, june, july, august, october] = [month("may", "05", "31", 1437), month("jun", "06", "30", 1502), month("jul", "07", "31", 1602), month("aug", "08", "31", 1702), month("oct", "10", "31", 1437)];
    const rows: [string, BrandFigure, BrandFigure, string][] = [
      ["es", clinics, clinicsDec, "Noviembre es un mes fuerte. {{F1}} clínicas recibieron una reserva."],
      ["fr", clinics, clinicsDec, "## Novembre, le mois des rendez-vous\n\n{{F1}} cliniques ont pris un rendez-vous."],
      ["pl", clinics, clinicsDec, "Listopad to mocny miesiąc. {{F1}} klinik przyjęło rezerwację."],
      ["ru", clinics, clinicsDec, "Ноябрь был сильным. {{F1}} клиник приняли запись."],
      ["en", clinics, clinicsDec, "NOVEMBER was busy. {{F1}} clinics took a booking."],
      ["pl", may, june, "W maju {{F1}} klinik."], ["ru", may, june, "В мае {{F1}} клиник."], ["ru", june, july, "В июне {{F1}} клиник."], ["ru", july, august, "В июле {{F1}} клиник."],
      ["tr", october, clinics, "Ekimde {{F1}} klinik randevu aldı."], ["tr", october, clinics, "Geçen ekim ayında {{F1}} klinik randevu aldı."],
    ];
    for (const [language, from, to, md] of rows) expect([md, change(md, from, to, { language, figures: [from] }).got]).toEqual([md, null]);
    // Other words that start the same.
    expect(change("Kliniki mają czas. {{F1}} klinik.", may, june, { language: "pl", figures: [may] }).got).not.toBeNull();
    expect(change("Mais oui. {{F1}} cliniques.", may, june, { language: "fr", figures: [may] }).got).not.toBeNull();
    expect(change("Мало кто звонит. {{F1}} клиник.", may, june, { language: "ru", figures: [may] }).got).not.toBeNull();
  });

  it("isn't stopped by the date of a source cited beside it", () => {
    const jan = approvedFigure({ id: "bfg_clinics_jan", value: 1560, period: { from: "2027-01-01", to: "2027-01-31" } });
    const cited = (link: string) => change(`Most patients do now: 62% of them book online ${link}. In {{F1:period}}, {{F1}} clinics took a booking. Few called.`, clinics, jan).after;
    for (const link of ["[NHS Digital, 2026](https://nhs.example/r)", "[NHS Digital, November 2026](https://nhs.example/r)", "[our 2026 report](https://a.example/r)"]) {
      expect(cited(link)).toBe(`Most patients do now: 62% of them book online ${link}. In January 2027, 1,560 clinics took a booking (Acme's own data). Few called.`);
    }
    // Words of the article's own still are.
    for (const link of ["in 2026", "([see November](https://a.example/r))"]) expect(cited(link)).toBeNull();
  });

  it("is a person's to make when the year typed beside it is no longer its own", () => {
    const jan = approvedFigure({ id: "bfg_clinics_jan", value: 1600, period: { from: "2027-01-01", to: "2027-01-31" } });
    expect(change("In 2026, {{F1}} clinics took a booking.", clinics, jan).got).toBeNull();
    expect(change("In 2026, {{F1}} clinics took a booking.", clinics, clinicsDec).got).not.toBeNull();
  });

  it("is a person's to make when another figure in the line isn't as it was written", () => {
    const figures = asWriterFigures([clinics, setup]);
    const { body, stated } = renderFigures("{{F1}} clinics took a booking and {{F2}} finished setup.", { brand: "Acme", language: "en", figures });
    const ask = (records: WriterFigure[]) => figureSwaps(body, { brand: "Acme", language: "en", stated: stated!, records: new Map(records.map((f) => [f.id, f])), changes: [{ from: clinics.id, to: asWriterFigures([clinicsDec])[0]! }] });
    expect(ask(figures)).not.toBeNull();
    expect(ask([figures[0]!])).toBeNull();
    expect(ask([figures[0]!, { ...figures[1]!, value: 40 }])).toBeNull();
  });
});

describe("two figures read as one month's", () => {
  const pair = "In {{F1:period}}, {{F1}} clinics took a booking online. Between them they made {{F2}} bookings.";
  const table = "| What | Total |\n| --- | --- |\n| Clinics | {{F1}} |\n| Bookings | {{F2}} |";
  const facts = "- {{F1}} clinics took a booking in {{F1:period}}.\n- {{F2}} bookings were made in {{F2:period}}.\n\n";
  const both = { figures: [clinics, bookings] };
  const made = (md: string) => renderFigures(md, { brand: "Acme", language: "en", figures: asWriterFigures([clinics, bookings]) });

  it("are a person's to change when only one has a newer month", () => {
    for (const md of [facts + pair, facts + table]) expect([md, change(md, clinics, clinicsDec, both).got]).toEqual([md, null]);
    // Each says its own dates, or they stand apart: either can change alone.
    expect(change(facts, clinics, clinicsDec, both).got!.swaps).toHaveLength(1);
    expect(change(`${facts}{{F1}} clinics did.\n\n{{F2}} were made.`, clinics, clinicsDec, both).got!.swaps).toHaveLength(2);
  });

  it("change together when both have", () => {
    for (const md of [facts + pair, facts + table]) {
      const { body, stated } = made(md);
      expect(saidTogether(body, stated!, "F1", "F2")).toBe(true);
      const got = figureSwaps(body, { brand: "Acme", language: "en", stated: stated!, records: new Map(asWriterFigures([clinics, bookings]).map((f) => [f.id, f])), changes: [{ from: clinics.id, to: asWriterFigures([clinicsDec])[0]! }, { from: bookings.id, to: asWriterFigures([bookingsDec])[0]! }] });
      expect(withSwaps(body, got!.swaps, "en")).not.toMatch(/1,437|4,310|November/);
    }
    const { body, stated } = made(facts);
    expect(saidTogether(body, stated!, "F1", "F2")).toBe(false);
  });
});

describe("a line Edit mode saved in its own Markdown", () => {
  it("is still the line as written, so code can change it", () => {
    const figures = asWriterFigures([clinics]);
    const rows: [string, string, string][] = [
      ["> **Answer:** {{F1}} clinics took a booking. Few called.", "> **Answer**\n>\n> 1,437 clinics took a booking (Acme's own data, November 2026). Few called.", "> **Answer**\n>\n> 1,502 clinics took a booking (Acme's own data, December 2026). Few called."],
      ["|What|Count|\n|---|---|\n|Clinics|{{F1}}|", "| What | Count |\n| --- | --- |\n| Clinics | 1,437 (Acme's own data, November 2026) |", "| What | Count |\n| --- | --- |\n| Clinics | 1,502 (Acme's own data, December 2026) |"],
      ["_{{F1}} clinics_ took a booking.", "*1,437 clinics* took a booking (Acme's own data, November 2026).", "*1,502 clinics* took a booking (Acme's own data, December 2026)."],
    ];
    for (const [written, saved, next] of rows) {
      const stated = respelled(saved, renderFigures(written, { brand: "Acme", language: "en", figures }).stated!, "en");
      const got = figureSwaps(saved, { brand: "Acme", language: "en", stated, records: new Map(figures.map((f) => [f.id, f])), changes: [{ from: clinics.id, to: asWriterFigures([clinicsDec])[0]! }] });
      expect([written, got && withSwaps(saved, got.swaps, "en")]).toEqual([written, next]);
    }
  });

  it("isn't one with another word in it, or one that stands twice", () => {
    const stated = renderFigures("_{{F1}} clinics_ took a booking.", { brand: "Acme", language: "en", figures: asWriterFigures([clinics]) }).stated!;
    const line = "*1,437 clinics* took a booking (Acme's own data, November 2026).";
    for (const body of [line.replace("took", "made"), `${line}\n\n${line}`, "Nothing."]) expect(respelled(body, stated, "en")).toEqual(stated);
  });
});

describe("a withdrawn figure", () => {
  it("is a person's to take out when it is the first answer to a question right above it", () => {
    const next = "Most of them used the web form.";
    for (const above of ["## How many clinics book online?", "**How many clinics book online?**"]) {
      expect([above, change(`${above}\n\nIn {{F1:period}}, {{F1}} clinics took a booking.\n\n${next}`, clinics, null).got]).toEqual([above, null]);
      expect(change(`${above}\n\n${next} In {{F1:period}}, {{F1}} clinics took a booking.`, clinics, null).after).toBe(`${above}\n\n${next}`);
    }
    expect(change(`## Who books online\n\n{{F1}} clinics took a booking.\n\n${next}`, clinics, null).got).not.toBeNull();
  });

  it("comes out of a box in the form the writer is asked for, whether its items end with a stop or not", () => {
    for (const stop of [".", ""]) {
      for (const items of [["{{F1}} clinics took a booking", "A form takes a minute"], ["A form takes a minute", "{{F1}} clinics took a booking"]]) {
        const md = `> **Key facts**\n${items.map((t) => `> - ${t}${stop}`).join("\n")}\n\nNext.`;
        expect(change(md, clinics, null).after).toBe(`> **Key facts**\n> - A form takes a minute${stop}\n\nNext.`);
      }
    }
  });

  it("shows what stays beside a sentence that starts with a bold number", () => {
    for (const start of ["**{{F1}} clinics**", "*{{F1}} clinics*"]) {
      expect(change(`Booking online is normal now. ${start} did it. That is more than in Leeds.`, clinics, null).got!.swaps[0]!.reads).toBe("Booking online is normal now. That is more than in Leeds.");
    }
    expect(change("Kurulum hızlı. {{F1}} klinik bitirdi. Az kişi aradı.", setup, null, { language: "tr", figures: [setup] }).got!.swaps[0]!.reads).toBe("Kurulum hızlı. Az kişi aradı.");
  });

  it("takes out each sentence that says it, and the row of a table", () => {
    const r = change("Most use the web. {{F1}} clinics took a booking. Few called.\n\n| What | Count |\n| --- | --- |\n| Clinics | {{F1}} |\n| Weeks | 4 |", clinics, null);
    expect(r.got!.to).toBeNull();
    expect(r.got!.swaps).toEqual([
      { old: "1,437 clinics took a booking (Acme's own data, November 2026).", new: "", reads: "Most use the web. Few called." },
      { old: "| Clinics | 1,437 |", new: "" },
    ]);
    expect(r.after).toBe("Most use the web. Few called.\n\n| What | Count |\n| --- | --- |\n| Weeks | 4 |");
    expect(r.record).toBeNull();
  });

  it("shows how the sentences beside it read then, when one follows", () => {
    const reads = (md: string) => change(md, clinics, null).got!.swaps.map((s) => s.reads);
    expect(reads("Most do. {{F1}} clinics took a booking. That is more than all the clinics in Leeds. Few called.")).toEqual(["Most do. That is more than all the clinics in Leeds."]);
    expect(reads("{{F1}} clinics took a booking. Of those {{F1}}, most wrote. Few called.")).toEqual(["Few called.", "Few called."]);
    expect(reads("Most do. {{F1}} clinics took a booking.\n\nFew called.")).toEqual([undefined]);
  });

  it("takes the label of a box with it, and a list item that led only to it", () => {
    const after = (md: string) => change(md, clinics, null).after;
    expect(after("Most do.\n\n> **TL;DR**\n>\n> {{F1}} clinics took a booking.\n\nNext.")).toBe("Most do.\n\nNext.");
    expect(after("Most do.\n\n> **Key facts**\n>\n> - {{F1}} clinics took a booking.\n\nNext.")).toBe("Most do.\n\nNext.");
    expect(after("Most do.\n\n> **Key facts**\n>\n> - {{F1}} clinics took a booking.\n> - Few called.\n\nNext.")).toBe("Most do.\n\n> **Key facts**\n>\n> - Few called.\n\nNext.");
    expect(after("- What we saw:\n  - {{F1}} clinics booked\n- Two")).toBe("- Two");
    // One that was empty before is a person's own.
    expect(after("> **Tip**\n\nMost do. {{F1}} clinics booked.")).toBe("> **Tip**\n\nMost do.");
  });

  it("leaves a label with the words after it, and an answer to the question above its box to a person", () => {
    const after = (md: string) => change(md, clinics, null).after;
    expect(after("## Booking online\n\n> **Tip:** {{F1}} clinics took a booking. Put the form on your home page.")).toBe("## Booking online\n\n> **Tip:** Put the form on your home page.");
    expect(after("- **Speed**: {{F1}} clinics took a booking. A form takes a minute.\n- **Cost**: It is free.")).toBe("- **Speed**: A form takes a minute.\n- **Cost**: It is free.");
    expect(after("Most do.\n\n> **Tip:** {{F1}} clinics took a booking.\n\nNext.")).toBe("Most do.\n\nNext.");
    for (const box of ["> **Answer:** {{F1}} clinics took a booking. Most of them used the form.", "> **Answer**\n>\n> {{F1}} clinics took a booking. Most of them used the form."]) {
      expect(change(`## How many book online?\n\n${box}`, clinics, null).got).toBeNull();
      expect(change(`## Booking online\n\n${box}`, clinics, null).after).toMatch(/^## Booking online\n\n> \*\*Answer:?\*\*[>\s]+Most of them used the form\.$/);
    }
  });

  it("is a person's to take out when the bold label holds it and other words follow, so it never stays behind", () => {
    for (const md of ["- **{{F1}} clinics**: they took a booking. A form takes a minute.\n- Two", "**{{F1}} clinics took a booking:** more than last year. Few called."]) {
      expect([md, change(md, clinics, null).got]).toEqual([md, null]);
    }
    // With nothing after it, the label goes too. Another number in a label is no reason to ask.
    expect(change("- **{{F1}} clinics**: they took a booking.\n- Two", clinics, null).after).toBe("- Two");
    expect(change("- **Step 2:** {{F1}} clinics did it. A form takes a minute.", clinics, null).after).toBe("- **Step 2:** A form takes a minute.");
  });

  it("leaves words that only have its dates", () => {
    const r = change("{{F1}} clinics took a booking. Few called.\n\nWe opened a second office in {{F1:period}}, and {{F2}} finished setup.", clinics, null);
    expect(r.after).toContain("We opened a second office in November 2026, and 38% finished setup");
    expect(r.record).toMatchObject({ figures: [{ id: "bfg_setup" }], lines: [{ source: "We opened a second office in November 2026, and {{F2}} finished setup{{F2:note}}." }] });
  });

  it("is a person's to take out when what is left wouldn't read", () => {
    const by = (md: string) => change(md, clinics, null).got;
    expect(by("How many book? {{F1}} clinics took a booking. Few called.")).toBeNull();
    expect(change("كم عيادة؟ {{F1}} عيادة تلقت حجزا.\n\nالتالي.", clinics, null, { language: "ar" }).got).toBeNull();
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
    // A stop in the middle that may have ended a sentence. One that never does is no reason to ask.
    expect(by("Most do. {{F1}} clinics across the U.S. Midwest took a booking. Few called.")).toBeNull();
    expect(by("Most do. {{F1}} clinics took a booking. Of those {{F1}}, most are in the U.S. Few called.")).toBeNull();
    expect(change("Most do. {{F1}} clinics, incl. NHS ones, took a booking. Few called.", clinics, null).after).toBe("Most do. Few called.");
    expect(change("Kurz. {{F1}} Praxen buchten in der 1. Woche. Wenige riefen an.", clinics, null, { language: "de" }).after).toBe("Kurz. Wenige riefen an.");
    // So does its label.
    expect(change("Most do.\n\n- **Bookings:** {{F1}} clinics took one.\n- Two", clinics, null).after).toBe("Most do.\n\n- Two");
  });

  it("finds nothing to change once the article no longer says it, and never guesses at one it has no record of", () => {
    const { stated } = renderFigures("{{F1}} clinics took a booking.", { brand: "Acme", language: "en", figures: asWriterFigures([clinics]) });
    const ask = { brand: "Acme", language: "en", stated: stated!, changes: [{ from: clinics.id, to: null }] };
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

  it("leaves only the number of the other figure in a sentence of two", () => {
    const two = renderFigures("{{F1}} clinics took a booking and {{F2}} finished setup.", own);
    expect(withoutOwnNumbers(two.body, two.stated, "en", new Set([clinics.id]))).toMatch(/^ +clinics took a booking and 38% finished setup *\.$/);
  });

  it("knows a line a person edited, and can be asked about some figures only", () => {
    expect(withoutOwnNumbers(body.replace("clinics took a booking", "clinics took at least one booking"), stated, "en").match(/1,437/g)).toHaveLength(1);
    const some = withoutOwnNumbers(body, stated, "en", new Set([setup.id]));
    expect(some.match(/1,437/g)).toHaveLength(2);
    expect(some).not.toContain("38%");
    expect(withoutOwnNumbers(body, null, "en")).toBe(body);
  });
});

describe("a figure a person moved to another month themselves", () => {
  const own = { brand: "Acme", language: "en", figures: asWriterFigures([clinics, bookings]) };
  const move = (written: string, edit: (b: string) => string, months: [BrandFigure, BrandFigure[]][] = [[clinics, [clinicsDec]]]) => {
    const { body, stated } = renderFigures(written, own);
    const now = edit(body);
    return stillStated(now, movedByHand(now, stated!, "en", new Map(months.map(([f, to]) => [f.id, asWriterFigures(to)]))), "en");
  };

  it("is that month's from then on, with the sentence they wrote", () => {
    const text = "In December, 1,502 clinics took a booking (Acme's own data, December 2026).";
    const r = move("Back in November, {{F1}} clinics took a booking. Few called.", (b) => b.replace(/^.*?\)\./, text));
    expect(r).toEqual({ figures: [{ id: "bfg_clinics_dec", said: "1,502", dates: "December 2026", ref: "F1" }], lines: [{ text, source: "In December, {{F1}} clinics took a booking (Acme's own data, December 2026)." }] });
  });

  it("is too when they rounded the number, beside the new month's dates", () => {
    const text = "In December 2026, over 1,500 clinics took a booking (Acme's own data).";
    const r = move("Back in November, {{F1}} clinics took a booking. Few called.", (b) => b.replace(/^.*?\)\./, text));
    expect(r).toEqual({ figures: [{ id: "bfg_clinics_dec", said: "1,502", dates: "December 2026", ref: "F1" }], lines: [{ text, source: "In December 2026, over {{F1}} clinics took a booking (Acme's own data)." }] });
    // The month after is theirs to say again: "over 1,612" would be wrong.
    const jan = approvedFigure({ id: "bfg_clinics_jan", value: 1612, period: { from: "2027-01-01", to: "2027-01-31" } });
    expect(figureSwaps(`${text} Few called.`, { brand: "Acme", language: "en", stated: r!, records: new Map(asWriterFigures([clinicsDec]).map((f) => [f.id, f])), changes: [{ from: "bfg_clinics_dec", to: asWriterFigures([jan])[0]! }] })).toBeNull();
  });

  it("takes no slip of the keys for a rounded number", () => {
    const from = (typed: string, now = clinicsDec) => move("In {{F1:period}}, {{F1}} clinics took a booking. Few called.", (b) => b.replace("1,437", typed).replace("November", "December"), [[clinics, [now]]])!.figures[0]!.id;
    for (const typed of ["1,502", "1502", "1 502", "1.502", "about 1,500", "1.5k"]) expect([typed, from(typed)]).toEqual([typed, "bfg_clinics_dec"]);
    for (const typed of ["1,520", "1,602", "1,402", "1,600", "2,000"]) expect([typed, from(typed)]).toEqual([typed, "bfg_clinics_nov"]);
    // To its first, second or third digit, and to half of the second.
    for (const [value, typed] of [[1960, "nearly 2,000"], [12347, "over 12,300"], [12347, "about 12,000"], [151870, "nearly 152,000"], [1562, "over 1,560"], [1562, "over 1,550"], [128, "over 125"]] as const) {
      expect([typed, from(typed, approvedFigure({ id: "bfg_clinics_dec", value, period: DEC }))]).toEqual([typed, "bfg_clinics_dec"]);
    }
    // Rounded up past the nearest says more than was counted.
    for (const [value, typed] of [[12347, "12,740"], [1502, "1,550"], [1502, "1,510"], [1003, "1,050"], [10040, "10,500"], [1204, "1,250"], [101, "105"]] as const) {
      expect([typed, from(typed, approvedFigure({ id: "bfg_clinics_dec", value, period: DEC }))]).toEqual([typed, "bfg_clinics_nov"]);
    }
  });

  it("is known by its number beside its dates or its note, in whatever words", () => {
    const of = (text: string, now = clinicsDec) => move("In {{F1:period}}, {{F1}} clinics took a booking. Few called.", (b) => b.replace(/^.*?\)\./, text), [[clinics, [now]]])?.figures.map((f) => f.id);
    expect(of("In December 2026, 1,502 practices had an appointment made online.")).toEqual(["bfg_clinics_dec"]);
    expect(of("Our app saw 1,502 of them move online (Acme's own data).")).toEqual(["bfg_clinics_dec"]);
    // A source may give the same number for the same month, and 31 may be days.
    expect(of("In December 2026, 1,502 trains ran late, says [the rail office](https://rail.example/late).")).toBeUndefined();
    expect(of("In December 2026 we were open 31 days.", smallDec)).toBeUndefined();
  });

  it("keeps two lines that say it nearly alike apart", () => {
    const md = "> **Key facts**\n> - {{F1}} clinics took a booking online in {{F1:period}}\n> - A form takes a minute\n\nMost book late. In {{F1:period}}, {{F1}} clinics took a booking online. Few called.";
    const all = (b: string) => b.replaceAll("1,437", "1,502").replaceAll("November", "December");
    expect(move(md, all)!.lines).toEqual([
      { text: "1,502 clinics took a booking online in December 2026 (Acme's own data)", source: "{{F1}} clinics took a booking online in {{F1:period}}{{F1:note}}" },
      { text: "In December 2026, 1,502 clinics took a booking online.", source: "In {{F1:period}}, {{F1}} clinics took a booking online." },
    ]);
    // With one of them put wrong, it isn't done.
    expect(move(md, (b) => all(b).replace("In December 2026, 1,502", "In December 2026, 1,437"))!.figures[0]!.id).toBe("bfg_clinics_nov");
  });

  it("can be changed by code again when they wrote what code would have", () => {
    const r = move("{{F1}} clinics took a booking. Few called.", (b) => b.replace("1,437", "1,502").replace("November", "December"));
    expect(r!.lines).toEqual([{ text: "1,502 clinics took a booking (Acme's own data, December 2026).", source: "{{F1}} clinics took a booking{{F1:note}}." }]);
  });

  it("moves two of one sentence at once", () => {
    const r = move("{{F1}} clinics made {{F2}} bookings.", () => "1,502 clinics made 4,405 bookings (Acme's own data, December 2026).", [[clinics, [clinicsDec]], [bookings, [bookingsDec]]]);
    expect(r).toMatchObject({ figures: [{ id: "bfg_clinics_dec" }, { id: "bfg_bookings_dec" }], lines: [{ source: "{{F1}} clinics made {{F2}} bookings{{F1,F2:note}}." }] });
  });

  it("isn't done while the old number, or its old month, is still there", () => {
    const from = (edit: (b: string) => string) => move("{{F1}} clinics took a booking.\n\nOf those {{F1}} clinics, most wrote to us.", edit)!.figures[0]!.id;
    expect(from((b) => b.replaceAll("1,437", "1,502").replace("November", "December"))).toBe("bfg_clinics_dec");
    expect(from((b) => b.replace("1,437", "1,502").replace("November", "December"))).toBe("bfg_clinics_nov");
    expect(from((b) => b.replaceAll("1,437", "1,502"))).toBe("bfg_clinics_nov");
  });

  it("is known when the number is the same and only the month moved", () => {
    const same = approvedFigure({ id: "bfg_clinics_dec", period: DEC });
    const words = (b: string) => b.replace("took a booking", "took a new booking");
    expect(move("{{F1}} clinics took a booking.", (b) => words(b).replace("November", "December"), [[clinics, [same]]])!.figures[0]!.id).toBe("bfg_clinics_dec");
    expect(move("{{F1}} clinics took a booking.", words, [[clinics, [same]]])!.figures[0]!.id).toBe("bfg_clinics_nov");
  });
});

describe("the numbers a version in another language keeps", () => {
  it("are the ones its words still give", () => {
    const { body, stated } = renderFigures("{{F1}} clinics took a booking. {{F2}} finished setup.", { brand: "Acme", language: "en", figures: asWriterFigures([clinics, setup]) });
    expect(ownNumbersIn({ body, blog: { ownFigures: stated! } })).toEqual(["1,437", "38%"]);
    expect(ownNumbersIn({ body: "Nothing.", blog: { ownFigures: stated! } })).toEqual([]);
    expect(ownNumbersIn({ body, blog: null })).toEqual([]);
  });
});

describe("a figure under 100 at the end of a sentence, in a language that writes ordinals with a stop", () => {
  it("is still the line as written, never a number said elsewhere", () => {
    const { body, stated } = change("Kurz. {{F1}} Praxen hatten eine Buchung. Im Herbst waren es {{F1}}. Patienten riefen seltener an.", small, smallDec, { language: "de" });
    expect(body).toContain("Im Herbst waren es 24. Patienten");
    expect(saidElsewhere(body, stated, "24", "de")).toEqual([]);
  });
});

describe("a brand whose name holds a stop", () => {
  it("still has each line read whole", () => {
    const figures = asWriterFigures([clinics]);
    const { body, stated } = renderFigures("Most do. {{F1}} clinics took a booking. Few called.", { brand: "Acme!", language: "en", figures });
    expect(saidElsewhere(body, stated!, "1,437", "en")).toEqual([]);
    expect(stillStated(body.replace(/ 1,437.*\)\./, ""), stated, "en")).toBeNull();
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
