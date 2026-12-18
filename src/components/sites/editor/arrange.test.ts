import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { moveBlock, moveBy, removeBlock, setHidden } from "@/lib/sites/blocks/order";
import type { Block, PageDraft } from "@/lib/sites/blocks/schema";
import { fullPage } from "@/lib/sites/blocks/testing/fullPage";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";
import { SitePageView } from "@/components/admin/sites/SitePageView";
import { AskBlock } from "./AskBlock";
import { blockState, blockSummary, dropIndex, movedLine, stepLine } from "./arrange";
import { BlockPicker } from "./BlockPicker";
import { BlockTools } from "./BlockTools";
import { selectingOn } from "./selection";
import { recordChange, redo, startHistory, undo } from "./undo";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

// Moving blocks in the full editor (SITES_FULL_EDITOR_ENABLED): by the handle in the Blocks list,
// or with Move up and Move down on the selected block's bar.

const order = (d: PageDraft) => d.blocks.map((b) => b.kind);
const idOf = (d: PageDraft, kind: Block["kind"]) => d.blocks.find((b) => b.kind === kind)!.id;
const noop = () => {};
const ROW = 40;
/** The list's rows as drawn, each ROW high, one under the other. */
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ top: i * ROW, bottom: (i + 1) * ROW }));

/** Drag a block's handle and let go with the pointer over the row at `over`, as the list does. */
function drag(d: PageDraft, blockId: string, over: number): PageDraft {
  const from = d.blocks.findIndex((b) => b.id === blockId);
  // Over the row's lower half when moving down, its upper half when moving up: past its middle.
  const y = over * ROW + (over > from ? ROW * 0.75 : ROW * 0.25);
  return moveBlock(d, blockId, dropIndex(y, rows(d.blocks.length), from));
}

/** Press Move up or Move down until the block is at `to`, or can't go further. */
function press(d: PageDraft, blockId: string, to: number): PageDraft {
  let now = d;
  for (let i = 0; i < d.blocks.length; i++) {
    const at = now.blocks.findIndex((b) => b.id === blockId);
    if (at === to) break;
    const next = moveBy(now, blockId, at < to ? 1 : -1);
    if (next === now) break;
    now = next;
  }
  return now;
}

describe("where a block stands, and what it holds", () => {
  it("says the Hero is always first, the Waitlist always on, the Footer always last, and the rest shown or hidden", () => {
    const d = fullPage("paper");
    expect(d.blocks.map(blockState)).toEqual(["first", "always", "shown", "shown", "shown", "shown", "shown", "shown", "shown", "shown", "shown", "last"]);
    const hidden = setHidden(d, "problem", true);
    expect(blockState(hidden.blocks.find((b) => b.kind === "problem")!)).toBe("hidden");
  });

  it("counts the steps, benefits, quotes and questions, and says nothing for a block whose name says enough", () => {
    const d = fullPage("paper");
    const say = Object.fromEntries(d.blocks.map((b) => [b.kind, blockSummary(b)]));
    expect(say.how_it_works).toBe("4 steps");
    expect(say.benefits).toBe("4 items");
    expect(say.hero).toBeNull();
    expect(say.footer).toBeNull();
    expect(say.proof).toMatch(/^\d+ quotes?$/);
    expect(say.faq).toMatch(/^\d+ questions?$/);
  });
});

describe("moving a block", () => {
  it("lands a dragged block where the pointer is, counting the rows above it", () => {
    // Rows 0 to 4; the block at 2 is dragged.
    expect(dropIndex(5, rows(5), 2)).toBe(0);
    expect(dropIndex(25, rows(5), 2)).toBe(1);
    // Row 3's middle is at 140: above it the block stays, past it the block goes below row 3.
    expect(dropIndex(130, rows(5), 2)).toBe(2);
    expect(dropIndex(150, rows(5), 2)).toBe(3);
    expect(dropIndex(500, rows(5), 2)).toBe(4);
    // Its own row never counts.
    expect(dropIndex(100, rows(5), 2)).toBe(2);
  });

  it("drag and Move up or Move down give the same order, for every block and every place", () => {
    const d = fullPage("bold");
    for (const block of d.blocks) {
      for (let to = 0; to < d.blocks.length; to++) {
        expect(order(drag(d, block.id, to)), `${block.kind} to ${to}`).toEqual(order(press(d, block.id, to)));
      }
    }
  });

  it("keeps the Hero first and the Footer last, by drag or by Move", () => {
    const d = fullPage("paper");
    const last = d.blocks.length - 1;
    for (const kind of ["hero", "footer"] as const) {
      expect(moveBy(d, kind, -1)).toBe(d);
      expect(moveBy(d, kind, 1)).toBe(d);
      expect(drag(d, kind, 4)).toBe(d);
    }
    // Every other block, the Waitlist too, stops just below the Hero and just above the Footer.
    for (const kind of ["waitlist", "faq", "problem"] as const) {
      expect(order(drag(d, kind, 0))[1]).toBe(kind);
      expect(order(drag(d, kind, last))[last - 1]).toBe(kind);
      expect(order(press(d, kind, 0))[0]).toBe("hero");
      expect(order(press(d, kind, last))[last]).toBe("footer");
    }
  });

  it("says where the block went, below which block", () => {
    const d = moveBy(fullPage("paper"), "how_it_works", -1);
    expect(movedLine(d, "how_it_works")).toBe("How it works moved to place 3 of 12, below Waitlist.");
    expect(movedLine(d, "hero")).toBeNull();
    expect(movedLine(d, "nothing")).toBeNull();
  });

  it("is one Undo step a move, and Redo puts it back", () => {
    const d = fullPage("paper");
    let h = startHistory(d);
    h = recordChange(h, moveBy(h.present, "faq", -1), 0);
    h = recordChange(h, moveBy(h.present, "faq", -1), 10);
    expect(order(h.present).indexOf("faq")).toBe(order(d).indexOf("faq") - 2);
    h = undo(h);
    expect(order(h.present).indexOf("faq")).toBe(order(d).indexOf("faq") - 1);
    h = undo(h);
    expect(h.present).toBe(d);
    expect(order(redo(h).present).indexOf("faq")).toBe(order(d).indexOf("faq") - 1);
  });
});

describe("Undo and Redo of arranging, said aloud", () => {
  const d = fullPage("clean");
  const faq = idOf(d, "faq");
  const kinds = (line: ReturnType<typeof stepLine>) => line && { say: line.say, kind: line.block.kind };

  it("says what came back, went, was hidden or shown, or moved", () => {
    const gone = removeBlock(d, faq);
    expect(kinds(stepLine(gone, d, "undo"))).toEqual({ say: "Undone. FAQ is back on the page.", kind: "faq" });
    expect(kinds(stepLine(d, gone, "redo"))).toEqual({ say: "Redone. FAQ is off the page.", kind: "faq" });
    const hidden = setHidden(d, faq, true);
    expect(kinds(stepLine(d, hidden, "redo"))).toEqual({ say: "Redone. FAQ hidden. Its words are kept.", kind: "faq" });
    expect(kinds(stepLine(hidden, d, "undo"))).toEqual({ say: "Undone. FAQ shown.", kind: "faq" });
    // Two neighbours swapped: the selected one is the one that moved.
    const up = moveBy(d, faq, -1);
    const back = stepLine(up, d, "undo", faq);
    expect(back?.block.id).toBe(faq);
    expect(back?.say).toBe(`Undone. ${movedLine(d, faq)}`);
    // Further than one place, there is only one.
    const top = moveBlock(d, faq, 1);
    expect(stepLine(top, d, "undo")?.block.id).toBe(faq);
    expect(stepLine(d, top, "redo")?.say).toBe("Redone. FAQ moved to place 2 of 12, below Hero.");
  });

  it("says nothing for a change of words or look", () => {
    expect(stepLine(d, { ...d, look: "bold" }, "undo")).toBeNull();
    expect(stepLine(d, d, "redo")).toBeNull();
  });
});

describe("the bar's tools", () => {
  const tools = (d: PageDraft, kind: Block["kind"]) => renderToStaticMarkup(createElement(BlockTools, { draft: d, blockId: idOf(d, kind), onMove: noop, onHide: noop, onRemove: noop }));

  it("has Move up and Move down, each off where the block can't go further", () => {
    const d = fullPage("paper");
    expect(tools(d, "faq").startsWith(`<button type="button" data-yge-tool="up">${W.moveUp}</button><button type="button" data-yge-tool="down">${W.moveDown}</button>`)).toBe(true);
    expect(tools(d, "waitlist")).toContain(`data-yge-tool="up" disabled=""`);
    expect(tools(d, "waitlist")).not.toContain(`data-yge-tool="down" disabled=""`);
    expect(tools(d, "status_check")).toContain(`data-yge-tool="down" disabled=""`);
  });

  it("has none for the Hero and the Footer", () => {
    const d = fullPage("paper");
    expect(tools(d, "hero")).toBe("");
    expect(tools(d, "footer")).toBe("");
  });

  it("go on the ask bar before Ask, and the bar is as it was without them", () => {
    const ask = (extra: object) => renderToStaticMarkup(createElement(AskBlock, { blockId: "faq", blockName: "FAQ", credits: 2, asking: false, onAsking: noop, onAsk: async () => "asked" as const, ...extra }));
    const bare = ask({});
    const withTools = ask({ tools: createElement("button", { type: "button", "data-yge-tool": "up" }, W.moveUp) });
    expect(withTools.indexOf(`data-yge-tool="up"`)).toBeGreaterThan(withTools.indexOf(`class="yge-bar"`));
    expect(withTools.indexOf(`data-yge-tool="up"`)).toBeLessThan(withTools.indexOf("aria-expanded"));
    expect(withTools.replace(`<button type="button" data-yge-tool="up">${W.moveUp}</button>`, "")).toBe(bare);
  });
});

describe("the Blocks list in the full editor", () => {
  const list = (d: PageDraft, onMove?: (id: string, to: number) => void) =>
    renderToStaticMarkup(createElement(BlockPicker, { draft: d, selectedId: null, onSelect: noop, onEscape: noop, onMove }));

  it("has a handle on every block but the Hero and the Footer, for the pointer only", () => {
    const d = fullPage("paper");
    const html = list(d, noop);
    const handles = [...html.matchAll(/data-yge-handle="([^"]+)"/g)].map((m) => m[1]);
    expect(handles).toEqual(d.blocks.filter((b) => b.kind !== "hero" && b.kind !== "footer").map((b) => b.id));
    // Hidden from screen readers and out of the Tab order: the keyboard moves blocks from their bar.
    for (const m of html.matchAll(/<span[^>]*data-yge-handle[^>]*>/g)) {
      expect(m[0]).toContain(`aria-hidden="true"`);
      expect(m[0]).toContain("touch-action:none");
      expect(m[0]).not.toContain("tabindex");
    }
    expect(html).toContain(W.blocksNoteFull);
  });

  it("says where each block stands and what it holds", () => {
    const d = setHidden(fullPage("paper"), "problem", true);
    const html = list(d, noop);
    expect(html).toContain(`${W.blockStates.first}</span>`);
    expect(html).toContain(`${W.blockStates.always}</span>`);
    expect(html).toContain(`${W.blockStates.last}</span>`);
    expect(html).toContain(`${W.blockStates.hidden}</span>`);
    expect(html).toContain(`${W.blockStates.shown} · 4 steps</span>`);
    // A hidden block says Hidden once, not also Not on the page.
    expect(html.match(new RegExp(W.notShown, "g"))).toBeNull();
  });

  it("says an empty Proof or FAQ is empty, with a way to fill it, not Shown beside Not on the page", () => {
    const d = firstDraft({ waitlistName: "Rare plant box", productName: "", hideCounts: false, configurationStyleJson: {} } as never, null, "en");
    const fill = vi.fn();
    const html = renderToStaticMarkup(createElement(BlockPicker, { draft: d, selectedId: null, onSelect: noop, onEscape: noop, onMove: noop, onFill: fill }));
    expect(html.match(new RegExp(W.emptyBlock, "g"))).toHaveLength(2);
    expect(html).not.toContain(`${W.blockStates.shown} · 0 quotes`);
    expect(html).not.toContain(W.notShown);
    expect(html).toContain(`data-yge-fill="${idOf(d, "proof")}"`);
    expect(html).toContain(`>${W.addQuote}</button>`);
    expect(html).toContain(`data-yge-fill="${idOf(d, "faq")}"`);
    expect(html).toContain(`>${W.addQuestion}</button>`);
    // Without the full editor the rows say why too, with nothing to press.
    const plain = renderToStaticMarkup(createElement(BlockPicker, { draft: d, selectedId: null, onSelect: noop, onEscape: noop }));
    expect(plain.match(new RegExp(W.emptyBlock, "g"))).toHaveLength(2);
    expect(plain).not.toContain("data-yge-fill");
  });

  it("is the list it was without the full editor", () => {
    const d = fullPage("paper");
    const html = list(d);
    expect(html).not.toContain("data-yge-handle");
    expect(html).not.toContain("data-yge-row");
    expect(html).not.toContain(W.blockStates.first);
    expect(html).toContain(W.blocksNote);
  });
});

describe("the editor", () => {
  const kit = KITS[0]![1];
  const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
  const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
  const draft = firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
  const editor = (full: boolean) =>
    renderToStaticMarkup(
      createElement(SitePageView, {
        initial: { campaignId: "c1", look: draft.look, draft, checks: [], draftChanged: false, updatedAt: "2026-12-01T00:00:00.000Z", liveVersion: null, liveSince: null, versions: [], exploring: false, takenDown: false },
        parts: { tokens, locale: "en", dir: "ltr", brandName: "Fernhill Plants", words: {}, count: "12", notes: [], form: null, status: null, leaderboard: null, footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null } },
        one: "idea",
        canEdit: true,
        address: "https://fernhill.example/p",
        previewUrl: "https://fernhill.example/preview",
        startEditing: true,
        full,
      }),
    );

  it("selects and moves blocks only with the switch on", () => {
    expect(selectingOn({ canChange: true, vizzy: false, shell: false, full: true })).toBe(true);
    expect(selectingOn({ canChange: false, vizzy: false, shell: false, full: true })).toBe(false);
    expect(selectingOn({ canChange: true, vizzy: false, shell: false, full: false })).toBe(false);
    expect(selectingOn({ canChange: true, vizzy: false, shell: false })).toBe(false);

    const on = editor(true);
    expect(on).toContain("data-yge-handle");
    expect(on).toContain("data-yge-arranged");
    expect(on).toContain("data-yge-block");
    // Off, with no Vizzy: no list, no handles, no frames, nothing said about moves.
    const off = editor(false);
    expect(off).not.toContain("data-yge-handle");
    expect(off).not.toContain("data-yge-pick");
    expect(off).not.toContain("data-yge-arranged");
    expect(off).not.toContain("data-yge-block");
    expect(off).not.toContain(W.moveUp);
  });
});
