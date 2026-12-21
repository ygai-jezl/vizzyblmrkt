import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * What YouGrow learned's Where it is kept says which ids each article draft and Vizzy answer used
 * are kept only while STAMP_INPUTS_ENABLED is on, and names Vizzy's answers only while
 * VIZZY_TRACE_ENABLED is on too (a turn's inputs need both). Both are server switches: /help and
 * its Markdown copy read them when they render, and the How to drawer gets them from the admin
 * shell (`stampInputs`, `vizzyTrace`).
 */

const ORIGIN = "https://app.example.com";
const LINE =
  "Which brand facts, notes, learned items and other sources each Vizzy answer and article draft used is kept in your brand's region, by id and never their words. Each list goes 400 days after it was last used.";
const DRAFTS_ONLY =
  "Which brand facts, notes, learned items and other sources each article draft used is kept in your brand's region, by id and never their words. Each list goes 400 days after it was last used.";
const WEEKS = "How each version of Vizzy did for your brand";

/**
 * The switches for one render. By default the page with its Where it is kept: image style versions
 * on, the learning loops off. `countsOnly` is the page while only the learning loops are on.
 */
async function load({ inputs, trace, countsOnly = false }: { inputs: boolean; trace: boolean; countsOnly?: boolean }) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  const versions = countsOnly ? "false" : "true";
  vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", versions);
  vi.stubEnv("LOOPS_ENABLED", countsOnly ? "true" : "false");
  vi.stubEnv("VIZZY_TRACE_ENABLED", trace ? "true" : "false");
  vi.stubEnv("STAMP_INPUTS_ENABLED", inputs ? "true" : "false");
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
describe("What went in on What YouGrow learned (STAMP_INPUTS_ENABLED)", { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("off: Where it is kept says nothing of the inputs, on /help and in its Markdown copy", async () => {
    const { helpPageMarkdown, md } = await load({ inputs: false, trace: true });
    const text = helpPageMarkdown("what-yougrow-learned", ORIGIN)!;
    expect(keptSection(text)).toContain(WEEKS);
    expect(text).not.toContain("Which brand facts");
    expect(await (await md.GET()).text()).not.toContain("Which brand facts");
  });

  it("on: Where it is kept says what is kept, where and for how long, after the weekly counts, in house style", async () => {
    const { helpPageMarkdown, md } = await load({ inputs: true, trace: true });
    const text = helpPageMarkdown("what-yougrow-learned", ORIGIN)!;
    const kept = keptSection(text);
    expect(kept).toContain(`- ${LINE}`);
    expect(kept.indexOf(LINE)).toBeGreaterThan(kept.indexOf(WEEKS));
    expect(text.split(LINE)).toHaveLength(2);
    expect(await (await md.GET()).text()).toContain(LINE);
    for (const line of kept.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("with Vizzy's weekly counts off, it names article drafts only, since a Vizzy answer's inputs need both switches", async () => {
    const { helpPageMarkdown } = await load({ inputs: true, trace: false });
    const kept = keptSection(helpPageMarkdown("what-yougrow-learned", ORIGIN)!);
    expect(kept).toContain(`- ${DRAFTS_ONLY}`);
    expect(kept).not.toContain("Vizzy answer");
    expect(kept).not.toContain(WEEKS);
    expect(aiTellsIn(DRAFTS_ONLY)).toEqual([]);
    expect(dashesIn(DRAFTS_ONLY)).toEqual([]);
  });

  it("with only the learning loops on, the counts only page shows Where it is kept for the inputs alone, and nothing while both are off", async () => {
    const on = await load({ inputs: true, trace: false, countsOnly: true });
    const text = on.helpPageMarkdown("what-yougrow-learned", ORIGIN)!;
    expect(text).not.toContain("A look for each style");
    expect(keptSection(text)).toContain(`- ${DRAFTS_ONLY}`);
    expect(keptSection(text)).not.toContain(WEEKS);
    const both = await load({ inputs: true, trace: true, countsOnly: true });
    const bothKept = keptSection(both.helpPageMarkdown("what-yougrow-learned", ORIGIN)!);
    expect(bothKept).toContain(`- ${LINE}`);
    expect(bothKept.indexOf(LINE)).toBeGreaterThan(bothKept.indexOf(WEEKS));
    const off = await load({ inputs: false, trace: false, countsOnly: true });
    expect(off.helpPageMarkdown("what-yougrow-learned", ORIGIN)!).not.toContain("## Where it is kept");
  });

  it("the drawer's prop wins over the server's switch, and the drawer gets it from the shell, off by default", async () => {
    const { HELP_BODIES, docToMarkdown, drawerBodyProps } = await load({ inputs: false, trace: false });
    const page = (stampInputs: boolean) => docToMarkdown(HELP_BODIES["what-yougrow-learned"]!({ imageVersions: true, vizzyTrace: true, stampInputs }), ORIGIN);
    expect(page(true)).toContain(LINE);
    expect(page(false)).not.toContain("Which brand facts");
    expect(drawerBodyProps({ stampInputs: true } as never).stampInputs).toBe(true);
    expect(drawerBodyProps(null).stampInputs).toBe(false);
  });
});
