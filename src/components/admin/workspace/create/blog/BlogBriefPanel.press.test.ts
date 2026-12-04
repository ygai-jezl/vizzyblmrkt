import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { PRESS_LEFT_OUT_REASONS, BlogBriefSchema, type BlogPress } from "@/lib/types/contentPlan";
import { NO_PRESS_SOURCES, PRESS_WORDS_LINE, leftOutLine, pressBadge } from "@/lib/publishers/pressWords";
import { BlogBriefPanel, PressBox } from "./BlogBriefPanel";
import type { BlogHubControls } from "./types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/" }));

/** Made up: a physio clinic's article, and what the press says on its question. */
const press: BlogPress = {
  points: [
    { text: "Clicking without pain is usually harmless", by: ["Runners Weekly", "Clinic Times", "Sport Desk"] },
    { text: "Strengthen the quads first", by: ["Runners Weekly"] },
  ],
  pages: [{ title: "Why knees click", publisher: "Runners Weekly", publishedAt: "2026-11-20", url: "https://runners-weekly.example/knees" }],
  sources: [
    {
      url: "https://research.example.org/knees-2026",
      title: "Knee sounds study",
      publisher: "Example Research",
      year: 2026,
      fact: "Of them, 62% of people with clicking knees reported no pain at all.",
      figure: "62%",
      kind: "named",
      via: { publisher: "Runners Weekly", title: "Why knees click", url: "https://runners-weekly.example/knees" },
    },
    {
      url: "https://runners-weekly.example/knees",
      title: "Why knees click",
      publisher: "Runners Weekly",
      year: 2026,
      fact: "In our reader survey, 38% of runners said their knees click.",
      figure: "38%",
      kind: "their_own",
      via: { publisher: "Runners Weekly", title: "Why knees click", url: "https://runners-weekly.example/knees" },
    },
  ],
  leftOut: [
    { figure: "20%", via: "Runners Weekly", url: "https://heelclinic.example/blog", domain: "heelclinic.example", reason: "competitor", name: "Heel Clinic" },
    { figure: "45%", via: "Clinic Times", url: "https://research.example.org/other", domain: "research.example.org", reason: "not_on_page", name: "" },
  ],
  at: "2026-12-04T09:00:00.000Z",
};
const brief = BlogBriefSchema.parse({ primaryQuestion: "Why does my knee click when I squat?", press });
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

describe("What the press says in the article's brief (PUBLISHER_SOURCES_ENABLED)", () => {
  it("is hidden with the switch off or without the grant, and when the brief has no press", () => {
    expect(html(controls())).not.toContain("What the press says");
    expect(html(controls({ brief: BlogBriefSchema.parse({ primaryQuestion: "Q" }), press: { checked: null } }))).not.toContain("What the press says");
  });

  it("before writing: the points with who makes each, their articles, the sources with their originals, and what was left out", () => {
    const out = html(controls({ press: { checked: null } }));
    expect(out).toContain("What the press says");
    expect(out).toContain("Checked once the article is written");
    expect(out).toContain("Clicking without pain is usually harmless");
    expect(out).toContain("Runners Weekly, Clinic Times, 1 more");
    expect(out).toContain("Runners Weekly “Why knees click” (20 Nov) ↗");
    expect(out).toContain("Sources you can cite");
    expect(out).toContain('href="https://research.example.org/knees-2026"');
    expect(out).toContain("Example Research, 2026 ↗");
    expect(out).toContain("Example Research: read, figure found. Reported by Runners Weekly.");
    expect(out).toContain("Runners Weekly&#x27;s own research.");
    expect(out).toContain("20% from Runners Weekly: its original is Heel Clinic, a competitor.");
    expect(out).toContain("45% from Clinic Times: we read research.example.org and the figure isn&#x27;t on the page.");
    expect(out).toContain(PRESS_WORDS_LINE);
  });

  it("once written: how many of the press's points the article covers, and which are missing", () => {
    const checked = { covered: ["Clicking without pain is usually harmless"], missing: ["Strengthen the quads first"], at: "2026-12-04T10:00:00.000Z" };
    const out = html(controls({ press: { checked } }));
    expect(out).toContain("You cover 1 of 2 of the press&#x27;s points");
    expect(out.match(/✓/g)).toHaveLength(1);
    expect(out.match(/○/g)).toHaveLength(1);
    // A check older than the points shown gives no count.
    expect(html(controls({ press: { checked: { ...checked, at: "2026-12-03T10:00:00.000Z" } } }))).toContain("Checked again when the article is next written");
  });

  it("says how many more were left out than it lists", () => {
    const out = renderToStaticMarkup(createElement(PressBox, { press: { ...press, leftOutMore: 3 }, checked: null }));
    expect(out).toContain("And 3 more.");
    expect(renderToStaticMarkup(createElement(PressBox, { press, checked: null }))).not.toContain("more.");
  });

  it("says so when no figure was kept", () => {
    const out = renderToStaticMarkup(createElement(PressBox, { press: { ...press, sources: [] }, checked: null }));
    expect(out).toContain(NO_PRESS_SOURCES);
  });

  it("keeps to house style, in every line it can show", () => {
    const lines = PRESS_LEFT_OUT_REASONS.map((reason) => leftOutLine({ figure: "20%", via: "Runners Weekly", domain: "example.org", reason, name: "Heel Clinic" }));
    const badges = (["unchecked", "older", "checked"] as const).map((s) => pressBadge(2, 1, s)).concat(pressBadge(0, 0, "checked"));
    const out = [renderToStaticMarkup(createElement(PressBox, { press, checked: null })).replace(/<[^>]+>/g, " "), ...lines, ...badges, NO_PRESS_SOURCES].join(" ");
    expect(dashesIn(out)).toEqual([]);
    expect(aiTellsIn(out)).toEqual([]);
  });
});
