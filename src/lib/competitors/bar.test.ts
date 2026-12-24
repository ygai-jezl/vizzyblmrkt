import { describe, expect, it, vi } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import { BlogTheirCoverageSchema } from "@/lib/types/contentPlan";
import { BAR_LINE_CHARS, BAR_MS, barArticles, barRange, keepBarLine, theirBar } from "./bar";
import type { FoundArticle } from "./planning";

/** Made up articles of a physio clinic's competitors. */
const found = (over: Partial<FoundArticle> = {}): FoundArticle => ({
  id: "a1",
  competitor: "Knee Co",
  title: "Knee Co's 7 reasons knees click",
  url: "https://kneeco.test/blog/click",
  publishedAt: "2026-11-02",
  points: ["Clicking without pain is usually harmless", "Strengthen the quads first"],
  headings: ["Why knees click", "When to see someone"],
  format: "how_to",
  angle: "Most clicking is harmless",
  words: 1400,
  sections: 6,
  evidence: { outside: 2, own: 1 },
  sources: 3,
  ...over,
});

const THREE = [
  found(),
  found({ id: "a2", competitor: "Rival", title: "Rival on clicking", url: "https://rival.test/a2", format: "list", words: 1100, sections: 5, evidence: { outside: 0, own: 3 }, sources: 0 }),
  // Read through Google: its depth and evidence aren't known.
  found({ id: "a3", competitor: "Joint Lab", title: "Joint Lab explains", url: "https://jointlab.test/a3", words: null, sections: 0, evidence: null, sources: null }),
];

describe("barArticles", () => {
  it("labels their articles A to E with their format, angle, points and evidence counts, and none of their names, titles, headings or addresses", () => {
    const text = barArticles(THREE);
    expect(text.split("\n")).toEqual([
      "A: How to. Angle: Most clicking is harmless. Points: Clicking without pain is usually harmless; Strengthen the quads first. Evidence: 2 figures backed by an outside page, 1 from their own data or customers, 3 sources linked.",
      "B: List. Angle: Most clicking is harmless. Points: Clicking without pain is usually harmless; Strengthen the quads first. Evidence: 0 figures backed by an outside page, 3 from their own data or customers, 0 sources linked.",
      "C: How to. Angle: Most clicking is harmless. Points: Clicking without pain is usually harmless; Strengthen the quads first. Evidence: not known.",
    ]);
    expect(text).not.toMatch(/Knee Co|Rival|Joint Lab|7 reasons|Why knees click|\.test/);
  });

  it("reads 5 at most", () => {
    const many = Array.from({ length: 7 }, (_, i) => found({ id: `m${i}` }));
    expect(barArticles(many).split("\n").map((l) => l[0])).toEqual(["A", "B", "C", "D", "E"]);
  });
});

describe("barRange", () => {
  it("gives the fewest and most of what is known, and null when nothing is", () => {
    expect(barRange([1400, null, 1100, 0])).toEqual({ min: 1100, max: 1400 });
    expect(barRange([6])).toEqual({ min: 6, max: 6 });
    expect(barRange([null, 0])).toBeNull();
    expect(barRange([])).toBeNull();
  });
});

describe("keepBarLine", () => {
  const names = ["Knee Co", "Rival"];

  it("keeps a plain line in our words, with dashes turned to commas", () => {
    expect(keepBarLine("  Most say clicking is harmless and point to strength work.  ", names)).toBe("Most say clicking is harmless and point to strength work.");
    expect(keepBarLine("Most say it is harmless — and stop there.", names)).toBe("Most say it is harmless, and stop there.");
    expect(keepBarLine("Most say it is harmless - and stop there.", names)).toBe("Most say it is harmless, and stop there.");
  });

  it("drops a line holding a figure, a competitor's name or an article's letter", () => {
    expect(keepBarLine("Most cite a 40% drop in pain.", names)).toBe("");
    expect(keepBarLine("Some quote $2,000 treatment costs.", names)).toBe("");
    expect(keepBarLine("Only knee co backs it with a study.", names)).toBe("");
    expect(keepBarLine("Rival's guide leans on its own patients.", names)).toBe("");
    expect(keepBarLine("Article B leans on its own patients.", names)).toBe("");
    // A name inside another word is not that name.
    expect(keepBarLine("They rarely give rivalling views.", names)).toBe("They rarely give rivalling views.");
  });

  it("drops a line that is too long rather than cutting it, and anything not text", () => {
    expect(keepBarLine("word ".repeat(60), names)).toBe("");
    expect(keepBarLine("a".repeat(BAR_LINE_CHARS), names)).toBe("a".repeat(BAR_LINE_CHARS));
    expect(keepBarLine(42, names)).toBe("");
    expect(keepBarLine(null, names)).toBe("");
  });
});

describe("theirBar", () => {
  const now = () => new Date("2026-12-24T10:00:00.000Z");
  const answer = (json: unknown) => vi.fn(async () => JSON.stringify(json));

  it("writes what they argue and their evidence, counts their depth in code, and meters the call under the caller's usage", async () => {
    const generate = answer({ argue: "Most say clicking without pain is harmless and point to strength work.", evidence: "Most lean on their own patients, few on outside studies." });
    const bar = await theirBar(THREE, { question: "Why do my knees click?", usage: NO_USAGE }, { generate, now });
    expect(bar).toEqual({
      argue: "Most say clicking without pain is harmless and point to strength work.",
      evidence: "Most lean on their own patients, few on outside studies.",
      sections: { min: 5, max: 6 },
      words: { min: 1100, max: 1400 },
      from: 3,
      at: "2026-12-24T10:00:00.000Z",
    });
    const [prompt, opts] = generate.mock.calls[0] as unknown as [string, { timeoutMs: number; json: boolean; usage: unknown }];
    expect(prompt).toContain("Why do my knees click?");
    expect(prompt).toContain("A: How to.");
    expect(prompt).not.toMatch(/Knee Co|Rival|Joint Lab|kneeco\.test/);
    expect(opts).toMatchObject({ timeoutMs: BAR_MS, json: true, usage: NO_USAGE });
    // What research keeps on the brief reads back the same.
    expect(BlogTheirCoverageSchema.parse({ points: [], pages: [], at: "", bar }).bar).toEqual(bar);
  });

  it("keeps the line it can and leaves the other empty", async () => {
    const bar = await theirBar(THREE, { question: "Why do my knees click?", usage: NO_USAGE }, { generate: answer({ argue: "Knee Co says it is harmless.", evidence: "Most lean on their own patients." }), now });
    expect(bar).toMatchObject({ argue: "", evidence: "Most lean on their own patients." });
  });

  it("is no bar when neither line can be kept, the answer isn't JSON, the call fails or nothing was found", async () => {
    const q = { question: "Why do my knees click?", usage: NO_USAGE };
    expect(await theirBar(THREE, q, { generate: answer({ argue: "Most cite 40% less pain.", evidence: "Rival uses studies." }) })).toBeNull();
    expect(await theirBar(THREE, q, { generate: vi.fn(async () => "no idea") })).toBeNull();
    expect(await theirBar(THREE, q, { generate: vi.fn(async () => null) })).toBeNull();
    expect(await theirBar(THREE, q, { generate: vi.fn(async () => Promise.reject(new Error("down"))) })).toBeNull();
    const unused = vi.fn(async () => "{}");
    expect(await theirBar([], q, { generate: unused })).toBeNull();
    expect(await theirBar(THREE, { ...q, question: "  " }, { generate: unused })).toBeNull();
    expect(unused).not.toHaveBeenCalled();
  });

  it("has no depth when none of the articles read says it", async () => {
    const bar = await theirBar([THREE[2]!], { question: "Why do my knees click?", usage: NO_USAGE }, { generate: answer({ argue: "It says clicking is harmless.", evidence: "" }), now });
    expect(bar).toMatchObject({ sections: null, words: null, from: 1, evidence: "" });
  });
});

describe("the brief's coverage", () => {
  it("drops a bar it can't read and keeps everything else", () => {
    const parsed = BlogTheirCoverageSchema.parse({ points: [{ text: "Warm up first", by: ["Rival"] }], pages: [], at: "2026-12-24T10:00:00.000Z", bar: { argue: 3 } });
    expect(parsed.bar).toBeUndefined();
    expect(parsed.points).toHaveLength(1);
    expect(BlogTheirCoverageSchema.parse({ points: [], pages: [], at: "" })).not.toHaveProperty("bar");
  });
});
