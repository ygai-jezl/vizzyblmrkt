import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import { SKILL_BEATS_GAP, SKILL_LENGTH, SKILL_OVER_RULES } from "@/lib/brandSkills/writers/block";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import { draftBlogArticle, type BlogDraftInput } from "./draft";
import { SAMPLE_ARTICLE, SAMPLE_BRIEF } from "./testing/sampleArticle";

/**
 * The brand's own skills in an article (BRAND_SKILLS_WRITERS_ENABLED): they sit between the outline
 * and the team's style, add nothing but themselves, are never a source, and the second pass is told
 * not to undo them.
 */

const BLOCK = "HOW THIS BRAND DOES THIS JOB. Follow it.\n<brand_skills>\nPot size first. No FAQ. 87% of ferns live. Link https://ferns.example.net/care\n</brand_skills>";
const node = { id: "hub", type: "hub", channel: "blog", role: "Hub", brief: "Explain it.", body: "" } as unknown as ContentNode;
const plan = {
  id: "p1",
  name: "Fern guide",
  strategy: { objective: "brand_visibility", hubUrl: "https://acme.example/blog/ferns", subscriberCount: null },
  scope: { topics: [], spark: "Most ferns are overwatered.", industryLens: "" },
  knowledge: { groundingScope: "global", proofAssets: [] },
} as unknown as ContentPlan;
const input = (over: Partial<BlogDraftInput> = {}): BlogDraftInput => ({
  plan, node, brief: SAMPLE_BRIEF, brandName: "Acme", knowledgeContext: "", knowledgeUrls: [], proofBlock: "", quick: true, usage: NO_USAGE, ...over,
});
const reply = (body: string) => `META_TITLE: T\nMETA_DESCRIPTION: D\nSLUG: s\n---\n${body}`;
const FIRST = "AI search visibility monitoring is the practice";

async function write(over: Partial<BlogDraftInput> = {}, ...bodies: string[]) {
  const said = bodies.length ? bodies : [SAMPLE_ARTICLE];
  const generate = vi.fn(async () => reply(said[Math.min(generate.mock.calls.length, said.length) - 1]!));
  const draft = await draftBlogArticle(input(over), { generate, now: () => new Date("2026-12-29T09:00:00.000Z") });
  return { draft: draft!, prompts: generate.mock.calls.map((c) => String((c as unknown[])[0])) };
}

beforeEach(() => vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe.each(["false", "true"])("an article written with the brand's skills (editorial: %s)", (editorial) => {
  beforeEach(() => vi.stubEnv("CREATE_BLOG_EDITORIAL_ENABLED", editorial));

  it("adds the skill above the team's style and lets it ask for another arrangement, and changes nothing else", async () => {
    const teamStyle = "HOW THE TEAM LIKES IT.\n<team_style>\nShort.\n</team_style>";
    const plain = (await write()).prompts[0]!;
    const { prompts } = await write({ brandSkills: BLOCK });
    // Its length and tone win over the prompt's own, after the brief, where the prompt says its rules hold and beside the length.
    expect(prompts[0]).toContain(`every rule below still applies${SKILL_OVER_RULES}.`);
    expect(prompts[0]).toMatch(/- Length: [^\n]+ in all\. Never more than [\d,]+\. That is the usual length\. The brief can set another, and where it doesn't the brand's skill can: [^\n]+ Whichever does, never more than 2,400 words\.\n/);
    // An ending the skill asks for is the ending: the prompt's own closing parts stay out of it.
    expect(SKILL_OVER_RULES).toMatch(/leave out any bottom line, next step, takeaways or frequently asked questions that neither the skill nor the brief asks for, and put nothing after its ending but Sources/);
    // A skill that is only about tone doesn't take the usual parts away.
    expect(SKILL_OVER_RULES).toContain("Where it doesn't, the parts above stand");
    expect([`\n${BLOCK}\n`, SKILL_OVER_RULES, SKILL_LENGTH].reduce((said, added) => said.replace(added, ""), prompts[0]!).replace("If the brief or the brand's skill asks", "If the brief asks")).toBe(plain);
    const both = (await write({ brandSkills: BLOCK, teamStyle })).prompts[0]!;
    expect(both).toContain(`\n${BLOCK}\n\n${teamStyle}\n`);
    expect(both).toContain("If the brief, the brand's skill or the team's style asks");
    expect((await write({ teamStyle })).prompts[0]).toContain("If the brief or the team's style asks");
  });

  it("is never a source: a figure or a link only in the skill is flagged or taken out, as without it", async () => {
    const body = SAMPLE_ARTICLE.replace(FIRST, `87% of ferns live ([care](https://ferns.example.net/care)). ${FIRST}`);
    const { draft } = await write({ brandSkills: BLOCK }, body);
    expect(draft.meta.unsupportedFigures).toContain("87%");
    expect(draft.meta.removedLinks).toEqual(["https://ferns.example.net/care"]);
    expect(draft.body).not.toContain("ferns.example.net");
  });

  it("tells the second pass to leave a gap the skill asks for, and only when there is a skill", async () => {
    const noFaq = SAMPLE_ARTICLE.replace(/\n## Frequently asked questions[\s\S]*?(?=\n## )/, "\n").replace(FIRST, `[x](https://off.example.org/x) ${FIRST}`);
    const [, second] = (await write({ brandSkills: BLOCK, quick: false }, noFaq, noFaq)).prompts;
    expect(second).toContain("═══ REVISION ═══");
    expect(second).toContain(SKILL_BEATS_GAP);
    expect(second!.indexOf("<brand_skills>")).toBeLessThan(second!.indexOf("═══ REVISION ═══"));
    const [, without] = (await write({ quick: false }, noFaq, noFaq)).prompts;
    expect(without).toContain("═══ REVISION ═══");
    expect(without).not.toContain("brand's skills");
  });
});
