import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import type { OwnFigures, WriterFigure } from "@/lib/brandFigures/render";
import { figureForWriter } from "@/lib/brandFigures/words";
import { BlogOutlineSchema, type ContentNode, type ContentPlan } from "@/lib/types/contentPlan";
import { draftBlogArticle, type BlogDraftInput } from "./draft";
import { SAMPLE_ARTICLE, SAMPLE_BRIEF } from "./testing/sampleArticle";

/**
 * The brand's own approved figures in an article (BRAND_FIGURES_ENABLED): the writer is told each by
 * reference and never its number, code puts the number and its note in, and a reference it made up
 * is asked about once and then taken out. With none, everything is as before.
 */

const node = { id: "hub", type: "hub", channel: "blog", role: "Hub", brief: "Explain it.", body: "" } as unknown as ContentNode;
const plan = {
  id: "p1",
  name: "Booking guide",
  strategy: { objective: "brand_visibility", hubUrl: "https://acme.example/blog/booking", subscriberCount: null },
  scope: { topics: [], spark: "Most people want to book online.", industryLens: "" },
  knowledge: { groundingScope: "global", proofAssets: [] },
} as unknown as ContentPlan;

const base = {
  ref: "F1", id: "bfg_1", key: "pcn_a|who|booking_made|", kind: "who", event: "booking_made", step: null, label: "Booking made", thing: "clinics", value: 1437, unit: "count",
  part: null, base: null, people: 1923, clockDays: null, period: { from: "2026-11-01", to: "2026-11-30" }, productName: "Acme app", words: "clinics took a booking", text: "",
} as WriterFigure;
const OWN: OwnFigures = { brand: "Acme", language: "en", figures: [{ ...base, text: figureForWriter(base, base.words) }] };

const input = (over: Partial<BlogDraftInput> = {}): BlogDraftInput => ({
  plan, node, brief: SAMPLE_BRIEF, brandName: "Acme", knowledgeContext: "", knowledgeUrls: [], proofBlock: "", quick: true, usage: NO_USAGE, ...over,
});
const FIRST = "AI search visibility monitoring is the practice";
const withLine = (line: string) => SAMPLE_ARTICLE.replace(FIRST, `${line} ${FIRST}`);
const reply = (body: string, head = "META_TITLE: T\nMETA_DESCRIPTION: D\nSLUG: s") => `${head}\n---\n${body}`;
const NOW = () => new Date("2026-12-28T09:00:00.000Z");

async function write(over: Partial<BlogDraftInput>, ...replies: string[]) {
  const generate = vi.fn(async () => replies[Math.min(generate.mock.calls.length - 1, replies.length - 1)]!);
  const draft = await draftBlogArticle(input(over), { generate, now: NOW });
  return { draft: draft!, prompts: generate.mock.calls.map((c) => String((c as unknown[])[0])) };
}

beforeEach(() => vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe("an article that states the brand's own figures", () => {
  it.each(["false", "true"])("is told each by reference and never its number (editorial: %s)", async (editorial) => {
    vi.stubEnv("CREATE_BLOG_EDITORIAL_ENABLED", editorial);
    const { prompts, draft } = await write({ ownFigures: OWN }, reply(withLine("{{F1}} clinics took a booking in {{F1:period}}.")));
    expect(prompts[0]).toContain("<own_figures>");
    expect(prompts[0]).toContain("{{F1}}: “clinics took a booking”");
    for (const n of ["1437", "1,437", "1923", "1,923"]) expect(prompts[0]).not.toContain(n);
    expect(draft.body).toContain("1,437 clinics took a booking in November 2026 (Acme's own data).");
    expect(draft.body).not.toMatch(/\{\{/);
    // What a newer month or a withdrawal changes later.
    expect(draft.meta.ownFigures).toMatchObject({
      figures: [{ id: "bfg_1", said: "1,437", ref: "F1" }],
      lines: [{ text: "1,437 clinics took a booking in November 2026 (Acme's own data).", source: "{{F1}} clinics took a booking in {{F1:period}}{{F1:note}}." }],
    });
    // Approved, so it is not a number to check.
    expect(draft.meta.unsupportedFigures.join(" ")).not.toContain("1,437");
  });

  it.each(["false", "true"])("is asked exactly as before with none (editorial: %s)", async (editorial) => {
    vi.stubEnv("CREATE_BLOG_EDITORIAL_ENABLED", editorial);
    const before = await write({}, reply(SAMPLE_ARTICLE));
    const none = await write({ ownFigures: null }, reply(SAMPLE_ARTICLE));
    const empty = await write({ ownFigures: { ...OWN, figures: [] } }, reply(SAMPLE_ARTICLE));
    for (const x of [none, empty]) {
      expect(x.prompts).toEqual(before.prompts);
      expect(x.draft).toEqual(before.draft);
    }
    expect(before.prompts[0]).not.toContain("own_figures");
  });

  it("still flags a number the writer typed itself", async () => {
    const { draft } = await write({ ownFigures: OWN }, reply(withLine("About 1,400 clinics took a booking.")));
    expect(draft.meta.unsupportedFigures).toContain("1,400");
    // The same number as an approved one, about something else.
    const same = await write({ ownFigures: OWN }, reply(withLine("{{F1}} clinics took a booking. Our rival has 1,437 staff.")));
    expect(same.draft.meta.unsupportedFigures).toEqual(expect.arrayContaining([expect.stringContaining("1,437")]));
  });

  it("asks once about a reference it made up, showing the draft with its references, and takes the sentence out if it stays", async () => {
    const wrong = reply(withLine("{{F7}} clinics called first. {{F1}} clinics took a booking."));
    const fixed = await write({ ownFigures: OWN, quick: false }, wrong, reply(withLine("{{F1}} clinics took a booking.")));
    expect(fixed.prompts).toHaveLength(2);
    expect(fixed.prompts[1]).toContain("You used {{F7}}, which the brand has not given you.");
    expect(fixed.prompts[1]).toContain("{{F1}} clinics took a booking. " + FIRST);
    expect(fixed.prompts[1]).not.toContain("1,437");
    expect(fixed.draft.body).toContain("1,437 clinics took a booking (Acme's own data, November 2026).");

    const kept = await write({ ownFigures: OWN, quick: false }, wrong, wrong);
    expect(kept.draft.body).not.toContain("called first");
    expect(kept.draft.body).toContain("1,437 clinics took a booking (Acme's own data, November 2026).");
  });

  it("asks once about something typed against a reference, in words that say what to change", async () => {
    const wrong = reply(withLine("{{F1}},000 clinics took a booking. {{F7}} called."));
    const { prompts, draft } = await write({ ownFigures: OWN, quick: false }, wrong, reply(withLine("{{F1}} clinics took a booking.")));
    expect(prompts[1]).toContain("or a word such as thousand beside {{F1}}, which would make it another number. Write the reference on its own.");
    expect(prompts[1]).toContain("You used {{F7}}, which the brand has not given you.");
    expect(draft.body).toContain("1,437 clinics took a booking (Acme's own data, November 2026).");
  });

  it("asks about a heading with its reference in place of the number", async () => {
    vi.stubEnv("CREATE_BLOG_EDITORIAL_ENABLED", "true");
    const heading = "## Which tool should {{F1}} clinics choose?";
    const { prompts } = await write({ ownFigures: OWN, quick: false }, reply(`${SAMPLE_ARTICLE}\n\n${heading}\n\nThe one that fits.`));
    expect(prompts[1]).toContain("{{F1}} clinics choose");
    expect(prompts[1]).not.toContain("1,437");
  });

  it("keeps one out of the title, the description and the address", async () => {
    const head = "META_TITLE: How {{F1}} clinics book\nMETA_DESCRIPTION: {{F1}} clinics took a booking. Here is how.\nSLUG: {{F1}}-clinics-book";
    const { draft } = await write({ ownFigures: OWN }, reply(SAMPLE_ARTICLE, head));
    expect(draft.meta).toMatchObject({ metaTitle: SAMPLE_BRIEF.primaryQuestion, metaDescription: "Here is how.", slug: "what-is-ai-search-visibility-monitoring" });
    // The article's own title may state one, but its page title and its address stay as they are when the figure changes.
    const titled = await write({ ownFigures: OWN }, reply(SAMPLE_ARTICLE.replace(/^# .+$/m, "# How {{F1}} clinics book"), "META_DESCRIPTION: D"));
    expect(titled.draft.body).toMatch(/^# How 1,437 clinics book$/m);
    expect(JSON.stringify([titled.draft.meta.metaTitle, titled.draft.meta.slug])).not.toMatch(/1,?437/);
    expect(titled.draft.meta.metaTitle).toBe(SAMPLE_BRIEF.primaryQuestion);
    const bare = await write({ ownFigures: OWN }, reply(SAMPLE_ARTICLE, "META_TITLE: T\nMETA_DESCRIPTION: {{F1}} clinics took a booking.\nSLUG: s"));
    expect(bare.draft.meta).toMatchObject({ metaTitle: "T", metaDescription: "", slug: "s" });
  });

  it("names the figure where its outline does, and leaves out one that is no longer approved", async () => {
    const outline = BlogOutlineSchema.parse({
      sections: [
        { heading: "Who books online", claim: "Most do.", evidence: [{ kind: "figure", ref: base.key }, { kind: "figure", ref: "pcn_a|who|gone|" }] },
        { heading: "What to do" },
      ],
    });
    const { prompts } = await write({ ownFigures: OWN, outline }, reply(SAMPLE_ARTICLE));
    expect(prompts[0]).toContain("   Back it with the brand's own figure {{F1}}: “clinics took a booking”, how many different clinics did it in {{F1:period}}: thousands\n");
    const without = await write({ outline }, reply(SAMPLE_ARTICLE));
    expect(without.prompts[0]).not.toContain("own figure");
  });

  it("doesn't count the note as the article naming the brand", async () => {
    vi.stubEnv("CREATE_BLOG_EDITORIAL_ENABLED", "true");
    const brandItem = (d: { report: { items: { id: string; detail?: string }[] } }) => JSON.stringify(d.report.items.find((i) => i.id === "v_brand"));
    const plain = await write({ ownFigures: OWN }, reply(SAMPLE_ARTICLE));
    const stated = await write({ ownFigures: OWN }, reply(withLine("{{F1}} clinics took a booking.")));
    expect(brandItem(stated.draft)).toBe(brandItem(plain.draft));
  });
});
