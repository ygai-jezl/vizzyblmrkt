import { describe, expect, it } from "vitest";
import { withoutEmailsOrLinks } from "./withoutEmailsOrLinks";

// The one place an email address or a link is taken out of a name or note people write about a file.
describe("withoutEmailsOrLinks", () => {
  it("takes out email addresses and links, with or without https, and leaves the rest as it was", () => {
    expect(withoutEmailsOrLinks("Ask sam@example.test  first")).toBe("Ask   first");
    expect(withoutEmailsOrLinks("See https://acme.example.test/a?b=1 now")).toBe("See  now");
    expect(withoutEmailsOrLinks("Signed copy at drive.google.com/file/d/abc?usp=sharing")).toBe("Signed copy at ");
    expect(withoutEmailsOrLinks("(www.example.test) there")).toBe("( there");
  });

  it("keeps words with dots that aren't links", () => {
    expect(withoutEmailsOrLinks("e.g. version 1.5/2, node.js, Acme Ltd.")).toBe("e.g. version 1.5/2, node.js, Acme Ltd.");
  });
});
