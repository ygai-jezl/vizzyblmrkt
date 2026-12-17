import { describe, expect, it } from "vitest";
import { firstDraft, fit } from "./firstDraft";
import { blockOf, findBlock, isBlockShown } from "./schema";

// Make a page's first draft comes from the idea's own words, with no model call.

const idea = {
  waitlistName: "Plants that tell you when they're thirsty",
  productName: "Fernhill Sensor",
  hideCounts: false,
  configurationStyleJson: { joinButtonLabel: "Save my place" },
};
const brand = { tenantName: "Fernhill Plants", look: { key: "friendly" } };

describe("firstDraft", () => {
  it("fills the Hero from the idea and the footer from the brand, in the brand's look", () => {
    const d = firstDraft(idea, brand, "en");
    expect(d.look).toBe("friendly");
    expect(blockOf(d, "hero")).toMatchObject({ eyebrow: "Fernhill Sensor", heading: "Plants that tell you when they're thirsty", lede: "", button: "Save my place" });
    expect(blockOf(d, "footer")).toMatchObject({ line: "Fernhill Plants", contact: "" });
  });

  it("takes the page language's default words for the Waitlist and Count", () => {
    const d = firstDraft(idea, brand, "en");
    expect(blockOf(d, "waitlist").heading).toBe("Be first in line");
    expect(findBlock(d, "count")!.line).toBe("Join {count} others");
  });

  it("starts Proof and FAQ empty, so they stay hidden until filled", () => {
    const d = firstDraft(idea, brand, "en");
    expect(isBlockShown(findBlock(d, "proof")!)).toBe(false);
    expect(isBlockShown(findBlock(d, "faq")!)).toBe(false);
  });

  it("uses Clean and the default join words when the brand and idea have none", () => {
    const d = firstDraft({ ...idea, productName: undefined, configurationStyleJson: {} }, { tenantName: "Fernhill Plants" }, "en");
    expect(d.look).toBe("clean");
    expect(blockOf(d, "hero").eyebrow).toBe("");
    expect(blockOf(d, "hero").button).toBe("Join the waitlist");
  });

  it("leaves the product name out when it repeats the heading", () => {
    const d = firstDraft({ ...idea, productName: "plants that tell you when they're thirsty" }, brand, "en");
    expect(blockOf(d, "hero").eyebrow).toBe("");
  });

  it("hides Count when the idea hides its counts, as today", () => {
    expect(findBlock(firstDraft({ ...idea, hideCounts: true }, brand, "en"), "count")!.hidden).toBe(true);
  });

  it("cuts a long heading at a word, within the limit", () => {
    const d = firstDraft({ ...idea, waitlistName: "word ".repeat(40) }, brand, "en");
    const heading = blockOf(d, "hero").heading;
    expect(heading.length).toBeLessThanOrEqual(90);
    expect(heading.endsWith("word")).toBe(true);
  });
});

describe("fit", () => {
  it("keeps short text and cuts long text", () => {
    expect(fit("  short  ", 10)).toBe("short");
    expect(fit("abcdefghijklmnop", 5)).toBe("abcde");
  });
});
