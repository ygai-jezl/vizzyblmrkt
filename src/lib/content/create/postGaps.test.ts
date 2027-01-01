import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { shortWarnings, warningTexts } from "@/lib/newsletter/gaps";
import { POST_GAP_WORDS } from "./postGapWords";
import { tokenRule, withoutBlanks } from "./postGaps";

describe("a post written before its hub has an address", () => {
  it("loses the sentence with the blank, and says which kind of thing went", () => {
    expect(withoutBlanks("Most loaves fail at the proof.\n\nReview the complete guide at {{hub_url}}.", {})).toEqual({ body: "Most loaves fail at the proof.", gaps: ["post_link_left_out"] });
    expect(withoutBlanks("Check your oven's temperature: {{hub_url}}\nThen bake.", {})).toEqual({ body: "Then bake.", gaps: ["post_link_left_out"] });
    expect(withoutBlanks("Bake it. [Read on]()", {})).toEqual({ body: "Bake it.", gaps: ["post_link_left_out"] });
    expect(withoutBlanks("Join {{subscriber_count}} bakers. Bake it.", {})).toEqual({ body: "Bake it.", gaps: ["post_detail_left_out"] });
    expect(withoutBlanks("Bake it. Join {{ subscriber_count }} bakers at {{HubUrl}}.", {})).toEqual({ body: "Bake it.", gaps: ["post_link_left_out", "post_detail_left_out"] });
  });

  it("keeps the copy to the letter when there is nothing to leave out", () => {
    const body = "1/ Bake it.\n\n\n2/ Read it at {{hub_url}}.\n";
    expect(withoutBlanks(body, { hub_url: "https://acme.example.com/guide" })).toEqual({ body, gaps: [] });
  });

  it("tells the writer about a link or a number only when there is one", () => {
    const both = tokenRule({ hubUrl: "https://acme.example.com/guide", subscriberCount: 0 }, true);
    expect(both).toBe("You MAY use these literal tokens where they belong, left EXACTLY as written (they are substituted deterministically afterward): {{hub_url}} (the hub's link), {{subscriber_count}} (audience size). Do not invent other {{tokens}}.");
    const neither = tokenRule({ hubUrl: "", subscriberCount: null }, true);
    expect(neither).toContain("Leave no {{tokens}}");
    expect(neither).toContain("write no link to it");
    const count = tokenRule({ hubUrl: null, subscriberCount: 1280 }, true);
    expect(count).toContain("{{subscriber_count}}");
    expect(count).not.toContain("{{hub_url}}");
    expect(count).toContain("write no link to it");
    // A hub made from a template may link to other pages.
    expect(tokenRule({ hubUrl: null, subscriberCount: null }, false)).toBe("Leave no {{tokens}} in the copy.");
  });

  it("never speaks of a hub to a post that stands on its own", () => {
    // Its link has no hub to be set on, so what went is a detail like any other.
    expect(withoutBlanks("Bake it. Read on at {{hub_url}}.", {}, true)).toEqual({ body: "Bake it.", gaps: ["post_detail_left_out"] });
    expect(withoutBlanks("Bake it. Join {{ subscriber_count }} bakers at {{HubUrl}}.", {}, true).gaps).toEqual(["post_detail_left_out"]);
    expect(withoutBlanks("Bake it.", {}, true)).toEqual({ body: "Bake it.", gaps: [] });
    expect(tokenRule({ hubUrl: null, subscriberCount: null }, false, true)).toBe("Leave no {{tokens}} in the copy.");
    expect(tokenRule({ hubUrl: "https://acme.example.com/guide" }, false, true)).toContain("{{hub_url}} (the link this post is for)");
  });

  it("says it on the canvas in plain words, short on the card and whole in the panel", () => {
    const node = { body: "Bake it.", warnings: ["post_link_left_out", "exceeds_x_length"] };
    expect(warningTexts(node)).toEqual([POST_GAP_WORDS.post_link_left_out, "exceeds_x_length"]);
    expect(shortWarnings(node)).toBe("The link was left out, exceeds_x_length");
    // Older posts carry this for a hub with no address too, so it never says the hub has one.
    expect(POST_GAP_WORDS.promo_missing_link).toContain("if it has none");
    for (const words of Object.values(POST_GAP_WORDS)) expect([...dashesIn(words), ...aiTellsIn(words)], words).toEqual([]);
  });
});
