// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { CARD_WORDS } from "@/lib/sites/vizzy/words";
import { canvasLine, SITE_CANVAS_WORDS as C } from "@/lib/sites/words";
import type { CanvasCardData } from "../chat/cardData";

// The canvas comparing a page plan's looks (SITES_CANVAS_ENABLED with VIZZY_SITES_ENABLED) in a real
// DOM: one look at a time with the page's words, a pick shared with Vizzy's plan card both ways, the
// page canvas once Vizzy has written, and the way back.

let heard: ((card: CanvasCardData) => void) | null = null;
const shell = {
  ask: vi.fn(),
  chat: { isLoading: false, isStreaming: false },
  sitesCanvas: true,
  vizzyOpen: true,
  setVizzyOpen: vi.fn(),
  onCanvasSaved: (listener: (card: CanvasCardData) => void) => {
    heard = listener;
    return () => {
      heard = null;
    };
  },
};
const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("@/components/admin/nav/ShellProvider", () => ({ useShell: () => shell }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/admin/launches/c1/canvas", useSearchParams: () => new URLSearchParams("from=/admin/launches/c1/widget") }));

const { LooksCanvas } = await import("./LooksCanvas");
const { CanvasCard } = await import("../chat/CanvasCard");
const { forgetPickedLooks, pickedLookOf, planPick, setPickedLook } = await import("./pickedLook");

const kit = KITS[0]![1];
const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const draft = firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
const BACK = "/admin/launches/c1/widget";
const LOOKS: PageLookKey[] = ["friendly", "bold", "paper"];
const PLAN = planPick("c1", LOOKS);
const plan: CanvasCardData = {
  kind: "site_page",
  id: "c1",
  title: "Page plan: Fernhill Sensor",
  url: "/admin/launches/c1/page",
  stats: [],
  warnings: 0,
  choice: { idea: "Fernhill Sensor", replaces: false, looks: [{ key: "friendly", label: "Friendly", reason: "" }, { key: "bold", label: "Bold", reason: "" }, { key: "paper", label: "Paper", reason: "" }] },
};

let root: Root;
let host: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
  await settle();
};
const shown = () => $(".ygp")?.getAttribute("data-look");
const cardPick = () => host.querySelector<HTMLInputElement>("[data-first] input:checked")?.value;

const later: CanvasCardData = { ...plan, choice: { ...plan.choice!, looks: [{ key: "clean", label: "Clean", reason: "" }, { key: "bold", label: "Bold", reason: "" }, { key: "dark", label: "Dark", reason: "" }] } };

async function render(over: { looks?: PageLookKey[]; withCard?: boolean; laterCard?: boolean; from?: string | null } = {}) {
  const canvas = createElement(LooksCanvas, {
    campaignId: "c1",
    idea: "Fernhill Sensor",
    looks: over.looks ?? ["friendly", "bold", "paper"],
    draft,
    parts: {
      tokens,
      locale: "en",
      dir: "ltr",
      brandName: "Fernhill Plants",
      words: {},
      count: "12",
      notes: [],
      form: createElement("form", { "data-form": "join" }, createElement("input", { type: "email", "aria-label": "Email" })),
      status: null,
      leaderboard: null,
      footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null },
    },
    back: BACK,
    from: over.from === undefined ? BACK : over.from,
  });
  await act(async () => {
    const cards = [
      ...(over.withCard ? [createElement("div", { key: "plan", "data-first": "" }, createElement(CanvasCard, { card: plan }))] : []),
      ...(over.laterCard ? [createElement("div", { key: "later", "data-later": "" }, createElement(CanvasCard, { card: later }))] : []),
    ];
    root.render(cards.length ? createElement("div", null, canvas, ...cards) : canvas);
  });
  await settle();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  forgetPickedLooks();
  shell.vizzyOpen = true;
  shell.chat.isLoading = false;
  shell.sitesCanvas = true;
  heard = null;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

describe("LooksCanvas", () => {
  it("draws the plan's first look with the page's words, out of reach, with the plan's looks to pick from", async () => {
    await render();
    expect($("h1")?.textContent).toBe(canvasLine(C.looksTitle, { idea: "Fernhill Sensor" }));
    expect(shown()).toBe("friendly");
    expect(host.textContent).toContain("Plants that tell you when they're thirsty");
    const picks = [...host.querySelectorAll("[data-yge-canvas-look-pick]")].map((b) => b.textContent);
    expect(picks).toEqual(["Friendly", "Bold", "Paper"]);
    expect($('[role="radiogroup"]')?.getAttribute("aria-label")).toBe(C.looks);
    expect($('[data-yge-canvas-page] > div')?.hasAttribute("inert")).toBe(true);
    expect($("[data-yge-canvas-line]")?.textContent).toBe(C.looksNote);
    // Nothing to change or publish here.
    expect(host.textContent).not.toContain("Publish");
    expect($("select")).toBeNull();
  });

  it("draws the look picked, and picks it for the plan", async () => {
    await render();
    await click($('[data-yge-canvas-look-pick="bold"]'));
    expect(shown()).toBe("bold");
    expect($('[data-yge-canvas-look-pick="bold"]')?.getAttribute("aria-checked")).toBe("true");
    expect(pickedLookOf(PLAN)).toBe("bold");
  });

  it("shows a look picked on the plan, and the first for a pick it didn't deal", async () => {
    await render();
    await act(async () => setPickedLook(PLAN, "paper"));
    expect(shown()).toBe("paper");
    await act(async () => setPickedLook(PLAN, "dark"));
    expect(shown()).toBe("friendly");
    await act(async () => setPickedLook(planPick("c2", LOOKS), "bold"));
    expect(shown()).toBe("friendly");
  });

  it("keeps Vizzy's plan card on the same look both ways, so Write sends the look shown", async () => {
    await render({ withCard: true });
    expect(cardPick()).toBe("friendly");
    await click($('[data-yge-canvas-look-pick="paper"]'));
    expect(cardPick()).toBe("paper");
    const bold = host.querySelector<HTMLInputElement>('[data-first] input[value="bold"]')!;
    await act(async () => bold.click());
    await settle();
    expect(shown()).toBe("bold");
    const write = [...host.querySelectorAll("button")].find((b) => b.textContent === CARD_WORDS.write)!;
    await click(write);
    expect(shell.ask).toHaveBeenCalledWith("Write the draft for Fernhill Sensor in the Bold look");
  });

  it("keeps a later plan's pick apart, so each card agrees with its own canvas", async () => {
    await render({ withCard: true, laterCard: true });
    await click($('[data-yge-canvas-look-pick="bold"]'));
    // A later plan for the same idea dealt other looks, and Clean is picked on its card.
    const clean = host.querySelector<HTMLInputElement>('[data-later] input[value="clean"]')!;
    await act(async () => clean.click());
    await settle();
    expect(host.querySelector<HTMLInputElement>("[data-later] input:checked")?.value).toBe("clean");
    expect(cardPick()).toBe("bold");
    expect(shown()).toBe("bold");
  });

  it("keeps two plans' picks apart with the canvas off too, each card its own radio group", async () => {
    shell.sitesCanvas = false;
    await render({ withCard: true, laterCard: true });
    await act(async () => host.querySelector<HTMLInputElement>('[data-first] input[value="bold"]')!.click());
    await act(async () => host.querySelector<HTMLInputElement>('[data-later] input[value="clean"]')!.click());
    await settle();
    expect(cardPick()).toBe("bold");
    expect(host.querySelector<HTMLInputElement>("[data-later] input:checked")?.value).toBe("clean");
  });

  it("holds its looks while Vizzy's turn runs, as the card holds its own", async () => {
    shell.chat.isLoading = true;
    await render({ withCard: true });
    const bold = $<HTMLButtonElement>('[data-yge-canvas-look-pick="bold"]')!;
    expect(bold.disabled).toBe(true);
    shell.chat.isLoading = false;
    await render({ withCard: true });
    expect(bold.disabled).toBe(false);
  });

  it("has Open in canvas on the plan card, keeping the canvas's way back", async () => {
    await render({ withCard: true });
    const link = $<HTMLAnchorElement>("[data-yge-plan-canvas]");
    expect(link?.textContent).toContain(C.openLooks);
    expect(link?.getAttribute("href")).toBe("/admin/launches/c1/canvas?from=%2Fadmin%2Flaunches%2Fc1%2Fwidget&looks=friendly,bold,paper");
  });

  it("goes to the page canvas once Vizzy has saved this idea's page, keeping the way back", async () => {
    await render();
    await act(async () => heard?.({ ...plan }));
    await act(async () => heard?.({ ...plan, id: "c2", choice: undefined }));
    expect(router.replace).not.toHaveBeenCalled();
    await act(async () => heard?.({ ...plan, choice: undefined }));
    expect(router.replace).toHaveBeenCalledWith("/admin/launches/c1/canvas?from=%2Fadmin%2Flaunches%2Fc1%2Fwidget");
  });

  it("goes to the page canvas with no way back when it wasn't given one", async () => {
    await render({ from: null });
    await act(async () => heard?.({ ...plan, choice: undefined }));
    expect(router.replace).toHaveBeenCalledWith("/admin/launches/c1/canvas");
  });

  it("goes back on Escape from the canvas only, and on ✕", async () => {
    await render();
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(router.push).not.toHaveBeenCalled();
    const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    handled.preventDefault();
    await act(async () => void $("[data-yge-canvas]")!.dispatchEvent(handled));
    expect(router.push).not.toHaveBeenCalled();
    await act(async () => void $("[data-yge-canvas]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(router.push).toHaveBeenCalledWith(BACK);
    expect($("[data-yge-canvas-close]")?.getAttribute("href")).toBe(BACK);
  });

  it("takes the keyboard when it opens with nothing else holding it", async () => {
    await render();
    expect(document.activeElement).toBe($("[data-yge-canvas]"));
  });

  it("opens the Vizzy panel from Ask Vizzy when it is closed, where the plan's Write is", async () => {
    shell.vizzyOpen = false;
    await render();
    const ask = [...host.querySelectorAll("button")].find((b) => b.textContent === C.askVizzy);
    await click(ask ?? null);
    expect(shell.setVizzyOpen).toHaveBeenCalledWith(true);
    shell.vizzyOpen = true;
    await render();
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === C.askVizzy)).toBe(false);
  });

  it("keeps a link on the page from going anywhere", async () => {
    await render();
    const a = document.createElement("a");
    a.href = "https://fernhill.example/privacy";
    $("[data-yge-canvas-page]")!.appendChild(a);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => void a.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  });
});
