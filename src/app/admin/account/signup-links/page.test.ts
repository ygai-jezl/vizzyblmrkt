import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Settings › Sign-up links: the people who run the copy only, with the switch on.
const m = vi.hoisted(() => ({ ctx: null as unknown, lists: vi.fn(async () => ({ links: [], brands: [], now: "2027-01-12T09:00:00.000Z" })) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "app.example.com" }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  usePathname: () => "/admin/account",
}));
vi.mock("@/lib/connectors/organisationPage", () => ({ loadOrganisationPageOwner: async () => null }));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext: async () => m.ctx }));
vi.mock("@/lib/signupLinks/admin", async (orig) => ({ ...(await orig<object>()), signupLinkLists: m.lists }));

const { default: SignupLinksPage } = await import("./page");
const { default: AccountLayout } = await import("../layout");
const operator = { tenantId: "ten_main", region: "us", role: "admin", email: "ops@example.com", emailVerified: true };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
  vi.stubEnv("LOOPS_OPERATOR_EMAILS", "ops@example.com");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
  m.ctx = operator;
});
afterEach(() => vi.unstubAllEnvs());

describe("Sign-up links", () => {
  it("lists them for someone who runs the copy, and says when plans are off", async () => {
    for (const [plans, everything] of [["", true], ["true", false]] as const) {
      vi.stubEnv("PLANS_ENABLED", plans);
      const page = await SignupLinksPage();
      expect(isValidElement<{ everything: boolean }>(page) && page.props.everything).toBe(everything);
    }
    expect(m.lists).toHaveBeenCalledWith("https://app.example.com");
  });

  it("is not found for anyone else, and with the switch off", async () => {
    m.ctx = { ...operator, email: "owner@example.com" };
    await expect(SignupLinksPage()).rejects.toThrow("NOT_FOUND");
    m.ctx = operator;
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    await expect(SignupLinksPage()).rejects.toThrow("NOT_FOUND");
    expect(m.lists).not.toHaveBeenCalled();
  });

  it("has a tab for the same people, and for nobody else", async () => {
    const tabs = async () => renderToStaticMarkup(await AccountLayout({ children: null })).includes('href="/admin/account/signup-links"');
    expect(await tabs()).toBe(true);
    m.ctx = { ...operator, email: "owner@example.com" };
    expect(await tabs()).toBe(false);
    m.ctx = operator;
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    expect(await tabs()).toBe(false);
  });
});
