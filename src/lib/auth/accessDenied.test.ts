import { describe, expect, it } from "vitest";
import { accessDeniedMessage, signInNote, WORKSPACE_NOT_SET_UP_MESSAGE } from "./accessDenied";

describe("accessDeniedMessage", () => {
  it("names the Workspace domain when one is set", () => {
    expect(accessDeniedMessage("none", "yougrow.example")).toBe("Access denied. Sign in with your @yougrow.example account.");
  });

  it("is neutral without a domain, and says how to get access", () => {
    for (const hd of [undefined, "", "  "]) {
      const message = accessDeniedMessage("none", hd);
      expect(message).toContain("isn't on the admin list");
      expect(message).toContain("ADMIN_ALLOWED_EMAILS");
      expect(message).not.toContain("@");
    }
  });

  it("tells a founder to open their link again where this copy has sign-up links, and the team how they get in", () => {
    const founder = "Access denied. This account has no brand here. If you were sent a sign-up link, open it again. If you're on the team, ";
    expect(accessDeniedMessage("links", "")).toBe(`${founder}an admin can add it to ADMIN_ALLOWED_EMAILS.`);
    expect(accessDeniedMessage("links", "yougrow.example")).toBe(`${founder}sign in with your @yougrow.example account.`);
  });

  it("sends a founder to the account they made their brand with once there is no link to open", () => {
    const founder = "Access denied. This account has no brand here. If you made your brand with another account, use that one. If you're on the team, ";
    expect(accessDeniedMessage("some", "")).toBe(`${founder}an admin can add it to ADMIN_ALLOWED_EMAILS.`);
    expect(accessDeniedMessage("some", "yougrow.example")).toBe(`${founder}sign in with your @yougrow.example account.`);
  });
});

describe("WORKSPACE_NOT_SET_UP_MESSAGE", () => {
  it("says the workspace isn't set up and names the setting that fixes it", () => {
    expect(WORKSPACE_NOT_SET_UP_MESSAGE).toContain("isn't set up yet");
    expect(WORKSPACE_NOT_SET_UP_MESSAGE).toContain("ADMIN_BOOTSTRAP_TENANT_ID");
  });
});

describe("signInNote", () => {
  it("keeps the Workspace wording when a sign-in domain is set", () => {
    expect(signInNote("none", "yougrow.example")).toBe("Restricted to your Google Workspace accounts.");
  });

  it("points at the admin list otherwise", () => {
    for (const d of [undefined, "", "  "]) expect(signInNote("none", d)).toContain("admin list");
  });

  it("never tells a founder the page isn't for them", () => {
    for (const founders of ["some", "links"] as const) {
      for (const d of [undefined, "yougrow.example"]) {
        expect(signInNote(founders, d)).toBe("Use the account you made your brand with, or one on this workspace's admin list.");
      }
    }
  });
});
