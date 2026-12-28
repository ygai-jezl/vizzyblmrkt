import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_TAGS_WORDS as W } from "@/lib/linkTags/words";

/** Insights › Overview, "Content that brings signups": asked for by hand today, a tick with LINK_TAGS_ENABLED on. */

const h = vi.hoisted(() => ({
  role: "admin",
  campaigns: [] as { value: string; count: number }[],
  links: [] as { value: string; count: number }[],
  names: {} as Record<string, string>,
  basis: "recent_signups",
  getTenantById: vi.fn(),
  nameLinkCodes: vi.fn(),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext: async () => ({ tenantId: "ten_A", region: "us", source: "session", userId: "usr_1", role: h.role }) }));
vi.mock("@/lib/tenant", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant")>()), getTenantById: h.getTenantById }));
vi.mock("@/lib/linkTags/names", () => ({ nameLinkCodes: h.nameLinkCodes }));
vi.mock("./ResultSection", () => ({ ResultSection: (p: { ctx: { tenantId: string }; tenant: { id: string } | null; changing: boolean }) => createElement("i", null, `one number for ${p.ctx.tenantId}, ${p.tenant?.id ?? "unread"}${p.changing ? ", changing" : ""}`) }));
vi.mock("@/lib/insights/overview", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/overview")>()),
  loadInsightsOverview: async () => ({
    tiles: [],
    weeks: [],
    sources: { rows: [], total: 0, contentCampaigns: h.campaigns, links: h.links, basis: h.basis, sampled: false },
    bestEmail: null,
    funnel: null,
  }),
}));

const { InsightsOverviewSection } = await import("./InsightsOverviewSection");

const page = async (props?: { changingNumber?: boolean }) => renderToStaticMarkup(await InsightsOverviewSection(props));
/** The card's first line, as a browser gets it. */
async function line(): Promise<string> {
  const html = await page();
  return html.match(/<li>(<span class="font-medium">Content that brings signups: <\/span>.*?)<\/li>/s)![1]!;
}
const box = (html: string) => html.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0] ?? null;

beforeEach(() => {
  h.role = "admin";
  h.campaigns = [];
  h.links = [];
  h.names = {};
  h.nameLinkCodes.mockReset().mockImplementation(async (_ctx: unknown, rows: { value: string }[]) => rows.map((r) => (h.names[r.value] ? { ...r, label: h.names[r.value] } : r)));
  h.basis = "recent_signups";
  h.getTenantById.mockReset().mockResolvedValue({ id: "ten_A" });
});
afterEach(() => vi.unstubAllEnvs());

describe("Content that brings signups, with LINK_TAGS_ENABLED off", () => {
  it("asks for utm_campaign by hand as it does today, even for a brand that ticked the box before", async () => {
    h.getTenantById.mockResolvedValue({ id: "ten_A", linkTags: { on: true } });
    expect(await line()).toBe(
      '<span class="font-medium">Content that brings signups: </span><span class="text-neutral-500">none tagged yet. Add <code class="text-xs">utm_campaign</code> to the links in your posts and newsletters to see which ones work.</span>',
    );
    expect(h.getTenantById).not.toHaveBeenCalled();
  });

  it("lists the campaigns as it does today", async () => {
    h.campaigns = [{ value: "spring-classes", count: 12 }, { value: "glaze-week", count: 3 }];
    expect(await line()).toBe('<span class="font-medium">Content that brings signups: </span><span>“spring-classes” (12)</span><span>, “glaze-week” (3)</span>');
    expect(h.nameLinkCodes).not.toHaveBeenCalled();
  });
});

describe("Content that brings signups, with LINK_TAGS_ENABLED on", () => {
  beforeEach(() => vi.stubEnv("LINK_TAGS_ENABLED", "true"));

  it("has the tick where it asked for tags by hand, empty until an admin ticks it", async () => {
    const html = await line();
    expect(html).toContain(W.toggle);
    expect(html).toContain(W.what.replaceAll("'", "&#x27;"));
    expect(html).not.toContain("utm_campaign");
    expect(html).toContain("no signups from a tagged post or email in the last 30 days.");
    expect(box(html)).not.toContain("checked");
    expect(box(html)).not.toContain("disabled");
    expect(h.getTenantById).toHaveBeenCalledWith("ten_A");
  });

  it("shows it ticked, and keeps it in reach once there is content to list", async () => {
    h.getTenantById.mockResolvedValue({ id: "ten_A", linkTags: { on: true } });
    h.links = [{ value: "spring-classes", count: 12 }];
    const html = await line();
    expect(html).toContain("“spring-classes” (12)");
    expect(box(html)).toContain('checked=""');
  });

  it("names the three posts or emails that brought most, and shows any other tag as it is", async () => {
    h.names = { "yg-7k2m9qab": "LinkedIn post “A team day in clay”" };
    h.links = [{ value: "yg-7k2m9qab", count: 1200 }, { value: "glaze-week", count: 3 }, { value: "autumn-fair", count: 2 }, { value: "yg-c4d5e6f7", count: 1 }];
    expect(await line()).toContain("<span>LinkedIn post “A team day in clay” (1,200)</span><span>, “glaze-week” (3)</span><span>, “autumn-fair” (2)</span><div");
    expect(h.nameLinkCodes).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "ten_A" }), h.links.slice(0, 3));
  });

  it("a member sees whether it is ticked and can't change it", async () => {
    h.role = "member";
    h.getTenantById.mockResolvedValue({ id: "ten_A", linkTags: { on: true } });
    const html = await line();
    expect(box(html)).toContain('checked=""');
    expect(box(html)).toContain('disabled=""');
    expect(html).toContain(W.member);
  });

  it("says so when the setting, or the numbers, couldn't be read", async () => {
    h.getTenantById.mockRejectedValue(new Error("unavailable"));
    h.basis = "none";
    const html = await line();
    expect(html).toContain(W.unread.replaceAll("'", "&#x27;"));
    expect(html).toContain("not available right now.");
    expect(box(html)).toBeNull();
  });
});

describe("the brand's one number, with BRAND_RESULT_ENABLED", () => {
  const ONE = "<i>one number for ten_A, ten_A</i>";

  it("isn't there with the switch off, and the brand isn't read for it", async () => {
    expect(await page({ changingNumber: true })).not.toContain("<i>");
    expect(h.getTenantById).not.toHaveBeenCalled();
  });

  it("is over everything else with it on, and says when an admin is changing it", async () => {
    vi.stubEnv("BRAND_RESULT_ENABLED", "true");
    expect(await page()).toMatch(new RegExp(`^<div class="space-y-6">${ONE}`));
    expect(await page({ changingNumber: true })).toContain("<i>one number for ten_A, ten_A, changing</i>");
    h.getTenantById.mockRejectedValue(new Error("unavailable"));
    expect(await page()).toContain("<i>one number for ten_A, unread</i>");
  });

  it("takes the tick up there with it, so there is one box and not two", async () => {
    vi.stubEnv("BRAND_RESULT_ENABLED", "true");
    vi.stubEnv("LINK_TAGS_ENABLED", "true");
    h.links = [{ value: "spring-classes", count: 12 }];
    const html = await page();
    expect(box(html)).toBeNull();
    expect(html).toContain("“spring-classes” (12)");
    expect(h.getTenantById).toHaveBeenCalledTimes(1);
  });
});
