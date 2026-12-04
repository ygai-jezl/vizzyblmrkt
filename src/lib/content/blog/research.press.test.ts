import { afterEach, describe, expect, it, vi } from "vitest";
import { BlogBriefSchema, type BlogPress, type ContentPlan } from "@/lib/types/contentPlan";
import { researchBlogBrief, type BlogResearchDeps } from "./research";

/**
 * Research keeps what the press says on the brief (PUBLISHER_SOURCES_ENABLED): set each time it runs,
 * gone when nothing answers the question now, kept when it couldn't be told. Off: never looked at,
 * and the brief keeps whatever it had. The look itself is src/lib/publishers/press.test.ts's.
 */

afterEach(() => vi.unstubAllEnvs());

const ctx = { tenantId: "ten_x", region: "us" } as never;
const workspace = { id: "ws1", name: "Acme Physio", audience: "Runners" };
const NOW = () => new Date("2026-12-04T09:00:00.000Z");

function plan(over: Partial<ContentPlan> = {}): ContentPlan {
  return {
    id: "p1",
    tenantId: "ten_x",
    workspaceId: "ws1",
    name: "Knee clicks",
    status: "draft",
    strategy: { objective: "brand_visibility", hubUrl: "https://acme-physio.example/blog/knees", subscriberCount: null, sequenceType: null },
    scope: { topics: [], spark: "Most clicking knees are harmless.", industryLens: "" },
    knowledge: { groundingScope: "global", proofAssets: [] },
    topology: { hubChannel: "blog", spokeChannels: [] },
    graph: { nodes: [], edges: [] },
    createdAt: "t",
    updatedAt: "t",
    ...over,
  } as ContentPlan;
}

/** Made up: what the press says on a physio clinic's question. */
const PRESS: BlogPress = {
  points: [{ text: "Clicking without pain is usually harmless", by: ["Runners Weekly"] }],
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
  ],
  leftOut: [{ figure: "20%", via: "Runners Weekly", url: "https://heelclinic.example/blog", domain: "heelclinic.example", reason: "competitor", name: "Heel Clinic" }],
  at: "2026-12-04T09:00:00.000Z",
};

function deps(over: Partial<BlogResearchDeps> = {}): BlogResearchDeps {
  return {
    grounded: vi.fn(async () => ({ text: "PRIMARY: Why does my knee click when I squat?", model: "m", sources: [], supports: [] })) as never,
    retrieve: (async () => ({ formatted: "", chunks: [] })) as never,
    sitePages: async () => ({ pages: [], repoPaths: [] }),
    competitors: vi.fn(async () => null) as never,
    robots: async () => null,
    now: NOW,
    ...over,
  };
}

const on = () => {
  for (const k of ["COMPETITORS_ENABLED", "PUBLISHERS_ENABLED", "PUBLISHER_ARTICLES_ENABLED", "PUBLISHER_SOURCES_ENABLED"]) vi.stubEnv(k, "true");
};

describe("what the press says, in research (PUBLISHER_SOURCES_ENABLED)", () => {
  it("off: never looked at, and the brief keeps what it had", async () => {
    const press = vi.fn(async () => PRESS);
    const fresh = await researchBlogBrief({ ctx, workspace, plan: plan(), brandName: "Acme Physio" }, deps({ press }));
    expect(press).not.toHaveBeenCalled();
    expect(fresh.brief).not.toHaveProperty("press");
    const stored = plan({ blog: BlogBriefSchema.parse({ press: PRESS }) });
    const kept = await researchBlogBrief({ ctx, workspace, plan: stored, brandName: "Acme Physio" }, deps({ press }));
    expect(kept.brief.press).toEqual(PRESS);
    // The brief's own sources are research's alone.
    expect(kept.brief.sources).toEqual([]);
  });

  it("on: looks for the article's question, keeps what it found, and lets it go when nothing answers it now", async () => {
    on();
    const press = vi.fn(async () => PRESS);
    const r = await researchBlogBrief({ ctx, workspace, plan: plan({ blog: BlogBriefSchema.parse({ primaryQuestion: "Why does my knee click when I squat?" }) }), brandName: "Acme Physio" }, deps({ press }));
    expect(press).toHaveBeenCalledWith(ctx, "Why does my knee click when I squat?");
    expect(r.brief.press).toEqual(PRESS);
    expect(r.brief.sources).toEqual([]);
    const stored = plan({ blog: BlogBriefSchema.parse({ press: PRESS }) });
    const gone = await researchBlogBrief({ ctx, workspace, plan: stored, brandName: "Acme Physio" }, deps({ press: vi.fn(async () => "none" as const) }));
    expect(gone.brief).not.toHaveProperty("press");
  });

  it("keeps the stored one when the look can't be told, and never waits past its time", async () => {
    on();
    const stored = plan({ blog: BlogBriefSchema.parse({ press: PRESS }) });
    const unknown = await researchBlogBrief({ ctx, workspace, plan: stored, brandName: "Acme Physio" }, deps({ press: vi.fn(async () => null) }));
    expect(unknown.brief.press).toEqual(PRESS);
    const failed = await researchBlogBrief({ ctx, workspace, plan: stored, brandName: "Acme Physio" }, deps({ press: vi.fn(async () => Promise.reject(new Error("down"))) }));
    expect(failed.brief.press).toEqual(PRESS);
    // With less time than the look's floor, it is never started.
    const slow = vi.fn(() => new Promise<BlogPress>((resolve) => setTimeout(() => resolve({ ...PRESS, points: [] }), 1_000)));
    const started = Date.now();
    const late = await researchBlogBrief({ ctx, workspace, plan: stored, brandName: "Acme Physio", timeoutMs: 200 }, deps({ press: slow }));
    expect(Date.now() - started).toBeLessThan(900);
    expect(slow).not.toHaveBeenCalled();
    expect(late.brief.press).toEqual(PRESS);
  });
});
