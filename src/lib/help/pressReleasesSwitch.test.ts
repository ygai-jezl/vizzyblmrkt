import { afterEach, describe, expect, it, vi } from "vitest";
import { HELP_BODIES } from "@/components/help/bodies";
import { drawerBodyProps } from "@/components/help/HowToDrawer";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { PURPOSE_LABELS } from "@/lib/plans/resources";
import { COPY_KINDS } from "@/lib/pressReleases/copy";
import { RELEASE_LIMITS } from "@/lib/pressReleases/types";
import { RELEASE_COPY_WORDS as COPY, RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import { helpLlmsTxt } from "./agentFiles";
import { shownHelpPages, type HelpBodyProps } from "./pages";
import { helpFor } from "./places";

/** /help/write-a-press-release, and what the pages round it say, exist only with PRESS_RELEASES_ENABLED. */
describe("the press release help switch", () => {
  afterEach(() => vi.unstubAllEnvs());
  const text = (slug: string, props: HelpBodyProps = {}) => docToMarkdown(HELP_BODIES[slug]!(props), "https://app.example.com");
  const listed = () => [shownHelpPages().some((p) => p.slug === "write-a-press-release"), helpLlmsTxt("https://app.example.com").includes("/help/write-a-press-release.md")];

  it("lists and serves the page only while it is on", async () => {
    const { GET } = await import("@/app/help/write-a-press-release.md/route");
    vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
    vi.stubEnv("PRESS_RELEASES_ENABLED", "");
    expect([...listed(), GET().status]).toEqual([false, false, 404]);
    vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
    expect([...listed(), GET().status]).toEqual([true, true, 200]);
  });

  it("opens from a release's own page, and the rest of Create keeps its own", () => {
    const on = { pressReleases: true };
    expect(helpFor("/admin/workspace/ws_1/create/plan_1/release", on)).toBe("/help/write-a-press-release");
    expect(helpFor("/admin/workspace/ws_1/create", on)).toBe("/help/write-and-schedule#write");
    // One can still be read with press releases off, when nothing serves their guide.
    expect(helpFor("/admin/workspace/ws_1/create/plan_1/release")).toBe("/help/write-and-schedule#write");
  });

  it("names every button and list the screens show", () => {
    const page = text("write-a-press-release");
    for (const label of [W.news, W.write, W.byHand, W.again, W.undo, W.checks, W.right, W.suggested, W.hasAgreed("Ida Marsh"), W.contact, W.approve, W.approved, W.useTheirs, W.keepMine, COPY.open, COPY.as, COPY.copy]) expect(page, label).toContain(`**${label}**`);
    for (const kind of COPY_KINDS) expect(page).toContain(`${COPY.kinds[kind].name} | ${COPY.kinds[kind].hint}`);
    expect(page).toContain(`over ${RELEASE_LIMITS.headline} characters`);
  });

  it("is honest about who does what, and that YouGrow doesn't publish one yet", () => {
    const page = text("write-a-press-release");
    for (const said of ["YouGrow can't publish a press release for you yet", "an admin approves it", "Vizzy can't approve a press release", "The AI and Vizzy never see it", "uses AI credits", "in English only"]) expect(page).toContain(said);
    for (const line of page.split("\n")) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
  });

  it("adds to Write and schedule, Skills and Plan and usage only while it is on, and the drawer is told", () => {
    vi.stubEnv("NEXT_PUBLIC_USAGE_METER_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_AI_CREDITS_ENABLED", "true");
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
    vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
    for (const [slug, words] of [
      ["write-and-schedule", ["/help/write-a-press-release", "To tell the press your news"]],
      ["skills", ["from the outline on, and press releases"]],
      ["plan-and-usage", [`**${PURPOSE_LABELS.press_release_write}** has a line of its own.`, "| Press release |"]],
    ] as const) {
      const [on, off] = [text(slug, { pressReleases: true }), text(slug, { pressReleases: false })];
      for (const said of words) expect([on.includes(said), off.includes(said)], said).toEqual([true, false]);
      for (const line of on.split("\n").filter((l) => !off.includes(l))) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
      expect(text(slug)).toBe(off);
    }
    expect([drawerBodyProps({ pressReleases: true } as never).pressReleases, drawerBodyProps(null as never).pressReleases]).toEqual([true, false]);
  });
});
