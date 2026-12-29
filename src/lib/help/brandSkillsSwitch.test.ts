import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND_SKILL_LIMITS } from "@/lib/types/brandSkill";
import { HELP_BODIES } from "@/components/help/bodies";
import { docToMarkdown } from "@/lib/developers/markdown";
import { drawerBodyProps } from "@/components/help/HowToDrawer";
import { DRAFT_SKILLS_COPY } from "@/components/admin/workspace/create/draftSkillsWords";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { OUTLINE_SKILL_CHANGED, OUTLINE_SKILL_REFUSED } from "@/lib/content/blog/outlineView";
import { helpLlmsTxt } from "./agentFiles";
import { shownHelpPages } from "./pages";
import { helpFor } from "./places";

/** /help/skills exists only with BRAND_SKILLS_ENABLED. */
describe("the skills help page", () => {
  afterEach(() => vi.unstubAllEnvs());
  const listed = () => [shownHelpPages().some((p) => p.slug === "skills"), helpLlmsTxt("https://app.example.com").includes("/help/skills.md")];

  it("is listed and served only while the switch is on", async () => {
    const { GET } = await import("@/app/help/skills.md/route");
    vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
    vi.stubEnv("BRAND_SKILLS_ENABLED", "");
    expect(listed()).toEqual([false, false]);
    expect(GET().status).toBe(404);
    vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
    expect(listed()).toEqual([true, true]);
    expect(GET().status).toBe(200);
  });

  it("opens from Brand › Skills, and on the Claude steps from Import", () => {
    expect(helpFor("/admin/brand-kit/skills")).toBe("/help/skills");
    expect(helpFor("/admin/brand-kit/skills/import")).toBe("/help/skills#claude");
  });

  it("says the limits the server uses, and that a skill never skips a confirmation", () => {
    const text = docToMarkdown(HELP_BODIES.skills!(), "https://app.example.com");
    expect(text).toContain(`Up to ${BRAND_SKILL_LIMITS.MAX_ON} skills`);
    expect(text).toContain("never skips a confirmation");
    for (const kind of ["A plant shop", "A clinic", "A software company"]) expect(text).toContain(kind);
  });

  it("says which writers follow a skill only while they do", () => {
    const text = (skillsWriters?: boolean) => docToMarkdown(HELP_BODIES.skills!(skillsWriters === undefined ? {} : { skillsWriters }), "https://app.example.com");
    const [on, off] = [text(true), text(false)];
    for (const words of ["How your writers follow it", "each email in a journey", "The first intro to an investor", `${BRAND_SKILL_LIMITS.MAX_WORDS_IN_A_DRAFT.toLocaleString("en")} words in all`, DRAFT_SKILLS_COPY.unread(), DRAFT_SKILLS_COPY.unreadIn(2, 7), OUTLINE_SKILL_REFUSED, OUTLINE_SKILL_CHANGED, `the most is ${BRAND_SKILL_LIMITS.MAX_ARTICLE_WORDS.toLocaleString("en")} words`]) {
      expect(on).toContain(words);
      expect(off).not.toContain(words);
    }
    expect(off).toContain("Only Vizzy reads skills today.");
    expect(on).not.toContain("Only Vizzy reads skills today.");
    for (const line of on.split("\n").filter((l) => !off.includes(l))) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
    // The page reads the server's switch, and the drawer is told it.
    expect(text()).toBe(off);
    vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
    expect(text()).toBe(on);
    expect([drawerBodyProps({ skillsWriters: true } as never).skillsWriters, drawerBodyProps(null as never).skillsWriters]).toEqual([true, false]);
  });
});
