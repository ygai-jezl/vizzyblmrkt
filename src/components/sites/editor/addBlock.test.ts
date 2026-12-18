import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { startingBlock, STARTING_WORD_KEYS } from "@/lib/sites/blocks/starting";
import { addBlock, freeBlockId, removeBlock, setHidden } from "@/lib/sites/blocks/order";
import { HIDEABLE_BLOCKS, VIZZY_BLOCK_KINDS, type Block, type HideableKind, type PageDraft } from "@/lib/sites/blocks/schema";
import { fullPage } from "@/lib/sites/blocks/testing/fullPage";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { SitePageView } from "@/components/admin/sites/SitePageView";
import { BlockPage } from "../blocks/BlockPage";
import type { BlockEdit } from "../blocks/edit";
import { BLOCK_PAGE_WORD_KEYS } from "../blocks/types";
import { AddBlockDrawer, addableKinds } from "./AddBlockDrawer";
import { BlockFrame } from "./BlockFrame";
import { BlockPicker } from "./BlockPicker";
import { BlockTools } from "./BlockTools";
import { barParts } from "./selection";
import { recordChange, redo, startHistory, undo } from "./undo";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

// Add a block, Hide, Show and Remove in the full editor (SITES_FULL_EDITOR_ENABLED).

const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const first = (): PageDraft => firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
const kit = KITS[0]![1];
const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
const words: Record<string, string> = { "page.howItWorks.heading": "How it works", "page.benefits.heading": "Why join", "page.leaderboard.heading": "Top referrers", "page.statusCheck.heading": "Check your place", "page.count.line": "{count} people have joined" };
const add = (d: PageDraft, kind: HideableKind, below: string | null = null) => addBlock(d, startingBlock(kind, (k) => words[k] ?? "", freeBlockId(d, kind)), below);
const order = (d: PageDraft) => d.blocks.map((b) => b.kind);
const idOf = (d: PageDraft, kind: Block["kind"]) => d.blocks.find((b) => b.kind === kind)!.id;
/** As the markup writes it. */
const esc = (text: string) => text.replace(/'/g, "&#x27;");
const noop = () => {};
const assertHouseStyle = (line: string) => expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);

describe("Add a block", () => {
  it("offers every block the page can have and doesn't, in the build's order", () => {
    expect(addableKinds(first())).toEqual(["problem", "how_it_works", "benefits", "image_band", "leaderboard", "status_check"]);
    expect(addableKinds(removeBlock(first(), idOf(first(), "faq")))).toEqual(["problem", "how_it_works", "benefits", "image_band", "faq", "leaderboard", "status_check"]);
    expect(addableKinds(fullPage("paper"))).toEqual([]);
    const html = renderToStaticMarkup(createElement(AddBlockDrawer, { draft: fullPage("paper"), leaderboard: true, onAdd: noop }));
    expect(html).toContain(W.addAllOn);
    expect(html).not.toContain("data-yge-add=");
  });

  it("says what each block shows, in the house style", () => {
    const html = renderToStaticMarkup(createElement(AddBlockDrawer, { draft: first(), leaderboard: true, onAdd: noop }));
    for (const kind of addableKinds(first())) {
      expect(html).toContain(`data-yge-add="${kind}"`);
      expect(html).toContain(W.blockLines[kind]);
    }
    for (const kind of HIDEABLE_BLOCKS as readonly HideableKind[]) assertHouseStyle(W.blockLines[kind]);
    for (const line of [W.addNote, W.addAllOn, W.leaderboardNone, W.hiddenSay("Problem"), W.shownSay("Problem"), W.removedSay("Problem"), W.addedSay("Problem", "Hero")]) assertHouseStyle(line);
  });

  it("won't add a Leaderboard while the idea has none, and says why", () => {
    const off = renderToStaticMarkup(createElement(AddBlockDrawer, { draft: first(), leaderboard: false, onAdd: noop }));
    expect(off).toContain(`data-yge-add="leaderboard" disabled="" aria-describedby="yge-add-leaderboard-none"`);
    expect(off).toContain(`id="yge-add-leaderboard-none"`);
    expect(off).toContain(esc(W.leaderboardNone));
    expect(off.match(/disabled=""/g)).toHaveLength(1);
    const on = renderToStaticMarkup(createElement(AddBlockDrawer, { draft: first(), leaderboard: true, onAdd: noop }));
    expect(on).not.toContain(`disabled=""`);
    expect(on).not.toContain(esc(W.leaderboardNone));
  });

  it("puts a new block below the selected one, or above the Footer", () => {
    expect(order(add(first(), "problem", idOf(first(), "hero")))).toEqual(["hero", "problem", "waitlist", "count", "proof", "faq", "footer"]);
    expect(order(add(first(), "problem"))).toEqual(["hero", "waitlist", "count", "proof", "faq", "problem", "footer"]);
    expect(order(add(first(), "problem", idOf(first(), "footer")))).toEqual(["hero", "waitlist", "count", "proof", "faq", "problem", "footer"]);
    // Removed and added again, it comes back below the block it was added under.
    const back = add(removeBlock(first(), idOf(first(), "faq")), "faq", idOf(first(), "waitlist"));
    expect(order(back)).toEqual(["hero", "waitlist", "faq", "count", "proof", "footer"]);
  });

  it("starts a new block with its words from the page's language, which the editor is given", () => {
    for (const key of STARTING_WORD_KEYS) expect(BLOCK_PAGE_WORD_KEYS).toContain(key);
    const how = add(first(), "how_it_works").blocks.find((b) => b.kind === "how_it_works")!;
    expect(how).toMatchObject({ heading: "How it works", hidden: false });
  });

  it("draws a new block in place, ready to type in, so the keyboard can go to its first field", () => {
    const edit: BlockEdit = (f) => createElement("span", { contentEditable: "plaintext-only", suppressContentEditableWarning: true, "data-field": `${f.blockId}.${f.path}` }, f.value);
    const frame = (block: Block, node: ReactNode) => BlockFrame({ block, selected: false, onSelect: noop, onEscape: noop, children: node });
    for (const kind of addableKinds(first())) {
      if (kind === "leaderboard") continue; // drawn with the idea's rows, as the editor's parts carry them
      const d = add(first(), kind, idOf(first(), "waitlist"));
      const id = d.blocks[2]!.id;
      const html = renderToStaticMarkup(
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
          status: { link: null, open: createElement("form", { "aria-label": "Check" }) },
          footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null },
          edit,
          frame,
        }),
      );
      const start = html.indexOf(`data-yge-block="${id}"`);
      expect(start, kind).toBeGreaterThan(-1);
      const next = html.indexOf("data-yge-block=", start + 1);
      const own = html.slice(start, next < 0 ? undefined : next);
      if (kind !== "status_check") expect(own, kind).toContain("contenteditable");
    }
  });
});

describe("Hide, Show and Remove", () => {
  it("are on the bar for every block but the Hero, the Waitlist and the Footer", () => {
    const d = fullPage("paper");
    const bar = (kind: Block["kind"]) => renderToStaticMarkup(createElement(BlockTools, { draft: d, blockId: d.blocks.find((b) => b.kind === kind)!.id, onMove: noop, onHide: noop, onRemove: noop }));
    for (const kind of HIDEABLE_BLOCKS) {
      expect(bar(kind)).toContain(`data-yge-tool="hide">${W.hide}</button>`);
      expect(bar(kind)).toContain(`data-yge-tool="remove">${W.remove}</button>`);
    }
    expect(bar("waitlist")).not.toContain("data-yge-tool=\"hide\"");
    expect(bar("waitlist")).not.toContain("data-yge-tool=\"remove\"");
    expect(bar("hero")).toBe("");
  });

  it("Hide keeps every word, and Show brings the block back as it was", () => {
    const d = fullPage("paper");
    const hidden = setHidden(d, "benefits", true);
    const was = d.blocks.find((b) => b.id === "benefits")!;
    expect(hidden.blocks.find((b) => b.id === "benefits")).toEqual({ ...was, hidden: true });
    expect(setHidden(hidden, "benefits", false)).toEqual(d);
    // Show is in the list, on the hidden block only, named for it.
    const html = renderToStaticMarkup(createElement(BlockPicker, { draft: hidden, selectedId: null, onSelect: noop, onEscape: noop, onMove: noop, onShow: noop }));
    expect(html.match(/data-yge-show=/g)).toHaveLength(1);
    expect(html).toContain(`data-yge-show="benefits" aria-label="${W.showBlockLabel("Benefits")}"`);
    // Not without the full editor.
    expect(renderToStaticMarkup(createElement(BlockPicker, { draft: hidden, selectedId: null, onSelect: noop, onEscape: noop }))).not.toContain("data-yge-show");
  });

  it("Remove takes the block off the page and back to Add a block, and Undo brings it back with its words", () => {
    const d = fullPage("paper");
    let h = startHistory(d);
    h = recordChange(h, removeBlock(h.present, "faq"), 0);
    expect(order(h.present)).not.toContain("faq");
    expect(addableKinds(h.present)).toEqual(["faq"]);
    h = undo(h);
    expect(h.present).toBe(d);
    expect(order(redo(h).present)).not.toContain("faq");
  });
});

describe("the bar", () => {
  const block = (kind: Block["kind"]) => fullPage("paper").blocks.find((b) => b.kind === kind)!;

  it("asks Vizzy only about the blocks Vizzy knows", () => {
    for (const b of fullPage("paper").blocks) {
      const vizzyKnows = (VIZZY_BLOCK_KINDS as readonly string[]).includes(b.kind);
      expect(barParts({ block: b, full: true, vizzy: true, shell: true }).ask, b.kind).toBe(vizzyKnows);
    }
    expect(barParts({ block: block("faq"), full: true, vizzy: false, shell: true }).ask).toBe(false);
    expect(barParts({ block: block("faq"), full: true, vizzy: true, shell: false }).ask).toBe(false);
  });

  it("has tools only in the full editor, and none on the Hero and the Footer", () => {
    expect(barParts({ block: block("problem"), full: true, vizzy: false, shell: false })).toEqual({ ask: false, tools: true });
    expect(barParts({ block: block("hero"), full: true, vizzy: true, shell: true })).toEqual({ ask: true, tools: false });
    expect(barParts({ block: block("footer"), full: true, vizzy: false, shell: false })).toEqual({ ask: false, tools: false });
    expect(barParts({ block: block("faq"), full: false, vizzy: true, shell: true })).toEqual({ ask: true, tools: false });
  });
});

describe("the editor", () => {
  const editor = (full: boolean, leaderboard: string[] | null = null) =>
    renderToStaticMarkup(
      createElement(SitePageView, {
        initial: { campaignId: "c1", look: "paper", draft: first(), checks: [], draftChanged: false, updatedAt: "2026-12-01T00:00:00.000Z", liveVersion: null, liveSince: null, versions: [], exploring: false, takenDown: false },
        parts: {
          tokens,
          locale: "en",
          dir: "ltr",
          brandName: "Fernhill Plants",
          words,
          count: "12",
          notes: [],
          form: null,
          status: null,
          leaderboard: leaderboard?.map((name, i) => ({ rank: i + 1, name, referrals: "1 referral" })) ?? null,
          footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null },
        },
        one: "idea",
        canEdit: true,
        address: "https://fernhill.example/p",
        previewUrl: "https://fernhill.example/preview",
        startEditing: true,
        full,
      }),
    );

  it("shows Add a block only with the switch on, with the Leaderboard as the idea allows", () => {
    expect(editor(false)).not.toContain("data-yge-add");
    expect(editor(false)).not.toContain(W.addTitle);
    expect(editor(true)).toContain(W.addTitle);
    expect(editor(true)).toContain(`data-yge-add="leaderboard" disabled=""`);
    expect(editor(true, ["Ada L."])).not.toContain(`data-yge-add="leaderboard" disabled=""`);
  });
});
