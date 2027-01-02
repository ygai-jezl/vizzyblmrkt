// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import type { Block, PageDraft } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";
import { SitePageView } from "@/components/admin/sites/SitePageView";
import { addQuestion, setField } from "./draftEdits";
import { putAtCaret, readyToType } from "./EditableText";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

// The full editor by keyboard (SITES_FULL_EDITOR_ENABLED), in a real DOM: where the keyboard goes
// after each move, add, hide, show and remove, what is said aloud, and Undo.

const kit = KITS[0]![1];
const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const start = (): PageDraft => {
  const d = addQuestion(firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en"));
  const faq = d.blocks.find((b) => b.kind === "faq")!.id;
  return setField(setField(d, faq, "items.0.question", "Does it need batteries?"), faq, "items.0.answer", "One coin cell lasts a year.");
};
const words: Record<string, string> = { "page.howItWorks.heading": "How it works", "page.benefits.heading": "Why join", "page.leaderboard.heading": "Top referrers", "page.statusCheck.heading": "Check your place", "page.count.line": "{count} people have joined" };

let root: Root;
let host: HTMLDivElement;
const draft = start();
const idOf = (kind: Block["kind"]) => draft.blocks.find((b) => b.kind === kind)!.id;
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T & HTMLElement>(selector);
const rows = () => [...host.querySelectorAll("[data-yge-row]")].map((r) => r.getAttribute("data-yge-row"));
const said = () => $("[data-yge-arranged]")?.textContent ?? "";
const click = (el: HTMLElement | null) =>
  act(() => {
    expect(el).not.toBeNull();
    el!.click();
  });
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;
/** Ctrl Z, or Ctrl Shift Z, pressed where the keyboard is. */
const press = (shift = false) =>
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true }));
  });

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 })));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      createElement(SitePageView, {
        initial: { campaignId: "c1", look: "paper", draft, checks: [], draftChanged: false, updatedAt: "2026-12-01T00:00:00.000Z", liveVersion: null, liveSince: null, versions: [], exploring: false, takenDown: false },
        parts: { tokens, locale: "en", dir: "ltr", brandName: "Fernhill Plants", words, count: "12", notes: [], form: null, status: null, leaderboard: null, footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null } },
        one: "idea",
        canEdit: true,
        address: "https://fernhill.example/p",
        previewUrl: "https://fernhill.example/preview",
        startEditing: true,
        full: true,
      }),
    );
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the full editor by keyboard", () => {
  it("picks a block in the list and puts the keyboard on its bar, then moves it with Move up, keeping the keyboard on the tool", async () => {
    const faq = idOf("faq");
    await click($(`[data-yge-pick="${faq}"]`));
    expect(document.activeElement).toBe($(`[data-yge-block="${faq}"] [data-yge-tool="up"]`));
    await click($(`[data-yge-block="${faq}"] [data-yge-tool="up"]`));
    expect(rows()).toEqual([idOf("hero"), idOf("waitlist"), idOf("count"), faq, idOf("proof"), idOf("footer")]);
    expect(said()).toBe("FAQ moved to place 4 of 6, below Count.");
    expect(document.activeElement).toBe($(`[data-yge-block="${faq}"] [data-yge-tool="up"]`));
    // Up to just below the Hero: Move up turns off, and the keyboard goes to Move down.
    await click($(`[data-yge-block="${faq}"] [data-yge-tool="up"]`));
    await click($(`[data-yge-block="${faq}"] [data-yge-tool="up"]`));
    expect(rows()[1]).toBe(faq);
    expect($(`[data-yge-block="${faq}"] [data-yge-tool="up"]`)!.hasAttribute("disabled")).toBe(true);
    expect(document.activeElement).toBe($(`[data-yge-block="${faq}"] [data-yge-tool="down"]`));
    // Each move is its own Undo step.
    await click(button(W.undo));
    expect(rows()[2]).toBe(faq);
    await click(button(W.undo));
    await click(button(W.undo));
    expect(rows()).toEqual(draft.blocks.map((b) => b.id));
    await click(button(W.redo));
    expect(rows()[3]).toBe(faq);
  });

  it("adds a block below the selected one with the keyboard in its first field, and says so", async () => {
    await click($(`[data-yge-pick="${idOf("waitlist")}"]`));
    await click($('[data-yge-add="how_it_works"]'));
    expect(rows()[2]).toBe("how_it_works");
    expect(said()).toBe("How it works added below Waitlist.");
    const field = document.activeElement as HTMLElement;
    expect(field.getAttribute("contenteditable")).toBe("plaintext-only");
    expect(field.closest("[data-yge-block]")?.getAttribute("data-yge-block")).toBe("how_it_works");
    expect($('[data-yge-pick="how_it_works"]')!.getAttribute("aria-pressed")).toBe("true");
    // The words it starts with are selected, so typing replaces them and doesn't go in front.
    expect(field.textContent).toBe("How it works");
    const range = window.getSelection()!.getRangeAt(0);
    expect(range.toString()).toBe("How it works");
    expect(field.contains(range.commonAncestorContainer)).toBe(true);
    // It left Add a block; the Leaderboard stays off, with its reason.
    expect($('[data-yge-add="how_it_works"]')).toBeNull();
    expect($('[data-yge-add="leaderboard"]')!.hasAttribute("disabled")).toBe(true);
  });

  it("puts the keyboard in a new block's empty first field with nothing selected", async () => {
    window.getSelection()!.removeAllRanges();
    await click($('[data-yge-add="problem"]'));
    const field = document.activeElement as HTMLElement;
    expect(field.closest("[data-yge-block]")?.getAttribute("data-yge-block")).toBe("problem");
    expect(field.textContent).toBe("");
    const sel = window.getSelection()!;
    expect(sel.rangeCount === 0 || sel.getRangeAt(0).collapsed).toBe(true);
  });

  it("keeps {count} in a new Count block's line, with the keyboard after its words", async () => {
    const count = idOf("count");
    await click($(`[data-yge-pick="${count}"]`));
    await click($(`[data-yge-block="${count}"] [data-yge-tool="remove"]`));
    await click($('[data-yge-add="count"]'));
    const field = document.activeElement as HTMLElement;
    expect(field.closest("[data-yge-block]")?.getAttribute("data-yge-block")).toBe("count");
    expect(field.textContent).toBe("{count} people have joined");
    const range = window.getSelection()!.getRangeAt(0);
    expect(range.collapsed).toBe(true);
    expect(range.toString()).toBe("");
    expect(field.contains(range.startContainer)).toBe(true);
    // At the end of the words: nothing of the field comes after the caret.
    const after = document.createRange();
    after.selectNodeContents(field);
    after.setStart(range.startContainer, range.startOffset);
    expect(after.toString()).toBe("");
  });

  it("hides a block from its bar, keeping the keyboard on Show, and shows it again", async () => {
    await click($(`[data-yge-pick="${idOf("waitlist")}"]`));
    await click($('[data-yge-add="problem"]'));
    await click($('[data-yge-block="problem"] [data-yge-tool="hide"]'));
    expect($('[data-yge-block="problem"]')).toBeNull();
    expect(said()).toBe("Problem hidden. Its words are kept.");
    expect(document.activeElement).toBe($('[data-yge-show="problem"]'));
    await click($('[data-yge-show="problem"]'));
    expect(said()).toBe("Problem shown.");
    expect($('[data-yge-block="problem"]')).not.toBeNull();
    expect(document.activeElement).toBe($('[data-yge-pick="problem"]'));
  });

  it("removes a block back to Add a block, where the keyboard goes, and Undo brings it back", async () => {
    const faq = idOf("faq");
    await click($(`[data-yge-pick="${faq}"]`));
    await click($(`[data-yge-block="${faq}"] [data-yge-tool="remove"]`));
    expect(rows()).not.toContain(faq);
    expect(said()).toBe("FAQ removed. Undo brings it back.");
    expect(document.activeElement).toBe($('[data-yge-add="faq"]'));
    await click(button(W.undo));
    expect(rows()).toEqual(draft.blocks.map((b) => b.id));
    expect($(`[data-yge-block="${faq}"]`)!.textContent).toContain("Does it need batteries?");
  });

  it("says Undo and Redo of arranging aloud, says the same line twice, and keeps the keyboard when its control goes", async () => {
    const faq = idOf("faq");
    await click($(`[data-yge-pick="${faq}"]`));
    await click($(`[data-yge-block="${faq}"] [data-yge-tool="remove"]`));
    const first = $("[data-yge-arranged] span");
    expect(document.activeElement).toBe($('[data-yge-add="faq"]'));
    // Ctrl Z on Add a block's FAQ button, which goes as FAQ comes back.
    await press();
    expect(rows()).toContain(faq);
    expect(said()).toBe("Undone. FAQ is back on the page.");
    expect(document.activeElement).toBe($(`[data-yge-pick="${faq}"]`));
    await press(true);
    expect(said()).toBe("Redone. FAQ is off the page.");
    expect(document.activeElement).toBe($('[data-yge-add="faq"]'));
    await press();
    // The same removal again is drawn anew, so a screen reader says it again.
    await click($(`[data-yge-pick="${faq}"]`));
    await click($(`[data-yge-block="${faq}"] [data-yge-tool="remove"]`));
    expect(said()).toBe("FAQ removed. Undo brings it back.");
    expect($("[data-yge-arranged] span")).not.toBe(first);
    // A move undone says where the block went back to; a change of words says nothing.
    await press();
    await click($(`[data-yge-pick="${faq}"]`));
    await click($(`[data-yge-block="${faq}"] [data-yge-tool="up"]`));
    await press();
    expect(said()).toBe("Undone. FAQ moved to place 5 of 6, below Proof.");
  });

  it("puts the keyboard on Show when Undo or Redo hides the block it was on", async () => {
    const faq = idOf("faq");
    await click($(`[data-yge-pick="${faq}"]`));
    await click($(`[data-yge-block="${faq}"] [data-yge-tool="hide"]`));
    expect(document.activeElement).toBe($(`[data-yge-show="${faq}"]`));
    await press();
    expect(document.activeElement).toBe($(`[data-yge-pick="${faq}"]`));
    await click($(`[data-yge-pick="${faq}"]`));
    expect(document.activeElement).toBe($(`[data-yge-block="${faq}"] [data-yge-tool="up"]`));
    // Redo takes the bar away with the block.
    await press(true);
    expect(said()).toBe("Redone. FAQ hidden. Its words are kept.");
    expect(document.activeElement).toBe($(`[data-yge-show="${faq}"]`));
    // Show, then Undo: the place in the list turns off under the keyboard.
    await click($(`[data-yge-show="${faq}"]`));
    expect(document.activeElement).toBe($(`[data-yge-pick="${faq}"]`));
    await press();
    expect(document.activeElement).toBe($(`[data-yge-show="${faq}"]`));
  });

  it("takes the keyboard from an empty Proof's Add a quote in the list to its Add a quote in Every field", async () => {
    const proof = idOf("proof");
    expect($(`[data-yge-pick="${proof}"]`)!.textContent).toContain(W.emptyBlock);
    // FAQ has a question, so only Proof offers it.
    expect($(`[data-yge-fill="${idOf("faq")}"]`)).toBeNull();
    await click($(`[data-yge-fill="${proof}"]`));
    const add = $(`[data-yge-new-item="${proof}"]`)!;
    expect(add.textContent).toBe(W.addQuote);
    expect(document.activeElement).toBe(add);
    expect(rows()).toContain(proof);
  });

  it("says when the draft last saved, beside the version badge", () => {
    expect($("[data-yge-saved]")!.textContent).toMatch(/^Draft saved /);
  });

  it("removes an empty Proof, which the page doesn't draw, from its row in the list", async () => {
    const proof = idOf("proof");
    expect($(`[data-yge-pick="${proof}"]`)!.hasAttribute("disabled")).toBe(true);
    // Only the empty one: FAQ has a question, so it is removed from its bar.
    expect($(`[data-yge-remove="${idOf("faq")}"]`)).toBeNull();
    const remove = $(`[data-yge-remove="${proof}"]`)!;
    expect(remove.getAttribute("aria-label")).toBe("Remove Proof");
    await click(remove);
    expect(rows()).not.toContain(proof);
    expect(said()).toBe("Proof removed. Undo brings it back.");
    expect(document.activeElement).toBe($('[data-yge-add="proof"]'));
    await press();
    expect(rows()).toContain(proof);
    expect(document.activeElement).toBe($(`[data-yge-remove="${proof}"]`));
  });

  it("puts the keyboard on Remove when Show brings back an empty Proof, which still isn't drawn", async () => {
    const proof = idOf("proof");
    await click($(`[data-yge-fields="${proof}"] input[type="checkbox"]`));
    const show = $(`[data-yge-show="${proof}"]`)!;
    show.focus();
    await click(show);
    expect(said()).toBe("Proof shown.");
    expect(document.activeElement).toBe($(`[data-yge-remove="${proof}"]`));
  });

  it("lets go of a drag wherever the pointer is, and Escape anywhere cancels one", async () => {
    const pointer = (el: EventTarget, type: string, clientY: number) =>
      act(() => {
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, button: 0, clientY }));
      });
    const waitlist = idOf("waitlist");
    // Down past every row, then let go off the list: the handle has been drawn again by then.
    await pointer($(`[data-yge-handle="${waitlist}"]`)!, "pointerdown", 0);
    await pointer(document.body, "pointermove", 1000);
    expect(rows()).toEqual([idOf("hero"), idOf("count"), idOf("proof"), idOf("faq"), waitlist, idOf("footer")]);
    await pointer(document.body, "pointerup", 1000);
    expect(said()).toBe("Waitlist moved to place 5 of 6, below FAQ.");
    expect($(`[data-yge-pick="${waitlist}"]`)!.className).not.toContain("ring-2");
    // A drag Escape cancels leaves the page as it was, with the keyboard anywhere.
    await pointer($(`[data-yge-handle="${idOf("faq")}"]`)!, "pointerdown", 1000);
    await pointer(document.body, "pointermove", 0);
    expect(rows()[1]).toBe(idOf("faq"));
    await act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(rows()).toEqual([idOf("hero"), idOf("count"), idOf("proof"), idOf("faq"), waitlist, idOf("footer")]);
    await pointer(document.body, "pointerup", 0);
    expect(rows()[3]).toBe(idOf("faq"));
  });

  it("puts the keyboard on the bar when the block picked is already selected", async () => {
    const faq = idOf("faq");
    await click($(`[data-yge-pick="${faq}"]`));
    $(`[data-yge-pick="${faq}"]`)!.focus();
    await click($(`[data-yge-pick="${faq}"]`));
    expect(document.activeElement).toBe($(`[data-yge-block="${faq}"] [data-yge-tool="up"]`));
  });

  it("has no Hide, Remove or Move on the Hero, and no Hide or Remove on the Waitlist", async () => {
    await click($(`[data-yge-pick="${idOf("hero")}"]`));
    expect($(`[data-yge-block="${idOf("hero")}"] .yge-bar`)).toBeNull();
    await click($(`[data-yge-pick="${idOf("waitlist")}"]`));
    const bar = $(`[data-yge-block="${idOf("waitlist")}"] .yge-bar`)!;
    expect([...bar.querySelectorAll("button")].map((b) => b.textContent)).toEqual([W.moveUp, W.moveDown]);
  });
});

describe("readyToType", () => {
  it("selects all of an input's words, and of a field's, nothing in an empty field, and keeps {count}", () => {
    const input = document.createElement("input");
    input.value = "How it works";
    document.body.appendChild(input);
    input.focus();
    readyToType(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 12]);
    input.value = "{count} people have joined";
    readyToType(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([26, 26]);
    input.remove();

    const field = document.createElement("span");
    field.textContent = "Why join";
    document.body.appendChild(field);
    readyToType(field);
    expect(window.getSelection()!.toString()).toBe("Why join");
    field.textContent = "{count} people have joined";
    readyToType(field);
    expect(window.getSelection()!.toString()).toBe("");
    expect(window.getSelection()!.getRangeAt(0).collapsed).toBe(true);
    field.textContent = "";
    window.getSelection()!.removeAllRanges();
    readyToType(field);
    expect(window.getSelection()!.rangeCount).toBe(0);
    field.remove();
  });
});

describe("putAtCaret", () => {
  it("puts words in place of what is selected, with the caret after them, and does nothing with no caret", () => {
    const field = document.body.appendChild(document.createElement("span"));
    field.textContent = "Why join";
    window.getSelection()!.removeAllRanges();
    putAtCaret("Who can");
    expect(field.textContent).toBe("Why join");
    window.getSelection()!.setBaseAndExtent(field.firstChild!, 0, field.firstChild!, 3);
    putAtCaret("Who can");
    putAtCaret(" still");
    expect(field.textContent).toBe("Who can still join");
    field.remove();
  });
});
