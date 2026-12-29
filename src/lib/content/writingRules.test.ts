import { describe, expect, it } from "vitest";
import { getPrompt } from "@/lib/agents/prompts/registry";
import { NO_DASHES, WRITING_RULES } from "./writingRules";

// Prompts that write copy a person publishes without the shared modular rules.
const WRITE_ON_THEIR_OWN = [
  "creative.draft_copy",
  "content.suggest_angle",
  "content.brand_notes_extract",
  "brand.skill_adapt",
  "content.blog_note_asks",
  "content.blog_note_asks_reuse",
  "content.blog_note_asks_fresh",
  "content.blog_draft",
  "content.blog_draft_editorial",
  "content.blog_fact_check",
  "content.ebook_chat",
  "lifecycle.insight_line",
  "lifecycle.email_copy",
  "content.image_alt_text",
  "competitors.analyse_site",
  "competitors.summarise_posts",
  "competitors.summarise_site_changes",
  "competitors.read_article",
  "competitors.read_article_google",
  "publishers.read_article",
  "publishers.read_article_google",
  "content.blog_refresh_propose",
  "onboarding.learn",
];

describe("no dashes in our copy", () => {
  it("is in the shared writing rules and in every prompt that writes copy on its own", () => {
    expect(WRITING_RULES).toContain(NO_DASHES);
    for (const id of WRITE_ON_THEIR_OWN) expect(getPrompt(id).template, id).toContain(NO_DASHES);
  });

  it("is kept by the shared rules themselves, and by the article's own formats", () => {
    expect(WRITING_RULES.replace(NO_DASHES, "")).not.toMatch(/[—–]/);
    const article = getPrompt("content.blog_draft").template;
    expect(article).toContain("each as [Title](URL), publisher, year");
    expect(article).toContain('("> "…" (Name, role)")');
  });

  it("tells whoever plans or writes an article that a source's \"we\" is its authors, never the brand", () => {
    for (const id of ["content.blog_outline", "content.blog_draft", "content.blog_draft_editorial"])
      expect(getPrompt(id).template, id).toContain('A source\'s own "we", "our" or "us" means the people who wrote it, never [[brand_name]].');
  });

  it("holds what a thing is made of, where it's made and its certificates to the brand's own material, in both article writers and the fact check", () => {
    const claims = "what it is made of, where and how it is made, who or what it is safe for, and its certificates";
    // "Certified", and "said of the product", so an article about organic traffic isn't flagged for it.
    const words = "A word such as vegan, recycled or certified organic, said of the product, is one of these claims.";
    for (const id of ["content.blog_draft", "content.blog_draft_editorial"])
      expect(getPrompt(id).template, id).toContain(`${claims} are ONLY what the reference material states. ${words}`);
    expect(getPrompt("content.blog_fact_check").template).toContain(`results, ${claims}. ${words}`);
    // How a shirt or a biscuit is made may be the point. Only software's insides stay out.
    expect(getPrompt("content.blog_draft_editorial").template).toContain("Never describe how software is built, nor walk through its screens");
  });

  it("the blog hero's picture brief keeps words out of the art", () => {
    const brief = getPrompt("content.blog_hero_brief").template;
    expect(brief).toContain("No text, words, letters, numbers, data charts or logos anywhere in the image");
    expect(brief.replace(/\[\[[a-z_]+\]\]/g, "")).not.toMatch(/[—–]/);
  });

  it("the chart prompt never lets a number be invented", () => {
    const chart = getPrompt("content.chart_from_copy").template;
    expect(chart).toContain("Use ONLY numbers written in the text, exactly as they are");
    expect(chart.replace(/\[\[[a-z_]+\]\]/g, "")).not.toMatch(/[—–]/);
  });

  it("a format's painted scene has no people, no logos and no text", () => {
    const scene = getPrompt("content.format_scene_brief").template;
    expect(scene).toContain("NO people at all: no faces");
    expect(scene).toContain("NO logos, brand marks, product names, company names or trademarks");
    expect(scene).toContain("NO text, letters, numbers or charts anywhere");
    expect(scene.replace(/\[\[[a-z_]+\]\]/g, "")).not.toMatch(/[—–]/);
  });
});
