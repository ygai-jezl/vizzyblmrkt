import { describe, expect, it } from "vitest";
import { gmailComposeUrl, linkedInProfileUrl, mailtoUrl, withPrivacy } from "./links";

describe("intro links", () => {
  it("fill in Gmail's compose window and the mail app, encoded", () => {
    const m = { to: "jo@example.com", subject: "Acme & you", body: "Hi Jo,\nA line?" };
    expect(gmailComposeUrl(m)).toBe("https://mail.google.com/mail/?view=cm&fs=1&to=jo%40example.com&su=Acme%20%26%20you&body=Hi%20Jo%2C%0AA%20line%3F");
    expect(mailtoUrl(m)).toBe("mailto:jo%40example.com?subject=Acme%20%26%20you&body=Hi%20Jo%2C%0AA%20line%3F");
    expect(gmailComposeUrl({ subject: "s", body: "b" })).not.toContain("to=");
  });

  it("open only a linkedin.com profile", () => {
    expect(linkedInProfileUrl("https://www.linkedin.com/in/jo-example/")).toBe("https://www.linkedin.com/in/jo-example");
    expect(linkedInProfileUrl("https://uk.linkedin.com/in/jo-example")).toBe("https://www.linkedin.com/in/jo-example");
    expect(linkedInProfileUrl("https://evil.example/in/jo")).toBeNull();
    expect(linkedInProfileUrl("javascript:alert(1)")).toBeNull();
    expect(linkedInProfileUrl("https://www.linkedin.com/company/acme")).toBeNull();
  });

  it("add the privacy line after a blank line", () => {
    expect(withPrivacy("Hi Jo. ", "You can say no.")).toBe("Hi Jo.\n\nYou can say no.");
    expect(withPrivacy("Hi Jo.", null)).toBe("Hi Jo.");
  });
});
