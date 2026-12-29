import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import { evaluateCitable } from "./citable";
import { draftBlogArticle } from "./draft";
import { checkBlogFacts } from "./factCheck";
import { NO_USAGE } from "@/lib/agents/gemini";
import { researchBlogBrief } from "./research";
import { suggestBlogSchema } from "./schema";
import { SAMPLE_ARTICLE, SAMPLE_BRIEF } from "./testing/sampleArticle";

/**
 * Pins what the blog hub sends and shows TODAY, before the brand map exists: the research,
 * writer, revision and fact-check prompts, the checklist's items and score, and the
 * suggested markup. With no brand map (or its switches off) every one must stay exactly
 * as it is, so these digests never change. The blog prompts are live in prod.
 */

afterEach(() => vi.unstubAllEnvs());

const digest = (value: unknown) =>
  createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex")
    .slice(0, 16);

const NOW = () => new Date("2026-10-07T09:00:00.000Z");

const plan = {
  id: "p1",
  tenantId: "ten_x",
  workspaceId: "ws1",
  name: "Visibility guide",
  status: "draft",
  strategy: { objective: "brand_visibility", hubUrl: "https://acme.example/blog/visibility", subscriberCount: null, sequenceType: null },
  scope: { topics: [], spark: "Buyers ask AI assistants for shortlists.", industryLens: "" },
  knowledge: { groundingScope: "global", proofAssets: [] },
  topology: { hubChannel: "blog", spokeChannels: [] },
  graph: { nodes: [], edges: [] },
  blog: SAMPLE_BRIEF,
  createdAt: "t",
  updatedAt: "t",
} as unknown as ContentPlan;

const node = {
  id: "hub",
  type: "hub",
  channel: "blog",
  role: "Hub",
  brief: "Explain it.",
  body: SAMPLE_ARTICLE,
  warnings: [],
  status: "generated",
} as unknown as ContentNode;

const KNOWLEDGE = "[Source: Customer story — https://acme.example/customers/harbor]\nHarbor's share of voice rose from 6% to 21%.";

describe("what the blog hub sends and shows today (no brand map)", () => {
  it("asks research the same questions", async () => {
    vi.stubEnv("CREATE_BLOG_CITE_SOURCES_ENABLED", "true");
    const grounded = vi.fn(async () => ({ text: "", model: "m", sources: [], supports: [] }));
    await researchBlogBrief(
      {
        ctx: { tenantId: "ten_x", region: "us" } as never,
        workspace: { id: "ws1", name: "Acme programme", audience: "Heads of marketing" },
        plan,
        brandName: "Acme",
        ownSites: ["acme.example"],
      },
      {
        grounded: grounded as never,
        retrieve: (async () => ({ formatted: KNOWLEDGE, chunks: [] })) as never,
        sitePages: async () => ({ pages: [], repoPaths: [] }),
        robots: async () => null,
        now: NOW,
      },
    );
    const prompts = grounded.mock.calls.map((c) => String((c as unknown[])[0]));
    const questions = prompts.find((p) => p.includes("ENTITY: <name>")) ?? "";
    const facts = prompts.find((p) => p.includes("FACT: <the sentence>")) ?? "";
    expect(digest(questions)).toBe("5ebce0883b7140d4");
    // content.blog_facts v3 (only figures from the last two years, 26 Nov 2026).
    expect(digest(facts)).toBe("8e4d697d5fc05e4c");
  });

  it("gives the writer, and its second pass, the same instructions", async () => {
    const prompts: string[] = [];
    // The first draft has no Key facts box (a fail), so the writer gets one second pass.
    const firstDraft = SAMPLE_ARTICLE.replace(/> \*\*Key facts\*\*[\s\S]*?\n\n/, "");
    const generate = vi.fn(async (prompt: string) => {
      prompts.push(prompt);
      return `META_TITLE: T\nMETA_DESCRIPTION: D\nSLUG: s\n---\n${prompts.length === 1 ? firstDraft : SAMPLE_ARTICLE}`;
    });
    await draftBlogArticle(
      { plan, node, brief: SAMPLE_BRIEF, brandName: "Acme", knowledgeContext: KNOWLEDGE, knowledgeUrls: [], proofBlock: "", usage: NO_USAGE },
      { generate: generate as never, now: NOW },
    );
    expect(prompts).toHaveLength(2);
    // content.blog_draft v4 (never a figure from two or more years before today, 26 Nov 2026). v5
    // reads exactly the same with no team style (Work task 55), and v6 with no outline. v7: a
    // source's "we" is its authors, never the brand (Work task 72). v9: what a thing is made of,
    // where it's made and its certificates, held to the brand's own material (Work task 87). v10 reads
    // exactly the same when no skill of the brand's is followed (Work task 86).
    expect(digest(prompts[0])).toBe("ce4da4e166c47f26");
    expect(digest(prompts[1])).toBe("85405956d457b577");
  });

  it("gives both passes the team's style after the pages when there is one, and lets it ask for another arrangement", async () => {
    const STYLE = "How this team likes its articles written.\n<team_style>\n- Lead with the reader's own problem.\n</team_style>";
    for (const editorial of [false, true]) {
      vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", editorial ? "true" : "");
      vi.stubEnv("CREATE_BLOG_EDITORIAL_ENABLED", editorial ? "true" : "");
      const prompts: string[] = [];
      const firstDraft = SAMPLE_ARTICLE.replace(/> \*\*Key facts\*\*[\s\S]*?\n\n/, "");
      const generate = vi.fn(async (prompt: string) => {
        prompts.push(prompt);
        return `META_TITLE: T\nMETA_DESCRIPTION: D\nSLUG: s\n---\n${prompts.length === 1 ? firstDraft : SAMPLE_ARTICLE}`;
      });
      await draftBlogArticle(
        { plan, node, brief: SAMPLE_BRIEF, brandName: "Acme", knowledgeContext: KNOWLEDGE, knowledgeUrls: [], proofBlock: "", teamStyle: STYLE, usage: NO_USAGE },
        { generate: generate as never, now: NOW },
      );
      const first = prompts[0]!;
      const next = editorial ? "\nSHAPE: Markdown" : "\nSTRUCTURE — Markdown";
      expect(first, String(editorial)).toContain(`\n\n${STYLE}\n${next}`);
      expect(first.indexOf(STYLE)).toBeGreaterThan(first.indexOf("YOUR OWN PAGES YOU MAY LINK TO"));
      expect(first).toContain("If the brief or the team's style asks for a different arrangement");
      // The standard writer always gets its second pass here (no Key facts box), with the same task.
      if (!editorial) expect(prompts).toHaveLength(2);
      for (const p of prompts.slice(1)) expect(p).toContain(STYLE);
    }
  });

  it("gives the fact check the same material", async () => {
    const generate = vi.fn(async () => "OK");
    await checkBlogFacts(
      { plan, node, brief: SAMPLE_BRIEF, brandName: "Acme", knowledgeContext: KNOWLEDGE, knowledgeUrls: [], proofBlock: "", usage: NO_USAGE },
      { generate: generate as never, now: NOW },
    );
    // content.blog_fact_check v2: at most 12 corrections, and a source's finding told as the brand's own (Work task 72).
    // v3: it checks what a thing is made of, where it's made and its certificates too (Work task 87).
    expect(digest(String((generate.mock.calls[0] as unknown[])[0]))).toBe("dd0b54ac53257372");
  });

  it("scores an article the same way", () => {
    const report = evaluateCitable(SAMPLE_ARTICLE, { brief: SAMPLE_BRIEF, pageUrl: plan.strategy.hubUrl });
    const items = report.items.map((it) => `${it.id}:${it.status}:${it.detail}`);
    expect(report.items).toHaveLength(19);
    expect(digest({ score: report.score, items })).toBe("fa666269f281d069");
  });

  it("suggests the same markup", () => {
    const suggestion = suggestBlogSchema({
      markdown: SAMPLE_ARTICLE,
      brief: SAMPLE_BRIEF,
      pageUrl: plan.strategy.hubUrl,
      brandName: "Acme",
      logoUrl: "https://acme.example/logo.png",
    });
    expect(digest(suggestion)).toBe("79aaf225e49eabfb");
  });
});
