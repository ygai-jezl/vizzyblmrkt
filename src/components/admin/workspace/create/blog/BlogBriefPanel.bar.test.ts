import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { BAR_BEAT, BAR_BEAT_NOBODY, barFrom, barLines } from "@/lib/competitors/barView";
import { BlogBriefSchema } from "@/lib/types/contentPlan";
import { BlogBriefPanel } from "./BlogBriefPanel";
import type { BlogHubControls } from "./types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/" }));

/** Made up: the bar a physio clinic's competitors' articles set on a question. */
const bar = { argue: "Most say clicking without pain is harmless.", evidence: "Most lean on their own patients, few on outside studies.", sections: { min: 5, max: 7 }, words: { min: 1100, max: 1600 }, from: 3, at: "2026-11-30T10:00:00.000Z" };
const theirCoverage = { points: [{ text: "Warm up before deep squats", by: ["Heel Clinic"] }], pages: [], nobody: ["Can I squat after surgery?"], at: "2026-11-30T10:00:00.000Z", bar };
const briefWith = (coverage: object) => BlogBriefSchema.parse({ primaryQuestion: "Why does my knee click when I squat?", theirCoverage: coverage });
const controls = (over: Partial<BlogHubControls> = {}): BlogHubControls => ({
  brief: briefWith(theirCoverage),
  onBriefChange: vi.fn(),
  onResearch: vi.fn(),
  onCheckFacts: vi.fn(),
  busy: null,
  note: null,
  noteFor: "research",
  pageUrl: null,
  brandName: "Acme Physio",
  logoUrl: null,
  ...over,
});
const html = (c: BlogHubControls) => renderToStaticMarkup(createElement(BlogBriefPanel, { controls: c }));

describe("barLines", () => {
  it("gives each known line with its label, depth first", () => {
    expect(barLines(bar)).toEqual([
      { label: "How deep they go", text: "5 to 7 sections, 1,100 to 1,600 words" },
      { label: "What they argue", text: "Most say clicking without pain is harmless." },
      { label: "Their evidence", text: "Most lean on their own patients, few on outside studies." },
    ]);
    expect(barLines({ ...bar, argue: "", sections: null, words: null })).toEqual([{ label: "Their evidence", text: "Most lean on their own patients, few on outside studies." }]);
    expect(barLines(null)).toEqual([]);
    expect(barFrom({ from: 1 })).toBe("From 1 of their articles");
  });
});

describe("The bar in the article's brief (CREATE_BLOG_BAR_ENABLED)", () => {
  it("is hidden with the switch off, even when the brief holds it", () => {
    const out = html(controls({ theirCoverage: { checked: null } }));
    expect(out).toContain("What they cover");
    expect(out).not.toContain("The bar");
  });

  it("on, shows above what they cover, with its depth, what they argue, their evidence and a pointer to what nobody answers", () => {
    const out = html(controls({ theirCoverage: { checked: null, bar: true } }));
    expect(out).toContain('aria-label="The bar"');
    expect(out.indexOf("The bar")).toBeLessThan(out.indexOf("What they cover"));
    expect(out).toContain("From 3 of their articles");
    expect(out).toContain("How deep they go:</b> 5 to 7 sections, 1,100 to 1,600 words");
    expect(out).toContain("What they argue:</b> Most say clicking without pain is harmless.");
    expect(out).toContain("Their evidence:</b> Most lean on their own patients, few on outside studies.");
    expect(out).toContain(BAR_BEAT_NOBODY);
  });

  it("points only at stronger evidence when nobody answers nothing, and shows nothing for a bar with no lines or no bar", () => {
    const none = html(controls({ brief: briefWith({ ...theirCoverage, nobody: [] }), theirCoverage: { checked: null, bar: true } }));
    expect(none).toContain(BAR_BEAT);
    expect(none).not.toContain(BAR_BEAT_NOBODY);
    const empty = html(controls({ brief: briefWith({ ...theirCoverage, bar: { ...bar, argue: "", evidence: "", sections: null, words: null } }), theirCoverage: { checked: null, bar: true } }));
    expect(empty).not.toContain('aria-label="The bar"');
    const { bar: _gone, ...without } = theirCoverage;
    void _gone;
    expect(html(controls({ brief: briefWith(without), theirCoverage: { checked: null, bar: true } }))).not.toContain('aria-label="The bar"');
  });

  it("keeps to house style", () => {
    for (const line of [BAR_BEAT, BAR_BEAT_NOBODY, barFrom(bar), ...barLines(bar).map((l) => l.label)]) {
      expect(dashesIn(line)).toEqual([]);
      expect(aiTellsIn(line)).toEqual([]);
    }
  });
});
