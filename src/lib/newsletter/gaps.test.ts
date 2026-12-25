import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { SECTION_FRESH_DAYS } from "@/lib/whatsNew/newsletter";
import { openGaps, sectionsIn, shortWarnings, warningTexts } from "./gaps";
import { normalizeNewsletterSettings } from "./settings";
import { GENERATE_AGAIN_NOTE, ISSUE_GAP_WORDS } from "./words";

const settings = normalizeNewsletterSettings({ whatsNew: { productIds: ["pcn_app"], heading: "Shipped" } });
const BLOG = "## From the blog\n\n[How we price](https://acme.example.com/blog/pricing)";
const NEW = "## Shipped\n\n- **CSV export**: Download any report.";

describe("what an issue holds", () => {
  it("is read from its words, so a section left out or taken out by hand isn't claimed", () => {
    expect(sectionsIn({ body: `# Hi\n\nHello.\n\n${NEW}\n\n${BLOG}`, warnings: [] }, settings)).toEqual(["opening", "whats_new", "from_blog"]);
    expect(sectionsIn({ body: "# Hi\n\nHello.", warnings: ["whats_new_none_approved", "from_blog_none_live"] }, settings)).toEqual(["opening"]);
    expect(sectionsIn({ body: `# Acme weekly\n\n${BLOG}`, warnings: ["opening_no_clippings"] }, settings)).toEqual(["from_blog"]);
    expect(sectionsIn({ body: "", warnings: ["opening_no_clippings"] }, settings)).toEqual([]);
  });

  it("counts What's new under the heading it was written with", () => {
    expect(sectionsIn({ body: "# Hi\n\nHello.\n\n## What's new\n\n- A thing", warnings: [] }, settings)).toContain("whats_new");
  });

  it("stops asking for the opening once a person has written it", () => {
    const blank = { body: `# Acme weekly\n\n${BLOG}`, warnings: ["opening_no_clippings", "whats_new_none_approved"] };
    expect(openGaps(blank)).toEqual(["opening_no_clippings", "whats_new_none_approved"]);
    const written = { ...blank, body: `# Acme weekly\n\nHello, all.\n\n${BLOG}` };
    expect(openGaps(written)).toEqual(["whats_new_none_approved"]);
    expect(sectionsIn(written, settings)).toEqual(["opening", "from_blog"]);
    // Knowing what this newsletter calls What's new, an opening with a heading of its own counts too.
    const headed = { ...blank, body: `# Acme weekly\n\n## The story\n\nHello.\n\n${BLOG}` };
    expect(openGaps(headed, "Shipped")).toEqual(["whats_new_none_approved"]);
    expect(openGaps({ ...blank, body: `# Acme weekly\n\n${NEW}` }, "Shipped")).toContain("opening_no_clippings");
  });

  it("finds an opening that comes after a section, where Settings can put it", () => {
    const body = (after: string) => ({ body: `# Acme weekly\n\n${after}`, warnings: ["opening_no_clippings"] });
    const written = [`${BLOG}\n\nHello, all.`, `${NEW}\n\nHello, all.\n\n${BLOG}`, "## What's new\n\n### App\n\n1. A thing\n\n### Shop\n\n- Another\n\nHello, all."];
    for (const after of written) expect(openGaps(body(after), "Shipped"), after).toEqual([]);
    // A section's own words aren't one: what comes before its list, a line under an item, or a link.
    const blank = [`${BLOG}\n\n${NEW}`, "## Shipped\n\nThis week:\n\n- A thing\n  with a second line\n\n  and a third", "## Shipped\n\n### App\n\n- A thing\n\n### Shop\n\nNew here:\n\n- Another"];
    for (const after of blank) expect(openGaps(body(after), "Shipped"), after).toEqual(["opening_no_clippings"]);
    expect(openGaps(body(`${BLOG}\n\n## The story\n\nHello.`), "Shipped")).toEqual([]);
  });

  it("shows an issue's warnings in plain words, and any other code as it was", () => {
    expect(warningTexts({ body: "", warnings: ["from_blog_none_live", "exceeds_x_length"] })).toEqual([ISSUE_GAP_WORDS.from_blog_none_live, "exceeds_x_length"]);
    expect(warningTexts({ body: "copy", warnings: ["generation_failed"] })).toEqual(["generation_failed"]);
    expect(shortWarnings({ body: "", warnings: ["opening_no_clippings", "from_blog_none_live"] })).toBe("The opening is yours to write, From the blog was left out");
    expect(shortWarnings({ body: "x", warnings: ["unfilled_tokens", "exceeds_x_length"] })).toBe("unfilled_tokens, exceeds_x_length");
  });

  it("words each one in house style, with the days What's new really allows", () => {
    for (const t of [...Object.values(ISSUE_GAP_WORDS), GENERATE_AGAIN_NOTE]) expect([...dashesIn(t), ...aiTellsIn(t)], t).toEqual([]);
    expect(ISSUE_GAP_WORDS.whats_new_none_approved).toContain(`${SECTION_FRESH_DAYS} days`);
  });
});
