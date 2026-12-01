import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { BlogBriefSchema } from "@/lib/types/contentPlan";
import { BlogBriefPanel, THEIR_WORDS_LINE, TheirCoverageBox } from "./BlogBriefPanel";
import type { BlogHubControls } from "./types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/" }));

/** Made up: a physio clinic's article, and what its competitors' articles on the question cover. */
const theirCoverage = {
  points: [
    { text: "Clicking without pain is usually harmless", by: ["Heel Clinic", "Knee Co", "Run Well", "Joint Lab"] },
    { text: "Strengthen the quads and glutes first", by: ["Knee Co", "Run Well"] },
    { text: "Warm up before deep squats", by: ["Heel Clinic"] },
  ],
  pages: [
    { title: "Knee clicking explained", competitor: "Heel Clinic", publishedAt: "2026-11-12", url: "https://heelclinic.example/knees" },
    { title: "Squat form", competitor: "Run Well", publishedAt: null, url: "https://runwell.example/squats", headings: ["Feet first", "How deep to go"] },
  ],
  nobody: ["Can I squat with a clicking knee after surgery?"],
  at: "2026-11-30T10:00:00.000Z",
};
const brief = BlogBriefSchema.parse({ primaryQuestion: "Why does my knee click when I squat?", theirCoverage });
const controls = (over: Partial<BlogHubControls> = {}): BlogHubControls => ({
  brief,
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

describe("What they cover in the article's brief (COMPETITOR_COVERAGE_ENABLED)", () => {
  it("is hidden with the switch off or without the grant, even when the brief holds it", () => {
    expect(html(controls())).not.toContain("What they cover");
  });

  it("before writing: their points with who makes each, what nobody answers, their pages, and the line about their words", () => {
    const out = html(controls({ theirCoverage: { checked: null } }));
    expect(out).toContain("What they cover");
    expect(out).toContain("Checked once the article is written");
    expect(out).toContain("Clicking without pain is usually harmless");
    expect(out).toContain("Heel Clinic, Knee Co, 2 more");
    expect(out).toContain("Nobody answers:</b> “Can I squat with a clicking knee after surgery?”");
    expect(out).toContain('href="https://heelclinic.example/knees"');
    expect(out).toContain("Heel Clinic “Knee clicking explained” (12 Nov) ↗");
    // Read before it had points: its headings stand in, on screen only.
    expect(out).toContain("<b class=\"font-medium\">Run Well:</b> Feet first · How deep to go");
    expect(out).toContain(THEIR_WORDS_LINE);
  });

  it("once written: how many of the points shown the article covers, and which are missing", () => {
    // A point checked before research ran again, and no longer on the list, doesn't count.
    const checked = { covered: ["Clicking without pain is usually harmless", "Strengthen the quads and glutes first", "Ice it twice a day"], missing: ["Warm up before deep squats"], at: "2026-11-30T11:00:00.000Z" };
    const out = html(controls({ theirCoverage: { checked } }));
    expect(out).toContain("You cover 2 of 3 of their points");
    expect(out.match(/✓/g)).toHaveLength(2);
    expect(out.match(/○/g)).toHaveLength(1);
    expect(out).toContain("Warm up before deep squats<span class=\"ml-1 text-[11px] text-amber-700 dark:text-amber-400\">(missing)</span>");
  });

  it("leaves the count out while the last check is older than the points shown", () => {
    const checked = { covered: ["Clicking without pain is usually harmless"], missing: ["Warm up before deep squats"], at: "2026-11-29T09:00:00.000Z" };
    const out = html(controls({ theirCoverage: { checked } }));
    expect(out).not.toContain("You cover");
    expect(out).toContain("Checked again when the article is next written");
  });

  it("keeps to house style", () => {
    const checked = { covered: [], missing: ["Warm up before deep squats"], at: "" };
    const out = [null, checked].map((c) => renderToStaticMarkup(createElement(TheirCoverageBox, { coverage: brief.theirCoverage!, checked: c }))).join(" ").replace(/<[^>]+>/g, " ");
    expect(dashesIn(out)).toEqual([]);
    expect(aiTellsIn(out)).toEqual([]);
  });
});
