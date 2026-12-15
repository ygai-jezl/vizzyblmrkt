import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

// The draft's preview (SITES_PUBLISH_ENABLED): signed in members of the idea's brand only, and not
// found for anyone else, another brand's idea, a link only list or an idea with no page.

const m = vi.hoisted(() => ({
  admin: null as unknown,
  campaign: null as Record<string, unknown> | null,
  page: null as Record<string, unknown> | null,
  drawn: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/auth/session", () => ({ getAdminContext: vi.fn(async () => m.admin) }));
vi.mock("@/lib/tenant", () => ({
  forTenant: () => ({ campaigns: { getById: async () => m.campaign } }),
  getTenantById: async () => ({ id: "ten_A", tenantName: "Fernhill Plants" }),
}));
vi.mock("@/lib/sites/pages/service", () => ({ getSitePage: async () => m.page }));
vi.mock("@/components/sites/blocks/renderBlockPage", () => ({ renderDraftPage: m.drawn }));

const { default: Preview, metadata } = await import("./page");

const ON = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"];
const open = (sp: Record<string, string> = {}) => Preview({ params: Promise.resolve({ campaignId: "spring" }), searchParams: Promise.resolve(sp) });

beforeEach(() => {
  vi.clearAllMocks();
  for (const n of ON) vi.stubEnv(n, "true");
  m.admin = { tenantId: "ten_A", region: "us", role: "member", email: "owner@example.com" };
  m.campaign = { id: "spring", tenantId: "ten_A", waitlistName: "Spring" };
  m.page = { campaignId: "spring", draft: { look: "clean", blocks: [] } };
  m.drawn.mockResolvedValue("drawn");
});
afterEach(() => vi.unstubAllEnvs());

describe("the preview", () => {
  it("draws the draft for a member, with the preview bar and You're in after a confirm", async () => {
    expect(await open({ verified: "1" })).toBe("drawn");
    const [ctx, campaign, , draft, opts] = m.drawn.mock.calls[0]!;
    expect(ctx).toBe(m.admin);
    expect(campaign).toBe(m.campaign);
    expect(draft).toEqual({ look: "clean", blocks: [] });
    expect(opts.justVerified).toBe(true);
    expect(renderToStaticMarkup(opts.before as ReactElement)).toContain("only your team can open this page");
  });

  it("is kept out of search", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("is not found with the switch off, signed out, for another brand's idea, a link only list or no page", async () => {
    const cases: Array<() => void> = [
      () => vi.stubEnv("SITES_PUBLISH_ENABLED", ""),
      () => (m.admin = null),
      () => (m.campaign = null),
      () => (m.campaign = { id: "spring", linkOnly: true }),
      () => (m.page = null),
    ];
    for (const arrange of cases) {
      for (const n of ON) vi.stubEnv(n, "true");
      m.admin = { tenantId: "ten_A", region: "us", role: "member" };
      m.campaign = { id: "spring", tenantId: "ten_A" };
      m.page = { campaignId: "spring", draft: {} };
      arrange();
      await expect(open()).rejects.toThrow("NOT_FOUND");
    }
    expect(m.drawn).not.toHaveBeenCalled();
  });
});
