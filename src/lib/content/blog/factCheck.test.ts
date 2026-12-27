import { describe, expect, it, onTestFinished, vi } from "vitest";
import { BlogArticleMetaSchema, type ContentNode, type ContentPlan } from "@/lib/types/contentPlan";
import { applyCorrections, checkBlogFacts, FACT_CHECK_MS, parseCorrections, type FactCheckInput } from "./factCheck";
import { NO_USAGE } from "@/lib/agents/gemini";
import { SAMPLE_BRIEF } from "./testing/sampleArticle";
import { BrandMapDecidedSchema } from "@/lib/types/brandMap";
import { projectArticleMap } from "./articleMap";
import { textMark } from "./brief";

const BODY = [
  "# What is AI search visibility monitoring?",
  "",
  "*Last updated: 2026-10-07*",
  "",
  "Acme Visibility has four plans. The Starter plan includes sentiment tracking and 500 prompts. Every plan has a trial.",
  "",
  "- Rivalco is a platform focused on enterprise reporting.",
  "- Acme Visibility is an alternative to Rivalco.",
  "",
  "| Plan | Includes |",
  "| --- | --- |",
  "| Enterprise | Dedicated support and custom limits |",
  "",
  "## How accurate is it?",
  "",
  "Tracking achieves high accuracy by sampling each prompt.",
].join("\n");

const node = (body = BODY, over: Partial<ContentNode> = {}) =>
  ({ id: "hub", type: "hub", channel: "blog", role: "Hub", brief: "Explain it.", body, warnings: [], status: "generated", ...over }) as unknown as ContentNode;
const plan = {
  id: "p1",
  name: "Visibility guide",
  strategy: { objective: "brand_visibility", hubUrl: null, subscriberCount: null },
  scope: { topics: [], spark: "Buyers ask AI assistants for shortlists.", industryLens: "" },
  knowledge: { groundingScope: "global", proofAssets: [] },
} as unknown as ContentPlan;

const input = (over: Partial<FactCheckInput> = {}): FactCheckInput => ({
  plan,
  node: node(),
  brief: SAMPLE_BRIEF,
  brandName: "Acme",
  knowledgeContext: "[Source: Pricing — https://acme.example/pricing]\nAcme Visibility has four plans. Every plan has a trial.",
  knowledgeUrls: ["https://acme.example/pricing"],
  proofBlock: "",
  usage: NO_USAGE,
  ...over,
});
const now = () => new Date("2026-10-07T10:00:00.000Z");

const CHECKER = [
  "OLD: The Starter plan includes sentiment tracking and 500 prompts.",
  "NEW: DELETE",
  "WHY: plan contents not stated",
  "OLD: - Rivalco is a platform focused on enterprise reporting.",
  "NEW: DELETE",
  "WHY: nothing given about Rivalco",
  "OLD: | Enterprise | Dedicated support and custom limits |",
  "NEW: | Enterprise | Includes a trial |",
  "WHY: plan contents not stated",
  "OLD: Tracking achieves high accuracy by sampling each prompt.",
  "NEW: Tracking samples each prompt, because answers vary from run to run.",
  "WHY: accuracy not claimed",
  "OLD: A sentence that is not in the article at all.",
  "NEW: Something else.",
  "WHY: misquoted",
].join("\n");

describe("the blog fact check", () => {
  it("reads the checker's corrections, and nothing from a plain OK", () => {
    const got = parseCorrections(CHECKER);
    expect(got).toHaveLength(5);
    expect(got[0]).toEqual({ old: "The Starter plan includes sentiment tracking and 500 prompts.", next: "", why: "plan contents not stated" });
    expect(got[3]!.next).toBe("Tracking samples each prompt, because answers vary from run to run.");
    expect(parseCorrections("OK")).toEqual([]);
    expect(parseCorrections("Everything looks supported to me.")).toEqual([]);
    // An OLD with no NEW is not a correction.
    expect(parseCorrections("OLD: something\nWHY: because")).toEqual([]);
  });

  it("applies a correction only where its text is in the copy, and never grows the copy", () => {
    const { body, applied } = applyCorrections(BODY, parseCorrections(CHECKER));
    // One sentence of three is taken out and the gap closed.
    expect(body).toContain("Acme Visibility has four plans. Every plan has a trial.");
    // A list item that is wholly wrong goes, line and all; its neighbour stays.
    expect(body).not.toContain("enterprise reporting");
    expect(body).toContain("\n\n- Acme Visibility is an alternative to Rivalco.\n");
    // A table row stays a row.
    expect(body).toContain("| Enterprise | Includes a trial |");
    expect(body).toContain("Tracking samples each prompt, because answers vary from run to run.");
    expect(applied.map((c) => c.reason)).toEqual([
      "plan contents not stated",
      "nothing given about Rivalco",
      "plan contents not stated",
      "accuracy not claimed",
    ]);
    expect(applied[0]).toMatchObject({ after: "" });

    // Not guessed at, not allowed to balloon, and a heading is not a claim.
    const refused = applyCorrections(BODY, [
      { old: "Every plan has a trial.", next: "Every plan has a trial. ".repeat(20), why: "padding" },
      { old: "## How accurate is it?", next: "## It is very accurate", why: "heading" },
      { old: "short", next: "x", why: "too short to place" },
    ]);
    expect(refused).toEqual({ body: BODY, applied: [] });
  });

  it("takes a table out with its last row, and says so", () => {
    const del = (old: string) => ({ old, next: "", why: "not in the material" });
    const table = ["| Baker | Oven | Hours |", "| :--- | :--- | :--- |", "| **Northside** | Stone deck, two shelves | Early |", "| **Southside** | Gas, one shelf | Late |"];
    const article = (lead: string[], after = ["Ask before you order."]) => ["## Who bakes what", "", ...lead, ...table, "", ...after].join("\n");
    const both = [del(table[2]!), del(table[3]!)];
    const gone = { before: table[0], after: "", reason: "No rows were left in this table." };

    // Every row went: the heading row doesn't stand over nothing.
    const all = applyCorrections(article(["Two bakeries open on Sunday.", ""]), both);
    expect(all.body).toBe("## Who bakes what\n\nTwo bakeries open on Sunday.\n\nAsk before you order.");
    expect(all.applied).toHaveLength(3);
    expect(all.applied[2]).toEqual(gone);

    // The sentence that only led to the table goes with it, and is listed.
    const led = applyCorrections(article(["Two bakeries open on Sunday. Here is how they compare:", ""]), both);
    expect(led.body).toBe(all.body);
    expect(led.applied[2]).toEqual({ ...gone, before: `Here is how they compare:\n${table[0]}` });

    // One row left is still a table, and its lead-in stays. A row quoted without its outer pipes goes whole.
    const one = applyCorrections(article(["Here is how they compare:", ""]), [del("**Northside** | Stone deck, two shelves | Early")]);
    expect(one.body).toBe(article(["Here is how they compare:", ""]).replace(`${table[2]}\n`, ""));
    expect(one.applied).toHaveLength(1);

    // An earlier check's leftover goes on the next one, but never a table shown as code.
    const bare = `Intro.\n\n${table[0]}\n${table[1]}\n\nOutro.`;
    expect(applyCorrections(bare, [])).toEqual({ body: "Intro.\n\nOutro.", applied: [gone] });
    const code = `Intro.\n\n\`\`\`\n${table[0]}\n${table[1]}\n\`\`\`\n\nOutro.`;
    expect(applyCorrections(code, [])).toEqual({ body: code, applied: [] });
  });

  it("counts no more changes than the list can show", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => `| Bakery number ${i + 1} | Stone oven |`);
    const generate = async () => rows.map((r) => `OLD: ${r}\nNEW: DELETE\nWHY: not stated`).join("\n");
    const r = await checkBlogFacts(input({ node: node(["Intro.", "", "| Bakery | Oven |", "| --- | --- |", ...rows, "", "Outro."].join("\n")) }), { generate, now });
    expect(r.body).toBe("Intro.\n\nOutro.");
    expect(r.corrected).toBe(12);
    expect(r.meta.corrections).toHaveLength(12);
  });

  it("checks the copy against the material, applies what it finds and keeps a record", async () => {
    const generate = vi.fn(async (_prompt: string, _opts: { timeoutMs: number; temperature?: number }) => CHECKER);
    const r = await checkBlogFacts(input(), { generate, now });
    expect(r).toMatchObject({ checked: true, corrected: 4 });
    expect(r.body).not.toContain("500 prompts");
    expect(r.meta.checkedAt).toBe("2026-10-07T10:00:00.000Z");
    expect(r.meta.corrections).toHaveLength(4);
    // "500" was an untraceable figure before the check; it is gone after.
    expect(r.meta.unsupportedFigures).toEqual([]);

    const prompt = String(generate.mock.calls[0]![0]);
    expect(prompt).toContain("each sentence holding one must change: 500");
    expect(prompt).toContain("<material>\n[Source: Pricing — https://acme.example/pricing]");
    expect(prompt).toContain("Cite as [Example Research, 2026](https://research.example.org/buyers-2026)");
    expect(prompt).not.toContain("blocked.example.io"); // an unverified source is not material
    // Naming an alternative the brief lists is not a claim to strike out.
    expect(prompt).toContain("Rivalco — an alternative in the category");
    expect(prompt).toContain("Today is 2026-10-07.");
    expect(generate.mock.calls[0]![1]).toMatchObject({ temperature: 0, thinkingBudget: 4096, timeoutMs: FACT_CHECK_MS });
    // It asks for no more than code keeps, so a long list can't run out the clock.
    expect(prompt).toContain("Return at most 12 corrections");
    // A source's own "we" is not the brand's.
    expect(prompt).toContain("any finding of a source told as");
    expect(prompt).not.toMatch(/\[\[/);
  });

  it("never lets the checker touch the date the system stamped", async () => {
    const r = await checkBlogFacts(input(), {
      generate: async () => "OLD: *Last updated: 2026-10-07*\nNEW: DELETE\nWHY: date not in material",
      now,
    });
    expect(r.body).toContain("*Last updated: 2026-10-07*");
    expect(r.corrected).toBe(0);
  });

  it("does not let a correction bring in a link or a figure of its own", async () => {
    const sneaky = [
      "OLD: Tracking achieves high accuracy by sampling each prompt.",
      "NEW: Tracking is 99.9% accurate, see [this study](https://made-up.example.com/s).",
      "WHY: more specific",
    ].join("\n");
    const r = await checkBlogFacts(input(), { generate: async () => sneaky, now });
    expect(r.body).toContain("Tracking is 99.9% accurate, see this study.");
    expect(r.meta.removedLinks).toEqual(["https://made-up.example.com/s"]);
    expect(r.meta.unsupportedFigures).toEqual(["500", "99.9%"]);
  });

  it("stamps a clean check, adds to an earlier record, and leaves the copy alone when the checker is down", async () => {
    const earlier = BlogArticleMetaSchema.parse({ metaTitle: "Kept", corrections: [{ before: "old claim", after: "", reason: "earlier" }] });
    const clean = await checkBlogFacts(input({ node: node(BODY, { blog: earlier }) }), { generate: async () => "OK", now });
    expect(clean).toMatchObject({ checked: true, corrected: 0, body: BODY });
    expect(clean.meta).toMatchObject({ metaTitle: "Kept", checkedAt: "2026-10-07T10:00:00.000Z" });
    expect(clean.meta.corrections).toHaveLength(1);

    const again = await checkBlogFacts(input({ node: node(BODY, { blog: earlier }) }), { generate: async () => CHECKER, now });
    expect(again.meta.corrections.map((c) => c.reason)).toEqual([
      "plan contents not stated",
      "nothing given about Rivalco",
      "plan contents not stated",
      "accuracy not claimed",
      "earlier",
    ]);

    const down = await checkBlogFacts(input(), { generate: async () => null, now });
    expect(down).toMatchObject({ checked: false, corrected: 0, body: BODY });
    expect(down.meta.checkedAt).toBeNull();
  });
});

describe("the fact check with a brand map", () => {
  it("reads figures as the writer's check did, from the list it kept on the meta (CONTENT_THEIR_FIGURES_ENABLED)", async () => {
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    onTestFinished(() => void vi.unstubAllEnvs());
    const asked = "Does the Starter plan include 500 prompts?";
    // The brief's own list never had 500: the writer's, on the meta, did.
    const brief = { ...SAMPLE_BRIEF, buyerQuestions: asked, suggested: [textMark(asked)], theirFigures: ["73"] };
    const run = async (meta: Record<string, unknown>) => {
      const generate = vi.fn(async () => "OK");
      const r = await checkBlogFacts(input({ brief, node: node(BODY, { blog: BlogArticleMetaSchema.parse(meta) }) }), { generate, now });
      return { r, prompt: String((generate.mock.calls[0] as unknown[])[0]) };
    };
    const theirs = await run({ theirFigures: ["500"] });
    expect(theirs.r.meta.unsupportedFigures).toEqual(["500"]);
    expect(theirs.prompt).toContain("each sentence holding one must change: 500");
    expect(theirs.r.meta.theirFigures).toEqual(["500"]);
    const mine = await run({});
    expect(mine.r.meta.unsupportedFigures).toEqual([]);
    expect(mine.prompt).toContain("each sentence holding one must change: (none)");
  });

  it("counts the map's statements as the brand's own material", async () => {
    const map = projectArticleMap({
      ...BrandMapDecidedSchema.parse({ identity: { name: "Acme", statement: "Acme measures how brands show up in AI answers.", isNot: ["A general SEO suite"] } }),
      rev: 1,
    });
    const generate = vi.fn(async (_prompt: string) => "OK");
    await checkBlogFacts(input({ map }), { generate: generate as never, now });
    const prompt = String(generate.mock.calls[0]![0]);
    expect(prompt).toContain("What Acme is (from its brand map): Acme measures how brands show up in AI answers.");
    expect(prompt).toContain("Acme is not: A general SEO suite");
  });
});
