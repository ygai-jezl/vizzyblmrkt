import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_NEW_BRAND_MESSAGE } from "@/lib/auth/allowlist";

// The Add Brand page (Work task 81): the form for the people on the admin lists, and a plain line for
// somebody whose brand came from a sign-up link. The route refuses them too (src/app/api/admin/tenants).
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const { default: NewBrandPage } = await import("./page");

const person = { tenantId: "ten_home", region: "us", source: "idtoken", userId: "usr_nia", role: "admin", email: "nia@example.com", emailVerified: true };
const html = async () => renderToStaticMarkup(await NewBrandPage());

beforeEach(() => {
  vi.stubEnv("ADMIN_ALLOWED_EMAILS", "nia@example.com");
  vi.stubEnv("ADMIN_ALLOWED_DOMAINS", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("the Add Brand page", () => {
  it("is the form for somebody on the admin list", async () => {
    session.requireAdminContext.mockResolvedValue(person);
    expect(await html()).toContain("Create brand</button>");
  });

  it("says it isn't theirs to add to anyone else, with no form", async () => {
    session.requireAdminContext.mockResolvedValue({ ...person, tenantId: "ten_tidewell", userId: "usr_ada", email: "ada@example.org" });
    const page = await html();
    expect(page).toContain(NO_NEW_BRAND_MESSAGE.replaceAll("'", "&#x27;"));
    expect(page).not.toContain("<form");
  });
});
