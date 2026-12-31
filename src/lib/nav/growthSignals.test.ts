import { afterEach, describe, it, expect, vi } from "vitest";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { brandMapDocId } from "@/lib/types/brandMap";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { loadGrowthSignals, loadWeekCounts } from "./growthSignals";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const other: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };

function seed(db: FakeFirestore) {
  db.seed("campaigns", "c_old", { tenantId: "ten_A", waitlistName: "Old", createdAt: "2026-01-01T00:00:00Z" });
  db.seed("campaigns", "c_new", { tenantId: "ten_A", waitlistName: "New", createdAt: "2026-09-01T00:00:00Z" });
  db.seed("campaigns", "c_arch", {
    tenantId: "ten_A",
    waitlistName: "Gone",
    createdAt: "2026-09-10T00:00:00Z",
    archivedAt: "2026-09-11T00:00:00Z",
  });
  db.seed("journeys", "journey_c_new", { tenantId: "ten_A", status: "active" });
  db.seed("signups", "s1", { tenantId: "ten_A", status: "verified_active", createdAt: "2026-09-20T00:00:00Z" });
  db.seed("signups", "s2", { tenantId: "ten_A", status: "unverified", createdAt: "2026-09-01T00:00:00Z" });
  db.seed("signups", "s3", { tenantId: "ten_A", status: "offboarded", createdAt: "2026-09-21T00:00:00Z" });
  db.seed("signups", "sx", { tenantId: "ten_B", status: "verified_active", createdAt: "2026-09-21T00:00:00Z" });
  db.seed("workspaces", "w1", { tenantId: "ten_A", name: "Weekly", createdAt: "2026-09-02T00:00:00Z" });
  db.seed("campaign_scheduled_posts", "p1", { tenantId: "ten_A", jobKind: "publish", status: "pending" });
  db.seed("campaign_scheduled_posts", "p2", { tenantId: "ten_A", jobKind: "performance_fetch", status: "done" });
  db.seed("product_connections", "pc_sandbox", {
    tenantId: "ten_A",
    kind: "sandbox",
    status: "active",
    createdAt: "2026-09-03T00:00:00Z",
    catalog: { onboardingSteps: [{ id: "a" }] },
    health: { lastEventAt: "2026-09-22T00:00:00Z" },
  });
  db.seed("product_connections", "pc_real", {
    tenantId: "ten_A",
    kind: "custom",
    status: "active",
    createdAt: "2026-09-04T00:00:00Z",
    catalog: { onboardingSteps: [{ id: "a" }, { id: "b" }] },
    health: {},
  });
  db.seed("lifecycle_journeys", "lcj_1", {
    tenantId: "ten_A",
    status: "active",
    deliveryMode: "test",
    publishedVersion: 2,
    updatedAt: "2026-09-22T00:00:00Z",
  });
}

describe("loadGrowthSignals", () => {
  it("reads each stage's facts, tenant-scoped", async () => {
    const db = new FakeFirestore();
    seed(db);
    const s = await loadGrowthSignals(ctx, { lifecycle: true }, db);
    expect(s.activeLaunches).toBe(2);
    expect(s.firstLaunchId).toBe("c_new"); // newest active, not the archived one
    expect(s.welcomeEmailLive).toBe(true);
    expect(s.signups).toBe(2); // verified + unverified; offboarded and ten_B excluded
    expect(s.workspaces).toBe(1);
    expect(s.postsScheduled).toBe(1); // follow-up jobs don't count
    expect(s.products).toBe(1); // the sandbox doesn't count
    expect(s.catalogReady).toBe(true);
    expect(s.eventsReceived).toBe(false); // only the sandbox has events
    expect(s.catalogSteps).toBe(2);
    expect(s.journeys).toBe(1);
    expect(s.journeyPublished).toBe(true);
    expect(s.journeyLive).toBe(false); // published in test mode only
  });

  it("skips product reads where lifecycle is off", async () => {
    const db = new FakeFirestore();
    seed(db);
    const s = await loadGrowthSignals(ctx, { lifecycle: false }, db);
    expect(s.products).toBe(0);
    expect(s.journeys).toBe(0);
    expect(s.lifecycle).toBe(false);
  });

  it("an empty brand has nothing", async () => {
    const s = await loadGrowthSignals(other, { lifecycle: true }, new FakeFirestore());
    expect(s.activeLaunches).toBe(0);
    expect(s.signups).toBe(0);
    expect(s.firstLaunchId).toBeNull();
    expect(s.recordsEver).toBe(0);
  });

  it("counts every record the brand ever made, archived ones and sandboxes too", async () => {
    const db = new FakeFirestore();
    seed(db);
    // 3 launches (one archived), 1 programme, 2 connections (one a sandbox), 1 journey.
    expect((await loadGrowthSignals(ctx, { lifecycle: true }, db)).recordsEver).toBe(7);
    expect((await loadGrowthSignals(other, { lifecycle: true }, db)).recordsEver).toBe(0);

    const archivedOnly = new FakeFirestore();
    archivedOnly.seed("campaigns", "c_arch", { tenantId: "ten_A", waitlistName: "Gone", createdAt: "2026-09-10T00:00:00Z", archivedAt: "2026-09-11T00:00:00Z" });
    archivedOnly.seed("workspaces", "w_arch", { tenantId: "ten_A", name: "Old", archivedAt: "2026-09-11T00:00:00Z" });
    const s = await loadGrowthSignals(ctx, { lifecycle: true }, archivedOnly);
    expect(s.activeLaunches).toBe(0);
    expect(s.workspaces).toBe(0);
    expect(s.recordsEver).toBe(2);
  });

  it("doesn't count the idea a founder's brand came with, or that idea's own welcome journey, and shows it as any other", async () => {
    const db = new FakeFirestore();
    const journey = (id: string, campaignId: string) => db.seed("lifecycle_journeys", id, { tenantId: "ten_A", status: "draft", connectionId: "", audience: { kind: "waitlist", campaignId } });
    db.seed("campaigns", "fern-lane", { tenantId: "ten_A", waitlistName: "Fern Lane", createdAt: "2026-09-10T00:00:00Z", fromSignup: true });
    journey("lcj_first", "fern-lane");
    const first = await loadGrowthSignals(ctx, { lifecycle: true }, db);
    expect([first.recordsEver, first.activeLaunches, first.firstLaunchId]).toEqual([0, 1, "fern-lane"]);
    // A second one is their own, and so is its journey.
    db.seed("campaigns", "market-stall", { tenantId: "ten_A", waitlistName: "Market stall", createdAt: "2026-09-11T00:00:00Z" });
    expect((await loadGrowthSignals(ctx, { lifecycle: true }, db)).recordsEver).toBe(1);
    journey("lcj_second", "market-stall");
    expect((await loadGrowthSignals(ctx, { lifecycle: true }, db)).recordsEver).toBe(2);
  });

  it("knows whether any programme, connection or product journey exists, archived, sandbox and revoked too", async () => {
    const db = new FakeFirestore();
    seed(db);
    const s = await loadGrowthSignals(ctx, { lifecycle: true }, db);
    expect([s.anyProgramme, s.anyConnection, s.anyProductJourney]).toEqual([true, true, true]);
    const empty = await loadGrowthSignals(other, { lifecycle: true }, db);
    expect([empty.anyProgramme, empty.anyConnection, empty.anyProductJourney]).toEqual([false, false, false]);

    const kept = new FakeFirestore();
    kept.seed("workspaces", "w_arch", { tenantId: "ten_A", name: "Old", archivedAt: "2026-09-11T00:00:00Z" });
    kept.seed("product_connections", "pc_sandbox", { tenantId: "ten_A", kind: "sandbox", status: "revoked" });
    kept.seed("lifecycle_journeys", "lcj_welcome", { tenantId: "ten_A", status: "active", connectionId: "", audience: { kind: "waitlist", campaignId: "c1" } });
    const k = await loadGrowthSignals(ctx, { lifecycle: true }, kept);
    expect(k.workspaces).toBe(0);
    expect(k.products).toBe(0);
    expect([k.anyProgramme, k.anyConnection, k.anyProductJourney]).toEqual([true, true, false]);
    kept.seed("lifecycle_journeys", "lcj_arch", { tenantId: "ten_A", status: "archived", connectionId: "pc_sandbox" });
    expect((await loadGrowthSignals(ctx, { lifecycle: true }, kept)).anyProductJourney).toBe(true);
  });

  it("doesn't know the count when a list it counts couldn't be read", async () => {
    for (const collection of ["campaigns", "workspaces", "product_connections", "lifecycle_journeys"]) {
      const s = await loadGrowthSignals(other, { lifecycle: true }, failingFirestore(new FakeFirestore(), { collections: [collection] }));
      expect(s.recordsEver, collection).toBeNull();
    }
    // A count failing (signups, posts) leaves the lists, so the count is still known.
    const counts = await loadGrowthSignals(other, { lifecycle: true }, failingFirestore(new FakeFirestore(), { counts: true }));
    expect(counts.recordsEver).toBe(0);
    expect(counts.signups).toBeNull();
  });
});

describe("the newest idea's page (IDEA_START_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  /** Fern Lane's first idea, and its page: their sentence under its name, unless told otherwise. */
  function founder(page: { liveVersion?: number | null; making?: string; tenantId?: string } | null = {}, idea: Record<string, unknown> = {}): FakeFirestore {
    for (const name of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED", "IDEA_START_ENABLED"]) vi.stubEnv(name, "true");
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", { tenantName: "Fern Lane Suppers", rootDomain: "", allowedOrigins: [], ownerId: "usr_fern", region: "us", status: "active", createdAt: "2026-12-20T00:00:00Z", updatedAt: "2026-12-20T00:00:00Z" });
    db.seed("campaigns", "suppers", { tenantId: "ten_A", waitlistName: "Fern Lane Suppers", createdAt: "2026-12-20T00:00:00Z", fromSignup: true, ...idea });
    if (page) {
      db.seed("site_pages", "suppers", {
        tenantId: page.tenantId ?? "ten_A",
        campaignId: "suppers",
        draft: firstDraft({ waitlistName: "Fern Lane Suppers", hideCounts: false, configurationStyleJson: {}, fromSignup: true }, { tenantName: "Fern Lane Suppers", signupLink: { making: page.making ?? "Home cooked suppers, delivered on Fridays." } }, "en"),
        liveVersion: page.liveVersion ?? null,
        updatedAt: "2026-12-20T00:00:00Z",
      });
    }
    return db;
  }
  const pageOf = async (db: FakeFirestore) => (await loadGrowthSignals(ctx, { lifecycle: false }, db)).ideaPage;

  it("waits from the day the brand is made until they publish it", async () => {
    expect(await pageOf(founder())).toBe("waits");
    expect(await pageOf(founder({ liveVersion: 1 }))).toBe("live");
  });

  it("says nothing with the switch off, with no page made here, or with only the brand's name on it", async () => {
    const db = founder();
    vi.stubEnv("IDEA_START_ENABLED", "");
    expect(await loadGrowthSignals(ctx, { lifecycle: false }, db)).not.toHaveProperty("ideaPage");
    expect(await pageOf(founder(null))).toBeUndefined();
    expect(await pageOf(founder({ making: "" }))).toBeUndefined();
  });

  it("says nothing of a page that waits once there is another idea, or once theirs is over, and names the newest one's when it is live", async () => {
    const two = founder({ liveVersion: 2 });
    two.seed("campaigns", "older", { tenantId: "ten_A", waitlistName: "Older", createdAt: "2026-12-01T00:00:00Z" });
    expect(await pageOf(two)).toBe("live");
    const waiting = founder();
    waiting.seed("campaigns", "older", { tenantId: "ten_A", waitlistName: "Older", createdAt: "2026-12-01T00:00:00Z" });
    expect(await pageOf(waiting)).toBeUndefined();
    // An archived one doesn't count.
    waiting.seed("campaigns", "older", { tenantId: "ten_A", waitlistName: "Older", createdAt: "2026-12-01T00:00:00Z", archivedAt: "2026-12-02T00:00:00Z" });
    expect(await pageOf(waiting)).toBe("waits");
    expect(await pageOf(founder({}, { idea: { status: "parked", statusAt: "2026-12-21T00:00:00Z" } }))).toBeUndefined();
  });

  it("never reads another brand's page, and leaves the rest standing when the page can't be read", async () => {
    await expect(pageOf(founder({ tenantId: "ten_B" }))).resolves.toBeUndefined();
    const s = await loadGrowthSignals(ctx, { lifecycle: false }, failingFirestore(founder(), { collections: ["site_pages"] }));
    expect([s.ideaPage, s.activeLaunches, s.recordsEver]).toEqual([undefined, 1, 0]);
  });
});

describe("loadWeekCounts", () => {
  it("counts the last seven days", async () => {
    const db = new FakeFirestore();
    seed(db);
    const w = await loadWeekCounts(ctx, { lifecycle: true, now: new Date("2026-09-23T12:00:00Z") }, db);
    expect(w.signups).toBe(2); // s1 and the offboarded s3 joined this week
    expect(w.liveJourneys).toBe(0);
  });
});

describe("loadGrowthSignals for Built with Base44", () => {
  afterEach(() => vi.unstubAllEnvs());
  const setup = { emailStyle: false, brandMap: true };

  it("names the brand's newsletter only while its switch is on (Work task 57)", async () => {
    const db = new FakeFirestore();
    seed(db);
    db.seed("workspaces", "ws_nl", { tenantId: "ten_A", name: "Acme weekly", kind: "newsletter", createdAt: "2026-09-01T00:00:00Z" });
    db.seed("workspaces", "ws_nl_b", { tenantId: "ten_B", name: "Other weekly", kind: "newsletter", createdAt: "2026-09-05T00:00:00Z" });
    expect(await loadGrowthSignals(ctx, { lifecycle: false }, db)).not.toHaveProperty("newsletterWorkspaceId");
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    expect((await loadGrowthSignals(ctx, { lifecycle: false }, db)).newsletterWorkspaceId).toBe("ws_nl");
    db.seed("workspaces", "ws_nl", { ...(db.raw("workspaces", "ws_nl") as object), archivedAt: "2026-12-01T00:00:00Z" });
    expect((await loadGrowthSignals(ctx, { lifecycle: false }, db)).newsletterWorkspaceId).toBeNull();
  });

  it("adds nothing while the switch is off", async () => {
    const db = new FakeFirestore();
    seed(db);
    const s = await loadGrowthSignals(ctx, { lifecycle: true, setup }, db);
    expect(s).not.toHaveProperty("base44");
    expect(s.setup).not.toHaveProperty("siteOnBase44");
  });

  it("names the newest product built with Base44, whether it has sent, and a brand map site on base44.app", async () => {
    vi.stubEnv("API_V2_ENABLED", "true");
    vi.stubEnv("BASE44_CONNECT_ENABLED", "true");
    const db = new FakeFirestore();
    seed(db);
    const s0 = await loadGrowthSignals(ctx, { lifecycle: true, setup }, db);
    expect(s0.base44).toEqual({ productId: null, sent: false, connectedAt: null });
    expect(s0.setup?.siteOnBase44).toBe(false);

    const builtWith = { platform: "base44", appId: null, by: "chosen", at: "2026-12-15T09:00:00Z" };
    db.seed("product_connections", "pc_b44", { tenantId: "ten_A", kind: "custom", status: "active", createdAt: "2026-12-15T09:00:00Z", catalog: { onboardingSteps: [] }, health: {}, builtWith });
    db.seed("product_connections", "pc_b44_other", { tenantId: "ten_B", kind: "custom", status: "active", createdAt: "2026-12-16T09:00:00Z", catalog: { onboardingSteps: [] }, health: { lastEventAt: "2026-12-16T10:00:00Z" }, builtWith });
    db.seed("brand_maps", brandMapDocId("ten_A"), { tenantId: "ten_A", rev: 1, identity: { site: "https://fernhill.base44.app" } });
    const s = await loadGrowthSignals(ctx, { lifecycle: true, setup }, db);
    expect(s.base44).toEqual({ productId: "pc_b44", sent: false, connectedAt: "2026-12-15T09:00:00Z" });
    expect(s.setup?.siteOnBase44).toBe(true);
    expect((await loadGrowthSignals(other, { lifecycle: true }, db)).base44).toEqual({ productId: "pc_b44_other", sent: true, connectedAt: "2026-12-16T09:00:00Z" });
  });
});

describe("loadGrowthSignals for Built with n8n (Work task 85)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("names the product by n8n's own switch, and says nothing of a site: n8n hosts none", async () => {
    vi.stubEnv("API_V2_ENABLED", "true");
    const db = new FakeFirestore();
    seed(db);
    const builtWith = { platform: "n8n", appId: null, by: "chosen", at: "2026-12-28T09:00:00Z" };
    db.seed("product_connections", "pc_n8n", { tenantId: "ten_A", kind: "custom", status: "active", createdAt: "2026-12-28T09:00:00Z", catalog: { onboardingSteps: [] }, health: {}, builtWith });
    db.seed("brand_maps", brandMapDocId("ten_A"), { tenantId: "ten_A", rev: 1, identity: { site: "https://acme.app.n8n.cloud" } });
    const load = () => loadGrowthSignals(ctx, { lifecycle: true, setup: { emailStyle: false, brandMap: true } }, db);
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "true");
    const off = await load();
    expect(off).not.toHaveProperty("n8n");
    expect(off.setup?.siteOnLovable).toBe(false);

    vi.stubEnv("N8N_CONNECT_ENABLED", "true");
    const on = await load();
    expect(on.n8n).toEqual({ productId: "pc_n8n", sent: false, connectedAt: "2026-12-28T09:00:00Z" });
    expect(Object.keys(on.setup ?? {}).filter((k) => k.startsWith("siteOn") || k === "undefined")).toEqual(["siteOnLovable"]);
  });
});

describe("loadGrowthSignals for Built with Lovable (Work task 85)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const setup = { emailStyle: false, brandMap: true };
  const builtWith = { platform: "lovable", appId: null, by: "chosen", at: "2026-12-28T09:00:00Z" };
  const withProduct = () => {
    const db = new FakeFirestore();
    seed(db);
    db.seed("product_connections", "pc_lov", { tenantId: "ten_A", kind: "custom", status: "active", createdAt: "2026-12-28T09:00:00Z", catalog: { onboardingSteps: [] }, health: {}, builtWith });
    db.seed("product_connections", "pc_lov_other", { tenantId: "ten_B", kind: "custom", status: "active", createdAt: "2026-12-29T09:00:00Z", catalog: { onboardingSteps: [] }, health: { lastEventAt: "2026-12-29T10:00:00Z" }, builtWith });
    return db;
  };

  it("names the product and the site by Lovable's own switch, never by Base44's", async () => {
    vi.stubEnv("API_V2_ENABLED", "true");
    vi.stubEnv("BASE44_CONNECT_ENABLED", "true");
    const db = withProduct();
    db.seed("brand_maps", brandMapDocId("ten_A"), { tenantId: "ten_A", rev: 1, identity: { site: "https://fernhill.lovable.app" } });
    const off = await loadGrowthSignals(ctx, { lifecycle: true, setup }, db);
    expect(off).not.toHaveProperty("lovable");
    expect(off.setup).not.toHaveProperty("siteOnLovable");
    expect(off.setup?.siteOnBase44).toBe(false);

    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "true");
    const on = await loadGrowthSignals(ctx, { lifecycle: true, setup }, db);
    expect(on.lovable).toEqual({ productId: "pc_lov", sent: false, connectedAt: "2026-12-28T09:00:00Z" });
    expect(on.base44).toEqual({ productId: null, sent: false, connectedAt: null });
    expect([on.setup?.siteOnLovable, on.setup?.siteOnBase44]).toEqual([true, false]);
    expect((await loadGrowthSignals(other, { lifecycle: true }, db)).lovable).toEqual({ productId: "pc_lov_other", sent: true, connectedAt: "2026-12-29T09:00:00Z" });
  });

  it.each(["https://lovable.app", "https://a.fernhill.lovable.app", "https://notlovable.app", "https://fernhill.lovable.app.example.test", "https://fernhill.lovableproject.com", "https://fernhill.example.com"])(
    "is not an app's own address: %s",
    async (site) => {
      vi.stubEnv("API_V2_ENABLED", "true");
      vi.stubEnv("LOVABLE_CONNECT_ENABLED", "true");
      const db = new FakeFirestore();
      db.seed("brand_maps", brandMapDocId("ten_A"), { tenantId: "ten_A", rev: 1, identity: { site } });
      expect((await loadGrowthSignals(ctx, { lifecycle: true, setup }, db)).setup?.siteOnLovable).toBe(false);
    },
  );

  it("knows what the brand's open ideas say they are, and nothing of it while the switch is off (IDEA_OFFER_ENABLED)", async () => {
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    const db = new FakeFirestore();
    const idea = (run: string) => ({ status: "testing", offer: { run, what: "Something" } });
    db.seed("campaigns", "c1", { tenantId: "ten_A", waitlistName: "Biscuits", createdAt: "2026-12-01T00:00:00Z", idea: idea("shop") });
    db.seed("campaigns", "c2", { tenantId: "ten_A", waitlistName: "Old app", createdAt: "2026-12-02T00:00:00Z", archivedAt: "2026-12-03T00:00:00Z", idea: idea("app") });
    db.seed("campaigns", "c3", { tenantId: "ten_B", waitlistName: "Theirs", createdAt: "2026-12-02T00:00:00Z", idea: idea("app") });
    expect((await loadGrowthSignals(ctx, { lifecycle: true }, db)).ideasRun).toBe("shop");
    expect((await loadGrowthSignals(other, { lifecycle: true }, db)).ideasRun).toBe("app");
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    expect(await loadGrowthSignals(ctx, { lifecycle: true }, db)).not.toHaveProperty("ideasRun");
  });
});
