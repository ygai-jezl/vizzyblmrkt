import { describe, expect, it } from "vitest";
import type { TrayItem } from "@/lib/types/autopilot";
import { asksText, theirsOnBrief, trayAskLines } from "./trays";

const item = (text: string, kind: TrayItem["kind"]): TrayItem => ({ text, kind, reason: "fits", subject: null, you: null, them: kind === "theirs" ? "Rival" : null });

describe("What buyers ask from the trays", () => {
  const use = [item("Why do 73% of clinics lose patients?", "theirs"), item("Is 10 minutes enough for a first visit?", "paa"), item("clinic reviews", "also")];

  it("gives the lines, Google's searches said so, and the competitors' figures and words apart", () => {
    expect(trayAskLines(use)).toEqual(["Why do 73% of clinics lose patients?", "Is 10 minutes enough for a first visit?", "Also searched: clinic reviews"]);
    expect(theirsOnBrief(use)).toEqual({ theirFigures: ["73"], suggested: ["Why do 73% of clinics lose patients?"] });
  });

  it("cuts at whole lines, so a competitor's line is never cut part way", () => {
    const long = "x".repeat(5980);
    const lines = [long, "Why do 73% of clinics lose patients?", "Short?"];
    expect(asksText(lines)).toBe(`${long}\nShort?`);
    expect(asksText(lines).length).toBeLessThanOrEqual(6000);
    expect(asksText([])).toBe("");
  });
});
