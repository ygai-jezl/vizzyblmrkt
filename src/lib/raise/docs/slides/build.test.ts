import { describe, expect, it } from "vitest";
import { boldThemeFor, deckThemeFor, type ThemeInput } from "../theme";
import { ACME, block, NOW, slide } from "../testing/fixtures";
import type { MetricBlock, Slide } from "../types";
import { dashesIn, aiTellsIn } from "@/lib/content/writingRules";
import { SLIDES_WORDS } from "../words";
import { buildDeck, linesFor, rgbOf, speakerNotes, type BuildInput, type SlidesRequest } from "./build";

// A deck version as Google Slides requests, per layout: what text goes where, in which font and
// colour, the Compare table, Needs in the notes, numbers with no figure left out, and object ids
// Slides accepts. Pure: nothing reaches Google. Every brand and person is made up.

const input: ThemeInput = { tenantId: ACME.tenantId, brandName: "Acme", brandKit: { primaryColor: "#2F5BEA" } as never };
const clean = deckThemeFor(input);
const PAGE = { width: 720, height: 405 };
const K = 720 / 1280;

function build(slides: Slide[], over: Partial<BuildInput> = {}) {
  return buildDeck({
    deckTitle: "Acme pre-seed",
    audience: "investor",
    stage: "pre_seed",
    version: { n: 5, at: NOW.toISOString(), slides },
    theme: clean,
    fonts: { heading: "Plus Jakarta Sans", body: "Inter" },
    logoUrl: null,
    chartUrl: () => "https://app.yougrow.test/api/raise/slides-chart/made-up-token",
    page: PAGE,
    monthRows: false,
    now: NOW,
    ...over,
  });
}

type Req = Record<string, Record<string, unknown>>;
const of = (reqs: SlidesRequest[], kind: string) => (reqs as Req[]).filter((r) => r[kind]).map((r) => r[kind]!);
/** Every text inserted, in order. */
const texts = (reqs: SlidesRequest[]) => of(reqs, "insertText").map((r) => r.text as string);
/** The shape a text was inserted into, and its style. */
function textBox(reqs: SlidesRequest[], text: string) {
  const ins = of(reqs, "insertText").find((r) => r.text === text);
  if (!ins) throw new Error(`no text ${text}`);
  const id = ins.objectId as string;
  const shape = of(reqs, "createShape").find((r) => r.objectId === id) as { elementProperties: { size: { width: { magnitude: number }; height: { magnitude: number } }; transform: { translateX: number; translateY: number } } } | undefined;
  const style = of(reqs, "updateTextStyle").find((r) => r.objectId === id) as { style: { weightedFontFamily: { fontFamily: string; weight: number }; fontSize: { magnitude: number }; foregroundColor: { opaqueColor: { rgbColor: unknown } } } };
  return { id, shape, style: style.style };
}

const chartBlock = (over: Partial<MetricBlock> = {}) =>
  block({ id: "mb_chart001", grain: "month", months: 6, name: "Revenue by month", unit: "money", currency: "GBP", value: 3000, display: "£3,000", periodWords: "6 months to Oct 2026", series: Array.from({ length: 6 }, (_, i) => ({ label: `M${i + 1}`, value: 1000 + i * 400 })), ...over });

describe("building a Google Slides copy", () => {
  it("makes one blank slide per slide in the frame's colours, with ids Slides accepts and none twice", () => {
    const slides = [slide({ layout: "cover", section: "cover", headline: "Acme" }), slide({ layout: "statement" }), slide({ layout: "statement", headline: "Last" })];
    const out = build(slides);
    const made = of(out.requests, "createSlide");
    expect(made.map((m) => m.objectId)).toEqual(["ygs01", "ygs02", "ygs03"]);
    expect(made.every((m) => (m.slideLayoutReference as { predefinedLayout: string }).predefinedLayout === "BLANK")).toBe(true);
    const ids = [...out.requests, ...out.charts, ...out.logos, ...out.logoFallback].flatMap((r) => Object.values(r as Req)).map((r) => r.objectId as string);
    const created = (["createSlide", "createShape", "createTable", "createImage"] as const).flatMap((k) => of([...out.requests, ...out.charts, ...out.logos, ...out.logoFallback], k).map((r) => r.objectId as string));
    expect(new Set(created).size).toBe(created.length);
    for (const id of ids) expect(id, id).toMatch(/^[A-Za-z0-9_][A-Za-z0-9_:-]{4,49}$/);
    const bg = of(out.requests, "updatePageProperties")[0] as { pageProperties: { pageBackgroundFill: { solidFill: { color: { rgbColor: unknown } } } } };
    expect(bg.pageProperties.pageBackgroundFill.solidFill.color.rgbColor).toEqual(rgbOf(clean.ground));
  });

  it("draws the cover's name in the heading font at 76 pixels, scaled to the page, centred on the frame's height", () => {
    const out = build([slide({ layout: "cover", section: "cover", headline: "Acme", points: ["Stock counts in minutes, not a day"] }), slide()]);
    const name = textBox(out.requests, "Acme");
    expect(name.style.weightedFontFamily).toEqual({ fontFamily: "Plus Jakarta Sans", weight: clean.headingWeight });
    expect(name.style.fontSize.magnitude).toBeCloseTo(76 * K, 1);
    expect(name.style.foregroundColor.opaqueColor.rgbColor).toEqual(rgbOf(clean.ink));
    const line = textBox(out.requests, "Stock counts in minutes, not a day");
    expect(line.style.weightedFontFamily.fontFamily).toBe("Inter");
    expect(line.style.foregroundColor.opaqueColor.rgbColor).toEqual(rgbOf(clean.muted));
    // The line sits under the name, inside the page.
    expect(line.shape!.elementProperties.transform.translateY).toBeGreaterThan(name.shape!.elementProperties.transform.translateY);
    expect(line.shape!.elementProperties.transform.translateY + line.shape!.elementProperties.size.height.magnitude).toBeLessThan(PAGE.height);
    // No corner on the cover, and no brand line over a name that is the brand's; the corner of the next slide names it.
    const named = (of(out.requests, "insertText") as Array<{ objectId: string; text: string }>).filter((t) => t.text === "Acme").map((t) => t.objectId.slice(0, 5));
    expect(named).toEqual(["ygs01", "ygs02"]);
  });

  it("puts the brand's name in the corner when there's no logo, and the logo as a picture with the name to fall back on", () => {
    const plain = build([slide({ layout: "statement", headline: "One" })]);
    expect(texts(plain.requests)).toContain("Acme");
    expect(plain.logos).toEqual([]);
    const withLogo = build([slide({ layout: "statement", headline: "One" })], { logoUrl: "https://app.yougrow.test/api/brand-logo/ten_acme/made-up.png" });
    expect(texts(withLogo.requests)).not.toContain("Acme");
    expect(of(withLogo.logos, "createImage")[0]!.url).toBe("https://app.yougrow.test/api/brand-logo/ten_acme/made-up.png");
    expect(texts(withLogo.logoFallback)).toEqual(["Acme"]);
  });

  it("lays three points side by side, each under its rule with its number, in capitals on Bold", () => {
    const s = slide({ layout: "three_points", section: "solution", headline: "How Acme works", points: ["Scan a shelf", "See what's low", "Order in one tap"] });
    const out = build([s]);
    expect(texts(out.requests)).toEqual(expect.arrayContaining(["How Acme works", "01", "02", "03", "Scan a shelf", "See what's low", "Order in one tap"]));
    const xs = ["Scan a shelf", "See what's low", "Order in one tap"].map((t) => textBox(out.requests, t).shape!.elementProperties.transform.translateX);
    expect(xs[0]!).toBeLessThan(xs[1]!);
    expect(xs[1]!).toBeLessThan(xs[2]!);
    const rules = of(out.requests, "createShape").filter((r) => r.shapeType === "RECTANGLE");
    expect(rules.length).toBeGreaterThanOrEqual(3);
    const bold = build([s], { theme: boldThemeFor(input) });
    expect(texts(bold.requests)).toContain("HOW ACME WORKS");
    expect(texts(bold.requests)).toContain("Scan a shelf");
  });

  it("shows big numbers with their name and source, and leaves out a number with no figure", () => {
    const s = slide({
      layout: "big_number",
      section: "traction",
      headline: "People want it",
      blocks: [block({ id: "mb_aaaaaaaa" }), block({ id: "mb_bbbbbbbb", name: "Paying shops", value: null, display: "" })],
      needs: [{ id: "nd_aaaaaaaa", text: "How many shops pay today" }],
    });
    const out = build([s]);
    const all = texts(out.requests);
    expect(all).toEqual(expect.arrayContaining(["4,310", "Sign-ups to your launches, 12 weeks to 26 Nov", "Seen by YouGrow, 26 Nov"]));
    expect(all.join(" ")).not.toContain("Paying shops");
    const figure = textBox(out.requests, "4,310");
    expect(figure.style.foregroundColor.opaqueColor.rgbColor).toEqual(rgbOf(clean.accentText));
    expect(figure.style.fontSize.magnitude).toBeCloseTo(96 * K, 1);
    // The Need goes in the notes, never on the slide.
    expect(all.join(" ")).not.toContain("How many shops pay today");
    expect(out.slides[0]!.notes).toBe(`${SLIDES_WORDS.stillToAdd}\n• How many shops pay today`);
    expect(out.slidesWithNeeds).toBe(1);
  });

  it("puts a chart's picture from its sealed link, and its source line as real text under it", () => {
    const seen: Array<{ width: number; height: number }> = [];
    const s = slide({ layout: "chart", section: "traction", headline: "Revenue grew every month", blocks: [chartBlock()] });
    const out = build([s], { chartUrl: (_s, b, size) => (seen.push(size), `https://app.yougrow.test/api/raise/slides-chart/${b.id}`) });
    expect(seen).toEqual([{ width: 1100, height: 328 }]);
    const img = of(out.charts, "createImage")[0] as { url: string; elementProperties: { size: { width: { magnitude: number } } } };
    expect(img.url).toBe("https://app.yougrow.test/api/raise/slides-chart/mb_chart001");
    expect(img.elementProperties.size.width.magnitude).toBeCloseTo(1100 * K, 1);
    expect(texts(out.requests)).toContain("Revenue by month, 6 months to Oct 2026. Seen by YouGrow.");
    // With pictures left out, the source line still says what the chart showed.
    const none = build([s], { chartUrl: null });
    expect(none.charts).toEqual([]);
    expect(texts(none.requests)).toContain("Revenue by month, 6 months to Oct 2026. Seen by YouGrow.");
  });

  it("draws Compare as a table: titles, cells, the strong column's colours and fine lines between rows", () => {
    const s = slide({
      layout: "compare",
      section: "competition",
      headline: "Why shops switch",
      compare: { leftTitle: "Today", rightTitle: "With Acme", rows: [{ left: "A day a week", right: "Ten minutes" }, { left: "Paper lists", right: "One app" }] },
    });
    const out = build([s]);
    const table = of(out.requests, "createTable")[0]!;
    expect(table).toMatchObject({ rows: 3, columns: 2 });
    const cells = (of(out.requests, "insertText") as Array<{ objectId: string; cellLocation?: { rowIndex: number; columnIndex: number }; text: string }>).filter((r) => r.cellLocation);
    expect(cells.map((c) => [c.cellLocation!.rowIndex, c.cellLocation!.columnIndex, c.text])).toEqual([
      [0, 0, "Today"],
      [1, 0, "A day a week"],
      [2, 0, "Paper lists"],
      [0, 1, "With Acme"],
      [1, 1, "Ten minutes"],
      [2, 1, "One app"],
    ]);
    const fills = of(out.requests, "updateTableCellProperties") as Array<{ tableCellProperties: { tableCellBackgroundFill: { solidFill: { color: { rgbColor: unknown } } } } }>;
    expect(fills.map((f) => f.tableCellProperties.tableCellBackgroundFill.solidFill.color.rgbColor)).toEqual([rgbOf(clean.ground), rgbOf(clean.surface)]);
    const borders = of(out.requests, "updateTableBorderProperties").map((b) => b.borderPosition);
    expect(borders).toEqual(["ALL", "INNER_HORIZONTAL"]);
    const widths = of(out.requests, "updateTableColumnProperties") as Array<{ tableColumnProperties: { columnWidth: { magnitude: number } } }>;
    for (const w of widths) expect(w.tableColumnProperties.columnWidth.magnitude).toBeGreaterThanOrEqual(32);
  });

  it("draws the team as circles with initials, then each person's name, role and line", () => {
    const s = slide({ layout: "team", section: "team", headline: "Who runs Acme", people: [{ name: "Alex Rivera", role: "Founder", line: "Ran stock for 40 shops" }, { name: "Sam", role: "Engineer", line: "" }] });
    const out = build([s]);
    const all = texts(out.requests);
    expect(all).toEqual(expect.arrayContaining(["AR", "S", "Alex Rivera", "Founder", "Ran stock for 40 shops", "Sam", "Engineer"]));
    expect(of(out.requests, "createShape").filter((r) => r.shapeType === "ELLIPSE")).toHaveLength(2);
    // An empty line makes no text box: Slides refuses to insert nothing.
    expect(all).not.toContain("");
  });

  it("lists the ask's points with real bullets, and heads a lender pack's as the PDF does", () => {
    const amount = block({ id: "mb_amount01", meaning: "typed", name: "The ask", value: 500000, unit: "money", currency: "GBP", display: "£500,000", source: { kind: "typed" } } as never);
    const s = slide({ layout: "ask", section: "ask", headline: "We're raising £500,000", blocks: [amount], points: ["Two engineers", "A sales lead", "Stock for 200 shops", "18 months to break even"] });
    const out = build([s]);
    const list = textBox(out.requests, "Two engineers\nA sales lead\nStock for 200 shops");
    expect(of(out.requests, "createParagraphBullets").map((b) => b.objectId)).toContain(list.id);
    expect(texts(out.requests)).toContain("18 months to break even");
    expect(texts(out.requests)).toContain("£500,000");
    const lender = build([s], { audience: "lender" });
    expect(texts(lender.requests)).toEqual(expect.arrayContaining(["What the money is for", "How it repays"]));
  });

  it("puts the version and its date on the last slide only", () => {
    const out = build([slide(), slide()]);
    const footers = texts(out.requests).filter((t) => t.startsWith("Version 5"));
    expect(footers).toEqual(["Version 5, 26 Nov"]);
    expect(textBox(out.requests, "Version 5, 26 Nov").id.startsWith("ygs02")).toBe(true);
  });

  it("draws a filled layout in its fill's colours on Bold", () => {
    const bold = boldThemeFor(input);
    const out = build([slide({ layout: "cover", section: "cover", headline: "Acme" }), slide({ layout: "three_points", headline: "Plain", points: ["One"] })], { theme: bold });
    const bgs = (of(out.requests, "updatePageProperties") as Array<{ pageProperties: { pageBackgroundFill: { solidFill: { color: { rgbColor: unknown } } } } }>).map((b) => b.pageProperties.pageBackgroundFill.solidFill.color.rgbColor);
    if (bold.filled && bold.fill.includes("cover")) expect(bgs[0]).toEqual(rgbOf(bold.filled.ground));
    expect(bgs[1]).toEqual(rgbOf(bold.ground));
  });

  it("keeps every box on the page for a full deck of long text", () => {
    const long = "Shop owners lose a whole working day every single week counting stock by hand on paper lists";
    const slides = (["statement", "three_points", "big_number", "chart", "compare", "team", "ask"] as const).map((layout) =>
      slide({
        layout,
        headline: long,
        points: [long.slice(0, 80), long.slice(0, 80), long.slice(0, 80), long.slice(0, 60)],
        blocks: layout === "chart" ? [chartBlock(), block({ id: "mb_bbbbbbbb" })] : [block()],
        compare: { leftTitle: "Today", rightTitle: "With Acme", rows: Array.from({ length: 4 }, () => ({ left: long.slice(0, 80), right: long.slice(0, 80) })) },
        people: Array.from({ length: 4 }, (_, i) => ({ name: `Person ${i + 1}`, role: "Founder", line: long.slice(0, 100) })),
      }),
    );
    const out = build(slides);
    for (const r of of([...out.requests, ...out.charts], "createShape").concat(of(out.charts, "createImage"))) {
      const p = r.elementProperties as { size: { width: { magnitude: number }; height: { magnitude: number } }; transform: { translateX: number; translateY: number } };
      expect(p.transform.translateX, String(r.objectId)).toBeGreaterThanOrEqual(-1);
      expect(p.transform.translateX + p.size.width.magnitude, String(r.objectId)).toBeLessThanOrEqual(PAGE.width + 1);
    }
  });

  it("works out lines by word, and the notes with the slide's own first", () => {
    expect(linesFor("one two three", 20, 1000, 0.55)).toBe(1);
    expect(linesFor("a ".repeat(200), 20, 200, 0.55)).toBeGreaterThan(5);
    expect(linesFor("one\ntwo", 20, 1000, 0.55)).toBe(2);
    expect(speakerNotes(slide({ notes: "Say the count first.", needs: [{ id: "nd_aaaaaaaa", text: "A quote from a shop" }] }))).toBe(`Say the count first.\n\n${SLIDES_WORDS.stillToAdd}\n• A quote from a shop`);
    expect(speakerNotes(slide({ notes: "Just this." }))).toBe("Just this.");
  });

  describe("a deck in another language (RAISE_DECK_LANGUAGES_ENABLED)", () => {
    const paraOf = (reqs: SlidesRequest[], id: string) => of(reqs, "updateParagraphStyle").filter((r) => r.objectId === id) as Array<{ style: { direction?: string }; fields: string }>;

    it("runs an Arabic deck's own text right to left, and never an English one's", () => {
      const s = slide({ layout: "statement", headline: "أصحاب المتاجر يخسرون يوما كل أسبوع", points: ["ما زال أغلبهم يعدون على الورق"] });
      const ar = build([s], { language: "ar" });
      for (const text of ["أصحاب المتاجر يخسرون يوما كل أسبوع", "ما زال أغلبهم يعدون على الورق"]) {
        const para = paraOf(ar.requests, textBox(ar.requests, text).id);
        expect(para.length, text).toBeGreaterThan(0);
        expect(para.every((p) => p.style.direction === "RIGHT_TO_LEFT" && p.fields.includes("direction")), text).toBe(true);
      }
      const en = build([slide({ layout: "statement" })]);
      expect(of(en.requests, "updateParagraphStyle").some((r) => (r.style as { direction?: string }).direction)).toBe(false);
      expect(of(build([s], { language: "fr" }).requests, "updateParagraphStyle").some((r) => (r.style as { direction?: string }).direction)).toBe(false);
    });

    it("gives Japanese and Chinese characters a whole em each, so their boxes are tall enough", () => {
      expect(linesFor("あ".repeat(40), 20, 200, 0.55)).toBe(5);
      expect(linesFor("a".repeat(40), 20, 200, 0.55)).toBe(3);
      expect(linesFor("店舗の在庫を数える", 20, 1000, 0.55)).toBe(1);
    });

    it("measures Cyrillic capitals as wide as Latin ones, so a capital headline's box is tall enough", () => {
      const bold = boldThemeFor(input);
      const long = Array.from({ length: 4 }, () => "владельцы магазинов теряют целый рабочий день каждую неделю").join(" ");
      const ru = build([slide({ layout: "three_points", headline: long, points: ["Один"] })], { theme: bold, language: "ru" });
      const upper = long.toLocaleUpperCase("ru");
      expect(texts(ru.requests)).toContain(upper);
      // The same words in Latin letters, letter for letter.
      const same = long.split(" ").map((w) => "x".repeat(w.length)).join(" ");
      const latin = build([slide({ layout: "three_points", headline: same, points: ["One"] })], { theme: bold });
      const h = (out: typeof ru, text: string) => textBox(out.requests, text).shape!.elementProperties.size.height.magnitude;
      expect(h(ru, upper)).toBe(h(latin, same.toUpperCase()));
    });

    it("writes capitals by the deck's language on Bold, and the footer with no English words", () => {
      const bold = boldThemeFor(input);
      const tr = build([slide({ layout: "three_points", headline: "istanbul dükkanları", points: ["Bir"] })], { theme: bold, language: "tr" });
      expect(texts(tr.requests)).toContain("İSTANBUL DÜKKANLARI");
      const fr = build([slide(), slide()], { language: "fr" });
      expect(texts(fr.requests)).toContain("v5, 26 nov.");
      expect(texts(fr.requests).some((t) => t.startsWith("Version"))).toBe(false);
    });
  });

  it("keeps its words in house style", () => {
    const words = [
      SLIDES_WORDS.button,
      SLIDES_WORDS.eachSave("Acme pre-seed", 5),
      SLIDES_WORDS.goesIn("alex@example.com"),
      SLIDES_WORDS.accountsChanged,
      SLIDES_WORDS.needs(1),
      SLIDES_WORDS.needs(2),
      SLIDES_WORDS.saving,
      SLIDES_WORDS.saved(5),
      SLIDES_WORDS.saveFirst,
      SLIDES_WORDS.connectFirst,
      SLIDES_WORDS.notSigner,
      SLIDES_WORDS.noPictures,
      SLIDES_WORDS.chartsSome(1),
      SLIDES_WORDS.chartsSome(2),
      SLIDES_WORDS.logoNamed,
      SLIDES_WORDS.logoMissing,
      SLIDES_WORDS.driveFull,
      SLIDES_WORDS.refused,
      SLIDES_WORDS.webpLogo,
      SLIDES_WORDS.logoOff,
      SLIDES_WORDS.fontSwap("Gilroy", "Plus Jakarta Sans"),
      SLIDES_WORDS.notFilled,
      SLIDES_WORDS.notListed,
      SLIDES_WORDS.signInRefused,
      SLIDES_WORDS.apiOff,
      SLIDES_WORDS.busy,
      SLIDES_WORDS.failed,
      SLIDES_WORDS.maybeMade("Acme pre-seed, version 5"),
      SLIDES_WORDS.rateLimited,
      SLIDES_WORDS.copyLine(5, "14 Dec", "You"),
      SLIDES_WORDS.copiesStay,
    ];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
    expect(SLIDES_WORDS.copyLine(5, "14 Dec", "You")).toBe("Google Slides copy of version 5, 14 Dec, by you");
    expect(SLIDES_WORDS.chartsSome(1)).toBe("Saved without 1 chart picture: Google couldn't add it.");
    expect(SLIDES_WORDS.chartsSome(2)).toBe("Saved without 2 chart pictures: Google couldn't add them.");
    expect(SLIDES_WORDS.needs(2)).toBe("2 slides still have Needs. They go in each slide's speaker notes, not on the slide.");
  });
});
