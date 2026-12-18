import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { blockLayoutCss } from "@/lib/sites/blocks/layouts";
import type { Block, PageDraft } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import { BlockPage } from "../blocks/BlockPage";
import type { BlockEdit } from "../blocks/edit";
import { BlockFrame, FRAME_CSS } from "./BlockFrame";
import { BlockPicker } from "./BlockPicker";
import { addQuote, setField, setHidden } from "./draftEdits";
import { escapeSelection, liveSelection, selectBlock, selectedBlock, selectingOn, setAsking, setAskingFor } from "./selection";

const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const kit = KITS[0]![1];
const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
const draft = (): PageDraft => firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
const idOf = (d: PageDraft, kind: Block["kind"]) => d.blocks.find((b) => b.kind === kind)!.id;
const noop = () => {};

function page(d: PageDraft, opts: { edit?: BlockEdit; frame?: (block: Block, node: ReactNode) => ReactNode } = {}): string {
  return renderToStaticMarkup(
    createElement(BlockPage, {
      draft: d,
      tokens: tokens[d.look],
      locale: "en",
      dir: "ltr",
      brandName: "Fernhill Plants",
      t: (k: string) => k,
      count: "12",
      notes: [],
      form: createElement("form", { "aria-label": "Join" }),
      footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null },
      ...opts,
    }),
  );
}

const edit: BlockEdit = (f) => createElement("span", { "data-field": `${f.blockId}.${f.path}` }, f.value);

describe("the selection", () => {
  it("selects a block, keeps the same one's ask box, and starts a new one closed", () => {
    const a = selectBlock(null, "hero");
    expect(a).toEqual({ blockId: "hero", asking: false });
    const asking = setAsking(a, true)!;
    expect(selectBlock(asking, "hero")).toBe(asking);
    expect(selectBlock(asking, "faq")).toEqual({ blockId: "faq", asking: false });
  });

  it("an ask that finishes after the person moved on never closes another block's box", () => {
    const waitlist = { blockId: "waitlist", asking: true };
    expect(setAskingFor(waitlist, "hero", false)).toBe(waitlist);
    expect(setAskingFor(waitlist, "waitlist", false)).toEqual({ blockId: "waitlist", asking: false });
    expect(setAskingFor(null, "hero", false)).toBeNull();
  });

  it("Escape closes the ask box first, then lets the block go", () => {
    const asking = { blockId: "hero", asking: true };
    expect(escapeSelection(asking)).toEqual({ blockId: "hero", asking: false });
    expect(escapeSelection({ blockId: "hero", asking: false })).toBeNull();
    expect(escapeSelection(null)).toBeNull();
  });

  it("lets go of a block the page no longer draws", () => {
    const d = draft();
    const count = idOf(d, "count");
    expect(liveSelection({ blockId: count, asking: false }, d)).not.toBeNull();
    expect(liveSelection({ blockId: count, asking: false }, setHidden(d, "count", true))).toBeNull();
    // Proof with no quote yet isn't drawn while editing; with one it is.
    const proof = idOf(d, "proof");
    expect(selectedBlock({ blockId: proof, asking: false }, d)).toBeNull();
    expect(selectedBlock({ blockId: proof, asking: false }, addQuote(d))?.kind).toBe("proof");
    expect(liveSelection({ blockId: "gone", asking: false }, d)).toBeNull();
  });

  it("is on only in the editor, where Vizzy can change the page, inside the shell", () => {
    expect(selectingOn({ canChange: true, vizzy: true, shell: true })).toBe(true);
    expect(selectingOn({ canChange: false, vizzy: true, shell: true })).toBe(false);
    expect(selectingOn({ canChange: true, vizzy: false, shell: true })).toBe(false);
    expect(selectingOn({ canChange: true, vizzy: true, shell: false })).toBe(false);
  });
});

describe("frames around the blocks", () => {
  function frame(selectedId: string | null) {
    return function frameOne(block: Block, node: ReactNode): ReactNode {
      // BlockFrame has no hooks, so it can be drawn by calling it.
      return BlockFrame({ block, selected: block.id === selectedId, onSelect: noop, onEscape: noop, bar: createElement("p", { className: "bar" }, "the bar"), children: node });
    };
  }

  it("wraps each block the editor draws once, and only the selected one has its outline, name and bar", () => {
    const d = setField(addQuote(draft()), "proof", "quotes.0.quote", "It saved my fern.");
    const html = page(d, { edit, frame: frame(idOf(d, "hero")) });
    // Hero, Waitlist, Count, Proof and Footer; FAQ has no question yet, so it isn't drawn.
    expect(html.match(/data-yge-block=/g)).toHaveLength(5);
    expect(html).not.toContain(`data-yge-block="${idOf(d, "faq")}"`);
    expect(html.match(/data-yge-selected/g)).toHaveLength(1);
    expect(html).toContain(`data-yge-block="${idOf(d, "hero")}" data-yge-selected=""`);
    expect(html.match(/class="bar"/g)).toHaveLength(1);
    expect(html).toContain(`aria-hidden="true">${SITE_EDITOR_WORDS.blocks.hero}</span>`);
  });

  it("leaves the public page and an unframed editor exactly as they were", () => {
    const d = setField(addQuote(draft()), "proof", "quotes.0.quote", "It saved my fern.");
    expect(page(d)).not.toContain("yge-block");
    expect(page(d, { edit })).not.toContain("yge-block");
    // A frame that adds nothing changes nothing: framing touches each block and nothing else.
    const bare = (_block: Block, node: ReactNode) => node;
    expect(page(d, { frame: bare })).toBe(page(d));
    expect(page(d, { edit, frame: bare })).toBe(page(d, { edit }));
  });

  it("keeps Paper's rule between blocks, from the same rule the look draws", () => {
    expect(blockLayoutCss("paper")).toContain(".ygp-main>section+section{border-top:1px solid var(--yg-hairline);padding-top:32px}");
    expect(FRAME_CSS).toContain(".ygp[data-look=paper] .ygp-main>.yge-block:has(>section)+.yge-block>section:not(.ygp-problem){border-top:1px solid var(--yg-hairline);padding-top:32px}");
  });
});

describe("the Blocks list", () => {
  it("lists every block in page order, presses the selected one, and won't select one the page doesn't draw", () => {
    const d = draft();
    const html = renderToStaticMarkup(createElement(BlockPicker, { draft: d, selectedId: idOf(d, "waitlist"), onSelect: noop, onEscape: noop }));
    const names = [...html.matchAll(/<span class="font-medium">([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(names).toEqual(["Hero", "Waitlist", "Count", "Proof", "FAQ", "Footer"]);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain(`aria-pressed="true"`);
    expect(html).toContain(SITE_EDITOR_WORDS.selectedBadge);
    // Proof and FAQ are empty in a first draft: not on the page, so they can't be selected, and say why.
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html.match(new RegExp(SITE_EDITOR_WORDS.emptyBlock, "g"))).toHaveLength(2);
    expect(html).not.toContain(SITE_EDITOR_WORDS.notShown);
    expect(html).toContain(SITE_EDITOR_WORDS.blocksNote);
    // Each button can be found again, to put the keyboard back on it when its block is let go.
    expect(html).toContain(`data-yge-pick="${idOf(d, "hero")}"`);
  });
});
