// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { addBlock } from "@/lib/sites/blocks/order";
import type { PageDraft } from "@/lib/sites/blocks/schema";
import { EDITOR_WORDS } from "@/lib/sites/vizzy/words";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";

const shell = { ask: vi.fn(), onCanvasSaved: null };
vi.mock("@/components/admin/nav/ShellProvider", () => ({ useShell: () => shell }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const { SitePageView } = await import("@/components/admin/sites/SitePageView");

// What the full editor keeps when the page is drawn again (SITES_FULL_EDITOR_ENABLED), and what it
// puts out of reach while nothing can change.

const kit = KITS[0]![1];
const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const words: Record<string, string> = { "page.howItWorks.heading": "How it works", "page.benefits.heading": "Why join", "page.leaderboard.heading": "Top referrers", "page.statusCheck.heading": "Already on the list?", "page.count.line": "{count} people have joined" };

let root: Root;
let host: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const click = (el: HTMLElement | null) =>
  act(() => {
    expect(el).not.toBeNull();
    el!.click();
  });

function mount(draft: PageDraft, vizzy: boolean, full = true, startEditing = true, over: Record<string, unknown> = {}) {
  return act(async () => {
    root.render(
      createElement(SitePageView, {
        initial: { campaignId: "c1", look: "paper", draft, checks: [], draftChanged: false, updatedAt: "2026-12-01T00:00:00.000Z", liveVersion: null, liveSince: null, versions: [], exploring: false, takenDown: false, ...over },
        parts: {
          tokens,
          locale: "en",
          dir: "ltr",
          brandName: "Fernhill Plants",
          words,
          count: "12",
          notes: [],
          form: createElement("form", { "data-form": "join" }, createElement("input", { type: "email", "aria-label": "Email" })),
          status: { link: createElement("a", { href: "#status" }, "Check your status"), open: createElement("form", { "data-form": "status" }, createElement("input", { type: "email", "aria-label": "Your email" })) },
          leaderboard: null,
          footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null },
        },
        one: "idea",
        canEdit: true,
        address: "https://fernhill.example/p",
        previewUrl: "https://fernhill.example/preview",
        startEditing,
        full,
        ...(vizzy ? { vizzy: { idea: "Plants that tell you when they're thirsty", credits: 2 } } : {}),
      }),
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

const offline = () => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 })));
const first = () => firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;
const askToggle = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-yge-block="${id}"] .yge-bar button`)].find((b) => b.hasAttribute("aria-expanded")) ?? null;
const askBox = (id: string) => $<HTMLInputElement>(`[data-yge-block="${id}"] .yge-ask input`);
const typeIn = (input: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the full editor", () => {
  it("keeps what is typed in the Waitlist's ask box when it moves out of the Hero's pair and back", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 })));
    const draft = firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
    const waitlist = draft.blocks.find((b) => b.kind === "waitlist")!.id;
    await mount(draft, true);
    await click($(`[data-yge-pick="${waitlist}"]`));
    const ask = [...host.querySelectorAll<HTMLElement>(`[data-yge-block="${waitlist}"] .yge-bar button`)].find((b) => b.hasAttribute("aria-expanded"))!;
    await click(ask);
    const box = () => $<HTMLInputElement>(`[data-yge-block="${waitlist}"] .yge-ask input`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), "make it shorter");
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect($(".ygp-top")).not.toBeNull();
    // Move down takes the Waitlist out of the pair, so both blocks are drawn again.
    await click($(`[data-yge-block="${waitlist}"] [data-yge-tool="down"]`));
    expect($(".ygp-top")).toBeNull();
    expect(box().value).toBe("make it shorter");
    await click($(`[data-yge-block="${waitlist}"] [data-yge-tool="up"]`));
    expect($(".ygp-top")).not.toBeNull();
    expect(box().value).toBe("make it shorter");
  });

  it("puts the page out of reach while a save conflict stops changes, forms and all", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "draft_changed" }), { status: 409 })));
    const draft = addBlock(firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en"), { id: "status_check", kind: "status_check", hidden: false, heading: "Already on the list?", line: "" }, null);
    await mount(draft, false);
    const outOfReach = (selector: string) => !!$(selector)?.closest("[inert]");
    expect(outOfReach('[data-form="status"]')).toBe(true);
    expect(outOfReach('[data-form="join"]')).toBe(true);
    // A change the server refuses as made over someone else's: nothing more can change.
    const field = $("[contenteditable]")!;
    await act(async () => {
      field.textContent = "A new heading";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1500));
    });
    expect($("[contenteditable]")).toBeNull();
    expect(outOfReach('[data-form="status"]')).toBe(true);
    expect(outOfReach('[data-form="join"]')).toBe(true);
    // Only the forms: the words around them can still be selected and copied before Reload.
    expect($(".ygp-h1")).not.toBeNull();
    expect(outOfReach(".ygp-h1")).toBe(false);
  });

  it("lets go of a removed block's ask, so one added again starts afresh", async () => {
    offline();
    await mount(first(), true);
    await click($('[data-yge-pick="count"]'));
    await click(askToggle("count"));
    await typeIn(askBox("count")!, "shorter please");
    await click($('[data-yge-block="count"] [data-yge-tool="remove"]'));
    await click($('[data-yge-add="count"]'));
    expect($('[data-yge-pick="count"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(askBox("count")).toBeNull();
    await click(askToggle("count"));
    expect(askBox("count")!.value).toBe("");
  });

  it("says why an ask didn't go on the page when its block was hidden while it waited", async () => {
    const waiting: Array<(r: Response) => void> = [];
    vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).endsWith("/draft") ? new Promise<Response>((r) => waiting.push(r)) : Promise.resolve(new Response("{}", { status: 503 })))));
    await mount(first(), true);
    // A change waits to save, so the ask waits for it.
    const field = $("[contenteditable]")!;
    await act(async () => {
      field.textContent = "A new heading";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click($('[data-yge-pick="count"]'));
    await click(askToggle("count"));
    await typeIn(askBox("count")!, "shorter please");
    await act(async () => {
      askBox("count")!.form!.requestSubmit();
    });
    await click($('[data-yge-block="count"] [data-yge-tool="hide"]'));
    for (let i = 0; i < 5 && waiting.length; i++) {
      await act(async () => {
        for (const settle of waiting.splice(0)) settle(new Response(JSON.stringify({ error: "offline" }), { status: 503 }));
        await new Promise((r) => setTimeout(r, 20));
      });
    }
    expect(host.textContent).toContain(EDITOR_WORDS.notSaved.failed);
    expect(shell.ask).not.toHaveBeenCalled();
  });

  describe("an ask still waiting on a save", () => {
    let waiting: Array<(r: Response) => void>;
    const settleAll = async (ok: boolean) => {
      for (let i = 0; i < 6 && waiting.length; i++) {
        await act(async () => {
          for (const settle of waiting.splice(0)) settle(ok ? new Response(JSON.stringify({ saved: { updatedAt: `2026-12-02T00:00:0${i}.000Z`, checks: [], draftChanged: true } }), { status: 200 }) : new Response(JSON.stringify({ error: "offline" }), { status: 503 }));
          await new Promise((r) => setTimeout(r, 20));
        });
      }
    };
    const askCount = async (text: string) => {
      await click($('[data-yge-pick="count"]'));
      if (!askBox("count")) await click(askToggle("count"));
      await typeIn(askBox("count")!, text);
      await act(async () => {
        askBox("count")!.form!.requestSubmit();
      });
    };
    beforeEach(async () => {
      waiting = [];
      shell.ask.mockReset();
      vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).endsWith("/draft") ? new Promise<Response>((r) => waiting.push(r)) : Promise.resolve(new Response("{}", { status: 503 })))));
      await mount(first(), true);
      const field = $("[contenteditable]")!;
      await act(async () => {
        field.textContent = "A new heading";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    });

    it("sends nothing about a block removed meanwhile", async () => {
      await askCount("first ask");
      await click($('[data-yge-block="count"] [data-yge-tool="remove"]'));
      await settleAll(true);
      expect(shell.ask).not.toHaveBeenCalled();
    });

    it("is let go when its block is removed and brought back, so only the new ask goes", async () => {
      await askCount("first ask");
      await click($('[data-yge-block="count"] [data-yge-tool="remove"]'));
      await click(button(W.undo));
      await askCount("second ask");
      await settleAll(true);
      expect(shell.ask).toHaveBeenCalledOnce();
      expect(shell.ask.mock.calls[0]![0]).toContain("second ask");
    });

    it("never lands on a block of its kind added in its place", async () => {
      await askCount("first ask");
      await click($('[data-yge-block="count"] [data-yge-tool="remove"]'));
      await click($('[data-yge-add="count"]'));
      await click(askToggle("count"));
      await typeIn(askBox("count")!, "new words typed");
      await settleAll(false);
      expect(askBox("count")!.value).toBe("new words typed");
      expect(host.textContent).not.toContain(EDITOR_WORDS.notSaved.failed);
    });
  });

  it("starts a block brought back by Undo or Redo afresh, as Add after Remove does", async () => {
    offline();
    await mount(first(), true);
    await click($('[data-yge-pick="count"]'));
    await click($('[data-yge-block="count"] [data-yge-tool="remove"]'));
    await click($('[data-yge-add="count"]'));
    await click(askToggle("count"));
    await typeIn(askBox("count")!, "warmer please");
    // Undo takes the added block away; Add brings one back.
    await click(button(W.undo));
    await click($('[data-yge-add="count"]'));
    expect(askBox("count")).toBeNull();
    await click(askToggle("count"));
    expect(askBox("count")!.value).toBe("");
  });

  it("starts a block afresh after a restore took it off the page", async () => {
    const page = first();
    const without = { ...page, blocks: page.blocks.filter((b) => b.kind !== "count") };
    const versions = [1, 2].map((number) => ({ number, publishedAt: "2026-12-01T00:00:00.000Z", restoredFrom: null, draftedByVizzy: false }));
    const view = { campaignId: "c1", look: "paper", checks: [], draftChanged: false, updatedAt: "2026-12-02T00:00:00.000Z", liveVersion: 3, liveSince: null, versions, exploring: false, takenDown: false };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).endsWith("/restore") ? new Response(JSON.stringify({ version: 3, page: { ...view, draft: without } }), { status: 200 }) : new Response("{}", { status: 503 }))));
    await mount(page, true, true, true, { liveVersion: 2, versions });
    await click($('[data-yge-pick="count"]'));
    await click(askToggle("count"));
    await typeIn(askBox("count")!, "typed but not sent");
    // Restore version 1, which has no Count, and confirm it.
    await click(button("Restore"));
    await act(async () => {
      [...host.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Restore")!.click();
    });
    expect($('[data-yge-pick="count"]')).toBeNull();
    await click($('[data-yge-add="count"]'));
    expect(askBox("count")).toBeNull();
    await click(askToggle("count"));
    expect(askBox("count")!.value).toBe("");
  });

  it("draws the forms as they are when not editing", async () => {
    offline();
    await mount(first(), false, true, false);
    expect($('[data-form="join"]')!.parentElement!.className).toBe("ygp-waitlist");
  });

  it("with the full editor off, a second ask on a block leaves the first waiting one to go, as before", async () => {
    const waiting: Array<(r: Response) => void> = [];
    shell.ask.mockReset();
    vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).endsWith("/draft") ? new Promise<Response>((r) => waiting.push(r)) : Promise.resolve(new Response("{}", { status: 503 })))));
    await mount(first(), true, false);
    const hero = first().blocks[0]!.id;
    const field = $("[contenteditable]")!;
    await act(async () => {
      field.textContent = "A new heading";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const ask = async (text: string) => {
      await click($(`[data-yge-pick="${hero}"]`));
      await click(askToggle(hero));
      await typeIn(askBox(hero)!, text);
      await act(async () => {
        askBox(hero)!.form!.requestSubmit();
      });
    };
    await ask("first ask");
    // Another block, then back: the box is drawn anew, empty and free.
    await click($('[data-yge-pick="waitlist"]'));
    await ask("second ask");
    for (let i = 0; i < 6 && waiting.length; i++) {
      await act(async () => {
        for (const settle of waiting.splice(0)) settle(new Response(JSON.stringify({ saved: { updatedAt: `2026-12-02T00:00:0${i}.000Z`, checks: [], draftChanged: true } }), { status: 200 }));
        await new Promise((r) => setTimeout(r, 20));
      });
    }
    expect(shell.ask.mock.calls.map((c) => String(c[0]).replace(/^.*: /, ""))).toEqual(["first ask", "second ask"]);
  });

  it("with the full editor off, an ask box starts empty each time, as before", async () => {
    offline();
    await mount(first(), true, false);
    const hero = first().blocks[0]!.id;
    await click($(`[data-yge-pick="${hero}"]`));
    await click(askToggle(hero));
    await typeIn(askBox(hero)!, "punchier");
    await click($('[data-yge-pick="waitlist"]'));
    await click($(`[data-yge-pick="${hero}"]`));
    await click(askToggle(hero));
    expect(askBox(hero)!.value).toBe("");
  });
});
