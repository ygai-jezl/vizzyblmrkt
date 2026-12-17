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

function mount(draft: PageDraft, vizzy: boolean) {
  return act(async () => {
    root.render(
      createElement(SitePageView, {
        initial: { campaignId: "c1", look: "paper", draft, checks: [], draftChanged: false, updatedAt: "2026-12-01T00:00:00.000Z", liveVersion: null, liveSince: null, versions: [], exploring: false, takenDown: false },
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
        startEditing: true,
        full: true,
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
  });
});
