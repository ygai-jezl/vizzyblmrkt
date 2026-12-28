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

  it("takes out whole sentences only, never half of one or a list's bare number", () => {
    const left = (body: string) => withoutBlankLinks(body, {}).body;
    expect(left("Before. [What changed? Read on]() After.")).toBe("Before.");
    expect(left("Three things. [What changed? Read on]()")).toBe("Three things.");
    expect(left("We met Acme Inc. at {{hub_url}}.")).toBe("");
    expect(left("Thank you. Ask Dr. Bird at {{hub_url}}.")).toBe("Thank you.");
    expect(left("1. Read it at {{hub_url}}.\n2. Try it.")).toBe("2. Try it.");
    expect(left("1. Try it. Read it at {{hub_url}}.\n- [Guide]()\n> Quoted. [Guide]()")).toBe("1. Try it.\n> Quoted.");
    expect(left("Pay 3.5 a month. See https://acme.example.com/a?B=c. Or {{hub_url}}.")).toBe("Pay 3.5 a month. See https://acme.example.com/a?B=c.");
    expect(left("\u3053\u3093\u306b\u3061\u306f\u3002\u7d9a\u304d\u306f {{hub_url}}\u3002")).toBe("\u3053\u3093\u306b\u3061\u306f\u3002");
  });

  it("takes the words that only led to the link on the next line", () => {
    const left = (body: string) => withoutBlankLinks(body, {}).body;
    expect(left("We tested 40 loaves. Read the full guide here:\n\n{{hub_url}}\n\n#baking")).toBe("We tested 40 loaves.\n\n#baking");
    expect(left("We tested 40 loaves.\n\nFull guide \u{1F447}\n[The guide]({{hub_url}})")).toBe("We tested 40 loaves.");
    expect(left("We tested 40 loaves.\n\n**Full guide:**\n\u{1F449} {{hub_url}}")).toBe("We tested 40 loaves.");
    // A line that isn't about the link, a heading, and a list that still has items all stay.
    expect(left("We tested 40 loaves.\n{{hub_url}}")).toBe("We tested 40 loaves.");
    expect(left("## The guide:\n\n{{hub_url}}")).toBe("## The guide:");
    expect(left("Three ways to start:\n- {{hub_url}}\n- Weigh the flour.")).toBe("Three ways to start:\n- Weigh the flour.");
    expect(left("Three ways to start:\nRead it at {{hub_url}}.\nWeigh the flour.")).toBe("Three ways to start:\nWeigh the flour.");
  });

  it("never leaves half of a bold pair", () => {
    expect(withoutBlankLinks("**It shipped.** Read **more** at {{hub_url}}.", {}).body).toBe("**It shipped.**");
    expect(withoutBlankLinks("**It shipped. Read more at {{hub_url}}.**", {}).body).toBe("It shipped.");
  });

  it("keeps a heading's words, since the headline is the subject line", () => {
    expect(withoutBlankLinks("# Meet {{product}} today\n\nHi.", {})).toEqual({ body: "# Meet today\n\nHi.", leftOut: false });
  });
});
