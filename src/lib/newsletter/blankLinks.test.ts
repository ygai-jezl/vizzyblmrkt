import { describe, expect, it } from "vitest";
import { withoutBlankLinks } from "./blankLinks";

describe("no blank links in an issue", () => {
  it("takes out the sentence whose address is missing, and says so", () => {
    expect(withoutBlankLinks("# News\n\nWe shipped it. Deploy the growth framework at {{hub_url}}.", {})).toEqual({ body: "# News\n\nWe shipped it.", leftOut: true });
    expect(withoutBlankLinks("First.\n\n[Read the guide]({{hub_url}})\n\nLast.", {})).toEqual({ body: "First.\n\nLast.", leftOut: true });
    for (const link of ["[Read it]()", "[Read it](#)", "[Read it](https://)", "[Read it]( )"]) {
      expect(withoutBlankLinks(`Keep this. ${link}`, {}), link).toEqual({ body: "Keep this.", leftOut: true });
    }
  });

  it("leaves real links, and a token it has the address for, as they are", () => {
    const body = "Read [the guide](https://acme.example.com/a). Or {{hub_url}} instead.";
    expect(withoutBlankLinks(body, { hub_url: "https://acme.example.com" })).toEqual({ body, leftOut: false });
    expect(withoutBlankLinks(body, { hub_url: " " }).body).toBe("Read [the guide](https://acme.example.com/a).");
  });

  it("keeps a heading's words, since the headline is the subject line", () => {
    expect(withoutBlankLinks("# Meet {{product}} today\n\nHi.", {})).toEqual({ body: "# Meet today\n\nHi.", leftOut: false });
  });
});
