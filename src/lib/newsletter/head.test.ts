import { describe, expect, it } from "vitest";
import type { ContentNode } from "@/lib/types/contentPlan";
import { issueHead, issueSubject } from "./head";

const subject = (body: string) => issueSubject({ body, role: "This week's issue" } as ContentNode);

describe("an issue's headline", () => {
  it("is the headline, not the small label above it", () => {
    const body = "AUDIENCE INFRASTRUCTURE\n\n# Automated growth for shops\n\n### Why now\n\nShops grow by hand.";
    expect(issueHead(body)).toEqual({
      head: "AUDIENCE INFRASTRUCTURE\n\n# Automated growth for shops",
      headline: "Automated growth for shops",
      rest: "### Why now\n\nShops grow by hand.",
    });
    expect(subject(body)).toBe("Automated growth for shops");
    expect(subject("**THE LABEL**\n\n## The real headline\n\nText.")).toBe("The real headline");
    expect(subject("### Label\n\n# The real headline\n\nText.")).toBe("The real headline");
    expect(subject("LABEL\n\n**A bold headline**\n\nText.")).toBe("A bold headline");
  });

  it("is the title when it comes first, with what follows left in the opening", () => {
    expect(issueHead("# This week\n\n## The story\n\nText.")).toEqual({ head: "# This week", headline: "This week", rest: "## The story\n\nText." });
    expect(subject("# This **week** at [Acme](https://acme.example.com)\r\n\r\nText.")).toBe("This week at Acme");
  });

  it("is the first line when the issue starts with ordinary words, as before", () => {
    for (const body of ["Hello all, here is the week.\n\n## The story\n\nText.", "Hi there,\n\n# Later\n\nText."]) {
      expect(issueHead(body)).toEqual({ head: "", headline: null, rest: body });
    }
    expect(subject("Just a plain first line here.\nMore.")).toBe("Just a plain first line here.");
    expect(issueHead("")).toEqual({ head: "", headline: null, rest: "" });
  });

  it("keeps the words above a section's heading, unless they are plainly a label", () => {
    // "What's new" is the first section here, not the subject line.
    for (const first of ["Big news this week", "**Big news this week**"]) expect(subject(`${first}\n\n## What's new\n\n- A thing`), first).toBe("Big news this week");
    expect(issueHead("Big news this week\n\n## What's new\n\n- A thing").rest).toBe("Big news this week\n\n## What's new\n\n- A thing");
    expect(subject("Acme weekly\n\n# Big news this week\n\nText.")).toBe("Big news this week");
    expect(subject("ACME WEEKLY\n\n## Big news this week\n\nText.")).toBe("Big news this week");
  });

  it("keeps a # that is part of a name, and drops a heading's closing ones", () => {
    expect(subject("# Our SDK now speaks C#\n\nText.")).toBe("Our SDK now speaks C#");
    expect(subject("## Big news ##\n\nText.")).toBe("Big news");
  });

  it("never reaches into the middle of the issue for one", () => {
    expect(issueHead("One\n\nTwo\n\nThree\n\nFour\n\n# Far down").headline).toBeNull();
    expect(subject(`# ${"long ".repeat(60)}`).length).toBeLessThanOrEqual(140);
  });
});
