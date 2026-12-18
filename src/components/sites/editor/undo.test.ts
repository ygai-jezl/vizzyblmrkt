import { describe, expect, it } from "vitest";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { sameDraftWords } from "@/components/admin/sites/SitePageView";
import { setField } from "./draftEdits";
import { adoptFromServer, canRedo, canUndo, JOIN_MS, recordChange, redo, startHistory, undo, undoKey, UNDO_LIMIT } from "./undo";

// The editor's undo: a burst of typing in one field is one step; choices are steps of their own.

describe("undo", () => {
  it("takes back a burst of typing in one field as one step", () => {
    let h = startHistory("");
    h = recordChange(h, "P", 0, "hero.heading");
    h = recordChange(h, "Pl", 200, "hero.heading");
    h = recordChange(h, "Pla", 400, "hero.heading");
    expect(h.present).toBe("Pla");
    h = undo(h);
    expect(h.present).toBe("");
    expect(canUndo(h)).toBe(false);
  });

  it("starts a new step after a pause, or in another field", () => {
    let h = startHistory("a");
    h = recordChange(h, "ab", 0, "hero.heading");
    h = recordChange(h, "abc", JOIN_MS + 1, "hero.heading");
    h = recordChange(h, "abcd", JOIN_MS + 2, "hero.lede");
    expect(undo(h).present).toBe("abc");
    expect(undo(undo(h)).present).toBe("ab");
    expect(undo(undo(undo(h))).present).toBe("a");
  });

  it("never joins a choice to the typing before it", () => {
    let h = startHistory("a");
    h = recordChange(h, "ab", 0, "hero.heading");
    h = recordChange(h, "ab|bold", 10);
    h = recordChange(h, "ab|bold!", 20, "hero.heading");
    expect(undo(h).present).toBe("ab|bold");
    expect(undo(undo(h)).present).toBe("ab");
  });

  it("puts a step back with redo, and a new change clears what redo had", () => {
    let h = startHistory(1);
    h = recordChange(h, 2, 0);
    h = recordChange(h, 3, 10);
    h = undo(h);
    expect(canRedo(h)).toBe(true);
    expect(redo(h).present).toBe(3);
    h = recordChange(h, 4, 20);
    expect(canRedo(h)).toBe(false);
    expect(undo(h).present).toBe(2);
  });

  it("ignores a change to the same value, and an undo or redo with nothing to do", () => {
    const h = startHistory("same");
    expect(recordChange(h, "same", 0)).toBe(h);
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
  });

  it("keeps at most the limit", () => {
    let h = startHistory(0);
    for (let i = 1; i <= UNDO_LIMIT + 20; i++) h = recordChange(h, i, i * 10);
    expect(h.past).toHaveLength(UNDO_LIMIT);
    expect(h.past[0]).toBe(20);
  });
});

describe("undoKey", () => {
  const press = (key: string, more: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
    undoKey({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...more });

  it("reads Ctrl or Cmd Z as undo, with Shift or Ctrl Y as redo", () => {
    expect(press("z", { metaKey: true })).toBe("undo");
    expect(press("z", { ctrlKey: true })).toBe("undo");
    expect(press("Z", { metaKey: true, shiftKey: true })).toBe("redo");
    expect(press("y", { ctrlKey: true })).toBe("redo");
  });

  it("leaves every other key alone", () => {
    expect(press("z")).toBeNull();
    expect(press("y", { metaKey: true })).toBeNull();
    expect(press("z", { metaKey: true, altKey: true })).toBeNull();
    expect(press("a", { ctrlKey: true })).toBeNull();
  });
});

describe("Vizzy's change arriving", () => {
  const idea = { waitlistName: "Rare plant box", productName: "Fernhill", hideCounts: false, configurationStyleJson: {} };
  const mine = setField(firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en"), "hero", "lede", "My words.");
  // What the server sends back: the same draft read again, a new object.
  const again = JSON.parse(JSON.stringify(mine)) as typeof mine;
  const vizzys = setField(again, "hero", "lede", "Vizzy's words.");

  it("is a step of its own: Undo brings back the words from before, Redo puts Vizzy's back", () => {
    let h = recordChange(startHistory(firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en")), mine, 1_000, "hero.lede");
    h = adoptFromServer(h, vizzys, 1_100, sameDraftWords);
    expect(h.present).toBe(vizzys);
    expect(h.joinKey).toBeNull();
    const back = undo(h);
    expect(back.present).toBe(mine);
    expect(redo(back).present).toBe(vizzys);
  });

  it("doesn't join the typing before it, even straight after", () => {
    const h = adoptFromServer(recordChange(startHistory(again), mine, 1_000, "hero.lede"), vizzys, 1_001, sameDraftWords);
    expect(h.past).toHaveLength(2);
  });

  it("changes nothing when the draft is the one the editor has", () => {
    const h = recordChange(startHistory(again), mine, 1_000);
    expect(adoptFromServer(h, JSON.parse(JSON.stringify(mine)), 2_000, sameDraftWords)).toBe(h);
    expect(sameDraftWords(mine, vizzys)).toBe(false);
  });

  it("drops what Redo could put back, as any change does", () => {
    const h = undo(recordChange(startHistory(again), mine, 1_000));
    expect(canRedo(h)).toBe(true);
    expect(canRedo(adoptFromServer(h, vizzys, 2_000, sameDraftWords))).toBe(false);
  });
});
