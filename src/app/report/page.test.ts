import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /report?idea=: the form for an idea we host, else what's wrong, and nothing with the switch off.

const m = vi.hoisted(() => ({ campaign: null as Record<string, unknown> | null, down: false, hosted: null as string | null, ctx: { tenantId: "ten_A", region: "us", source: "tenant_param" } as unknown }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "app.yougrow.test", "x-forwarded-proto": "https" }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<object>()),
  resolveTenantForRequest: async () => m.ctx,
  getTenantById: async () => ({ id: "ten_A", tenantName: "Fernhill Plants" }),
  forTenant: () => ({ campaigns: { getById: async () => m.campaign } }),
}));
vi.mock("@/lib/sites/reporting/takedowns", () => ({ isTakenDown: async () => m.down }));
vi.mock("@/lib/sites/built/publish", () => ({ livePageUrl: async () => m.hosted }));
vi.mock("@/components/sites/report/ReportForm", () => ({
  ReportForm: (p: { idea: string; endpoint: string }) => `form:${p.idea}:${p.endpoint}`,
}));

const { default: ReportPage, metadata } = await import("./page");
const open = async (sp: Record<string, string>) => renderToStaticMarkup((await ReportPage({ searchParams: Promise.resolve(sp) })) as ReactElement);

beforeEach(() => {
  for (const n of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"]) vi.stubEnv(n, "true");
  m.campaign = { id: "spring", tenantId: "ten_A", waitlistName: "Spring" };
  m.down = false;
  m.hosted = null;
});
afterEach(() => vi.unstubAllEnvs());

describe("the report page", () => {
  it("shows the form for an idea we host, posting with ?t=, and a way back", async () => {
    const html = await open({ idea: "spring", t: "ten_A" });
    expect(html).toContain("<h1");
    expect(html).toContain("Report this page");
    expect(html).toContain("form:spring:/api/report?t=ten_A");
    expect(html).toContain('href="/waitlist/spring?t=ten_A"');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("goes back to the page at the brand's own address when the visitor came from there", async () => {
    m.hosted = "https://fernhill.pages.example.com/spring/";
    expect(await open({ idea: "spring", t: "ten_A", from: "page" })).toContain('href="https://fernhill.pages.example.com/spring/"');
    expect(await open({ idea: "spring", t: "ten_A" })).toContain('href="/waitlist/spring?t=ten_A"');
    m.hosted = null;
    expect(await open({ idea: "spring", t: "ten_A", from: "page" })).toContain('href="/waitlist/spring?t=ten_A"');
  });

  it("says when the page isn't one we host, a link only list included", async () => {
    m.campaign = null;
    expect(await open({ idea: "nope" })).toContain("We couldn&#x27;t find that page.");
    m.campaign = { id: "updates", linkOnly: true };
    expect(await open({ idea: "updates" })).toContain("We couldn&#x27;t find that page.");
    expect(await open({})).toContain("We couldn&#x27;t find that page.");
  });

  it("says a page taken down isn't available, with no form", async () => {
    m.down = true;
    const html = await open({ idea: "spring" });
    expect(html).toContain("This page isn&#x27;t available");
    expect(html).not.toContain("form:");
  });

  it("is not found with the switch off", async () => {
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    await expect(open({ idea: "spring" })).rejects.toThrow("NOT_FOUND");
  });
});
