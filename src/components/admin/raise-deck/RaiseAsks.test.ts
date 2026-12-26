import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { withWanted, withoutAnsweredNeeds } from "@/lib/raise/docs/edit";
import type { MenuLine } from "@/lib/raise/docs/evidence";
import { acme, evidenceOf, FERNHILL } from "@/lib/raise/docs/testing/evidence";
import { NOW, block } from "@/lib/raise/docs/testing/fixtures";
import { THEME, acmeSlides } from "@/lib/raise/docs/testing/view";
import type { Slide } from "@/lib/raise/docs/types";
import { CHECKS_TAB, EDITOR_WORDS, EVIDENCE_WORDS, NEW_DECK_WORDS, NUMBER_DIALOG, WHERE_WORDS } from "@/lib/raise/docs/words";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { WhatWeCanShow } = await import("./WhatWeCanShow");
const { WhereTiles, toolRefusal } = await import("./WhereItLives");
const { SlideView, needWords, rowForNeed } = await import("./SlideView");
const { TabBody } = await import("./SideTabs");
const { InsertNumberMenu, groupsOf, monthsFor, pasteRows, splitLine, typedChoices, windowOptions } = await import("./InsertNumberMenu");
const { InsertNumberDialog, typedSignError, typedValue } = await import("./InsertNumberDialog");
const { monthOfLabel } = await import("@/lib/raise/docs/text");

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const words = (html: string) => decode(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("New deck's What we can show", () => {
  it("lists what is ready and what to add for a seed deck, each with what to do, links in a new tab", () => {
    const html = decode(renderToStaticMarkup(createElement(WhatWeCanShow, { view: evidenceOf(acme()), noProfile: false })));
    const text = words(html);
    expect(text).toContain(NEW_DECK_WORDS.title);
    expect(text).toMatch(/For a seed deck, investors look for these\. \d+ ready, 4 to add\./);
    expect(html).toContain('data-ready="search"');
    expect(text).toContain("Monthly recurring revenue · Investors expect this");
    expect(html).toMatch(/<a href="\/admin\/account\/connections\/stripe" target="_blank" rel="noopener noreferrer"[^>]*>Connect Stripe<\/a>/);
    expect(text).toContain(NEW_DECK_WORDS.typeAfter);
    expect(html).toContain('href="/admin/account/connections/connected?c=dcn_ga"');
    expect(text).toContain(NEW_DECK_WORDS.after);
    expect(text).not.toContain(NEW_DECK_WORDS.noProfile);
  });

  it("speaks to lenders, with the words to add after the draft and Where do they live?", () => {
    const html = decode(renderToStaticMarkup(createElement(WhatWeCanShow, { view: evidenceOf(FERNHILL, "lender_loan", "shop"), noProfile: true, onWhere: () => {} })));
    const text = words(html);
    expect(text).toContain("For a lender pack, lenders look for these.");
    expect(text).toContain("Sales by month · Lenders expect this");
    expect(text).toContain(EVIDENCE_WORDS.lenderMonths);
    expect(text).toContain("Where do they live?");
    expect(text).toContain("When you started trading · Lenders expect this");
    expect(text).toContain(NEW_DECK_WORDS.noProfile);
    expect(text).not.toMatch(/investor/i);
  });

  it("says the numbers couldn't be read when there is no view, and a member reads who to ask", () => {
    expect(words(renderToStaticMarkup(createElement(WhatWeCanShow, { view: undefined, noProfile: false })))).toContain(NEW_DECK_WORDS.unread);
    const member = words(renderToStaticMarkup(createElement(WhatWeCanShow, { view: evidenceOf(acme(), "investor_seed", "app", false), noProfile: false })));
    expect(member).toContain(EVIDENCE_WORDS.member.add);
    expect(member).not.toMatch(/Connect Stripe\s*$|>Connect Stripe</);
    expect(renderToStaticMarkup(createElement(WhatWeCanShow, { view: evidenceOf(acme(), "investor_seed", "app", false), noProfile: false }))).not.toContain('href="/admin/account/connections/stripe"');
  });
});

describe("a slide's Needs with what to do", () => {
  const ev = evidenceOf(acme());
  const traction = (needs: Slide["needs"]): Slide => ({ ...acmeSlides().find((s) => s.section === "traction")!, needs });
  const draw = (slide: Slide, over: Record<string, unknown> = {}) =>
    decode(renderToStaticMarkup(createElement(SlideView, { slide, theme: THEME, n: 4, total: 10, title: "Acme seed", audience: "investor", stage: "seed", mode: "edit", now: NOW, evidence: ev.rows, onNeedAction: () => {}, onDismissNeed: () => {}, ...over })));

  it("says investors expect it, with Connect Stripe as a link and Type it as a button, then Dismiss", () => {
    const html = draw(traction([{ id: "nd_mrr00001", text: "monthly recurring revenue", evidence: "recurring_revenue" }]));
    expect(words(html)).toContain("Needs: monthly recurring revenue. Investors at seed expect it.");
    expect(html).toMatch(/<a href="\/admin\/account\/connections\/stripe" target="_blank" rel="noopener noreferrer" data-action="connect"/);
    expect(html).toContain('data-action="type"');
    expect(words(html)).toContain("Dismiss");
  });

  it("says nothing here reads revenue yet when no tool gives it, and leaves other Needs as they were", () => {
    const off = evidenceOf(acme(false));
    const html = draw(traction([{ id: "nd_mrr00001", text: "monthly recurring revenue", evidence: "recurring_revenue" }, { id: "nd_bios0001", text: "team bios" }]), { evidence: off.rows });
    expect(words(html)).toContain("Needs: monthly recurring revenue. Nothing in YouGrow reads revenue yet.");
    expect(html).toContain('data-action="where"');
    expect(words(html)).toContain("Needs: team bios. Add it here.");
  });

  it("gives a member who to ask and no buttons", () => {
    const member = evidenceOf(acme(), "investor_seed", "app", false);
    const need = { id: "nd_mrr00001", text: "monthly recurring revenue", evidence: "recurring_revenue" };
    const slide = traction([need]);
    const row = rowForNeed(need, slide, member.rows);
    expect(needWords(need, row, "investor", "seed", false)).toBe("Needs: monthly recurring revenue. Investors at seed expect it. Ask an admin to add it.");
    const html = draw(slide, { evidence: member.rows, onNeedAction: undefined, onDismissNeed: undefined });
    expect(html).not.toContain("data-action");
  });

  it("never shows Needs in Present or the PDF", () => {
    expect(draw(traction([{ id: "nd_mrr00001", text: "monthly recurring revenue", evidence: "recurring_revenue" }]), { mode: "print" })).not.toContain("data-need");
  });
});

describe("Where does it live?", () => {
  it("puts the tools first, opening in a new tab, then Type it and Not yet", () => {
    const visits = evidenceOf(acme()).rows.find((r) => r.key === "visits")!;
    const html = decode(renderToStaticMarkup(createElement(WhereTiles, { row: visits, onNotYet: () => {} })));
    expect(html.indexOf('data-tile="google_analytics"')).toBeLessThan(html.indexOf('data-tile="cloudflare"'));
    expect(words(html)).toContain(WHERE_WORDS.connected);
    expect(words(html)).toContain(WHERE_WORDS.notYet);
    // Visits can't be typed.
    expect(html).not.toContain('data-tile="type"');
  });

  it("offers Type them for months, typed after the draft on New deck", () => {
    const sales = evidenceOf(FERNHILL, "lender_loan", "shop").rows.find((r) => r.key === "monthly_revenue")!;
    const newDeck = words(renderToStaticMarkup(createElement(WhereTiles, { row: sales })));
    expect(newDeck).toContain(WHERE_WORDS.typeThemTile);
    expect(newDeck).toContain(NEW_DECK_WORDS.typeThemAfter);
    const studio = words(renderToStaticMarkup(createElement(WhereTiles, { row: sales, onType: () => {} })));
    expect(studio).toContain(WHERE_WORDS.typeMonthsLine);
    expect(studio).toContain(WHERE_WORDS.paste);
  });

  it("refuses words that look like a key before they are sent", () => {
    expect(toolRefusal("sk_live_abc")).toBe(WHERE_WORDS.key);
    expect(toolRefusal("Paddle")).toBeNull();
  });
});

describe("Insert a number, grouped", () => {
  const line = (ref: string, key: MenuLine["key"], section: MenuLine["section"], over: Partial<MenuLine> = {}): MenuLine => ({ ref, key, section, item: "demand", band: "hundreds", ...over });

  it("groups this slide's numbers first, then YouGrow's own, then a tool's", () => {
    const menu = [line("N1", "waitlistSignups", "traction"), line("N2", "searchClicks", "go_to_market", { connectionId: "dcn_gsc" }), line("N3", "waitlistPeople", "go_to_market")];
    const g = groupsOf(menu, "traction");
    expect([g.forSlide, g.more, g.tools].map((x) => x.map((l) => l.ref))).toEqual([["N1"], ["N3"], ["N2"]]);
  });

  it("offers each number's windows from the registry, one figure first", () => {
    expect(windowOptions("waitlistSignups").map((w) => w.label)).toEqual(["Last 4 weeks", "Last 8 weeks", "Last 12 weeks", "Last 3 months", "Last 6 months", "Last 12 months", NUMBER_DIALOG.byWeek, NUMBER_DIALOG.byMonth]);
    expect(windowOptions("waitlistPeople")).toEqual([{ label: NUMBER_DIALOG.asOne, grain: "total" }]);
  });

  it("offers a tool's 6 and 12 months, and a level by month, only on a line with month rows", () => {
    expect(windowOptions("monthlyRevenue").map((w) => w.label)).toEqual(["Last 3 months", NUMBER_DIALOG.byMonth]);
    expect(windowOptions("monthlyRevenue", true).map((w) => w.label)).toEqual(["Last 3 months", "Last 6 months", "Last 12 months", NUMBER_DIALOG.byMonth]);
    expect(windowOptions("mrr")).toEqual([{ label: NUMBER_DIALOG.asOne, grain: "total" }]);
    // A level is one figure as of now, or a chart as of each month's end.
    expect(windowOptions("mrr", true)).toEqual([{ label: NUMBER_DIALOG.asOne, grain: "total" }, { label: NUMBER_DIALOG.byMonth, grain: "month", months: 12 }]);
    expect(windowOptions("waitlistSignups", true)).toEqual(windowOptions("waitlistSignups"));
  });

  it("offers a chart by month only over months the reader will fill", () => {
    // With month rows, the 12 Stripe's month rows fill. Off, as before.
    expect(windowOptions("monthlyRevenue").at(-1)).toEqual({ label: NUMBER_DIALOG.byMonth, grain: "month", months: 12 });
    expect(windowOptions("monthlyRevenue", true).at(-1)).toEqual({ label: NUMBER_DIALOG.byMonth, grain: "month", months: 12 });
    expect(windowOptions("waitlistSignups").at(-1)).toEqual({ label: NUMBER_DIALOG.byMonth, grain: "month", months: 12 });
  });

  it("lists what a lender's typed number can be in the lender's words, and an investor's whole list", () => {
    const lender = typedChoices(evidenceOf(FERNHILL, "lender_loan", "shop"));
    expect(lender).toContain("monthlyRevenue");
    expect(lender).toContain("debtRepayments");
    expect(lender).not.toContain("mrr");
    expect(typedChoices(null)).toContain("mrr");
  });

  it("types months over the last 12, or the next 12 for a forecast", () => {
    expect(monthsFor("monthlyRevenue", NOW)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]);
    expect(monthsFor("cashFlowForecast", NOW)[0]).toBe("2026-11");
  });

  it("reads months pasted from a sheet, named or numbers only", () => {
    expect(pasteRows("Aug 2026\t4,100\nSep 2026\t4,800\n\nOct 2026\t5,200", [])).toEqual([
      { label: "Aug 2026", value: "4100" },
      { label: "Sep 2026", value: "4800" },
      { label: "Oct 2026", value: "5200" },
    ]);
    const months = monthsFor("monthlyRevenue", NOW);
    expect(pasteRows("4100\n4800\nnot a number\n5200", months)).toEqual([
      { label: "Aug 2026", value: "4100" },
      { label: "Sep 2026", value: "4800" },
      { label: "Oct 2026", value: "5200" },
    ]);
    // A month and a figure with a comma between, three digit figures and quoted ones.
    expect(pasteRows('Jan 2026,450\nFeb 2026,"4,100"', months)).toEqual([
      { label: "Jan 2026", value: "450" },
      { label: "Feb 2026", value: "4100" },
    ]);
    expect(splitLine("Week 3 4,100")).toEqual({ label: "Week 3", value: 4100 });
    expect(splitLine("Q1,450")).toEqual({ label: "Q1", value: 450 });
    expect(pasteRows("nothing here", months)).toEqual([]);
    expect(pasteRows("Oct 2026,5200\nNov 2026, 5,900", [])).toEqual([
      { label: "Oct 2026", value: "5200" },
      { label: "Nov 2026", value: "5900" },
    ]);
  });
});

describe("Insert a number keeps its error and buttons in view", () => {
  /** The markup inside the element that opens at `open`, found by matching its closing tag. */
  const inside = (html: string, open: number): { inside: string; after: string } => {
    const tags = /<div\b|<\/div>/g;
    tags.lastIndex = open;
    let depth = 0;
    for (let m = tags.exec(html); m; m = tags.exec(html)) {
      depth += m[0] === "</div>" ? -1 : 1;
      if (depth === 0) return { inside: html.slice(open, m.index), after: html.slice(m.index) };
    }
    throw new Error("unclosed");
  };
  /** The dialog's panel (role="dialog") and its own scroll areas (the overlay behind it scrolls too, outside it). */
  const parts = (html: string) => {
    const panelAt = html.lastIndexOf("<div", html.indexOf('role="dialog"'));
    const panel = inside(html, panelAt).inside;
    const scrollers = [...panel.matchAll(/<div class="([^"]*overflow-y-auto[^"]*)"/g)];
    return { panelClass: /^<div class="([^"]*)"/.exec(panel)![1]!, panel, scrollers };
  };
  const menu = () =>
    renderToStaticMarkup(
      createElement(InsertNumberMenu, {
        open: true,
        menu: [],
        evidence: null,
        section: "traction",
        currency: null,
        preset: { about: "mrr", unit: "money", series: false },
        now: NOW,
        onClose: () => {},
        onInsert: () => {},
      }),
    );
  const dialog = () =>
    renderToStaticMarkup(
      createElement(InsertNumberDialog, {
        open: true,
        options: { waitlist: { weeks: 12, hasData: false }, growth: { hasData: false }, launches: null },
        onClose: () => {},
        onInsert: () => {},
      }),
    );
  const button = (label: string) => `>${label}</button>`;

  it("keeps the panel within the window and scrolls only the choices, so Cancel and Insert (and an error above them) stay in view", () => {
    for (const html of [menu(), dialog()].map(decode)) {
      const { panelClass, panel, scrollers } = parts(html);
      // The panel is a column no taller than the window less the overlay's padding and its top margin.
      expect(panelClass).toContain("max-h-[calc(100dvh-4.5rem)]");
      expect(panelClass).toContain("flex-col");
      // One scroll area, which shrinks to fit: the choices.
      expect(scrollers).toHaveLength(1);
      expect(scrollers[0]![1]).toContain("min-h-0");
      expect(scrollers[0]![1]).toContain("flex-1");
      const choices = inside(panel, scrollers[0]!.index!);
      expect(words(choices.inside)).toContain(NUMBER_DIALOG.typed);
      expect(words(choices.inside)).toContain(NUMBER_DIALOG.typedValue);
      expect(choices.inside).not.toContain(button(NUMBER_DIALOG.insert));
      expect(choices.after).toContain(button(NUMBER_DIALOG.cancel));
      expect(choices.after).toContain(button(NUMBER_DIALOG.insert));
      // Tab order as before: the choices, then Cancel, then Insert.
      expect(choices.after.indexOf(button(NUMBER_DIALOG.cancel))).toBeLessThan(choices.after.indexOf(button(NUMBER_DIALOG.insert)));
    }
  });
});

describe("Insert a number's choice of one figure or a chart", () => {
  it("is never a full width field pushed past the box's edge", () => {
    const mrr: MenuLine = { ref: "N1", key: "mrr", section: "traction", item: "recurring_revenue", connectionId: "dcn_1", band: null, monthRows: true };
    const html = renderToStaticMarkup(createElement(InsertNumberMenu, { open: true, menu: [mrr], evidence: null, section: "traction", currency: null, now: NOW, onClose: () => {}, onInsert: () => {} }));
    const selects = decode(html).match(/<select[^>]*>/g) ?? [];
    expect(selects).toHaveLength(1);
    expect(selects[0]).not.toMatch(/(?=.*\bw-full\b).*\bml-\d/);
  });
});

describe("currencies in Insert a number", () => {
  const options = (html: string) => [...decode(html).matchAll(/<option value="([A-Z]{3})"/g)].map((m) => m[1]);
  const menu = (currencies?: readonly string[], currency: string | null = null) =>
    renderToStaticMarkup(
      createElement(InsertNumberMenu, {
        open: true,
        menu: [],
        evidence: null,
        section: "traction",
        currency: currency as never,
        ...(currencies ? { currencies: currencies as never } : {}),
        preset: { about: "mrr", unit: "money", series: false },
        now: NOW,
        onClose: () => {},
        onInsert: () => {},
      }),
    );

  it("offers the deck view's currencies, and pounds, dollars and euros when it names none", () => {
    expect(options(menu())).toEqual(["GBP", "USD", "EUR"]);
    expect(options(menu(["GBP", "USD", "EUR"]))).toEqual(["GBP", "USD", "EUR"]);
    expect(options(menu(["GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"]))).toEqual(["GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"]);
    // A deck in CAD starts on CAD.
    expect(decode(menu(["GBP", "USD", "EUR", "CAD"], "CAD"))).toMatch(/<option value="CAD" selected="">/);
  });

  it("reads a figure typed with any of their signs", () => {
    expect(typedValue("£14,200")).toBe(14200);
    expect(typedValue("C$14,200")).toBe(14200);
    expect(typedValue("NZ$ 900")).toBe(900);
    expect(typedValue("a$5")).toBe(5);
    expect(typedValue("S$1,000.50")).toBe(1000.5);
    expect(typedValue("₹12,34,567")).toBe(1234567);
    expect(typedValue("US$14,200")).toBe(14200);
    expect(typedValue("CA$14,200")).toBe(14200);
    expect(typedValue("CAD 5")).toBeNull();
    expect(splitLine("Oct 2026 C$4,100")).toEqual({ label: "Oct 2026", value: 4100 });
    expect(splitLine("Q1 ₹4,100")).toEqual({ label: "Q1", value: 4100 });
  });

  it("refuses a sign that doesn't fit the currency chosen, so dollars are never saved as pounds", () => {
    // The old gap: "$" typed with GBP chosen was saved as pounds.
    expect(typedSignError("$14,200", "GBP")).toBe(EDITOR_WORDS.typedSign("$", "GBP"));
    expect(typedSignError("C$14,200", "GBP")).toBe(EDITOR_WORDS.typedSign("C$", "GBP"));
    expect(typedSignError("₹14,200", "USD")).toBe(EDITOR_WORDS.typedSign("₹", "USD"));
    expect(typedSignError("£14,200", "EUR")).toBe(EDITOR_WORDS.typedSign("£", "EUR"));
    expect(typedSignError("A$900", "CAD")).toBe(EDITOR_WORDS.typedSign("A$", "CAD"));
    expect(typedSignError("US$900", "CAD")).toBe(EDITOR_WORDS.typedSign("US$", "CAD"));
    // A count or a per cent takes no currency sign at all.
    expect(typedSignError("£500", null)).toBe(EDITOR_WORDS.typedSign("£", null));
  });

  it("takes a sign that fits, a plain $ for any dollar, and a number with no sign", () => {
    expect(typedSignError("£14,200", "GBP")).toBeNull();
    expect(typedSignError("€14,200", "EUR")).toBeNull();
    expect(typedSignError("$14,200", "USD")).toBeNull();
    expect(typedSignError("$14,200", "CAD")).toBeNull();
    expect(typedSignError("$14,200", "SGD")).toBeNull();
    expect(typedSignError("C$14,200", "CAD")).toBeNull();
    expect(typedSignError("nz$900", "NZD")).toBeNull();
    expect(typedSignError("₹12,34,567", "INR")).toBeNull();
    expect(typedSignError("14,200", "GBP")).toBeNull();
    expect(typedSignError("4,310", null)).toBeNull();
    expect(typedSignError("12%", null)).toBeNull();
    // Pasted rows: every line's sign counts, and a line's label is no sign.
    expect(typedSignError("Oct 2026\t$4,100\nNov 2026\t$4,300", "GBP")).toBe(EDITOR_WORDS.typedSign("$", "GBP"));
    expect(typedSignError("Oct 2026\t£4,100\nNov 2026\t£4,300", "GBP")).toBeNull();
  });

  it("says what to do in the dialog's own words", () => {
    expect(EDITOR_WORDS.typedSign("$", "GBP")).toBe("That number has $ but the amount is in GBP. Type it without the sign, or choose the currency it's in.");
    expect(EDITOR_WORDS.typedSign("£", null)).toBe("That number has £. Choose Money for an amount, or type it without the sign.");
  });
});

describe("a month's label", () => {
  it("names the month a run of months is for: its last label's", () => {
    expect(["Oct 2026", "October 2026", "Sept 2026", "2026-6", "6/2026", "Junk 2026", "Oct", "Week 3"].map(monthOfLabel)).toEqual(["2026-10", "2026-10", "2026-09", "2026-06", "2026-06", null, null, null]);
  });
});

describe("Fix with Vizzy", () => {
  it("sits beside a claim that says more than its number, only where Vizzy can change the deck", () => {
    const slide = { ...acmeSlides()[3]!, id: "sl_claim001" };
    const checks = [
      { code: "claim_beyond_number" as const, slideId: slide.id, message: "This slide says teams, but the number counts people on one launch. Say people." },
      { code: "headline_label" as const, slideId: slide.id, message: "Another check." },
    ];
    const props = { tab: "checks" as const, slide, audience: "investor" as const, checks, sources: [], talk: { slide: { words: 0, seconds: 0 }, deck: { words: 0, seconds: 0 } }, now: NOW };
    const on = renderToStaticMarkup(createElement(TabBody, { ...props, onFix: () => {} }));
    expect(on.match(new RegExp(CHECKS_TAB.fixWithVizzy, "g"))).toHaveLength(1);
    expect(renderToStaticMarkup(createElement(TabBody, props))).not.toContain(CHECKS_TAB.fixWithVizzy);
  });
});

describe("the studio's Need helpers", () => {
  it("drops a Need once a number of its item is on the slide, typed as it or from YouGrow", () => {
    const slide = { ...acmeSlides()[3]!, blocks: [], needs: [{ id: "nd_mrr00001", text: "monthly recurring revenue", evidence: "recurring_revenue" }, { id: "nd_bios0001", text: "team bios" }] };
    expect(withoutAnsweredNeeds(slide, "investor_pre_seed")).toBe(slide);
    const typed = { ...slide, blocks: [block({ id: "mb_mrr00001", meaning: "typed", about: "mrr", name: "MRR" })] };
    expect(withoutAnsweredNeeds(typed, "investor_pre_seed").needs.map((n) => n.id)).toEqual(["nd_bios0001"]);
  });

  it("keeps a lender's 12 months Need for sales over fewer months, with month rows on", () => {
    const want = { id: "nd_sales001", text: "sales for each of the last 12 months", evidence: "monthly_revenue" };
    const sales = (over: Parameters<typeof block>[0] = {}) => block({ id: "mb_sales001", meaning: "monthlyRevenue", grain: "month", weeks: undefined, months: 12, unit: "money", ...over });
    const slide = { ...acmeSlides()[3]!, section: "sales" as const, blocks: [sales({ months: 3 })], needs: [want] };
    expect(withoutAnsweredNeeds(slide, "lender_loan", true)).toBe(slide);
    // The 12 months inserted, not filled yet, answer it, as any number inserted does.
    expect(withoutAnsweredNeeds({ ...slide, blocks: [sales({ asOf: "", value: null })] }, "lender_loan", true).needs).toEqual([]);
    expect(withoutAnsweredNeeds({ ...slide, blocks: [sales()] }, "lender_loan", true).needs).toEqual([]);
    // Off (the deck's view says so), as before: any sales number answers it.
    expect(withoutAnsweredNeeds(slide, "lender_loan").needs).toEqual([]);
  });

  it("keeps the tool a person names on one Need, and clears it with nothing", () => {
    const slide = { ...acmeSlides()[3]!, needs: [{ id: "nd_mrr00001", text: "monthly recurring revenue", evidence: "recurring_revenue" }] };
    const named = withWanted(slide, "nd_mrr00001", "  Paddle  ");
    expect(named.needs[0]).toEqual({ id: "nd_mrr00001", text: "monthly recurring revenue", evidence: "recurring_revenue", wanted: "Paddle" });
    expect(withWanted(named, "nd_mrr00001", "").needs[0]).toEqual({ id: "nd_mrr00001", text: "monthly recurring revenue", evidence: "recurring_revenue" });
  });
});
