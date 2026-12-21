import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { VIZZY_PANEL_WORDS } from "./vizzyPanelWords";

describe("the Vizzy panel's size words", () => {
  it("use no dashes as punctuation and none of the AI tells", () => {
    for (const [where, text] of Object.entries(VIZZY_PANEL_WORDS)) {
      expect(dashesIn(text), where).toEqual([]);
      expect(aiTellsIn(text), where).toEqual([]);
    }
  });

  it("name the buttons in plain words, as the task asked for Full screen", () => {
    expect(VIZZY_PANEL_WORDS.split).toBe("Split screen");
    expect(VIZZY_PANEL_WORDS.full).toBe("Full screen");
    for (const key of ["split", "full", "side", "exitFull", "edge", "letGo"] as const) expect(VIZZY_PANEL_WORDS[key], key).not.toMatch(/\.$/);
    expect(VIZZY_PANEL_WORDS.edgeHint).toMatch(/\.$/);
  });
});
