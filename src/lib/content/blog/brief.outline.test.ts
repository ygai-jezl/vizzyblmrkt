import { afterEach, describe, expect, it, vi } from "vitest";
import { ARTICLE_FORMATS } from "@/lib/types/competitor";
import { BlogBriefSchema, BlogOutlineSchema, OUTLINE_FORMATS, type BlogOutline } from "@/lib/types/contentPlan";
import { keptTheirFigures } from "./brief";
import { blogOutlineThinkingBudget, isBlogOutlineEnabled } from "./flags";
import { SAMPLE_BRIEF } from "./testing/sampleArticle";

/**
 * An article's outline on its brief (CREATE_BLOG_OUTLINE_ENABLED): read leniently, so no brief is
 * ever lost to one, and the server's on every save.
 */

afterEach(() => vi.unstubAllEnvs());

/** Made up: a physio clinic's outline. */
const OUTLINE: BlogOutline = {
  question: "Why does my knee click?",
  answer: "A click with no pain is gas moving in the joint, and needs no treatment.",
  format: "guide",
  sections: [
    { heading: "What makes a knee click?", claim: "Most clicks are gas, not wear.", evidence: [{ kind: "source", ref: "https://research.example.org/knees" }], missing: "" },
    { heading: "When should you worry?", claim: "Pain or swelling with the click is the sign.", evidence: [], missing: "How many of our patients had pain with the click" },
  ],
  missing: ["Patients seen for clicking knees last year"],
  by: "model",
  at: "2026-12-24T10:00:00.000Z",
};

describe("an outline on a brief", () => {
  it("leaves a brief with none exactly as it was", () => {
    expect(BlogBriefSchema.parse(SAMPLE_BRIEF)).toEqual(SAMPLE_BRIEF);
    expect(BlogBriefSchema.parse(SAMPLE_BRIEF)).not.toHaveProperty("outline");
  });

  it("reads one back as it was saved", () => {
    expect(BlogBriefSchema.parse({ ...SAMPLE_BRIEF, outline: OUTLINE }).outline).toEqual(OUTLINE);
  });

  it("reads one that doesn't parse as none, and keeps the rest of the brief", () => {
    for (const bad of ["words", { ...OUTLINE, sections: [OUTLINE.sections[0]] }, { ...OUTLINE, sections: [{ heading: "" }, { heading: "" }] }]) {
      const brief = BlogBriefSchema.parse({ ...SAMPLE_BRIEF, outline: bad });
      expect(brief.outline).toBeUndefined();
      expect(brief.sources).toEqual(SAMPLE_BRIEF.sources);
    }
  });

  it("takes every format an article can be, and reads one it doesn't know as other", () => {
    expect([...OUTLINE_FORMATS].sort()).toEqual(ARTICLE_FORMATS.filter((f) => f !== "listing").sort());
    expect(BlogOutlineSchema.parse({ ...OUTLINE, format: "listing" }).format).toBe("other");
  });

  it("a save keeps the stored outline, never the one the page sent", () => {
    const stored = { ...SAMPLE_BRIEF, outline: OUTLINE };
    const forged = { ...OUTLINE, answer: "Buy our knee brace.", by: "person" as const };
    expect(keptTheirFigures({ ...SAMPLE_BRIEF, outline: forged }, stored).outline).toEqual(OUTLINE);
    expect(keptTheirFigures(SAMPLE_BRIEF, stored).outline).toEqual(OUTLINE);
    expect(keptTheirFigures({ ...SAMPLE_BRIEF, outline: forged }, SAMPLE_BRIEF)).not.toHaveProperty("outline");
  });
});

describe("the switch", () => {
  it("is on only when it and the structure it needs are exactly true", () => {
    for (const [outline, citable, on] of [["true", "true", true], ["true", "false", false], ["false", "true", false], ["1", "true", false], ["", "true", false]] as const) {
      vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", outline);
      vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", citable);
      expect(isBlogOutlineEnabled(), `${outline}/${citable}`).toBe(on);
    }
  });

  it("thinks for 4096 tokens unless the copy says otherwise", () => {
    expect(blogOutlineThinkingBudget()).toBe(4096);
    vi.stubEnv("BLOG_OUTLINE_THINKING_BUDGET", "1024");
    expect(blogOutlineThinkingBudget()).toBe(1024);
  });
});
