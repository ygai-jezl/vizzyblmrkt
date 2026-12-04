import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import { BlogArticleMetaSchema, BlogBriefSchema, type BlogPress, type ContentNode, type ContentPlan } from "@/lib/types/contentPlan";
import { allowedUrls, blogReference, keptTheirFigures, usableSources } from "./brief";
import { checkBlogFacts } from "./factCheck";
import { unsupportedFigures } from "./figures";
import { SAMPLE_BRIEF } from "./testing/sampleArticle";

/**
 * The press's sources on a brief (PUBLISHER_SOURCES_ENABLED): read leniently, kept on every save,
 * joining the sources the writer may cite only with the switch on, so the figure check accepts what
 * an original says and still refuses a competitor's numbers.
 */

afterEach(() => vi.unstubAllEnvs());

const on = () => {
  for (const k of ["COMPETITORS_ENABLED", "PUBLISHERS_ENABLED", "PUBLISHER_ARTICLES_ENABLED", "PUBLISHER_SOURCES_ENABLED"]) vi.stubEnv(k, "true");
};

const ORIGINAL = "https://research.example.org/knees-2026";
/** Made up: what the press says on a physio clinic's question. */
const PRESS: BlogPress = {
  points: [{ text: "Clicking without pain is usually harmless", by: ["Runners Weekly"] }],
  pages: [{ title: "Why knees click", publisher: "Runners Weekly", publishedAt: "2026-11-20", url: "https://runners-weekly.example/knees" }],
  sources: [
    {
      url: ORIGINAL,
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
const brief = BlogBriefSchema.parse({ ...SAMPLE_BRIEF, press: PRESS });

describe("the brief's press field", () => {
  it("parses an old brief without it, and reads one it can't make sense of as none", () => {
    expect(BlogBriefSchema.parse({ primaryQuestion: "Q" })).not.toHaveProperty("press");
    expect(BlogBriefSchema.parse({ primaryQuestion: "Q", press: PRESS }).press).toEqual(PRESS);
    for (const bad of ["yes", 42, { sources: "none" }, { sources: [{ url: "http://plain.example/x", fact: "62%", kind: "named", via: {} }] }, { leftOut: [{ reason: "not_a_reason" }] }]) {
      const parsed = BlogBriefSchema.parse({ primaryQuestion: "Q", sources: SAMPLE_BRIEF.sources, press: bad });
      expect(parsed.press).toBeUndefined();
      expect(parsed.primaryQuestion).toBe("Q");
      expect(parsed.sources).toEqual(SAMPLE_BRIEF.sources);
    }
  });

  it("is the server's: a page's save keeps the stored one, and can't add one", () => {
    const forged = { ...PRESS, sources: [{ ...PRESS.sources[0]!, url: "https://forged.example/x" }] };
    expect(keptTheirFigures({ ...SAMPLE_BRIEF, press: forged }, brief).press).toEqual(PRESS);
    expect(keptTheirFigures({ ...SAMPLE_BRIEF, press: forged }, SAMPLE_BRIEF)).not.toHaveProperty("press");
    expect(keptTheirFigures(SAMPLE_BRIEF, brief).press).toEqual(PRESS);
  });
});

describe("the press's sources, for the writer and the checks", () => {
  it("off: the sources and links are exactly the brief's own, whatever it holds", () => {
    expect(usableSources(brief)).toEqual(usableSources(SAMPLE_BRIEF));
    expect(allowedUrls(brief)).toEqual(allowedUrls(SAMPLE_BRIEF));
  });

  it("on: join after the brief's own, checked at the original, once each", () => {
    on();
    const own = usableSources(SAMPLE_BRIEF);
    expect(usableSources(brief)).toEqual([
      ...own,
      { url: ORIGINAL, title: "Knee sounds study", publisher: "Example Research", year: 2026, fact: PRESS.sources[0]!.fact, status: "verified", origin: "web" },
    ]);
    // A source the brief already has is listed once.
    const twice = BlogBriefSchema.parse({ ...brief, sources: [...SAMPLE_BRIEF.sources, { url: ORIGINAL, fact: PRESS.sources[0]!.fact, status: "operator" }] });
    expect(usableSources(twice).filter((s) => s.url === ORIGINAL)).toHaveLength(1);
    expect(allowedUrls(brief).has(ORIGINAL)).toBe(true);
  });

  it("the figure check accepts what the original says and still refuses a competitor's number", () => {
    const plan = { scope: { spark: "Most clicking knees are harmless." }, strategy: { subscriberCount: null } };
    const copy = "A study found 62% of people with clicking knees reported no pain. Another site says 20% do.";
    const ref = () => blogReference({ plan, brief: { ...brief, theirFigures: ["20"] }, knowledgeContext: "", proofBlock: "" });
    expect(unsupportedFigures(copy, ref())).toEqual(["62%", "20%"]);
    on();
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    expect(unsupportedFigures(copy, ref())).toEqual(["20%"]);
  });

  it("the fact check reads them as material, keeps their links and accepts their figures", async () => {
    on();
    const body = [
      "# Why does my knee click?",
      "",
      "*Last updated: 2026-12-04*",
      "",
      `Most clicks are harmless: [62% of people with clicking knees reported no pain](${ORIGINAL}). A competitor claims 20% need care.`,
    ].join("\n");
    const node = { id: "hub", type: "hub", channel: "blog", role: "Hub", brief: "", body, warnings: [], status: "generated", blog: BlogArticleMetaSchema.parse({ theirFigures: ["20"] }) } as unknown as ContentNode;
    const plan = { id: "p1", name: "Knees", strategy: { objective: "brand_visibility", hubUrl: null, subscriberCount: null }, scope: { topics: [], spark: "Knees.", industryLens: "" }, knowledge: { groundingScope: "global", proofAssets: [] } } as unknown as ContentPlan;
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    const generate = vi.fn(async (_prompt: string) => "OK");
    const r = await checkBlogFacts({ plan, node, brief, brandName: "Acme Physio", knowledgeContext: "", knowledgeUrls: [], proofBlock: "", usage: NO_USAGE }, { generate: generate as never, now: () => new Date("2026-12-04T10:00:00Z") });
    expect(String(generate.mock.calls[0]![0])).toContain("It says: Of them, 62% of people with clicking knees reported no pain at all.");
    expect(r.body).toContain(`](${ORIGINAL})`);
    expect(r.meta.unsupportedFigures).toEqual(["20%"]);
  });
});
