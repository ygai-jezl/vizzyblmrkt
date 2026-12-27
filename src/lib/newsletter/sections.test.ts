import { describe, expect, it } from "vitest";
import { blogBlock, composeIssue as compose, composeWithoutOpening, sectionItems, whatsNewBlock, type IssueParts } from "./sections";
import { normalizeNewsletterSettings } from "./settings";

const WRITTEN = "# This week at Acme\n\nHello all, here is the week.\n\n## The story\n\nWe spoke to three teams.";
const APP = { productId: "pcn_app", name: "Acme App", draftId: "wnd_1", markdown: "## Shipped\n\n- **CSV export**: Download any report." };
const SHOP = { productId: "pcn_shop", name: "Acme Shop", draftId: "wnd_2", markdown: "## What's new\n\n- **Gift cards**: Buy one for a friend." };
const ARTICLE = { title: "How we price", url: "https://acme.example.com/blog/pricing" };
const parts = (over: Partial<IssueParts> = {}): IssueParts => ({ whatsNew: [APP], blog: ARTICLE, missing: [], ...over });
const composeIssue = (...args: Parameters<typeof compose>) => compose(...args).body;

describe("an issue's sections", () => {
  it("take a product's lines without its own heading", () => {
    expect(sectionItems(APP.markdown)).toBe("- **CSV export**: Download any report.");
  });

  it("put What's new under the newsletter's heading, each product under its name when there are several", () => {
    expect(whatsNewBlock("Shipped this week", [APP])).toBe("## Shipped this week\n\n- **CSV export**: Download any report.");
    expect(whatsNewBlock("What's new", [APP, SHOP])).toBe(
      "## What's new\n\n### Acme App\n\n- **CSV export**: Download any report.\n\n### Acme Shop\n\n- **Gift cards**: Buy one for a friend.",
    );
    expect(whatsNewBlock("What's new", [])).toBe("");
  });

  it("link the newest article, and nothing without one or with an address that isn't http", () => {
    expect(blogBlock(ARTICLE)).toBe("## From the blog\n\n[How we price](https://acme.example.com/blog/pricing)");
    expect(blogBlock({ title: "x](javascript:alert(1)", url: "javascript:alert(1)" })).toBe("");
    expect(blogBlock({ title: "Odd [title]", url: "https://acme.example.com/a (b)" })).toBe("## From the blog\n\n[Odd title](https://acme.example.com/a%20%28b%29)");
    expect(blogBlock(null)).toBe("");
  });

  it("follow Settings' order after the writer's title, and leave out sections that are off", () => {
    const settings = normalizeNewsletterSettings({
      whatsNew: { productIds: ["pcn_app"], heading: "Shipped" },
      sections: [
        { kind: "from_blog", on: true },
        { kind: "opening", on: true },
        { kind: "whats_new", on: true },
      ],
    });
    expect(composeIssue(WRITTEN, settings, parts(), 10_000)).toBe(
      [
        "# This week at Acme",
        "## From the blog\n\n[How we price](https://acme.example.com/blog/pricing)",
        "Hello all, here is the week.\n\n## The story\n\nWe spoke to three teams.",
        "## Shipped\n\n- **CSV export**: Download any report.",
      ].join("\n\n"),
    );
    const off = { ...settings, sections: settings.sections.map((s) => (s.kind === "from_blog" ? { ...s, on: false } : s)) };
    expect(composeIssue(WRITTEN, off, parts(), 10_000)).not.toContain("From the blog");
  });

  it("drops sections from the end until it fits, and keeps the writer's words", () => {
    const settings = normalizeNewsletterSettings({ whatsNew: { productIds: ["pcn_app"] } });
    const full = composeIssue(WRITTEN, settings, parts(), 10_000);
    const withoutBlog = composeIssue(WRITTEN, settings, parts({ blog: null }), 10_000);
    expect(composeIssue(WRITTEN, settings, parts(), full.length - 1)).toBe(withoutBlog);
    expect(composeIssue(WRITTEN, settings, parts(), WRITTEN.length)).toBe(WRITTEN);
    expect(composeIssue(WRITTEN, settings, parts(), 10)).toBe(WRITTEN);
    expect(compose(WRITTEN, settings, parts(), full.length - 1).leftOut).toEqual(["from_blog_too_long"]);
    expect(compose(WRITTEN, settings, parts(), WRITTEN.length).leftOut).toEqual(["from_blog_too_long", "whats_new_too_long"]);
  });

  it("keep a label with the headline when the opening isn't first", () => {
    const settings = normalizeNewsletterSettings({ sections: [{ kind: "from_blog", on: true }, { kind: "opening", on: true }, { kind: "whats_new", on: false }] });
    expect(composeIssue("THE LABEL\n\n# The headline\n\nHello.", settings, parts(), 10_000)).toBe(
      "THE LABEL\n\n# The headline\n\n## From the blog\n\n[How we price](https://acme.example.com/blog/pricing)\n\nHello.",
    );
  });

  it("say what had nothing to put in", () => {
    const settings = normalizeNewsletterSettings({ whatsNew: { productIds: ["pcn_app"] } });
    expect(compose(WRITTEN, settings, { whatsNew: [], blog: null, missing: ["whats_new_none_approved", "from_blog_none_live"] }, 10_000)).toEqual({
      body: WRITTEN,
      leftOut: ["whats_new_none_approved", "from_blog_none_live"],
    });
  });

  it("make an issue with no opening: a headline and the sections, or nothing at all", () => {
    const settings = normalizeNewsletterSettings({ whatsNew: { productIds: ["pcn_app"], heading: "Shipped" } });
    expect(composeWithoutOpening("", "Acme weekly, week of 21 Dec 2026", settings, parts({ whatsNew: [] }), 10_000).body).toBe(
      "# Acme weekly, week of 21 Dec 2026\n\n## From the blog\n\n[How we price](https://acme.example.com/blog/pricing)",
    );
    expect(composeWithoutOpening(" ", "Acme weekly", settings, { whatsNew: [], blog: null, missing: ["from_blog_none_live"] }, 10_000)).toEqual({ body: "", leftOut: ["from_blog_none_live"] });
  });

  it("never take away what a person wrote: only a section that isn't there is added after it", () => {
    const settings = normalizeNewsletterSettings({ whatsNew: { productIds: ["pcn_app"], heading: "Shipped" } });
    const mine = "# My headline\n\nMy own words.\n\n## From the blog\n\n[An older one](https://acme.example.com/blog/old), which I liked.";
    expect(composeWithoutOpening(mine, "Acme weekly", settings, parts(), 10_000).body).toBe(`${mine}\n\n## Shipped\n\n- **CSV export**: Download any report.`);
    expect(composeWithoutOpening(mine, "Acme weekly", settings, parts(), mine.length)).toEqual({ body: mine, leftOut: ["whats_new_too_long"] });
  });

  it("never puts a section in twice when its heading has changed, or says one that is there was left out", () => {
    const settings = normalizeNewsletterSettings({ whatsNew: { productIds: ["pcn_app"], heading: "Shipped" } });
    const first = composeWithoutOpening("", "Acme weekly", settings, parts(), 10_000).body;
    const renamed = normalizeNewsletterSettings({ whatsNew: { productIds: ["pcn_app"], heading: "New this week" } });
    expect(composeWithoutOpening(first, "Acme weekly", renamed, parts(), 10_000)).toEqual({ body: first, leftOut: [] });
    const byHand = first.replace("## From the blog", "## Worth a read");
    expect(composeWithoutOpening(byHand, "Acme weekly", settings, parts(), 10_000).body).toBe(byHand);
    // This week nothing is new, but last time's sections are still in the issue.
    const none: IssueParts = { whatsNew: [], blog: null, missing: ["whats_new_none_approved", "from_blog_unreadable"] };
    expect(composeWithoutOpening(first, "Acme weekly", settings, none, 10_000)).toEqual({ body: first, leftOut: [] });
    expect(composeWithoutOpening("# Mine\n\nHello.", "Acme weekly", settings, none, 10_000).leftOut).toEqual(none.missing);
  });
});
