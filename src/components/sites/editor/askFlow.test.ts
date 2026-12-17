import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import type { PageDraft } from "@/lib/sites/blocks/schema";
import { EDITOR_WORDS } from "@/lib/sites/vizzy/words";
import type { PageCheck } from "@/lib/types/sitePage";
import { CheckRow } from "@/components/admin/sites/ChecksList";
import { AskBlock } from "./AskBlock";
import { ASK_MAX, askAfterSave, blockToFix, cleanAsk } from "./askFlow";
import { isSettled, settledNow, waiterStep, type SaveStatus } from "./autosave";

const words = (ask: string) => EDITOR_WORDS.askWords("Hero", "Rare plant box", ask);

describe("asking Vizzy about a block", () => {
  it("waits for every change to save, then sends the block, the idea and the ask", async () => {
    let settle: (s: SaveStatus) => void = () => {};
    const whenSaved = vi.fn(() => new Promise<SaveStatus>((r) => (settle = r)));
    const send = vi.fn();
    const asked = askAfterSave({ text: "  Shorter,\n and say the pot goes back free ", whenSaved, send, words });
    await Promise.resolve();
    expect(whenSaved).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    settle("saved");
    expect(await asked).toBe("asked");
    expect(send).toHaveBeenCalledWith("On the Hero block of Rare plant box's page: Shorter, and say the pot goes back free");
  });

  it("asks nothing when a change won't save, and says why", async () => {
    for (const status of ["failed", "invalid", "conflict"] as const) {
      const send = vi.fn();
      expect(await askAfterSave({ text: "Shorter", whenSaved: async () => status, send, words })).toBe(status);
      expect(send).not.toHaveBeenCalled();
      expect(EDITOR_WORDS.notSaved[status]).toMatch(/\.$/);
    }
  });

  it("sends nothing and says nothing for an ask let go while it waited", async () => {
    for (const status of ["saved", "failed"] as const) {
      const send = vi.fn();
      expect(await askAfterSave({ text: "Shorter", whenSaved: async () => status, send, words, wanted: () => false })).toBe("cancelled");
      expect(send).not.toHaveBeenCalled();
    }
    expect(await askAfterSave({ text: "Shorter", whenSaved: async () => "saved", send: vi.fn(), words, wanted: () => true })).toBe("asked");
  });

  it("does nothing for an empty ask, not even a save", async () => {
    const whenSaved = vi.fn(async () => "saved" as const);
    const send = vi.fn();
    expect(await askAfterSave({ text: " \n ", whenSaved, send, words })).toBe("empty");
    expect(whenSaved).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps an ask to one line and to its limit", () => {
    expect(cleanAsk("a\n\nb\tc")).toBe("a b c");
    expect(cleanAsk("x".repeat(ASK_MAX + 50))).toHaveLength(ASK_MAX);
  });

  it("sends words Vizzy's instructions know", () => {
    const instruction = readFileSync(join(process.cwd(), "agents/root_agent/sub_agents/campaign_ops/prompts/instruction.py"), "utf8");
    expect(instruction).toContain(`"${words("...")}"`);
  });
});

describe("waiting for a save", () => {
  it("settles on saved, failed, a field that won't save or someone else's change", () => {
    expect((["saved", "failed", "invalid", "conflict"] as const).every(isSettled)).toBe(true);
    expect(isSettled("waiting")).toBe(false);
    expect(isSettled("saving")).toBe(false);
  });

  it("after each step, answers when settled, sends a change still waiting at once, and waits on a save on its way", () => {
    expect(waiterStep("saved")).toBe("answer");
    expect(waiterStep("failed")).toBe("answer");
    expect(waiterStep("invalid")).toBe("answer");
    expect(waiterStep("conflict")).toBe("answer");
    expect(waiterStep("waiting")).toBe("send");
    expect(waiterStep("saving")).toBe("wait");
  });

  it("answers at once only when there is nothing to send; a failed save is tried again first", () => {
    expect(settledNow("saved")).toBe("saved");
    expect(settledNow("invalid")).toBe("invalid");
    expect(settledNow("conflict")).toBe("conflict");
    expect(settledNow("failed")).toBeNull();
    expect(settledNow("waiting")).toBeNull();
    expect(settledNow("saving")).toBeNull();
  });
});

describe("the bar and the ask box", () => {
  const draw = (asking: boolean, problem: string | null = null) =>
    renderToStaticMarkup(createElement(AskBlock, { blockId: "hero", blockName: "Hero", credits: 2, asking, problem, onAsking: () => {}, onAsk: async () => "asked" as const }));

  it("says why the last ask didn't go, in the box, only when the editor says so", () => {
    expect(draw(true, EDITOR_WORDS.notSaved.failed)).toContain(`role="alert" class="yge-ask-problem">${EDITOR_WORDS.notSaved.failed.replace(/'/g, "&#x27;")}`);
    expect(draw(true)).not.toContain('role="alert"');
  });

  it("shows Ask Vizzy about this block, closed", () => {
    const html = draw(false);
    expect(html).toContain(EDITOR_WORDS.askButton);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("<form");
  });

  it("opens a labelled box with the price, which keeps its own Undo", () => {
    const html = draw(true);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain(`<label for="yge-ask-hero-text">What should change in the Hero?</label>`);
    expect(html).toContain('data-yge-own-undo=""');
    expect(html).toContain(`maxLength="${ASK_MAX}"`);
    expect(html).toContain("A change costs 2 credits.");
    expect(EDITOR_WORDS.askNote(1)).toContain("A change costs 1 credit.");
    // Ask stays off until something is typed.
    expect(html).toMatch(/<button type="submit" disabled="">Ask<\/button>/);
  });
});

describe("Fix with Vizzy", () => {
  const draft = firstDraft({ waitlistName: "Rare plant box", productName: "Fernhill", hideCounts: false, configurationStyleJson: {} }, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
  const idOf = (kind: string) => draft.blocks.find((b) => b.kind === kind)!.id;
  const check = (over: Partial<PageCheck>): PageCheck => ({ code: "house_words", blockId: idOf("hero"), stops: false, message: "The heading in Hero has a dash as punctuation or a phrase that reads as written by AI. Reword it.", ...over });

  it("asks about the block a house words advice names", () => {
    expect(blockToFix(check({}), draft)?.kind).toBe("hero");
    expect(blockToFix(check({ blockId: idOf("faq") }), draft)?.kind).toBe("faq");
  });

  it("never on a quote, on another check, on something that stops, or on a block that isn't there", () => {
    expect(blockToFix(check({ blockId: idOf("proof") }), draft)).toBeNull();
    expect(blockToFix(check({ code: "weight", blockId: null }), draft)).toBeNull();
    expect(blockToFix(check({ code: "heading", stops: true }), draft)).toBeNull();
    expect(blockToFix(check({ blockId: "gone" }), draft)).toBeNull();
  });

  it("never on a block the person added, which Vizzy doesn't write", () => {
    const problem = { id: "b_added", kind: "problem", hidden: false, heading: "Plants die \u2014 fast", body: "" } as const;
    const arranged = { ...draft, blocks: [...draft.blocks.slice(0, 2), problem, ...draft.blocks.slice(2)] } as PageDraft;
    expect(blockToFix(check({ blockId: "b_added" }), arranged)).toBeNull();
    expect(blockToFix(check({}), arranged)?.kind).toBe("hero");
  });

  it("sends the advice with the block, the way Ask does", () => {
    const sent = EDITOR_WORDS.askWords("Hero", "Rare plant box", EDITOR_WORDS.fixAsk(check({}).message));
    expect(sent).toBe("On the Hero block of Rare plant box's page: The heading in Hero has a dash as punctuation or a phrase that reads as written by AI. Reword it. Keep what it says.");
  });

  it("shows the button only on a row that has a fix", () => {
    const row = (fix?: () => void) => renderToStaticMarkup(createElement(CheckRow, { check: check({}), fix }));
    expect(row(() => {})).toContain(EDITOR_WORDS.fix);
    expect(row()).not.toContain(EDITOR_WORDS.fix);
  });
});
