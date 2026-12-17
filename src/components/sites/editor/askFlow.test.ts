import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EDITOR_WORDS } from "@/lib/sites/vizzy/words";
import { AskBlock } from "./AskBlock";
import { ASK_MAX, askAfterSave, cleanAsk } from "./askFlow";
import { isSettled, settledNow, type SaveStatus } from "./autosave";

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
  const draw = (asking: boolean) =>
    renderToStaticMarkup(createElement(AskBlock, { blockId: "hero", blockName: "Hero", credits: 2, asking, onAsking: () => {}, onAsk: async () => "asked" as const }));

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
