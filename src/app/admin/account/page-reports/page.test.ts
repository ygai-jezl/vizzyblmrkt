import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Settings › Page reports: the people who run the copy only, with the switch on.

const m = vi.hoisted(() => ({ ctx: null as unknown, lists: vi.fn(async () => ({ open: [], down: [], more: { open: false, down: false }, upTo: 300, next: 600 })) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "app.yougrow.test" }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext: async () => m.ctx }));
vi.mock("@/lib/sites/reporting/admin", async (orig) => ({ ...(await orig<object>()), pageReportLists: m.lists }));

const { default: PageReportsPage } = await import("./page");

const operator = { tenantId: "ten_A", region: "us", role: "admin", email: "ops@example.com", emailVerified: true };

beforeEach(() => {
  vi.clearAllMocks();
  for (const n of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"]) vi.stubEnv(n, "true");
  vi.stubEnv("LOOPS_OPERATOR_EMAILS", "ops@example.com");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
  m.ctx = operator;
});
afterEach(() => vi.unstubAllEnvs());

describe("Page reports", () => {
  it("lists the reports for someone who runs the copy", async () => {
    expect(await PageReportsPage()).toBeTruthy();
    expect(m.lists).toHaveBeenCalledWith("https://app.yougrow.test");
  });

  it("is not found for anyone else, and with the switch off", async () => {
    m.ctx = { ...operator, email: "owner@example.com" };
    await expect(PageReportsPage()).rejects.toThrow("NOT_FOUND");
    m.ctx = operator;
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    await expect(PageReportsPage()).rejects.toThrow("NOT_FOUND");
    expect(m.lists).not.toHaveBeenCalled();
  });
});
