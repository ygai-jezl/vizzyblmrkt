import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND_SKILL_LIMITS } from "@/lib/types/brandSkill";
import { HELP_BODIES } from "@/components/help/bodies";
import { docToMarkdown } from "@/lib/developers/markdown";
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
});
