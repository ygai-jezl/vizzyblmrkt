import { afterEach, describe, expect, it, vi } from "vitest";
import { FREE_NOTICE, LIST_MESSAGES } from "@/lib/lists/words";

/**
 * /help/lists-and-boards exists only while LISTS_ENABLED is on (piece E), with fields under it. It is
 * a server switch, so the pages read it when they render; the How to rule for a list's own page
 * needs none, because those pages exist only then too.
 */
const NEEDS = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED"];

async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  for (const k of NEEDS) vi.stubEnv(k, "true");
  vi.stubEnv("LISTS_ENABLED", on ? "true" : "false");
  const [places, pages, agent, md] = await Promise.all([import("./places"), import("./pages"), import("./agentFiles"), import("@/app/help/lists-and-boards.md/route")]);
  return { ...places, ...pages, ...agent, md };
}

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the Lists and boards help switch", { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("off: no Lists and boards page, and its Markdown copy is not found", async () => {
    const { shownHelpPages, helpLlmsTxt, md } = await load(false);
    expect(shownHelpPages().map((p) => p.slug)).not.toContain("lists-and-boards");
    expect(helpLlmsTxt("https://app.example.com")).not.toContain("lists-and-boards");
    expect((await md.GET()).status).toBe(404);
  });

  it("on: listed after Paste a list, served as Markdown with the Free notice, and How to on a list opens it", async () => {
    const { shownHelpPages, helpLlmsTxt, helpPageMarkdown, helpFor, md } = await load(true);
    const slugs = shownHelpPages().map((p) => p.slug);
    expect(slugs).toContain("lists-and-boards");
    expect(helpLlmsTxt("https://app.example.com")).toContain("https://app.example.com/help/lists-and-boards.md");
    expect((await md.GET()).status).toBe(200);
    const text = helpPageMarkdown("lists-and-boards", "https://app.example.com")!;
    expect(text).toMatch(/^# Lists and boards\n/);
    expect(text).toContain(FREE_NOTICE);
    expect(text).toContain(LIST_MESSAGES.consent);
    expect(helpFor("/admin/crm/lists/lst_a1b2c3d4e5f6")).toBe("/help/lists-and-boards");
  });
});
