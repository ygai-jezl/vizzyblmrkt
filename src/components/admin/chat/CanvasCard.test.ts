import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { ASK_WORDS, CARD_WORDS, OUTLINE_WORDS, PLAN_WORDS, SAY_WORDS } from "@/lib/sites/vizzy/words";
import type { CanvasCardData } from "./cardData";

const shell = vi.hoisted(() => ({ value: { ask: vi.fn(), chat: { isLoading: false } } as { ask: (t: string) => void; chat: { isLoading: boolean } } | null }));
vi.mock("../nav/ShellProvider", () => ({ useShell: () => shell.value }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}));

const { CanvasCard } = await import("./CanvasCard");

const html = (card: CanvasCardData) => renderToStaticMarkup(createElement(CanvasCard, { card })).replace(/&#x27;/g, "'");

const plan: CanvasCardData = {
  kind: "site_page",
  id: "box",
  title: "Page plan: Rare plant box",
  url: "/admin/launches/box/page",
  stats: [],
  warnings: 0,
  note: CARD_WORDS.cost,
  outline: [
    { name: "Hero", says: "the offer in one line, from the idea", shown: true },
    { name: "Proof", says: "hidden: no quotes found word for word in your knowledge", shown: false },
  ],
  choice: { idea: "Rare plant box", replaces: false, note: "aim it at landlords", looks: [{ key: "paper", label: "Paper", reason: "Your look" }, { key: "bold", label: "Bold", reason: "Suits a shop" }] },
};

describe("CanvasCard", () => {
  it("draws a page plan with its blocks, its looks and the two buttons", () => {
    const out = html(plan);
    expect(out).toContain("Page plan: Rare plant box");
    expect(out).toContain("the offer in one line, from the idea");
    expect(out).toContain("Your note: aim it at landlords");
    expect(out).toContain(">Paper<");
    expect(out).toContain("Suits a shop");
    expect(out).toContain(">Write the draft<");
    expect(out).toContain(">Change the plan<");
    expect(out).toContain(CARD_WORDS.cost);
    expect(out).not.toContain("<a ");
  });

  it("says Replace the draft when writing replaces one", () => {
    expect(html({ ...plan, note: CARD_WORDS.replaceNote, choice: { ...plan.choice!, replaces: true } })).toContain(">Replace the draft<");
  });

  it("leaves the buttons out where there is no chat to send to", () => {
    shell.value = null;
    const out = html(plan);
    shell.value = { ask: vi.fn(), chat: { isLoading: false } };
    expect(out).not.toContain("Write the draft");
  });

  it("lists a drafted page's blocks under its line, with its link", () => {
    const out = html({
      kind: "site_page",
      id: "box",
      title: "Page drafted: Rare plant box",
      subtitle: "Paper look",
      url: "/admin/launches/box/page",
      stats: [{ label: "blocks shown", value: 5 }, { label: "", value: "0 checks to fix" }],
      warnings: 0,
      note: CARD_WORDS.draftNote,
      cta: CARD_WORDS.open,
      outline: [{ name: "Hero", says: "One rare plant a month", shown: true }],
    });
    expect(out).toContain("Paper look · 5 blocks shown · 0 checks to fix");
    expect(out).toContain("One rare plant a month");
    expect(out).toContain('href="/admin/launches/box/page"');
    expect(out).toContain("Open the page");
  });

  it("keeps other cards as they were", () => {
    const out = html({ kind: "lifecycle", id: "j1", title: "Welcome", url: "/admin/lifecycle/j1", stats: [{ label: "emails", value: 3 }], warnings: 1 });
    expect(out).toContain("3 emails");
    expect(out).toContain("1 thing to fix");
    expect(out).toContain("Open canvas");
    expect(out).not.toContain("<dl");
  });
});

describe("the page card's words", () => {
  it("shows the words that say a draft's numbers went unchecked against the cap table, as a status, and nothing without them", () => {
    const words = "We couldn't check the numbers against your cap table in Carta just now, so this went through unchecked. Check any figures before you share it.";
    const deck: CanvasCardData = { kind: "raise_deck", id: "rd_aaaaaaaaaaaa", title: "Acme seed deck", url: "/admin/raise/rd_aaaaaaaaaaaa", stats: [], warnings: 1, note: "A draft. Nothing is sent or shared." };
    expect(html({ ...deck, unchecked: words })).toContain(`<div role="status" class="mt-1 text-xs text-amber-700 dark:text-amber-400">${words}</div>`);
    expect(html(deck)).not.toContain('role="status"');
    expect(dashesIn(words)).toEqual([]);
    expect(aiTellsIn(words)).toEqual([]);
  });

  it("keep to the house rules", () => {
    const words = [
      ...Object.values(CARD_WORDS).map((w) => (typeof w === "function" ? (w as (...a: unknown[]) => string)("Rare plant box", "Paper") : w)),
      ...Object.values(ASK_WORDS).map((w) => (typeof w === "function" ? (w as (...a: unknown[]) => string)("Rare plant box", "Paper") : w)),
      ...Object.values(OUTLINE_WORDS).map((w) => (typeof w === "function" ? (w as (n: number) => string)(2) : w)),
      SAY_WORDS.planned("Rare plant box", ["Paper", "Bold", "Clean"], ["Proof"], []),
      SAY_WORDS.planned("Rare plant box", ["Paper"], ["Proof"], ["FAQ"]),
      SAY_WORDS.planned("Rare plant box", ["Paper"], [], ["Count", "FAQ"]),
      PLAN_WORDS.keptHidden,
      PLAN_WORDS.keptHiddenEmpty,
      SAY_WORDS.drafted("Rare plant box", "Paper", 1),
      SAY_WORDS.changed("Hero", "Rare plant box", 0),
      SAY_WORDS.unchanged("Hero"),
      SAY_WORDS.droppedQuotes(2),
      SAY_WORDS.fellBack,
      SAY_WORDS.noLooks,
      SAY_WORDS.lookChanged("Bold", "Rare plant box"),
    ];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });
});
