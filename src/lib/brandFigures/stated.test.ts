import { describe, expect, it } from "vitest";
import type { BrandFigure } from "@/lib/types/brandFigure";
import { asWriterFigures } from "./forWriting";
import { renderFigures, type WriterFigure } from "./render";
import { figureSwaps, statedAs, stillStated, withStated } from "./stated";
import { approvedFigure } from "./testing/product";

const DEC = { from: "2026-12-01", to: "2026-12-31" };
const clinics = approvedFigure();
const clinicsDec = approvedFigure({ id: "bfg_clinics_dec", value: 1502, period: DEC });
const setup = approvedFigure({ id: "bfg_setup", kind: "first_week", event: null, step: "add_clinic", thing: null, words: "of new clinics finished setup in their first week", value: 38, unit: "percent", part: 24, base: 64, period: { from: "2026-10-01", to: "2026-11-30" } });
const setupDec = approvedFigure({ ...setup, id: "bfg_setup_dec", value: 45, part: 36, base: 80, period: { from: "2026-11-01", to: "2026-12-31" } });
const bookings = approvedFigure({ id: "bfg_bookings", kind: "often", thing: null, words: "bookings were made", value: 4310 });

/** An article as the writer's references make it, and one change to it. */
function change(written: string, from: BrandFigure, to: BrandFigure | null, o: { language?: string; brand?: string; figures?: BrandFigure[] } = {}) {
  const [brand, language] = [o.brand ?? "Acme", o.language ?? "en"];
  const figures = asWriterFigures(o.figures ?? [clinics, setup, bookings]);
  const { body, used } = renderFigures(written, { brand, language, figures });
  const stated = statedAs(used, language);
  const got = figureSwaps(body, {
    brand,
    language,
    stated,
    records: new Map(figures.map((f) => [f.id, f] as const)),
    from: stated.find((s) => s.id === from.id)!,
    to: to ? (asWriterFigures([to])[0] as WriterFigure) : null,
  });
  return { body, got, news: got?.swaps.map((s) => s.new), olds: got?.swaps.map((s) => s.old) };
}

describe("what an article's record keeps", () => {
  it("each figure once with its number as written, for as long as the article says it", () => {
    const { used } = renderFigures("{{F1}} clinics and {{F2}} did. {{F1}} again.", { brand: "Acme", language: "de", figures: asWriterFigures([clinics, setup]) });
    const stated = statedAs(used, "de");
    expect(stated).toEqual([{ id: "bfg_clinics_nov", said: "1.437" }, { id: "bfg_setup", said: "38\u00a0%" }]);
    expect(stillStated("Es waren 1.437 Praxen.", stated)).toEqual([stated[0]]);
    expect(stillStated("Es waren 21.437 oder 1.437.000 Praxen, 38.", stated)).toEqual([]);
    expect(stillStated("1.437 Praxen", [stated[0]!, stated[0]!])).toEqual([stated[0]]);
    expect(stillStated("Nothing", undefined)).toEqual([]);
  });

  it("never takes a share for a count, or part of a longer number for the number", () => {
    expect(stillStated("38% of them", [{ id: "a", said: "38" }])).toEqual([]);
    expect(stillStated("It took 3.38 days", [{ id: "a", said: "38" }])).toEqual([]);
    expect(stillStated("There were 38, then none", [{ id: "a", said: "38" }])).toHaveLength(1);
  });

  it("no field at all once it states none", () => {
    expect(withStated({ slug: "a", ownFigures: [{ id: "a", said: "1" }] }, [])).toEqual({ slug: "a" });
    const none: { slug: string; ownFigures?: { id: string; said: string }[] } = { slug: "a" };
    expect("ownFigures" in withStated(none, [])).toBe(false);
  });
});

describe("a newer month", () => {
  it("changes the number, its dates and its note everywhere the article says it", () => {
    const r = change("In {{F1:period}}, {{F1}} clinics took a booking. Few called.\n\n- Of those {{F1}} clinics, most used the web form.", clinics, clinicsDec);
    expect(r.got).toMatchObject({ from: "bfg_clinics_nov", to: { id: "bfg_clinics_dec", said: "1,502" } });
    expect(r.got!.swaps).toEqual([
      { old: "In November 2026, 1,437 clinics took a booking (Acme's own data).", new: "In December 2026, 1,502 clinics took a booking (Acme's own data)." },
      { old: "Of those 1,437 clinics, most used the web form.", new: "Of those 1,502 clinics, most used the web form." },
    ]);
  });

  it("gives a share its new base and dates", () => {
    expect(change("{{F2}} of new clinics finished setup in their first week.", setup, setupDec).news).toEqual([
      "45% of new clinics finished setup in their first week (Acme's own data, 80 sign ups in November and December 2026).",
    ]);
  });

  it("leaves the other figure of the sentence as it was", () => {
    expect(change("{{F1}} clinics took a booking and {{F2}} finished setup.", clinics, clinicsDec).news).toEqual([
      "1,502 clinics took a booking and 38% finished setup (Acme's own data, December 2026, 64 sign ups in October and November 2026).",
    ]);
  });

  it("changes a table's row, whichever cells say it", () => {
    const r = change("| What | November |\n| --- | --- |\n| Clinics with a booking | {{F1}} |\n| Total clinics: {{F1}} | {{F1}} |", clinics, clinicsDec, { figures: [clinics] });
    expect(r.olds).toEqual(["| Clinics with a booking | 1,437 (Acme's own data, November 2026) |", "| Total clinics: 1,437 | 1,437 |"]);
    expect(r.news).toEqual(["| Clinics with a booking | 1,502 (Acme's own data, December 2026) |", "| Total clinics: 1,502 | 1,502 |"]);
  });

  it("works in any language, with words of ours or without", () => {
    expect(change("Im {{F1:period}} hatten {{F1}} Praxen eine Buchung (clinics).", clinics, clinicsDec, { language: "de" }).news![0]).toMatch(/^Im Dezember 2026 hatten 1\.502 Praxen/);
    const pl = change("{{F1}} clinics took a booking.", clinics, clinicsDec, { language: "pl" });
    expect(pl.body).toContain("(Acme, listopad 2026)");
    expect(pl.news![0]).toMatch(/\(Acme, grudzień 2026\)\.$/);
  });

  it("counts a figure approved again for its own month", () => {
    const again = approvedFigure({ value: 1444 });
    const figures = asWriterFigures([again]);
    const got = figureSwaps("1,437 clinics took a booking (Acme's own data, November 2026).", {
      brand: "Acme", language: "en", stated: [{ id: again.id, said: "1,437" }], records: new Map([[again.id, figures[0]!]]), from: { id: again.id, said: "1,437" }, to: figures[0]!,
    });
    expect(got!.swaps).toEqual([{ old: "1,437 clinics took a booking (Acme's own data, November 2026).", new: "1,444 clinics took a booking (Acme's own data, November 2026)." }]);
  });

  it("leaves a sentence about something else with the same number alone", () => {
    const r = change("{{F1}} clinics took a booking. The library has 1,437 books.", clinics, clinicsDec);
    expect(r.olds).toEqual(["1,437 clinics took a booking (Acme's own data, November 2026)."]);
  });

  it("is a person's to make when the sentence says its month another way, or for two figures", () => {
    expect(change("Back in November, {{F1}} clinics took a booking.", clinics, clinicsDec).got).toBeNull();
    expect(change("In {{F1:period}}, {{F1}} clinics made {{F3}} bookings.", clinics, clinicsDec).got).toBeNull();
    // The dates only in the note: each figure keeps its own.
    expect(change("{{F1}} clinics made {{F3}} bookings.", clinics, clinicsDec).news).toEqual(["1,502 clinics made 4,310 bookings (Acme's own data, December 2026, November 2026)."]);
    // The same sentence twice can't be told apart.
    expect(change("{{F2}} did.\n\nOf those {{F1}} clinics, few called.\n\nOf those {{F1}} clinics, few called.", clinics, clinicsDec).got).not.toBeNull();
    expect(change("{{F1}} clinics did.\n\nOf those {{F1}} clinics, few called.\n\nOf those {{F1}} clinics, few called.", clinics, clinicsDec).got).toBeNull();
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
  });

  it("is a person's to take out of a heading, or from beside another figure", () => {
    expect(change("## Why {{F1}} clinics book online\n\nThey like it a lot more.", clinics, null).got).toBeNull();
    expect(change("{{F1}} clinics took a booking and {{F2}} finished setup.", clinics, null).got).toBeNull();
  });

  it("finds nothing to change once the article no longer says it", () => {
    const figures = asWriterFigures([clinics]);
    expect(figureSwaps("Nothing here.", { brand: "Acme", language: "en", stated: [], records: new Map([[clinics.id, figures[0]!]]), from: { id: clinics.id, said: "1,437" }, to: null })!.swaps).toEqual([]);
    expect(figureSwaps("Nothing here.", { brand: "Acme", language: "en", stated: [], records: new Map(), from: { id: "gone", said: "1,437" }, to: null })).toBeNull();
  });
});
