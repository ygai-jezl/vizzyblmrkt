import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * What YouGrow learned's Where it is kept says Vizzy's weekly counts by version are kept only while
 * VIZZY_TRACE_ENABLED is on. It is a server switch: /help and its Markdown copy read it when they
 * render, and the How to drawer gets it from the admin shell (`vizzyTrace`).
 */

const ORIGIN = "https://app.example.com";
const LINE =
  "How each version of Vizzy did for your brand is counted each week, in your brand's region: its replies, errors, the tools and helpers it used and the tokens, with no words and no names. Vizzy can read these counts. They go 400 days after their week.";

/**
 * The switches for one render. By default the page with its Where it is kept: image style versions
 * on, the learning loops off. `countsOnly` is the page while only the learning loops are on.
 */
async function load(on: boolean, { countsOnly = false }: { countsOnly?: boolean } = {}) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  const versions = countsOnly ? "false" : "true";
  vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", versions);
  vi.stubEnv("LOOPS_ENABLED", countsOnly ? "true" : "false");
  vi.stubEnv("VIZZY_TRACE_ENABLED", on ? "true" : "false");
  const [agent, bodies, markdown, drawer, md] = await Promise.all([
    import("./agentFiles"),
    import("@/components/help/bodies"),
    import("@/lib/developers/markdown"),
    import("@/components/help/HowToDrawer"),
    import("@/app/help/what-yougrow-learned.md/route"),
  ]);
  return { ...agent, ...bodies, ...markdown, ...drawer, md };
}

/** The lines of the page's Where it is kept section. */
const keptSection = (text: string) => {
  const from = text.indexOf("## Where it is kept");
  const to = text.indexOf("## Ask Vizzy", from);
  return from < 0 || to < 0 ? "" : text.slice(from, to);
};

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("Vizzy's weekly counts on What YouGrow learned (VIZZY_TRACE_ENABLED)", { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("off: Where it is kept says nothing of Vizzy's weekly counts, on /help and in its Markdown copy", async () => {
    const { helpPageMarkdown, md } = await load(false);
    const text = helpPageMarkdown("what-yougrow-learned", ORIGIN)!;
    expect(keptSection(text)).toContain("Vizzy's chats are kept where Vizzy runs");
    expect(text).not.toContain("How each version of Vizzy did");
    const res = await md.GET();
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("How each version of Vizzy did");
  });

  it("on: Where it is kept says what is counted, where and for how long, in house style, on /help and in its Markdown copy", async () => {
    const { helpPageMarkdown, md } = await load(true);
    const text = helpPageMarkdown("what-yougrow-learned", ORIGIN)!;
    const kept = keptSection(text);
    expect(kept).toContain(`- ${LINE}`);
    // After the chats line, as the last thing Where it is kept says.
    expect(kept.indexOf(LINE)).toBeGreaterThan(kept.indexOf("Vizzy's chats are kept where Vizzy runs"));
    expect(text.split(LINE)).toHaveLength(2);
    expect(await (await md.GET()).text()).toContain(LINE);
    for (const line of kept.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("with only the learning loops on, the counts only page says it under its own Where it is kept, and says nothing while off", async () => {
    const on = await load(true, { countsOnly: true });
    const text = on.helpPageMarkdown("what-yougrow-learned", ORIGIN)!;
    // The counts only page: no image looks, and Vizzy's weeks before Ask Vizzy.
    expect(text).not.toContain("A look for each style");
    expect(keptSection(text)).toContain(`- ${LINE}`);
    expect(text.split(LINE)).toHaveLength(2);
    expect(await (await on.md.GET()).text()).toContain(LINE);
    const off = await load(false, { countsOnly: true });
    const offText = off.helpPageMarkdown("what-yougrow-learned", ORIGIN)!;
    expect(offText).not.toContain("A look for each style");
    expect(offText).not.toContain("## Where it is kept");
    expect(offText).not.toContain("How each version of Vizzy did");
    const page = (vizzyTrace: boolean) => on.docToMarkdown(on.HELP_BODIES["what-yougrow-learned"]!({ imageVersions: false, loops: true, vizzyTrace }), ORIGIN);
    expect(page(true)).toContain(LINE);
    expect(page(false)).not.toContain(LINE);
  });

  it("the drawer's prop wins over the server's switch, and the drawer gets it from the shell, off by default", async () => {
    const { HELP_BODIES, docToMarkdown, drawerBodyProps } = await load(false);
    const page = (vizzyTrace: boolean) => docToMarkdown(HELP_BODIES["what-yougrow-learned"]!({ imageVersions: true, vizzyTrace }), ORIGIN);
    expect(page(true)).toContain(LINE);
    expect(page(false)).not.toContain(LINE);
    expect(drawerBodyProps({ vizzyTrace: true } as never).vizzyTrace).toBe(true);
    expect(drawerBodyProps(null).vizzyTrace).toBe(false);
  });
});
