import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand › Competitors, and Brand › Who we watch with its Publishers tab while PUBLISHERS_ENABLED is on.
const nav = vi.hoisted(() => ({ tab: null as string | null }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.tab ? `tab=${nav.tab}` : ""),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin/brand-kit/competitors",
  notFound: () => {
    throw new Error("not_found");
  },
}));
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const access = vi.hoisted(() => ({ brandCanUse: vi.fn(async (_ctx: unknown, _f: string) => true) }));
vi.mock("@/lib/plans/brandAccess", () => access);
vi.mock("@/lib/competitors/store", () => ({
  listCompetitors: vi.fn(async () => []),
  unseenChanges: vi.fn(async () => []),
  onBrandMap: vi.fn(async () => new Set()),
  competitorsWatchedLimit: vi.fn(async () => ({ limit: 10, from: "default" })),
}));
vi.mock("@/lib/brandStrategy/adminApi", () => ({ competitorsDoor: vi.fn(async () => null) }));
const read = vi.hoisted(() => ({
  publisherSummaries: vi.fn(async (): Promise<unknown[]> => []),
  // Publisher reads (PUBLISHER_ARTICLES_ENABLED): read only with their switch on.
  publisherArticlesOn: vi.fn(async () => true),
  publisherReadsMonth: vi.fn(async () => ({ used: 14, limit: 20 })),
}));
vi.mock("@/lib/publishers/read", () => read);
const pubStore = vi.hoisted(() => ({ publishersWatchedLimit: vi.fn(async () => ({ limit: 10, from: "default" })), listPublishers: vi.fn(async (): Promise<unknown[]> => [{ id: "pub_abcdef123456" }]) }));
vi.mock("@/lib/publishers/store", () => pubStore);

const { default: CompetitorsRoute } = await import("./page");
const { watchTabOf } = await import("@/components/admin/brand-kit/WhoWeWatchTabs");
const { CategoryGrid, CATEGORIES, withWatchName } = await import("@/components/admin/brand-kit/CategoryGrid");

const CTX = { tenantId: "ten_A", region: "us", userId: "usr_admin", role: "admin", source: "idtoken" };
const SUMMARY = {
  id: "pub_abcdef123456",
  name: "The Health Desk",
  address: "https://www.health-desk.example/running/",
  site: "health-desk.example",
  status: "watching",
  statusText: "Watching",
  problem: null,
  problemText: null,
  learning: "learning, 12 days left",
  feedUrl: "https://www.health-desk.example/running/feed/",
  feedKind: "feed",
  readThroughGoogle: null,
  postsThisMonth: 212,
  onSubjectsThisMonth: 14,
  pendingThisMonth: 0,
  unsortable: 0,
  lastCheckAt: "2026-12-02T06:10:00Z",
  nextCheckAt: "2026-12-03T06:10:00Z",
};

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&rsquo;|\u2019/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
async function render(tab?: string): Promise<string> {
  nav.tab = tab ?? null;
  return text(renderToStaticMarkup((await CompetitorsRoute({ searchParams: Promise.resolve(tab ? { tab } : {}) })) as ReactElement));
}

beforeEach(() => {
  session.requireAdminContext.mockResolvedValue(CTX);
  access.brandCanUse.mockResolvedValue(true);
  read.publisherSummaries.mockResolvedValue([SUMMARY]);
  vi.stubEnv("COMPETITORS_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Brand › Competitors and Who we watch", () => {
  it("is the Competitors page as before with Publishers off: no tabs, no publisher read", async () => {
    const html = await render("publishers");
    expect(html).toContain("Competitors Watch the businesses you compete with.");
    expect(html).not.toContain("Who we watch");
    expect(html).not.toContain("The Health Desk");
    expect(read.publisherSummaries).not.toHaveBeenCalled();
    expect(access.brandCanUse.mock.calls.map(([, f]) => f)).not.toContain("publishers");
  });

  it("is Who we watch with two tabs with Publishers on, Competitors open by default and no publisher day read for it", async () => {
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    const html = await render();
    expect(html).toContain("Who we watch");
    expect(html).toContain("Competitors 0");
    expect(html).toContain("Publishers 1");
    // Opened on Competitors: how many publishers, but neither their list's numbers nor the tab itself.
    expect(read.publisherSummaries).not.toHaveBeenCalled();
    expect(html).not.toContain("The Health Desk");
    // Opened on Publishers: this month's numbers, from the day counters.
    const pub = await render("publishers");
    expect(read.publisherSummaries).toHaveBeenCalledTimes(1);
    expect(pub).toContain("The Health Desk");
    expect(pub).toContain("This month: 212 posts, 14 on your subjects");
    expect(pub).toContain("learning, 12 days left");
  });

  it("opens the Publishers tab from ?tab=publishers, and any other tab on Competitors", () => {
    expect(watchTabOf("publishers")).toBe("publishers");
    expect(watchTabOf("competitors")).toBe("competitors");
    expect(watchTabOf("press")).toBe("competitors");
    expect(watchTabOf(null)).toBe("competitors");
  });

  it("says how many the plan watches, and what the press signals need on a small plan", async () => {
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    pubStore.publishersWatchedLimit.mockResolvedValueOnce({ limit: 1, from: "plan" });
    let html = await render("publishers");
    expect(html).toContain("Watching 1 of 1 on your plan");
    expect(html).toContain("Rising needs at least 2 publishers. Your plan watches 1.");
    pubStore.publishersWatchedLimit.mockResolvedValueOnce({ limit: 2, from: "plan" });
    html = await render("publishers");
    expect(html).toContain("Moving fast and new themes need 3 publishers. Your plan watches 2.");
    pubStore.publishersWatchedLimit.mockResolvedValueOnce({ limit: 5, from: "plan" });
    html = await render("publishers");
    expect(html).not.toContain("Your plan watches");
  });

  it("with publisher reads on, says the brand's reads this month against its plan's, and each publisher's reads", async () => {
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    const off = await render("publishers");
    expect(off).not.toContain("Reads used this month");
    expect(read.publisherArticlesOn).not.toHaveBeenCalled();
    expect(read.publisherReadsMonth).not.toHaveBeenCalled();
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
    read.publisherSummaries.mockResolvedValue([{ ...SUMMARY, articles: { read: 9, namesYou: 1, competitors: [{ name: "Heel Clinic", times: 3 }] } }]);
    const on = await render("publishers");
    expect(on).toContain("Reads used this month: 14 of 20");
    expect(on).toContain("This month: 212 posts, 14 on your subjects, 9 articles read");
    expect(on).toContain("Names you 1 time · Heel Clinic 3");
    expect(read.publisherSummaries).toHaveBeenLastCalledWith(CTX, {}, { articles: true });
    // A brand that can't use them: as before.
    read.publisherArticlesOn.mockResolvedValueOnce(false);
    read.publisherSummaries.mockResolvedValue([SUMMARY]);
    expect(await render("publishers")).not.toContain("Reads used this month");
  });

  it("says Publishers isn't included for a brand without it, and keeps Competitors", async () => {
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    access.brandCanUse.mockImplementation(async (_ctx, f) => f !== "publishers");
    const html = await render("publishers");
    expect(html).toContain("Publishers isn't included for this brand.");
    expect(read.publisherSummaries).not.toHaveBeenCalled();
  });
});

describe("the Brand card", () => {
  it("reads Who we watch with Publishers on, Competitors off, with the same route", () => {
    const icon = CATEGORIES[0]!.icon;
    const named = (on: boolean) => withWatchName([{ key: "competitors", label: "Competitors", icon, href: "/admin/brand-kit/competitors" }], on)[0]!;
    expect(named(false).label).toBe("Competitors");
    expect(named(true)).toMatchObject({ label: "Who we watch", href: "/admin/brand-kit/competitors" });
    expect(withWatchName(CATEGORIES, true).filter((c) => c.key !== "competitors")).toEqual(CATEGORIES.filter((c) => c.key !== "competitors"));
    const off = renderToStaticMarkup(createElement(CategoryGrid, { phase3: true }));
    expect(off).not.toContain("Who we watch");
  });
});
