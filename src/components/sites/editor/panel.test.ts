import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BLOCK_LIMITS, HIDEABLE_BLOCKS, PageDraftSchema, type PageDraft } from "@/lib/sites/blocks/schema";
import { fullPage } from "@/lib/sites/blocks/testing/fullPage";
import { SITE_EDITOR_WORDS as W, sitePageLine } from "@/lib/sites/words";
import { BlockPanel, panelFieldId, type PanelActions } from "./BlockPanel";
import { addEntry, moveEntryUp, removeEntry, setField, setHidden } from "./draftEdits";

// Every field in the full editor's panel (SITES_FULL_EDITOR_ENABLED): the five new blocks, and the
// steps and benefits kept within two to four, all by keyboard.

const noop: PanelActions = { field: () => {}, hidden: () => {}, addQuote: () => {}, removeQuote: () => {}, addQuestion: () => {}, removeQuestion: () => {}, addEntry: () => {}, removeEntry: () => {}, moveEntryUp: () => {} };
const panel = (draft: PageDraft) => renderToStaticMarkup(createElement(BlockPanel, { draft, problems: [], on: noop }));
const esc = (text: string) => text.replace(/'/g, "&#x27;");
const steps = (d: PageDraft) => d.blocks.find((b) => b.kind === "how_it_works")!;
const count = (d: PageDraft) => {
  const b = steps(d);
  return b.kind === "how_it_works" ? b.steps.length : -1;
};
/** fullPage with How it works cut down to `n` steps. */
const withSteps = (n: number) => {
  let d = fullPage("paper");
  while (count(d) > n) d = removeEntry(d, "how_it_works", 0);
  return d;
};

describe("the panel's new blocks", () => {
  it("labels every input, with its limit", () => {
    const html = panel(fullPage("paper"));
    const controls = [...html.matchAll(/<(input|textarea)[^>]*\bid="([^"]+)"[^>]*>/g)];
    expect(controls.length).toBeGreaterThan(30);
    for (const [whole, , id] of controls) {
      expect(html, id).toContain(`<label for="${id}"`);
      expect(whole, id).toMatch(/maxLength="\d+"/);
    }
    // No checkbox without a label around it.
    for (const box of html.matchAll(/<input type="checkbox"[^>]*>/g)) expect(html.slice(html.lastIndexOf("<label", box.index), box.index)).toContain("<label");
  });

  it("has every field of the five, with the schema's limits", () => {
    const html = panel(fullPage("paper"));
    const field = (blockId: string, path: string, max: number) => expect(html).toMatch(new RegExp(`id="${panelFieldId(blockId, path)}"[^>]*maxLength="${max}"`));
    field("problem", "heading", BLOCK_LIMITS.sectionHeading);
    field("problem", "body", BLOCK_LIMITS.paragraph);
    field("how_it_works", "heading", BLOCK_LIMITS.sectionHeading);
    field("how_it_works", "steps.3.title", BLOCK_LIMITS.stepTitle);
    field("how_it_works", "steps.3.line", BLOCK_LIMITS.stepLine);
    field("benefits", "items.0.title", BLOCK_LIMITS.benefitTitle);
    field("benefits", "items.0.line", BLOCK_LIMITS.benefitLine);
    field("leaderboard", "heading", BLOCK_LIMITS.shortHeading);
    field("leaderboard", "line", BLOCK_LIMITS.shortLine);
    field("status_check", "heading", BLOCK_LIMITS.shortHeading);
    field("status_check", "line", BLOCK_LIMITS.shortLine);
    expect(html).toContain(esc(W.leaderboardNote));
    expect(html).toContain(W.statusNote);
  });

  it("shows and hides every block that can be hidden", () => {
    const d = fullPage("paper");
    expect(panel(d).match(new RegExp(W.show, "g"))).toHaveLength(HIDEABLE_BLOCKS.length);
    const hidden = setHidden(d, "benefits", true);
    expect(panel(hidden)).toContain(esc(W.hiddenNote));
    expect(panel(hidden)).not.toContain(`id="${panelFieldId("benefits", "items.0.title")}"`);
  });
});

describe("steps and benefits", () => {
  it("add up to four and remove down to two", () => {
    const four = fullPage("paper");
    expect(count(four)).toBe(BLOCK_LIMITS.steps);
    expect(addEntry(four, "how_it_works")).toBe(four);
    const two = withSteps(2);
    expect(count(two)).toBe(BLOCK_LIMITS.stepsMin);
    expect(removeEntry(two, "how_it_works", 0)).toBe(two);
    expect(count(addEntry(two, "how_it_works"))).toBe(3);
    // Every one of them still saves.
    for (const d of [two, addEntry(two, "how_it_works"), four]) expect(PageDraftSchema.safeParse(d).success).toBe(true);
    // The same for Benefits, and nothing for a block without a list.
    const b = removeEntry(removeEntry(four, "benefits", 0), "benefits", 0);
    expect(removeEntry(b, "benefits", 0)).toBe(b);
    expect(addEntry(four, "problem")).toBe(four);
  });

  it("move a step up, its words with it", () => {
    const d = setField(setField(withSteps(3), "how_it_works", "steps.0.title", "Push it in"), "how_it_works", "steps.2.title", "Read your phone");
    const moved = moveEntryUp(d, "how_it_works", 2);
    const titles = (x: PageDraft) => {
      const b = steps(x);
      return b.kind === "how_it_works" ? b.steps.map((s) => s.title.replace(/\.+$/, "")) : [];
    };
    expect(titles(moved)[1]).toBe("Read your phone");
    expect(titles(moved)[2]).toBe(titles(d)[1]);
    expect(moveEntryUp(d, "how_it_works", 0)).toBe(d);
    expect(moveEntryUp(d, "how_it_works", 9)).toBe(d);
  });

  it("offer Add, Move up and Remove only where each can go, as buttons", () => {
    const html = (n: number) => panel(withSteps(n));
    const step = (key: string, n: number) => sitePageLine(key, { n });
    // Four: no Add; three Move up (not on the first); Remove on each.
    expect(html(4)).not.toContain(W.addStep);
    expect(html(4)).toContain(W.stepsFull);
    expect(html(4)).not.toContain(step(W.moveStepUp, 1));
    expect(html(4)).toContain(step(W.moveStepUp, 4));
    expect(html(4)).toContain(step(W.removeStep, 4));
    // Two: Add, no Remove, and the reason.
    expect(html(2)).toContain(W.addStep);
    expect(html(2)).not.toContain(step(W.removeStep, 1));
    expect(html(2)).toContain(W.stepsFew);
    // Each is a button, and Move up can be found again to keep the keyboard on the step it moved.
    expect(html(3)).toMatch(new RegExp(`<button[^>]*id="${panelFieldId("how_it_works", "steps.2")}-up"[^>]*>${step(W.moveStepUp, 3)}</button>`));
  });
});
