import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HELP_BODIES } from "@/components/help/bodies";
import { drawerBodyProps } from "@/components/help/HowToDrawer";
import { SCREENSHOT_WORDS } from "@/lib/carousel/words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { ADDON_SAYS, KEEP_WORDS, SHOW_WORDS } from "@/lib/productScreens/words";
import { helpLlmsTxt } from "./agentFiles";
import { shownHelpPages, type HelpBodyProps } from "./pages";
import { helpFor } from "./places";

/** /help/show-vizzy-your-product, and what the pages round it say, exist only with PRODUCT_SCREENS_ENABLED and CAROUSELS_ENABLED. */
describe("the Show Vizzy your product help switch", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    vi.stubEnv("PRODUCT_SCREENS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());
  const SLUG = "show-vizzy-your-product";
  const text = (slug: string, props: HelpBodyProps = {}) => docToMarkdown(HELP_BODIES[slug]!(props), "https://app.example.com");

  it("lists and serves the page only while both are on", async () => {
    const { GET } = await import("@/app/help/show-vizzy-your-product.md/route");
    const { default: Page } = await import("@/app/help/show-vizzy-your-product/page");
    const there = () => [shownHelpPages().some((p) => p.slug === SLUG), helpLlmsTxt("https://app.example.com").includes(`/help/${SLUG}.md`), GET().status];
    expect(there()).toEqual([true, true, 200]);
    expect(Page()).toBeTruthy();
    for (const off of ["PRODUCT_SCREENS_ENABLED", "CAROUSELS_ENABLED"]) {
      vi.stubEnv(off, "");
      expect(there(), off).toEqual([false, false, 404]);
      expect(() => Page()).toThrow();
      vi.stubEnv(off, "true");
    }
  });

  it("opens from Brand › Screenshots while it is on, and the rest of Brand keeps its own", () => {
    const from = (path: string, showProduct: boolean) => helpFor(`/admin/brand-kit/${path}`, { showProduct });
    expect([from("screenshots", true), from("screenshots", false), from("graphics", true)]).toEqual([`/help/${SLUG}`, "/help/your-brand", "/help/your-brand"]);
  });

  it("is honest about what isn't covered, and how long a link's pictures wait", () => {
    const page = text(SLUG);
    for (const words of [ADDON_SAYS.take, SHOW_WORDS.linkTake, KEEP_WORDS.madeUp, "can't tell a person's name from any other word", "words inside a drawing, a chart or a photo", "Nothing is covered on these, because anyone can already see the page.", "deletes it about a day later", "YouGrow stores it only once you keep it"]) expect(page).toContain(words);
    for (const line of page.split("\n")) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
  });

  it("adds a line to the pages that lead there only while it is on, and the drawer is told", () => {
    for (const slug of ["connect-your-product", "make-a-carousel", "your-brand", "grow-your-base44-app", "grow-your-lovable-app", "connect-your-n8n-product"]) {
      vi.stubEnv("PRODUCT_SCREENS_ENABLED", "");
      const off = text(slug);
      expect(text(slug, { showProduct: true }), slug).not.toBe(off);
      vi.stubEnv("PRODUCT_SCREENS_ENABLED", "true");
      const on = text(slug);
      expect([on.includes(`/help/${SLUG}`), off.includes(`/help/${SLUG}`)], slug).toEqual([true, false]);
      for (const line of on.split("\n").filter((l) => !off.includes(l))) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
    }
    // Your brand says it beside the rest about screenshots, which is there with carousels.
    expect(text("your-brand", { carousels: false, showProduct: true })).not.toContain(SCREENSHOT_WORDS.inImages);
    expect([drawerBodyProps({ showProduct: true } as never).showProduct, drawerBodyProps(null as never).showProduct]).toEqual([true, false]);
  });
});
