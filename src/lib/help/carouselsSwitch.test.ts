import { afterEach, describe, expect, it, vi } from "vitest";
import { HELP_BODIES } from "@/components/help/bodies";
import { drawerBodyProps } from "@/components/help/HowToDrawer";
import { KINDS } from "@/lib/carousel/edit";
import { CAROUSEL_LIMITS } from "@/lib/carousel/types";
import { ASK_WORDS, CROP_WORDS, EDITOR_WORDS, FILE_WORDS, KIND_WORDS, SCREENSHOT_WORDS } from "@/lib/carousel/words";
import { CURRENT_CREDIT_TABLE as COSTS } from "@/lib/plans/credits";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { helpLlmsTxt } from "./agentFiles";
import { shownHelpPages, type HelpBodyProps } from "./pages";
import { helpFor } from "./places";

/** /help/make-a-carousel, and what the pages round it say, exist only with CAROUSELS_ENABLED. */
describe("the carousel help switch", () => {
  afterEach(() => vi.unstubAllEnvs());
  const text = (slug: string, props: HelpBodyProps = {}) => docToMarkdown(HELP_BODIES[slug]!(props), "https://app.example.com");
  const listed = () => [shownHelpPages().some((p) => p.slug === "make-a-carousel"), helpLlmsTxt("https://app.example.com").includes("/help/make-a-carousel.md")];

  it("lists and serves the page only while it is on", async () => {
    const { GET } = await import("@/app/help/make-a-carousel.md/route");
    vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
    vi.stubEnv("CAROUSELS_ENABLED", "");
    expect([...listed(), GET().status]).toEqual([false, false, 404]);
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    expect([...listed(), GET().status]).toEqual([true, true, 200]);
  });

  it("opens from a post's carousel, and the canvas round it keeps its own page", () => {
    expect(helpFor("/admin/workspace/ws_1/create/plan_1/carousel")).toBe("/help/make-a-carousel");
    expect(helpFor("/admin/workspace/ws_1/create/plan_1")).toBe("/help/write-and-schedule#write");
  });

  it("names what the screens show, and is honest that YouGrow doesn't post one yet", () => {
    const page = text("make-a-carousel");
    for (const kind of KINDS) expect(page).toContain(KIND_WORDS[kind].name);
    for (const words of [EDITOR_WORDS.make, CROP_WORDS.coverNames, "it reads on a phone, and whether anything on it is cut off", "**should** read on a phone", FILE_WORDS.pdf, `up to ${CAROUSEL_LIMITS.slides} slides`, "only its words go out", "Anyone on your team"]) expect(page).toContain(words);
    for (const words of [ASK_WORDS.title, ASK_WORDS.suggest, "never approves, schedules or posts it", `A whole carousel costs ${COSTS.vizzy_build} AI credits and a changed slide ${COSTS.carousel_change}.`]) expect(page).toContain(words);
    for (const line of page.split("\n")) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
  });

  it("says its words follow the brand's skills only while writers do", () => {
    const [on, off] = [true, false].map((skillsWriters) => text("make-a-carousel", { skillsWriters }));
    for (const words of ["ticked for Posts", EDITOR_WORDS.cardUnread]) expect([on!.includes(words), off!.includes(words)], words).toEqual([true, false]);
    for (const line of on!.split("\n")) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
    expect(off).toContain("Brand › Guidelines");
  });

  it("adds to Write and schedule, Your brand and Skills only while it is on, and the drawer is told", () => {
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
    vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
    for (const [slug, words] of [["write-and-schedule", ["/help/make-a-carousel", "one post with nothing round it"]], ["your-brand", ["Keep your screenshots ready", SCREENSHOT_WORDS.madeUp, "Only people in your brand can open a screenshot you add now.", "your brand voice wins where they disagree"]], ["skills", ["the carousel on a LinkedIn post", "A carousel has a line of its own"]]] as const) {
      const [on, off] = [text(slug, { carousels: true }), text(slug, { carousels: false })];
      for (const said of words) expect([on.includes(said), off.includes(said)], said).toEqual([true, false]);
      for (const line of on.split("\n").filter((l) => !off.includes(l))) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
      expect(text(slug)).toBe(off);
    }
    expect([drawerBodyProps({ carousels: true } as never).carousels, drawerBodyProps(null as never).carousels]).toEqual([true, false]);
  });
});
