import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * /help/work-keys (K's Work slice) exists only while WORK_KEYS_ENABLED is on, which needs
 * WORK_ENABLED. Both are server switches, so the pages read them when they render. Each case loads
 * the modules afresh.
 */
async function load(work: boolean, keys: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("WORK_ENABLED", work ? "true" : "false");
  vi.stubEnv("WORK_KEYS_ENABLED", keys ? "true" : "false");
  const [pages, agent, md] = await Promise.all([import("./pages"), import("./agentFiles"), import("@/app/help/work-keys.md/route")]);
  return { ...pages, ...agent, md };
}

const ORIGIN = "https://app.example.com";

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the Work keys help switch", { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("off, or Work off: no page, not in llms.txt, and its Markdown copy is not found", async () => {
    for (const [work, keys] of [
      [true, false],
      [false, true],
    ] as const) {
      const { shownHelpPages, helpLlmsTxt, md } = await load(work, keys);
      expect(shownHelpPages().map((p) => p.slug)).not.toContain("work-keys");
      expect(helpLlmsTxt(ORIGIN)).not.toContain("/help/work-keys");
      expect((await md.GET()).status).toBe(404);
    }
  });

  it("on: listed right after Work in the first group, in llms.txt, and served as Markdown", async () => {
    const { shownHelpPages, helpLlmsTxt, nextHelpPage, md } = await load(true, true);
    const start = shownHelpPages()
      .filter((p) => p.group === "start")
      .map((p) => p.slug);
    expect(start.slice(-2)).toEqual(["work", "work-keys"]);
    expect(nextHelpPage("work")?.slug).toBe("work-keys");
    expect(helpLlmsTxt(ORIGIN)).toContain(`${ORIGIN}/help/work-keys.md`);
    const res = await md.GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/^# Use Work from Claude Code, Cursor or a script\n/);
  });
});
