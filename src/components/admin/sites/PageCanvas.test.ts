// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { addBlock } from "@/lib/sites/blocks/order";
import { startingBlock } from "@/lib/sites/blocks/starting";
import type { PageDraft } from "@/lib/sites/blocks/schema";
import type { SitePageView as View } from "@/lib/sites/pages/admin";
import { EDITOR_WORDS } from "@/lib/sites/vizzy/words";
import { canvasLine, SITE_CANVAS_WORDS as C, SITE_PAGE_WORDS } from "@/lib/sites/words";
import { addQuote, setField } from "@/components/sites/editor/draftEdits";
import type { CanvasCardData } from "../chat/cardData";

// The page canvas (SITES_CANVAS_ENABLED) in a real DOM: the page drawn with its sizes and zoom, the
// look saved before ✕ or Escape leaves, Escape's order, asking Vizzy about a block, Vizzy's change
// shown as it lands, and a member's view.

let heard: ((card: CanvasCardData) => void) | null = null;
const shell = {
  ask: vi.fn(),
  vizzyOpen: true,
  setVizzyOpen: vi.fn(),
  onCanvasSaved: (listener: (card: CanvasCardData) => void) => {
    heard = listener;
    return () => {
      heard = null;
    };
  },
};
const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("@/components/admin/nav/ShellProvider", () => ({ useShell: () => shell }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const { PageCanvas, REREAD_MS } = await import("./PageCanvas");

const kit = KITS[0]![1];
const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const draft: PageDraft = setField(firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en"), "hero", "heading", "The draft's heading");
const API = "/api/admin/campaigns/c1/site-page";
const BACK = "/admin/launches/c1/widget";
const initial: View = { campaignId: "c1", look: "paper", draft, checks: [], draftChanged: false, updatedAt: "2026-12-12T09:00:00.000Z", liveVersion: 1, liveSince: "2026-12-12T09:00:00.000Z", versions: [], exploring: false, takenDown: false };

type Call = { url: string; method: string; body: string | undefined };
let calls: Call[];
let root: Root;
let host: HTMLDivElement;
let served: View;

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
  await settle();
};
const escape = async (on: EventTarget | null = host.querySelector("[data-yge-canvas]")) => {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  await act(async () => void on!.dispatchEvent(event));
  await settle();
  return event;
};

function routes() {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
      if (method === "PUT" && url === `${API}/draft`) return json({ saved: { updatedAt: "2026-12-12T10:00:00.000Z", checks: [], draftChanged: true } });
      if (method === "GET" && url === API) return json({ page: served });
      return json({ error: "offline" }, 503);
    }),
  );
}

async function render(over: { canEdit?: boolean; vizzy?: boolean; draft?: PageDraft } = {}) {
  await act(async () => {
    root.render(
      createElement(PageCanvas, {
        initial: { ...initial, draft: over.draft ?? draft },
        parts: {
          tokens,
          locale: "en",
          dir: "ltr",
          brandName: "Fernhill Plants",
          words: { "page.howItWorks.heading": "How it works" },
          count: "12",
          notes: [],
          form: createElement("form", { "data-form": "join" }, createElement("input", { type: "email", "aria-label": "Email" })),
          status: null,
          leaderboard: null,
          footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null },
        },
        idea: "Fernhill Sensor",
        one: "idea",
        canEdit: over.canEdit ?? true,
        address: "https://fernhill.example/p",
        previewUrl: "https://fernhill.example/preview",
        back: BACK,
        vizzy: over.vizzy === false ? null : { idea: "Fernhill Sensor", credits: 2 },
      }),
    );
  });
  await settle();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
  calls = [];
  served = initial;
  heard = null;
  shell.ask.mockReset();
  router.push.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  routes();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the page canvas", () => {
  it("draws the draft with its title, the three sizes, the saved line and the zoom at Fit", async () => {
    await render();
    expect($("h1")?.textContent).toBe(canvasLine(C.title, { idea: "Fernhill Sensor" }));
    expect(host.textContent).toContain("The draft's heading");
    expect([...host.querySelectorAll('[role="group"] button[aria-pressed]')].map((b) => b.textContent)).toEqual(["Desktop", "Tablet", "Phone", C.fit]);
    expect($("[data-yge-saved]")).not.toBeNull();
    expect(host.textContent).toContain(SITE_PAGE_WORDS.publish);
    expect($("[data-yge-zoom-at]")?.textContent).toBe("100%");
    expect($('[data-yge-zoom="fit"]')?.getAttribute("aria-pressed")).toBe("true");
    expect($('[data-yge-canvas-close]')?.getAttribute("href")).toBe(BACK);
    expect($('[data-yge-canvas-edit]')?.getAttribute("href")).toBe("/admin/launches/c1/page?edit=1");
  });

  it("zooms out and in a step at a time, and Fit fits again", async () => {
    await render();
    await click($('[data-yge-zoom="out"]'));
    expect($("[data-yge-zoom-at]")?.textContent).toBe("90%");
    expect($('[data-yge-zoom="fit"]')?.getAttribute("aria-pressed")).toBe("false");
    await click($('[data-yge-zoom="in"]'));
    await click($('[data-yge-zoom="in"]'));
    expect($("[data-yge-zoom-at]")?.textContent).toBe("110%");
    await click(button("Phone"));
    expect($("[data-yge-canvas-page]")?.style.width).toBe("390px");
    await click($('[data-yge-zoom="fit"]'));
    expect($("[data-yge-zoom-at]")?.textContent).toBe("100%");
  });

  it("draws a new look at once, saves it, and Escape goes back only once it has saved", async () => {
    await render();
    const look = $<HTMLSelectElement>("[data-yge-canvas-look]")!;
    expect(look.value).toBe("paper");
    await act(async () => {
      look.value = "bold";
      look.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect($(".ygp")?.getAttribute("data-look")).toBe("bold");
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    await escape();
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.url).toBe(`${API}/draft`);
    expect(JSON.parse(put!.body!).draft.look).toBe("bold");
    expect(router.push).toHaveBeenCalledWith(BACK);
  });

  it("Escape closes Publish first, then lets a block go, then goes back", async () => {
    await render();
    await click(button(SITE_PAGE_WORDS.publish));
    expect($('[role="dialog"]')).not.toBeNull();
    await escape();
    expect($('[role="dialog"]')).toBeNull();
    expect(router.push).not.toHaveBeenCalled();
    await click($('[data-yge-block="hero"]'));
    expect($('[data-yge-block="hero"]')?.hasAttribute("data-yge-selected")).toBe(true);
    await escape();
    expect($('[data-yge-block="hero"]')?.hasAttribute("data-yge-selected")).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
    await escape();
    expect(router.push).toHaveBeenCalledWith(BACK);
  });

  it("leaves Escape alone outside the canvas: in the Vizzy panel, or after a click on plain words there", async () => {
    await render();
    const panel = document.createElement("input");
    document.body.appendChild(panel);
    await escape(panel);
    await escape(document.body);
    expect(router.push).not.toHaveBeenCalled();
    panel.remove();
  });

  it("takes the keyboard when it opens with nothing else holding it", async () => {
    await render();
    expect(document.activeElement).toBe($("[data-yge-canvas]"));
  });

  it("marks Escape in a selected block handled, so it only lets the block go", async () => {
    await render();
    await click($('[data-yge-block="hero"]'));
    const event = await escape($('[data-yge-block="hero"] h1'));
    expect(event.defaultPrevented).toBe(true);
    expect($('[data-yge-block="hero"]')?.hasAttribute("data-yge-selected")).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("repaints the form's button in the look as it is now", async () => {
    await render({ canEdit: false });
    expect($("[data-yge-canvas-stage] style")?.textContent).toContain(".ygp-waitlist button[type=submit]{background:var(--yg-accent)!important}");
  });

  it("reads the draft once more a moment after opening, and takes a newer one quietly", async () => {
    await render();
    served = { ...initial, draft: setField(draft, "hero", "heading", "The editor's last words"), updatedAt: "2026-12-12T09:30:00.000Z" };
    await act(async () => new Promise((r) => setTimeout(r, REREAD_MS + 50)));
    await settle();
    expect(host.textContent).toContain("The editor's last words");
    expect(host.textContent).not.toContain(C.adopted);
  });

  it("selects a block on a click and asks Vizzy about it from its bar, naming the block", async () => {
    await render();
    expect($("[data-yge-canvas-line]")?.textContent).toBe(C.pick);
    await click($('[data-yge-block="hero"] h1'));
    expect($("[data-yge-canvas-line]")?.textContent).toBe(canvasLine(C.selected, { block: "Hero" }));
    await click([...host.querySelectorAll<HTMLElement>('[data-yge-block="hero"] .yge-bar button')].find((b) => b.hasAttribute("aria-expanded")) ?? null);
    const box = $<HTMLInputElement>('[data-yge-block="hero"] .yge-ask input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "say who it's for");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => void $('[data-yge-block="hero"] .yge-ask')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await settle();
    expect(shell.ask).toHaveBeenCalledWith(EDITOR_WORDS.askWords("Hero", "Fernhill Sensor", "say who it's for"));
  });

  it("keeps what an ask box holds while a publish is on its way", async () => {
    await render();
    await click($('[data-yge-block="hero"] h1'));
    await click([...host.querySelectorAll<HTMLElement>('[data-yge-block="hero"] .yge-bar button')].find((b) => b.hasAttribute("aria-expanded")) ?? null);
    const box = () => $<HTMLInputElement>('[data-yge-block="hero"] .yge-ask input');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), "make it shorter");
      box()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button(SITE_PAGE_WORDS.publish));
    await click([...host.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === SITE_PAGE_WORDS.publish) ?? null);
    expect(calls.some((c) => c.method === "POST" && c.url === `${API}/publish`)).toBe(true);
    expect(box()?.value).toBe("make it shorter");
  });

  it("lets the keyboard reach the page's pane, named, so it scrolls, members' read only page too", async () => {
    await render({ canEdit: false });
    const stage = $("[data-yge-canvas-stage]")!;
    expect(stage.getAttribute("tabindex")).toBe("0");
    expect(stage.getAttribute("aria-label")).toBe(canvasLine(C.title, { idea: "Fernhill Sensor" }));
    expect(stage.closest("[data-yge-canvas]")).toBe($("[data-yge-canvas]"));
  });

  it("lets a block go, box and all, once Vizzy's change takes it off the page", async () => {
    const shown = setField(addQuote(draft), "proof", "quotes.0.quote", "It saved my fern.");
    const proof = shown.blocks.find((b) => b.kind === "proof")!;
    await render({ draft: shown });
    await click($(`[data-yge-block="${proof.id}"]`));
    await click([...host.querySelectorAll<HTMLElement>(`[data-yge-block="${proof.id}"] .yge-bar button`)].find((b) => b.hasAttribute("aria-expanded")) ?? null);
    const box = () => $<HTMLInputElement>(`[data-yge-block="${proof.id}"] .yge-ask input`);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), "shorter");
      box()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const without = { ...shown, blocks: shown.blocks.filter((b) => b.id !== proof.id) } as PageDraft;
    served = { ...initial, draft: without, updatedAt: "2026-12-12T11:00:00.000Z" };
    await act(async () => heard!({ kind: "site_page", id: "c1", title: "", url: "", stats: [], warnings: 0 } as CanvasCardData));
    await settle();
    expect($(`[data-yge-block="${proof.id}"]`)).toBeNull();
    served = { ...initial, draft: shown, updatedAt: "2026-12-12T12:00:00.000Z" };
    await act(async () => heard!({ kind: "site_page", id: "c1", title: "", url: "", stats: [], warnings: 0 } as CanvasCardData));
    await settle();
    expect($(`[data-yge-block="${proof.id}"]`)?.hasAttribute("data-yge-selected")).toBe(false);
    expect(box()).toBeNull();
    expect($("[data-yge-canvas-line]")?.textContent).toBe(C.pick);
  });

  it("says to change a block Vizzy doesn't write in Edit by hand", async () => {
    const added = addBlock(draft, startingBlock("how_it_works", (key) => (key === "page.howItWorks.heading" ? "How it works" : ""), "how_it_works"), "hero");
    const withSteps = setField(added, "how_it_works", "steps.0.title", "Plug it in");
    await render({ draft: withSteps });
    await click($('[data-yge-block="how_it_works"]'));
    expect($("[data-yge-canvas-line]")?.textContent).toBe(canvasLine(C.byHand, { block: "How it works" }));
    expect($('[data-yge-block="how_it_works"] .yge-bar')).toBeNull();
  });

  it("keeps the page's form out of reach, and its links go nowhere", async () => {
    await render();
    expect($('[data-form="join"]')?.closest("[inert]")).not.toBeNull();
    const link = [...host.querySelectorAll<HTMLAnchorElement>(".ygp a[href]")].find((a) => a.textContent === "Privacy policy")!;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => void link.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  });

  it("shows Vizzy's change to this page as it lands, and says so", async () => {
    await render();
    served = { ...initial, draft: setField(draft, "hero", "heading", "Vizzy's heading"), updatedAt: "2026-12-12T11:00:00.000Z" };
    await act(async () => heard!({ kind: "site_page", id: "other", title: "", url: "", stats: [], warnings: 0 } as CanvasCardData));
    await settle();
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(0);
    await act(async () => heard!({ kind: "site_page", id: "c1", title: "", url: "", stats: [], warnings: 0 } as CanvasCardData));
    await settle();
    expect(host.textContent).toContain("Vizzy's heading");
    expect(host.textContent).not.toContain("The draft's heading");
    expect(host.textContent).toContain(C.adopted);
  });

  it("shows a member the page out of reach, with no look, Edit by hand or Publish", async () => {
    await render({ canEdit: false });
    expect(host.textContent).toContain(SITE_PAGE_WORDS.memberNote);
    expect($("[data-yge-canvas-look]")).toBeNull();
    expect($("[data-yge-canvas-edit]")).toBeNull();
    expect(button(SITE_PAGE_WORDS.publish)).toBeNull();
    expect($(".ygp")?.closest("[inert]")).not.toBeNull();
    expect($("[data-yge-canvas-line]")?.textContent).toBe(C.previewNote);
  });

  it("offers Ask Vizzy when the panel is closed, and opens it", async () => {
    shell.vizzyOpen = false;
    try {
      await render();
      await click(button(C.askVizzy));
      expect(shell.setVizzyOpen).toHaveBeenCalledWith(true);
    } finally {
      shell.vizzyOpen = true;
    }
    await render();
    expect(button(C.askVizzy)).toBeNull();
  });
});
