import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GrowthSignals } from "@/lib/nav/growth";

const { requireAdminContext, getTenantById, startBusinessProfile, loadGrowthSignals, loadWeekCounts, loadReview, redirect, homeNextAction, numberTile, owesFirstIdea, makeFirstIdea } = vi.hoisted(() => ({
  requireAdminContext: vi.fn(),
  getTenantById: vi.fn(),
  startBusinessProfile: vi.fn(),
  loadGrowthSignals: vi.fn(),
  loadWeekCounts: vi.fn(),
  loadReview: vi.fn(),
  redirect: vi.fn(),
  homeNextAction: vi.fn(),
  numberTile: vi.fn(),
  owesFirstIdea: vi.fn(() => false),
  makeFirstIdea: vi.fn(),
}));

vi.mock("@/lib/signupLinks/firstIdea", () => ({ owesFirstIdea, makeFirstIdea }));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext }));
vi.mock("@/lib/tenant", () => ({ getTenantById }));
vi.mock("@/lib/tenant/control", () => ({ startBusinessProfile }));
vi.mock("@/lib/nav/growthSignals", () => ({ loadGrowthSignals, loadWeekCounts }));
vi.mock("@/lib/review/summary", () => ({ loadReview }));
vi.mock("@/lib/results/homeTile", () => ({ numberTile }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}));
vi.mock("../chat/DashboardChat", () => ({ DashboardChat: () => null }));
vi.mock("./AskChips", () => ({ AskChips: ({ prompts }: { prompts: string[] }) => createElement("p", null, prompts.join(" | ")) }));
vi.mock("@/lib/nextAction/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/nextAction/service")>()),
  homeNextAction,
}));
vi.mock("./NextActionCard", () => ({
  NextActionCard: ({ initial, stale, children }: { initial: { cardId: string } | null; stale: boolean; children: ReactNode }) =>
    createElement("div", { "data-next-action": initial?.cardId ?? "none", "data-stale": String(stale) }, children),
}));

const { HomeV2 } = await import("./HomeV2");

const CTX = { tenantId: "ten_demo", region: "us" as const, userId: "uid_owner", role: "admin" as const, source: "idtoken" as const };

/** A brand with a launch and a welcome email live, nothing else: Get ready is current. */
const SIGNALS: GrowthSignals & { lastEventAt: null; catalogSteps: number; recordsEver: number } = {
  activeLaunches: 1,
  firstLaunchId: "c1",
  welcomeEmailLive: true,
  signups: 4,
  workspaces: 0,
  firstWorkspaceId: null,
  postsScheduled: 0,
  newslettersSent: 0,
  lifecycle: true,
  products: 0,
  firstProductId: null,
  catalogReady: false,
  eventsReceived: false,
  journeys: 0,
  firstJourneyId: null,
  journeyPublished: false,
  journeyLive: false,
  setup: { domainVerified: false, senderDetails: false, logo: false, voice: false, emailStyle: false, knowledge: false, brandMapSaved: null, social: false, git: false },
  lastEventAt: null,
  catalogSteps: 0,
  recordsEver: 1,
};

const SWITCHES = ["ONBOARDING_ENABLED", "NEXT_ACTION_CARD_ENABLED", "NEXT_PUBLIC_HELP_PAGES_ENABLED", "NEXT_PUBLIC_SETUP_GUIDE_ENABLED", "NEXT_PUBLIC_LIFECYCLE_ENABLED", "LIFECYCLE_ENABLED"];

const profile = (answers: Record<string, string>) => ({ status: "done", via: "questions", answers, rev: 1, startedAt: "2026-11-25T09:00:00.000Z" });

async function renderHome(): Promise<string> {
  return renderToStaticMarkup((await HomeV2()) as ReactElement).replace(/&#x27;/g, "'");
}

/** The card's title and the first step it lists. */
function card(html: string): { title: string; firstStep: string } {
  const m = html.match(/<h2 class="text-sm font-semibold">([^<]*)<\/h2>[\s\S]*?<li[^>]*>[\s\S]*?<(?:a|span)[^>]*>([^<]+)</);
  return { title: m?.[1] ?? "", firstStep: m?.[2] ?? "" };
}

describe("Home's card of steps", () => {
  beforeEach(() => {
    for (const name of SWITCHES) delete process.env[name];
    process.env.NEXT_PUBLIC_HELP_PAGES_ENABLED = "true";
    process.env.NEXT_PUBLIC_SETUP_GUIDE_ENABLED = "true";
    requireAdminContext.mockResolvedValue(CTX);
    getTenantById.mockResolvedValue({ tenantName: "Fernhill Plants", businessProfile: profile({ run: "shop", stage: "established", want: "audience" }) });
    loadGrowthSignals.mockResolvedValue(SIGNALS);
    loadWeekCounts.mockResolvedValue({ signups: 1, emailsSent: null, emailsOpened: null, peopleInJourneys: null, liveJourneys: null });
    loadReview.mockResolvedValue({ aiLines: 0, items: [] });
    startBusinessProfile.mockResolvedValue(false);
    numberTile.mockResolvedValue(null);
  });
  afterEach(() => {
    for (const name of SWITCHES) delete process.env[name];
    vi.clearAllMocks();
  });

  it("is Next for the current stage with the switch off, whatever the brand answered", async () => {
    const html = await renderHome();
    expect(card(html)).toEqual({ title: "Next for get ready", firstStep: "Verify your sending domain" });
  });

  it("is Your next action with the switch on, listing the stage that fits the answers; the track stays on the current stage", async () => {
    process.env.ONBOARDING_ENABLED = "true";
    const html = await renderHome();
    expect(card(html).title).toBe("Your next action");
    // Wants an audience: content first, while Get ready is still where the brand is.
    expect(card(html).firstStep).toMatch(/^Start a content /);
    expect(html).toContain("0 of ");
    expect(html).toContain("Stage 1 of 5: Get ready.");
    expect(html).toMatch(/aria-current="step"[^>]*>(?:(?!<\/a>)[\s\S])*Get ready/);
    expect(redirect).not.toHaveBeenCalled();
    // No extra read: the answers come from the brand record Home already reads.
    expect(getTenantById).toHaveBeenCalledTimes(1);
  });

  it("starts a founder who skipped the welcome at the page that came with their brand, until they publish it", async () => {
    process.env.ONBOARDING_ENABLED = "true";
    getTenantById.mockResolvedValue({ tenantName: "Fern Lane Suppers", businessProfile: { status: "skipped", answers: {}, rev: 1, startedAt: "2026-12-20T09:00:00.000Z" } });
    loadGrowthSignals.mockResolvedValue({ ...SIGNALS, welcomeEmailLive: false, signups: 0, ideaPage: "waits" });
    const html = await renderHome();
    expect(card(html)).toEqual({ title: "Your next action", firstStep: "Create a launch" });
    expect(html).toContain('<a href="/admin/launches/c1/page" class="text-shell-ink hover:underline">Publish your page</a>');
    expect(html).toContain("1 of 4 done");
    loadGrowthSignals.mockResolvedValue({ ...SIGNALS, welcomeEmailLive: false, signups: 0, ideaPage: "live" });
    // Then the stage they are on, as before.
    expect(card(await renderHome()).firstStep).toBe("Verify your sending domain");
  });

  it("sends a new brand's admin to the welcome without marking it shown (the welcome does that)", async () => {
    process.env.ONBOARDING_ENABLED = "true";
    getTenantById.mockResolvedValue({ tenantName: "Fernhill Plants" });
    loadGrowthSignals.mockResolvedValue({ ...SIGNALS, activeLaunches: 0, firstLaunchId: null, welcomeEmailLive: false, signups: 0, recordsEver: 0 });
    await renderHome();
    expect(redirect).toHaveBeenCalledWith("/admin/welcome");
    // A redirect can be lost to a racing refresh: Home writes nothing, so the next visit sends them again.
    expect(startBusinessProfile).not.toHaveBeenCalled();
  });

  it("makes the idea a founder is still owed before it reads what the brand has", async () => {
    const tenant = { tenantName: "Fern Lane Suppers", businessProfile: profile({}) };
    getTenantById.mockResolvedValue(tenant);
    loadGrowthSignals.mockResolvedValueOnce({ ...SIGNALS, activeLaunches: 0, firstLaunchId: null, recordsEver: 0 });
    owesFirstIdea.mockReturnValueOnce(true);
    makeFirstIdea.mockResolvedValueOnce(true);
    expect(await renderHome()).toContain("4 signups");
    expect(makeFirstIdea.mock.calls).toEqual([[tenant]]);
    expect(loadGrowthSignals).toHaveBeenCalledTimes(2);
  });

  it("reads once for everybody else, and for a founder whose idea still can't be made", async () => {
    await renderHome();
    expect(makeFirstIdea).not.toHaveBeenCalled();
    owesFirstIdea.mockReturnValueOnce(true);
    makeFirstIdea.mockResolvedValueOnce(false);
    await renderHome();
    expect(loadGrowthSignals).toHaveBeenCalledTimes(2);
  });

  it("asks nothing about a website of a founder who has none", async () => {
    for (const name of ["IDEA_START_ENABLED", "SITES_EDITOR_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED"]) vi.stubEnv(name, "true");
    const chip = "Write my brand voice from my website";
    expect(await renderHome()).toContain(chip);
    getTenantById.mockResolvedValue({ tenantName: "Fern Lane Suppers", rootDomain: "", signupLink: { id: "sul_abcdefghijklmnopqrst" }, businessProfile: profile({}) });
    expect(await renderHome()).not.toContain(chip);
    vi.unstubAllEnvs();
  });

  it("is Your next action on the current stage after a skip", async () => {
    process.env.ONBOARDING_ENABLED = "true";
    getTenantById.mockResolvedValue({ tenantName: "Fernhill Plants", businessProfile: { ...profile({}), status: "skipped" } });
    expect(card(await renderHome())).toEqual({ title: "Your next action", firstStep: "Verify your sending domain" });
  });
  it("puts the Base44 card in the next action card's place until the app's first sign up", async () => {
    process.env.ONBOARDING_ENABLED = "true";
    loadGrowthSignals.mockResolvedValue({ ...SIGNALS, products: 1, firstProductId: "pcn_1", base44: { productId: "pcn_1", sent: false } });
    const html = await renderHome();
    // Tagged Beta: Base44 support is open to every brand as a beta.
    expect(html).toMatch(/>Grow your Base44 app<span[^>]*>Beta<\/span><\/h2>/);
    const rows = ["Put your waitlist in your app", "Send your app's sign ups", "Turn on the welcome journey"].map((t) => html.indexOf(t));
    expect(rows.every((i) => i > 0) && rows[0]! < rows[1]! && rows[1]! < rows[2]!).toBe(true);
    expect(html).toContain('href="/admin/launches/c1/widget"');
    expect(html).toContain('href="/admin/products/pcn_1"');
    expect(html).toContain("Needs you");
    expect(html).not.toContain("Your next action");
    loadGrowthSignals.mockResolvedValue({ ...SIGNALS, products: 1, firstProductId: "pcn_1", eventsReceived: true, base44: { productId: "pcn_1", sent: true } });
    expect(card(await renderHome()).title).toBe("Your next action");
  });

  describe("with Vizzy's card (NEXT_ACTION_CARD_ENABLED)", () => {
    beforeEach(() => {
      process.env.ONBOARDING_ENABLED = "true";
      process.env.NEXT_ACTION_CARD_ENABLED = "true";
      homeNextAction.mockResolvedValue({ view: { cardId: "nc_0000000000000001", steps: [], note: null, done: 0, total: 0 }, stale: true });
    });

    it("draws the kept card for an admin of a brand that told Vizzy about itself, the steps list inside it as the fallback", async () => {
      const html = await renderHome();
      expect(html).toContain('data-next-action="nc_0000000000000001" data-stale="true"');
      // The fallback is the steps list PR A shows, and Needs you sits beside the card.
      expect(card(html).title).toBe("Your next action");
      expect(html).toContain("Needs you");
      expect(homeNextAction).toHaveBeenCalledWith(CTX, expect.objectContaining({ signals: SIGNALS }));
    });

    it("is exactly PR A's Home with the switch off", async () => {
      process.env.NEXT_ACTION_CARD_ENABLED = "false";
      const html = await renderHome();
      expect(html).not.toContain("data-next-action");
      expect(homeNextAction).not.toHaveBeenCalled();
      expect(card(html).title).toBe("Your next action");
    });

    it("keeps the steps list for a member, a skipped welcome, and a brand that never answered", async () => {
      requireAdminContext.mockResolvedValue({ ...CTX, role: "member" });
      expect(await renderHome()).not.toContain("data-next-action");
      requireAdminContext.mockResolvedValue(CTX);
      getTenantById.mockResolvedValue({ tenantName: "Fernhill Plants", businessProfile: { ...profile({}), status: "skipped" } });
      expect(await renderHome()).not.toContain("data-next-action");
      getTenantById.mockResolvedValue({ tenantName: "Fernhill Plants", businessProfile: { ...profile({}), status: "started" } });
      expect(await renderHome()).not.toContain("data-next-action");
      expect(homeNextAction).not.toHaveBeenCalled();
    });

    it("keeps the steps list when the card can't be read, and never breaks Home", async () => {
      homeNextAction.mockRejectedValue(new Error("regional database down"));
      const html = await renderHome();
      expect(html).not.toContain("data-next-action");
      expect(card(html).title).toBe("Your next action");
    });
  });
});

describe("Home's tiles", () => {
  const tiles = (html: string) => {
    const week = html.slice(html.indexOf(">This week</h2>"));
    return [...week.matchAll(/<(a|div)([^>]*)><p class="[^"]*text-shell-muted">([^<]*)<\/p><p[^>]*>([^<]*)<\/p><p[^>]*>([^<]*)<\/p><\/\1>/g)].map(([, tag, attrs, label, value, hint]) => ({ tag, href: attrs!.match(/href="([^"]*)"/)?.[1] ?? null, label, value, hint }));
  };
  beforeEach(() => {
    for (const name of SWITCHES) delete process.env[name];
    requireAdminContext.mockResolvedValue(CTX);
    getTenantById.mockResolvedValue({ tenantName: "Harbour Kiln Pottery" });
    loadGrowthSignals.mockResolvedValue(SIGNALS);
    loadWeekCounts.mockResolvedValue({ signups: 1, emailsSent: null, emailsOpened: null, peopleInJourneys: null, liveJourneys: null });
    loadReview.mockResolvedValue({ aiLines: 0, items: [] });
    numberTile.mockResolvedValue(null);
  });
  afterEach(() => vi.clearAllMocks());

  it("are the stage's four, and none of them a link, while there is no number", async () => {
    expect(tiles(await renderHome()).map((t) => [t.tag, t.label])).toEqual([
      ["div", "Signups"],
      ["div", "New this week"],
      ["div", "Launches"],
      ["div", "Emails sent"],
    ]);
  });

  it("start with the brand's one number, which leads to its week; it is asked for with the brand Home already read", async () => {
    numberTile.mockResolvedValue({ label: "Workshop bookings", value: "19", hint: "9 to 15 November. 5 more than the week before", href: "/admin/analytics" });
    const shown = tiles(await renderHome());
    expect(shown[0]).toEqual({ tag: "a", href: "/admin/analytics", label: "Workshop bookings", value: "19", hint: "9 to 15 November. 5 more than the week before" });
    expect(shown.slice(1).map((t) => [t.tag, t.label])).toEqual([
      ["div", "Signups"],
      ["div", "New this week"],
      ["div", "Launches"],
    ]);
    expect(numberTile).toHaveBeenCalledWith(CTX, { tenantName: "Harbour Kiln Pottery" });
    expect(getTenantById).toHaveBeenCalledTimes(1);
  });

  it("are the stage's four when the brand's record can't be read", async () => {
    getTenantById.mockRejectedValue(new Error("control database down"));
    expect(tiles(await renderHome())).toHaveLength(4);
    expect(numberTile).toHaveBeenCalledWith(CTX, null);
  });

  it("fit a shop once every stage it has is running, and its track has no product to launch (IDEA_OFFER_ENABLED)", async () => {
    vi.stubEnv("ONBOARDING_ENABLED", "true");
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    const { setup: _setup, ...running } = { ...SIGNALS, workspaces: 1, firstWorkspaceId: "w1", postsScheduled: 2 };
    loadGrowthSignals.mockResolvedValue(running);
    getTenantById.mockResolvedValue({ tenantName: "Harbour Kiln Pottery", businessProfile: profile({ run: "shop" }) });
    const html = await renderHome();
    expect(html).toContain("Every stage is running.");
    expect(html).not.toContain("Launch product");
    expect(html).toContain("Plan next week's posts");
    expect(tiles(html).map((t) => t.label)).toEqual(["Signups", "New this week", "Posts scheduled", "Newsletters sent"]);
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    const off = await renderHome();
    expect(off).toContain("Launch product");
    vi.unstubAllEnvs();
  });
});
