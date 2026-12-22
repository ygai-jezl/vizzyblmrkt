import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { chartSeries } from "@/lib/raise/docs/layouts";
import { LAYOUT_KEYS, type MetricBlock, type Slide } from "@/lib/raise/docs/types";
import { NOW, block, slide as slideOf } from "@/lib/raise/docs/testing/fixtures";
import { THEME, acmeSlides, fernhillView } from "@/lib/raise/docs/testing/view";
import { DeckChart, chartSource } from "./DeckChart";
import { deckFontCss } from "./DeckFonts";
import { initialsOf } from "./layouts/parts";
import { SlideView, needParts, type SlideMode } from "./SlideView";

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const draw = (slide: Slide, mode: SlideMode = "print", over: Partial<Parameters<typeof SlideView>[0]> = {}) =>
  decode(
    renderToStaticMarkup(
      createElement(SlideView, { slide, theme: THEME, n: 1, total: 10, title: "Acme pre-seed", audience: "investor", stage: "pre_seed", mode, now: NOW, ...over }),
    ),
  );
/** The words a slide shows, without its markup. */
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("a slide", () => {
  const slides = acmeSlides();
  const of = (layout: string) => slides.find((s) => s.layout === layout)!;

  it("has a fixture for every layout", () => {
    expect(new Set(slides.map((s) => s.layout))).toEqual(new Set(LAYOUT_KEYS));
  });

  it("draws at 1280 by 720 with the logo in the corner, except the cover where it is large", () => {
    const html = draw(of("statement"));
    expect(html).toContain("width:1280px");
    expect(html).toContain("height:720px");
    expect(html).toContain('src="/api/brand-logo/ten_acme/logo-0001.png"');
    expect(html.match(/<img/g)).toHaveLength(1);
    expect(draw(of("cover")).match(/max-height:120px/)).not.toBeNull();
  });

  it("shows each layout's real words: headline, points, people and columns", () => {
    expect(words(draw(of("cover")))).toContain("Acme Stock counts for small shops, done in minutes");
    expect(words(draw(of("statement")))).toContain("Shop owners lose a day a week counting stock");
    expect(words(draw(of("statement")))).toContain("Most still count on paper");
    const three = words(draw(of("three_points")));
    for (const p of ["Scan as you shelve", "Counts update with each sale", "Reorders drafted for you"]) expect(three).toContain(p);
    const compare = words(draw(of("compare")));
    for (const p of ["What people do today", "With Acme", "Count on Sunday", "Counted as you sell"]) expect(compare).toContain(p);
    const team = words(draw(of("team")));
    for (const p of ["Sam Rivera", "Chief executive", "Ran three shops.", "SR", "AC"]) expect(team).toContain(p);
    expect(words(draw(of("ask")))).toContain("It gets us to 1,000 paying shops");
  });

  it("puts each number in from its block, with its name and where it came from", () => {
    const chart = words(draw(of("chart")));
    expect(chart).toContain("4,310 people joined the waitlist in 12 weeks to 26 Nov");
    expect(chart).toContain("Sign-ups a week, 12 weeks to 26 Nov. Seen by YouGrow.");
    expect(chart).toContain("Seen by YouGrow, 26 Nov");
    expect(chart).not.toContain("{{");
    const big = words(draw(of("big_number")));
    expect(big).toContain("320,000");
    expect(big).toContain("Shops in the UK");
    expect(big).toContain("Typed by you, from a trade body report, 26 Nov");
  });

  it("shows a typed number said in chat as said in chat in the studio, and only its label in Present and the PDF", () => {
    const s = of("big_number");
    const said = { ...s, blocks: [{ ...s.blocks[0]!, source: { ...s.blocks[0]!.source, saidInChat: true, quote: "We have 320,000 shops" } }] };
    expect(words(draw(said, "edit"))).toContain("said in chat");
    for (const mode of ["present", "print", "thumb"] as const) {
      expect(words(draw(said, mode)), mode).not.toContain("said in chat");
      expect(words(draw(said, mode)), mode).toContain("Typed by you, from a trade body report, 26 Nov");
    }
  });

  it("carries the version footer on the last slide only", () => {
    const s = of("ask");
    expect(words(draw(s, "print", { n: 10, total: 10, version: { n: 4, at: NOW.toISOString() } }))).toContain("Version 4, 26 Nov");
    expect(words(draw(s, "print", { n: 9, total: 10, version: { n: 4, at: NOW.toISOString() } }))).not.toContain("Version 4");
  });

  it("shows Needs in the studio only, never in Present, the PDF or a thumbnail", () => {
    const s = of("ask");
    expect(words(draw(s, "edit"))).toContain("Needs: how much you're raising. Add it here.");
    expect(words(draw(s, "edit"))).not.toContain("tell Vizzy");
    expect(words(draw(s, "edit", { askVizzy: true }))).toContain("Needs: how much you're raising. Add it here or tell Vizzy.");
    for (const mode of ["present", "print", "thumb"] as const) expect(words(draw(s, mode))).not.toContain("Needs:");
    expect(draw(s, "edit", { onDismissNeed: () => undefined })).toContain("Dismiss");
    expect(draw(s, "edit")).not.toContain("Dismiss");
  });

  it("shows a number that isn't filled yet only in the studio, as Fills when you save", () => {
    const s: Slide = { ...of("big_number"), blocks: [{ ...of("big_number").blocks[0]!, meaning: "waitlistSignups", value: null, display: "", asOf: "", source: { kind: "insights" } }] };
    expect(words(draw(s, "edit"))).toContain("Fills when you save");
    expect(words(draw(s, "print"))).not.toContain("Fills when you save");
  });

  it("heads a lender pack's money slide with what the money is for and how it repays, in a shop's words", () => {
    const fern = fernhillView();
    const ask = { ...fern.slides[2]!, points: ["Spring plants", "A second greenhouse", "Shelving", "Paid back from summer sales"] };
    const html = words(draw(ask, "print", { audience: "lender", stage: "loan", theme: fern.theme, title: fern.title }));
    expect(html).toContain("What the money is for");
    expect(html).toContain("How it repays");
    expect(html).toContain("Paid back from summer sales");
    const sales = words(draw(fern.slides[1]!, "print", { audience: "lender", stage: "loan", theme: fern.theme }));
    expect(sales).toContain("£14,200 a month");
    expect(sales).toContain("Typed by you, from the shop's till, 26 Nov");
    // No logo: the brand's name in the corner.
    expect(sales).toContain("Fernhill Plants");
  });
});

describe("a slide in the deck's language (RAISE_DECK_LANGUAGES_ENABLED)", () => {
  const slides = acmeSlides();
  const of = (layout: string) => slides.find((s) => s.layout === layout)!;
  /** The slide's own root element: the first tag drawn. */
  const root = (html: string) => html.slice(0, html.indexOf(">") + 1);

  it("names its language and runs right to left in Arabic, while English draws as before", () => {
    const ar = draw(of("statement"), "print", { language: "ar" });
    expect(root(ar)).toContain('lang="ar"');
    expect(root(ar)).toContain('dir="rtl"');
    expect(root(ar)).toContain("text-align:start");
    const fr = draw(of("statement"), "print", { language: "fr" });
    expect(root(fr)).toContain('lang="fr"');
    expect(root(fr)).toContain('dir="ltr"');
    for (const en of [draw(of("statement")), draw(of("statement"), "print", { language: "en" })]) {
      expect(root(en)).not.toContain("lang=");
      expect(root(en)).not.toContain("dir=");
      expect(root(en)).toContain("text-align:left");
    }
  });

  it("writes the footer and a number's source with no English words", () => {
    const s = of("ask");
    const footer = words(draw(s, "print", { n: 10, total: 10, version: { n: 4, at: NOW.toISOString() }, language: "fr" }));
    expect(footer).toContain("v4, 26 nov.");
    expect(footer).not.toContain("Version");
    const big = words(draw(of("big_number"), "print", { language: "fr" }));
    expect(big).toContain("a trade body report, 26 nov.");
    expect(big).not.toContain("Typed by you");
  });

  it("keeps the studio's Needs in English, left to right, on a slide that isn't", () => {
    const html = draw(of("ask"), "edit", { language: "ar" });
    expect(html).toContain('lang="en" dir="ltr"');
    expect(html).toContain("Needs: <bdi>how much you're raising</bdi>.");
  });

  it("sets a Need's own words apart in a deck in another language, so Arabic keeps its order inside the English callout", () => {
    const need = { id: "nd_arabic01", text: "مدة مزاولة النشاط التجاري" };
    const ask = { ...of("ask"), needs: [need] };
    expect(draw(ask, "edit", { language: "ar" })).toContain(`Needs: <bdi>${need.text}</bdi>. Add it here.`);
    expect(draw(ask, "edit", { language: "fr", askVizzy: true })).toContain(`Needs: <bdi>${need.text}</bdi>. Add it here or tell Vizzy.`);
    // English decks draw the callout as one run of words, as before.
    for (const en of [draw(ask, "edit"), draw(ask, "edit", { language: "en" })]) {
      expect(en).not.toContain("<bdi>");
      expect(en).toContain(`Needs: ${need.text}. Add it here.`);
    }
  });

  it("splits a callout's words into the lead, the Need's own words and the rest, and keeps them whole when they don't start with the lead", () => {
    const need = { id: "nd_ventes01", text: "les ventes" };
    expect(needParts(need, null, "investor", "seed", true)).toEqual(["Needs: ", "les ventes", ". Add it here or tell Vizzy."]);
    expect(needParts(need, null, "investor", "seed", false).join("")).toBe("Needs: les ventes. Add it here.");
  });

  it("heads a lender pack's money slide with the draft's own headings, and hides one it left out", () => {
    const fern = fernhillView();
    const ask = { ...fern.slides[2]!, points: ["Plantes de printemps", "Une deuxième serre", "Des étagères", "Remboursé par les ventes d'été"] };
    const base = { audience: "lender" as const, stage: "loan" as const, theme: fern.theme, title: fern.title, language: "fr" };
    const both = words(draw(ask, "print", { ...base, languageWords: { useOfFunds: "À quoi sert l'argent", repayment: "Comment il est remboursé" } }));
    expect(both).toContain("À quoi sert l'argent");
    expect(both).toContain("Comment il est remboursé");
    expect(both).not.toContain("What the money is for");
    const one = words(draw(ask, "print", { ...base, languageWords: { useOfFunds: "À quoi sert l'argent" } }));
    expect(one).toContain("À quoi sert l'argent");
    expect(one).not.toContain("How it repays");
  });
});

describe("the pieces of a slide", () => {
  it("draws the chart of one number that covers the most months with month rows on, and the first series as before when off", () => {
    const months = (id: string, n: 3 | 6 | 12, over: Parameters<typeof block>[0] = {}) =>
      block({
        id,
        meaning: "monthlyRevenue",
        grain: "month",
        weeks: undefined,
        months: n,
        name: "Revenue by month",
        unit: "money",
        currency: "GBP",
        display: `£${n},000`,
        periodWords: `${n} months to Oct 2026`,
        series: Array.from({ length: n }, (_, i) => ({ label: `M${i + 1}`, start: "2026-10-01", value: 100 + i })),
        source: { kind: "connected", connector: "Stripe" },
        ...over,
      });
    const chartOf = (blocks: ReturnType<typeof block>[], monthRows = true) => words(draw(slideOf({ section: "sales", layout: "chart", headline: "Sales", blocks }), "print", { monthRows }));
    // A 3 month chart asked first, then the 12: the 12 is drawn, and the 3 isn't a big number.
    const two = chartOf([months("mb_three001", 3), months("mb_twelve01", 12)]);
    expect(two).toContain("Revenue by month, 12 months to Oct 2026. Seen by YouGrow.");
    expect(two).not.toContain("3 months to Oct 2026");
    // Two the same: the first.
    expect(chartOf([months("mb_first001", 6, { name: "First" }), months("mb_second01", 6, { name: "Second" })])).toContain("First, 6 months to Oct 2026");
    // One series beside a total: the series is the chart, the total the big number, as on dev.
    const one = chartOf([block({ id: "mb_total001", meaning: "monthlyRevenue", weeks: undefined, months: 3, name: "Revenue by month", display: "£9,200", periodWords: "3 months to Oct 2026" }), months("mb_twelve01", 12)]);
    expect(one).toContain("Revenue by month, 12 months to Oct 2026. Seen by YouGrow.");
    expect(one).toContain("£9,200");
    // Off, the first series, as on dev, whatever it covers.
    expect(chartOf([months("mb_three001", 3), months("mb_twelve01", 12)], false)).toContain("Revenue by month, 3 months to Oct 2026. Seen by YouGrow.");
    // Weekly sign-ups first, then revenue by month: another number, so sign-ups are drawn, on or off.
    const weekly = block({ id: "mb_week0012", grain: "week", weeks: 12, name: "Sign-ups a week", series: Array.from({ length: 12 }, (_, i) => ({ label: `W${i + 1}`, start: "2026-09-01", value: 10 + i })) });
    for (const on of [true, false]) {
      const drawn = chartOf([weekly, months("mb_twelve01", 12)], on);
      expect(drawn, String(on)).toContain("Sign-ups a week, 12 weeks to 26 Nov. Seen by YouGrow.");
      expect(drawn, String(on)).not.toContain("Revenue by month, 12 months to Oct 2026. Seen by YouGrow.");
    }
    // A typed run beside a weekly series: the first, as on dev.
    const typedRun = block({ id: "mb_typd0003", meaning: "typed", about: "monthlyRevenue", grain: "month", weeks: undefined, name: "Sales", unit: "money", currency: "GBP", value: 300, display: "£300", series: [{ label: "Aug 2026", value: 100 }, { label: "Sep 2026", value: 100 }, { label: "Oct 2026", value: 100 }], source: { kind: "typed" } });
    expect(chartSeries([weekly, typedRun], true)?.id).toBe("mb_week0012");
    expect(chartSeries([weekly, typedRun], false)?.id).toBe("mb_week0012");
  });

  it("passes month rows to every slide it draws: the studio's thumbnails, Present and print", async () => {
    const { PrintSlides } = await import("./PrintDeck");
    const { PresentView } = await import("./PresentView");
    const { SlideRail } = await import("./SlideRail");
    const twelve = block({ id: "mb_twelve01", meaning: "monthlyRevenue", grain: "month", weeks: undefined, months: 12, name: "Revenue by month", unit: "money", currency: "GBP", display: "£18,600", periodWords: "12 months to Oct 2026", series: Array.from({ length: 12 }, (_, i) => ({ label: `M${i + 1}`, value: 100 + i })), source: { kind: "connected", connector: "Stripe" } });
    const three = { ...twelve, id: "mb_three001", months: 3 as const, display: "£9,200", periodWords: "3 months to Oct 2026", series: twelve.series!.slice(0, 3) };
    const slides = [slideOf({ section: "sales", layout: "chart", headline: "Sales", blocks: [three, twelve] })];
    const base = { slides, theme: THEME, title: "Fernhill loan", audience: "lender" as const, stage: "pre_seed" as const, version: null };
    const html = (monthRows: boolean) => [
      renderToStaticMarkup(createElement(PrintSlides, { ...base, now: NOW, monthRows })),
      renderToStaticMarkup(createElement(PresentView, { ...base, monthRows, perSlideSeconds: [10], start: 0, rehearse: false, onClose: () => {} })),
      renderToStaticMarkup(createElement(SlideRail, { ...base, now: NOW, monthRows, index: 0, checks: [], canEdit: false, onSelect: () => {}, onAdd: () => {}, onMove: () => {}, onRemove: () => {} })),
    ].map((h) => words(decode(h)));
    for (const h of html(true)) expect(h).toContain("Revenue by month, 12 months to Oct 2026. Seen by YouGrow.");
    for (const h of html(false)) expect(h).toContain("Revenue by month, 3 months to Oct 2026. Seen by YouGrow.");
  });

  it("says a level's chart by month spans its months, while its figure stands at the last month", () => {
    const mrr = { meaning: "mrr" as const, grain: "month" as const, months: 12 as const, name: "Monthly recurring revenue", periodWords: "Oct 2026", series: [{ label: "Nov 2025", start: "2025-11-01", value: 500 }, { label: "Oct", start: "2026-10-01", value: 610 }], source: { kind: "connected" as const, connector: "Stripe" } };
    expect(chartSource(mrr)).toBe("Monthly recurring revenue, 12 months to Oct 2026. Seen by YouGrow.");
    // A flow's figure is the total over its months already.
    expect(chartSource({ ...mrr, meaning: "monthlyRevenue", name: "Revenue by month", periodWords: "12 months to Oct 2026" })).toBe("Revenue by month, 12 months to Oct 2026. Seen by YouGrow.");
  });

  it("writes a chart's source line for YouGrow's numbers and typed ones", () => {
    expect(chartSource({ name: "Sign-ups a week", periodWords: "12 weeks to 23 Nov", source: { kind: "insights" } })).toBe("Sign-ups a week, 12 weeks to 23 Nov. Seen by YouGrow.");
    expect(chartSource({ name: "Monthly sales", source: { kind: "typed", from: "your till" } })).toBe("Monthly sales. Typed by you, from your till.");
    expect(chartSource({ name: "Monthly sales", source: { kind: "typed" } })).toBe("Monthly sales. Typed by you.");
  });

  it("groups a rupee chart's axis as its figures are, in lakhs and crores, and every other as before", () => {
    const series = [
      { label: "Sep", value: 900000 },
      { label: "Oct", value: 1234567 },
    ];
    const axis = (over: Partial<MetricBlock>) => [...renderToStaticMarkup(createElement(DeckChart, { block: block({ series, ...over }), theme: THEME, width: 600, height: 300 })).matchAll(/text-anchor="end"[^>]*>([^<]+)</g)]
        .map((m) => m[1])
        // The three ticks come first: 0, half and the top.
        .slice(0, 3);
    const inr = axis({ unit: "money", currency: "INR" });
    expect(inr.at(-1)).toMatch(/^\d{1,2},\d{2},\d{3}$/);
    expect(axis({ unit: "money", currency: "GBP" }).at(-1)).toMatch(/^\d{1,3},\d{3},\d{3}$/);
    expect(axis({})).toEqual(axis({ unit: "money", currency: "USD" }));
  });

  it("makes initials from a name", () => {
    expect(initialsOf("Sam Rivera")).toBe("SR");
    expect(initialsOf("jo")).toBe("J");
    expect(initialsOf("  ")).toBe("?");
  });

  it("loads only the brand's own uploaded fonts, with safe names", () => {
    const css = deckFontCss([
      { family: "Acme Sans", url: "/api/brand-font/ten_acme/f1.woff2" },
      { family: "Bad');}body{x", url: "/api/brand-font/ten_acme/f2.woff2" },
      { family: "Elsewhere", url: "https://fonts.example/x.woff2" },
      { family: "Quote", url: "/api/brand-font/ten_acme/f'3.woff2" },
    ]);
    expect(css).toContain("@font-face{font-family:'Acme Sans';src:url('/api/brand-font/ten_acme/f1.woff2');font-display:swap;}");
    expect(css).toContain("font-family:'Badbodyx'");
    expect(css).not.toContain("fonts.example");
    expect(css).not.toContain("f'3");
  });
});
