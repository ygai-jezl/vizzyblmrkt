import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { recordingFirestore } from "@/lib/tenant/testing/recordingFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import { attachBrandToOrganisation, ensureBrandOrganisation, getTenantById } from "@/lib/tenant";
import { planById } from "./catalog";
import { checkAllowance, mayAddUser, organisationAllowance, organisationUsage, type UsageDeps } from "./usage";

const T0 = "2026-11-01T00:00:00.000Z";
const NOW = new Date("2026-11-20T12:00:00.000Z");

function brand(name: string, region: Region, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tenantName: name,
    rootDomain: `${name.toLowerCase()}.example.com`,
    status: "active",
    region,
    allowedOrigins: [],
    ownerId: "usr_owner",
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

const ctxOf = (tenantId: string, region: Region, userId: string, role: "admin" | "member" = "admin"): TenantContext => ({ tenantId, region, userId, role, source: "idtoken" });

let control: FakeFirestore;
let us: FakeFirestore;
let eu: FakeFirestore;
let deps: UsageDeps;

function seedPeople(db: FakeFirestore, tenantId: string, all: number, other = 0) {
  for (let i = 0; i < all; i += 1) db.seed("contacts", `${tenantId}_p${i}`, { tenantId, memberOf: ["all", "via:form"], email: `p${i}@example.com` });
  for (let i = 0; i < other; i += 1) db.seed("contacts", `${tenantId}_o${i}`, { tenantId, memberOf: ["via:site"], email: `o${i}@example.com` });
}

beforeEach(() => {
  vi.stubEnv("PLANS_ENABLED", "true");
  vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
  for (const s of ["BRAND_MAP_NEXT_UP_ENABLED", "CREATE_ARTICLE_AUTOPILOT_ENABLED", "COMPETITORS_ENABLED", "COMPETITOR_ARTICLES_ENABLED"]) vi.stubEnv(s, "");
  control = new FakeFirestore();
  us = new FakeFirestore();
  eu = new FakeFirestore();
  deps = { db: control, dataDb: (r) => (r === "eu" ? eu : us), now: () => NOW };

  // Acme (us) and Beta (eu) share a Pro organisation; usr_owner owns it.
  control.seed("tenants", "ten_A", brand("Acme", "us", { organisationId: "org_ten_A", orgPlan: "pro" }));
  control.seed("tenants", "ten_B", brand("Beta", "eu", { organisationId: "org_ten_A", orgPlan: "pro" }));
  control.seed("organisations", "org_ten_A", {
    name: "Acme group",
    plan: "pro",
    planSince: T0,
    brandIds: ["ten_A", "ten_B"],
    ownerIds: ["usr_owner"],
    createdBy: "backfill",
    createdAt: T0,
    updatedAt: T0,
  });
  for (const [id, userId, tenantId] of [
    ["ten_A_usr_owner", "usr_owner", "ten_A"],
    ["ten_B_usr_owner", "usr_owner", "ten_B"],
    ["ten_A_usr_member", "usr_member", "ten_A"],
  ]) control.seed("tenant_users", id!, { userId, tenantId, role: "admin", joinedAt: T0 });

  seedPeople(us, "ten_A", 3, 1);
  seedPeople(eu, "ten_B", 2);
  // Beta's rows in the wrong region's database would be a residency bug; they must never count.
  seedPeople(us, "ten_B", 7);
  us.seed("campaigns", "c1", { tenantId: "ten_A" });
  us.seed("campaigns", "c2", { tenantId: "ten_A", archivedAt: null });
  us.seed("campaigns", "c3", { tenantId: "ten_A", archivedAt: T0 });
  eu.seed("campaigns", "c4", { tenantId: "ten_B" });
});

afterEach(() => vi.unstubAllEnvs());

describe("organisationUsage", () => {
  it("shows an owner the whole organisation, across regions, with each user counted once", async () => {
    // The owner's role claim is member: the organisation's ownerIds decide, never the role.
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner", "member"), deps);

    expect(s.month).toBe("2026-11");
    expect(s.plan).toBe("pro");
    expect(s.organisation).toEqual({ id: "org_ten_A", name: "Acme group", plan: "pro", planSince: T0, owner: true, view: "organisation" });
    expect(s.thisBrand).toMatchObject({ id: "ten_A", name: "Acme", region: "us", people: 3, liveLaunches: 2, liveLaunchesCapped: false, liveLaunchesLimit: 5 });
    expect(s.brands).toEqual([
      { id: "ten_A", name: "Acme", region: "us", status: "active", isThis: true, people: 3, liveLaunches: 2, liveLaunchesCapped: false },
      { id: "ten_B", name: "Beta", region: "eu", status: "active", isThis: false, people: 2, liveLaunches: 1, liveLaunchesCapped: false },
    ]);
    const a = Object.fromEntries(s.allowances!.map((r) => [r.key, r]));
    expect(a.brands).toMatchObject({ used: 2, limit: 3, counted: true, scope: "organisation", over: false });
    expect(a.users).toMatchObject({ used: 2, limit: null, counted: true });
    expect(a.people).toMatchObject({ used: 5, limit: 10000, counted: true });
    expect(a.liveIdeas).toMatchObject({ label: "Live launches", used: 2, limit: 5, scope: "brand" });
  });

  it("calls live launches live ideas while the words are on", async () => {
    for (const k of ["NEXT_PUBLIC_NAV_V2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED", "NEXT_PUBLIC_NAV_IDEAS_ENABLED", "LAUNCH_IDEAS_ENABLED"]) vi.stubEnv(k, "true");
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    const a = Object.fromEntries(s.allowances!.map((r) => [r.key, r]));
    expect(a.liveIdeas).toMatchObject({ label: "Live ideas", used: 2, limit: 5, scope: "brand" });
    expect(a.people?.label).toBe("People");
  });

  it("leaves emails and AI credits not counted, with AI credits per user", async () => {
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    const a = Object.fromEntries(s.allowances!.map((r) => [r.key, r]));
    expect(a.emailsPerMonth).toMatchObject({ used: null, counted: false, limit: 5000, over: false });
    expect(a.aiCreditsPerMonth).toMatchObject({ used: null, counted: false, limit: 500, perUser: true });
  });

  it("shows anyone else only this brand, and reads no other brand", async () => {
    const asked: string[] = [];
    const load = vi.fn((id: string) => getTenantById(id, control));
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_member", "admin"), {
      ...deps,
      db: recordingFirestore(control, asked),
      dataDb: (r) => recordingFirestore(r === "eu" ? eu : us, asked),
      loadTenant: load,
    });

    expect(s.organisation).toEqual({ id: null, name: null, plan: "pro", planSince: T0, owner: false, view: "brand" });
    expect(s.brands).toBeNull();
    expect(s.allowances).toBeNull();
    expect(s.thisBrand).toMatchObject({ people: 3, liveLaunches: 2 });
    expect(load.mock.calls.map(([id]) => id)).toEqual(["ten_A"]);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((id) => id === "ten_A")).toBe(true);
  });

  it("never names the other brand to someone who isn't an owner after brands are combined", async () => {
    control.seed("tenants", "ten_stealth", brand("Stealth Project", "us"));
    control.seed("tenants", "ten_quill", brand("Quill", "us"));
    control.seed("tenant_users", "ten_quill_usr_quill", { userId: "usr_quill", tenantId: "ten_quill", role: "admin", joinedAt: T0 });
    await ensureBrandOrganisation("ten_stealth", { plan: "pro", createdBy: "backfill", ownerIds: ["usr_owner"] }, control);
    await ensureBrandOrganisation("ten_quill", { plan: "free", createdBy: "backfill", ownerIds: ["usr_quill"] }, control);
    expect(await attachBrandToOrganisation("ten_quill", "org_ten_stealth", { actor: "move-brand:test" }, control)).toBe("moved");

    const s = await organisationUsage(ctxOf("ten_quill", "us", "usr_quill"), deps);
    expect(s.organisation).toMatchObject({ id: null, name: null, plan: "pro", owner: false, view: "brand" });
    expect(JSON.stringify(s)).not.toMatch(/stealth/i);

    // Its owner sees the organisation, still named after the brand it was made for.
    const owner = await organisationUsage(ctxOf("ten_quill", "us", "usr_owner"), deps);
    expect(owner.organisation).toMatchObject({ id: "org_ten_stealth", name: "Stealth Project", view: "organisation" });
    expect(owner.brands?.map((b) => b.name)).toEqual(["Stealth Project", "Quill"]);
  });

  it("shows and counts no listed brand whose own record points at another organisation", async () => {
    // Drift (--check reports it): org_ten_A lists ten_C, but ten_C belongs to org_ten_C.
    control.seed("tenants", "ten_C", brand("OtherCo", "us", { organisationId: "org_ten_C", orgPlan: "free" }));
    control.seed("organisations", "org_ten_C", { name: "OtherCo", plan: "free", planSince: T0, brandIds: ["ten_C"], ownerIds: ["usr_c"], createdBy: "backfill", createdAt: T0, updatedAt: T0 });
    control.seed("organisations", "org_ten_A", { ...control.raw("organisations", "org_ten_A"), brandIds: ["ten_A", "ten_B", "ten_C"] });
    seedPeople(us, "ten_C", 4);

    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(s.brands?.map((b) => b.id)).toEqual(["ten_A", "ten_B"]);
    expect(JSON.stringify(s.brands)).not.toContain("OtherCo");
    // People can't be totalled without it, so the line says so rather than undercounting.
    expect(s.allowances?.find((r) => r.key === "people")?.used).toBeNull();
  });

  it("shows a one-brand organisation to any viewer", async () => {
    control.seed("tenants", "ten_C", brand("Gamma", "us", { organisationId: "org_ten_C", orgPlan: "free" }));
    control.seed("organisations", "org_ten_C", { name: "Gamma", plan: "free", planSince: T0, brandIds: ["ten_C"], ownerIds: [], createdBy: "backfill", createdAt: T0, updatedAt: T0 });

    const s = await organisationUsage(ctxOf("ten_C", "us", "usr_member", "member"), deps);

    expect(s.organisation).toMatchObject({ owner: false, view: "organisation" });
    expect(s.brands?.map((b) => b.id)).toEqual(["ten_C"]);
    expect(s.allowances?.find((r) => r.key === "aiCreditsPerMonth")).toMatchObject({ limit: 50, perUser: false });
  });

  it("counts people by the all tag only with person links on", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "");
    expect((await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps)).thisBrand.people).toBe(4);
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    expect((await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps)).thisBrand.people).toBe(3);
  });

  it("lists and counts a suspended brand, marked as such", async () => {
    control.seed("tenants", "ten_B", brand("Beta", "eu", { organisationId: "org_ten_A", orgPlan: "pro", status: "suspended" }));
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(s.brands?.find((b) => b.id === "ten_B")?.status).toBe("suspended");
    expect(s.allowances?.find((r) => r.key === "brands")?.used).toBe(2);
  });

  it("gives null for a count that fails, without throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = failingFirestore(eu, { collections: ["contacts", "campaigns"] });
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), { ...deps, dataDb: (r) => (r === "eu" ? broken : us) });

    expect(s.brands?.find((b) => b.id === "ten_B")).toMatchObject({ people: null, liveLaunches: null });
    expect(s.allowances?.find((r) => r.key === "people")?.used).toBeNull();
    expect(s.thisBrand.people).toBe(3);
    warn.mockRestore();
  });

  it("shows monthly rows only for features whose switch is on", async () => {
    us.seed("brand_signals", "s1", { tenantId: "ten_A", lookupMonth: "2026-11" });
    us.seed("brand_signals", "s2", { tenantId: "ten_A", lookupMonth: "2026-11" });
    us.seed("brand_signals", "s3", { tenantId: "ten_A", lookupMonth: "2026-10" });
    us.seed("autopilot_runs", "r1", { tenantId: "ten_A", month: "2026-11", mode: "draft", planId: "pl_1" });
    us.seed("autopilot_runs", "r2", { tenantId: "ten_A", month: "2026-11", mode: "suggest" });

    expect((await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps)).monthly).toEqual([]);

    vi.stubEnv("BRAND_MAP_NEXT_UP_ENABLED", "true");
    vi.stubEnv("CREATE_ARTICLE_AUTOPILOT_ENABLED", "true");
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    // Pro has neither Next up nor the autopilot.
    expect(s.monthly).toEqual([
      { feature: "next_up", label: "Next up", used: 2, limit: 100, from: "default", included: false, needs: null },
      { feature: "article_autopilot", label: "Article autopilot", used: 1, limit: 8, from: "default", included: false, needs: null },
    ]);

    // A brand's own grant can give the autopilot without the Next up it needs: it says so.
    control.seed("tenants", "ten_A", brand("Acme", "us", { organisationId: "org_ten_A", orgPlan: "pro", grantedFeatures: ["article_autopilot"] }));
    const alone = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(alone.monthly.find((r) => r.feature === "article_autopilot")).toMatchObject({ included: false, needs: "next_up" });

    control.seed("tenants", "ten_A", brand("Acme", "us", { organisationId: "org_ten_A", orgPlan: "pro", grantedFeatures: ["article_autopilot", "next_up"], featureLimits: { article_autopilot: 4 } }));
    const granted = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(granted.monthly.find((r) => r.feature === "article_autopilot")).toMatchObject({ included: true, needs: null, used: 1, limit: 4, from: "brand" });
  });

  it("shows web searches for research with its switch on: used of the plan's cap, by feature", async () => {
    us.seed("usage_meters", "um_ten_A_2026-11", {
      tenantId: "ten_A",
      month: "2026-11",
      meters: { web_searches: { total: 140, calls: 9, lostCalls: 0, byPurpose: { blog_research: 120, brand_map_research: 20 } } },
      updatedAt: "2026-11-20T00:00:00.000Z",
    });
    expect((await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps)).monthly.find((r) => r.feature === "web_searches")).toBeUndefined();
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    // Pro caps web searches at 1,500 a brand a month.
    expect(s.monthly.find((r) => r.feature === "web_searches")).toEqual({
      feature: "web_searches",
      label: "Web searches for research",
      used: 140,
      limit: 1500,
      from: "plan",
      included: true,
      needs: null,
      unit: "searches",
      byPurpose: { blog_research: 120, brand_map_research: 20 },
    });
  });

  it("shows model use with no limit, images at this copy's cap, and what used the older counters", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_NEXT_UP_ENABLED", "true");
    us.seed("brand_signals", "s1", { tenantId: "ten_A", lookupMonth: "2026-11" });
    us.seed("usage_meters", "um_ten_A_2026-11", {
      tenantId: "ten_A",
      month: "2026-11",
      meters: {
        model_tokens: {
          total: 9000,
          calls: 4,
          lostCalls: 1,
          byPurpose: { vizzy_chat: 6000, blog_write: 3000 },
          byModel: { "gemini-3.8-flash": 9000 },
          byKind: { input: 7000, output: 1500, thinking: 500, cached: 2000 },
        },
        // One image was the first remake of a held back image: counted, never toward the cap.
        images: { total: 4, calls: 4, lostCalls: 0, byPurpose: { blog_hero: 3, loop_learn: 1 } },
        google_lookups: { total: 1, calls: 1, lostCalls: 0, byPurpose: { get_from_google: 1 } },
      },
      updatedAt: "2026-11-20T00:00:00.000Z",
    });
    eu.seed("usage_meters", "um_ten_B_2026-11", {
      tenantId: "ten_B",
      month: "2026-11",
      meters: { model_tokens: { total: 1000, calls: 1, lostCalls: 0, byPurpose: { product_map: 1000 }, byModel: { "gemini-3.8-flash": 400, "gemini-3.8-pro": 600 } } },
      updatedAt: "2026-11-20T00:00:00.000Z",
    });
    // Beta's meter in the wrong region's database must never count.
    us.seed("usage_meters", "um_ten_B_2026-11", { tenantId: "ten_B", month: "2026-11", meters: { model_tokens: { total: 99999, calls: 1, lostCalls: 0, byPurpose: {} } }, updatedAt: T0 });

    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    const row = (f: string) => s.monthly.find((r) => r.feature === f);
    expect(row("model_tokens")).toMatchObject({
      label: "AI model use",
      used: 9000,
      limit: null,
      from: null,
      unit: "tokens",
      byModel: { "gemini-3.8-flash": 9000 },
      byKind: { input: 7000, output: 1500, thinking: 500, cached: 2000 },
    });
    // A resource with no kinds has none on its row.
    expect(row("images")).not.toHaveProperty("byKind");
    expect(row("images")).toMatchObject({ label: "Images made", used: 3, limit: 100_000, from: "default", byPurpose: { blog_hero: 3, loop_learn: 1 } });
    expect(row("next_up")).toMatchObject({ used: 1, byPurpose: { get_from_google: 1 } });
    // google_lookups is shown on Next up, never as a row of its own.
    expect(row("google_lookups")).toBeUndefined();

    // The owner sees each resource across the organisation's brands, each read in its own region.
    expect(s.organisationResources?.find((r) => r.resource === "model_tokens")).toMatchObject({ used: 10_000 });
    expect(s.organisationResources?.find((r) => r.resource === "images")).toMatchObject({ used: 3 });
    // The kinds add up across brands; Beta's month has none, so the total holds more than they do.
    expect(s.organisationResources?.find((r) => r.resource === "model_tokens")?.byKind).toEqual({ input: 7000, output: 1500, thinking: 500, cached: 2000 });
    expect(s.organisationResources?.find((r) => r.resource === "images")).not.toHaveProperty("byKind");

    // A brand that can't be read makes the totals unknown, never low.
    const broken: UsageDeps = { ...deps, dataDb: (r: Region) => (r === "eu" ? failingFirestore(eu, { collections: ["usage_meters"] }) : us) };
    const unread = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), broken);
    expect(unread.organisationResources?.every((r) => r.used === null)).toBe(true);
  });

  it("lists what the plan includes, and a brand's own grants", async () => {
    control.seed("tenants", "ten_A", brand("Acme", "us", { organisationId: "org_ten_A", orgPlan: "pro", grantedFeatures: ["competitors", "article_autopilot"] }));
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    const f = Object.fromEntries(s.features.map((r) => [r.feature, r]));
    expect(f.brand_search).toMatchObject({ included: true, granted: false, usable: true });
    expect(f.competitors).toMatchObject({ label: "Competitors", included: false, granted: true, usable: true });
    expect(f.next_up).toMatchObject({ included: false, granted: false, usable: false, needs: null });
    expect(f.competitor_articles).toMatchObject({ included: false, granted: false, usable: false, needs: null });
    // Granted without the Next up it needs, which Pro leaves out.
    expect(f.article_autopilot).toMatchObject({ included: false, granted: true, usable: false, needs: "next_up" });
    expect(f.sso).toBeUndefined();
  });

  it("with the watch limits on: competitors watched against the plan, articles read against its reads, Competitors in Pro", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("COMPETITOR_ARTICLES_ENABLED", "true");
    for (let i = 0; i < 4; i += 1) us.seed("competitors", `cmp_a${i}`, { tenantId: "ten_A", name: `Rival ${i}`, createdAt: T0 });
    // Beta's competitors, and its rows in the wrong region, never count for Acme.
    eu.seed("competitors", "cmp_b0", { tenantId: "ten_B", name: "Theirs", createdAt: T0 });
    us.seed("competitors", "cmp_b1", { tenantId: "ten_B", name: "Theirs", createdAt: T0 });
    us.seed("competitor_articles", "art_1", { tenantId: "ten_A", readMonth: "2026-11" });

    // Off: exactly as before, with no watched rows and Competitors left out of Pro.
    const off = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect("watched" in off).toBe(false);
    expect(off.monthly).toEqual([{ feature: "competitor_articles", label: "Competitor articles", used: 1, limit: 200, from: "default", included: false, needs: null }]);
    expect(off.features.find((f) => f.feature === "competitors")).toMatchObject({ included: false, usable: false });

    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    const on = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    // Acme watches 4 on Pro, which allows 3: over, and nothing removed.
    expect(on.watched).toEqual([{ list: "competitors", label: "Competitors watched", used: 4, limit: 3, from: "plan", included: true }]);
    expect(on.monthly).toEqual([{ feature: "competitor_articles", label: "Competitor articles", used: 1, limit: 20, from: "plan", included: true, needs: null }]);
    expect(on.features.find((f) => f.feature === "competitors")).toMatchObject({ included: true, granted: false, usable: true });
    expect(on.features.find((f) => f.feature === "competitor_finder")).toMatchObject({ included: false, usable: false });
    const beta = await organisationUsage(ctxOf("ten_B", "eu", "usr_owner"), deps);
    expect(beta.watched?.[0]).toMatchObject({ used: 1, limit: 3 });

    // The brand's own number, and Competitors switched off in this copy.
    control.seed("tenants", "ten_A", brand("Acme", "us", { organisationId: "org_ten_A", orgPlan: "pro", featureLimits: { competitors_watched: 6 } }));
    expect((await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps)).watched?.[0]).toMatchObject({ used: 4, limit: 6, from: "brand" });
    vi.stubEnv("COMPETITORS_ENABLED", "");
    expect("watched" in (await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps))).toBe(false);
  });

  it("with the watch limits and Publishers on: publishers watched against the plan, Publishers in Pro; off, no row", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    for (let i = 0; i < 3; i += 1) us.seed("publishers", `pub_a${i}aaaaaaaa`, { tenantId: "ten_A", name: `Desk ${i}`, createdAt: T0 });
    us.seed("publishers", "pub_bbbbbbbbbbbb", { tenantId: "ten_B", name: "Theirs", createdAt: T0 });
    const off = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(off.watched?.map((w) => w.list)).toEqual(["competitors"]);
    // Off: Publishers isn't listed at all, so Plan and usage reads as before.
    expect(off.features.find((f) => f.feature === "publishers")).toBeUndefined();
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    const on = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    // Acme watches 3 on Pro, which allows 2: over, and nothing removed.
    expect(on.watched?.find((w) => w.list === "publishers")).toEqual({ list: "publishers", label: "Publishers watched", used: 3, limit: 2, from: "plan", included: true });
    expect(on.features.find((f) => f.feature === "publishers")).toMatchObject({ included: true, usable: true });
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    const noLimits = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect("watched" in noLimits).toBe(false);
    expect(noLimits.features.find((f) => f.feature === "publishers")).toMatchObject({ included: false, usable: false });
  });

  it("lists Publisher articles read, against the plan's reads, only with PUBLISHER_ARTICLES_ENABLED on; off, Plan and usage reads as before", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    us.seed("publisher_articles", "pa_pub_aaaaaaaaaaaa_0000000000000001", { tenantId: "ten_A", publisherId: "pub_aaaaaaaaaaaa", status: "read", readMonth: "2026-11" });
    us.seed("publisher_articles", "pa_pub_aaaaaaaaaaaa_0000000000000002", { tenantId: "ten_A", publisherId: "pub_aaaaaaaaaaaa", status: "skipped", readMonth: "2026-11" });
    // Last month's read, and Beta's, never count for Acme this month.
    us.seed("publisher_articles", "pa_pub_aaaaaaaaaaaa_0000000000000003", { tenantId: "ten_A", publisherId: "pub_aaaaaaaaaaaa", status: "read", readMonth: "2026-10" });
    us.seed("publisher_articles", "pa_pub_bbbbbbbbbbbb_0000000000000004", { tenantId: "ten_B", publisherId: "pub_bbbbbbbbbbbb", status: "read", readMonth: "2026-11" });
    const off = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(off.monthly.map((m) => m.feature)).not.toContain("publisher_articles");
    expect(off.features.find((f) => f.feature === "publisher_articles")).toBeUndefined();
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
    const on = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    // Acme is on Pro, which leaves Publishers out until the watch limits are on.
    expect(on.monthly.find((m) => m.feature === "publisher_articles")).toEqual({ feature: "publisher_articles", label: "Publisher articles", used: 2, limit: 80, from: "default", included: false, needs: null });
    expect(on.features.find((f) => f.feature === "publisher_articles")).toMatchObject({ included: false, usable: false });
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    const limits = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(limits.monthly.find((m) => m.feature === "publisher_articles")).toEqual({ feature: "publisher_articles", label: "Publisher articles", used: 2, limit: 20, from: "plan", included: true, needs: null });
    expect(limits.features.find((f) => f.feature === "publisher_articles")).toMatchObject({ included: true, usable: true });
  });

  it("lists Work keys that write back only where Work keys are on, and leaves it off Free", async () => {
    control.seed("tenants", "ten_A", brand("Acme", "us", { organisationId: "org_ten_A", orgPlan: "pro" }));
    const off = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(off.features.map((f) => f.feature)).not.toContain("work_keys_write");
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    const on = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(on.features.find((f) => f.feature === "work_keys_write")).toMatchObject({ label: "Work keys that write back", included: true, usable: true });
    control.seed("tenants", "ten_A", brand("Acme", "us", { organisationId: "org_ten_A", orgPlan: "free" }));
    const free = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(free.features.find((f) => f.feature === "work_keys_write")).toMatchObject({ included: false, usable: false });
  });

  it("lists LinkedIn carousels only where they are switched on, and says when a copy keeps them for granted brands", async () => {
    control.seed("tenants", "ten_A", brand("Acme", "us", { organisationId: "org_ten_A", orgPlan: "free" }));
    const off = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(off.features.map((f) => f.feature)).not.toContain("carousels");
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    const on = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(on.features.find((f) => f.feature === "carousels")).toMatchObject({ label: "LinkedIn carousels", included: true, usable: true });
    vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
    const kept = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(kept.features.find((f) => f.feature === "carousels")).toMatchObject({ usable: false });
  });

  it("lists Press releases only where they are switched on, in every plan, and says when a copy keeps them for granted brands", async () => {
    for (const orgPlan of ["free", "ultra"]) {
      control.seed("tenants", "ten_A", brand("Acme", "us", { organisationId: "org_ten_A", orgPlan }));
      vi.stubEnv("PRESS_RELEASES_ENABLED", "");
      vi.stubEnv("GRANTED_ONLY_FEATURES", "");
      const off = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
      expect(off.features.map((f) => f.feature)).not.toContain("press_releases");
      vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
      const on = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
      expect(on.features.find((f) => f.feature === "press_releases"), orgPlan).toMatchObject({ label: "Press releases", included: true, usable: true });
      vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
      const kept = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
      expect(kept.features.find((f) => f.feature === "press_releases")).toMatchObject({ usable: false });
    }
  });

  it("lists Talk with Vizzy by voice and its seconds only where voice is on, or when some were counted this month", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("ONBOARDING_ENABLED", "true");
    vi.stubEnv("ONBOARDING_VOICE_ENABLED", "");
    const off = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(off.features.map((f) => f.feature)).not.toContain("onboarding_voice");
    expect(off.monthly.map((r) => r.feature)).not.toContain("voice_seconds");
    expect(off.organisationResources?.map((r) => r.resource)).not.toContain("voice_seconds");
    expect(off.monthly.map((r) => r.feature)).toContain("model_tokens");

    vi.stubEnv("ONBOARDING_VOICE_ENABLED", "true");
    const on = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(on.features.find((f) => f.feature === "onboarding_voice")).toMatchObject({ label: "Talk with Vizzy by voice", included: true });
    expect(on.monthly.find((r) => r.feature === "voice_seconds")).toMatchObject({ label: "Voice conversations", used: 0, unit: "seconds" });

    // Turned off later in the month: the seconds already counted still show, the plan line doesn't.
    vi.stubEnv("ONBOARDING_VOICE_ENABLED", "");
    us.seed("usage_meters", "um_ten_A_2026-11", {
      tenantId: "ten_A",
      month: "2026-11",
      meters: { voice_seconds: { total: 252, calls: 1, lostCalls: 0, byPurpose: { onboarding_voice: 252 } } },
      updatedAt: "2026-11-20T00:00:00.000Z",
    });
    const later = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(later.features.map((f) => f.feature)).not.toContain("onboarding_voice");
    expect(later.monthly.find((r) => r.feature === "voice_seconds")).toMatchObject({ used: 252 });
    expect(later.organisationResources?.find((r) => r.resource === "voice_seconds")).toMatchObject({ used: 252 });
  });

  it("ignores organisations and plan copies with plans off", async () => {
    vi.stubEnv("PLANS_ENABLED", "false");
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(s).toMatchObject({ plansOn: false, plan: null, organisation: null, brands: null, allowances: null });
    expect(s.features.every((f) => f.included && f.usable)).toBe(true);
    expect(s.thisBrand.liveLaunchesLimit).toBeNull();
  });

  it("shows no organisation when the brand has none, or its organisation doesn't list it", async () => {
    control.seed("tenants", "ten_D", brand("Delta", "us"));
    const none = await organisationUsage(ctxOf("ten_D", "us", "usr_owner"), deps);
    expect(none).toMatchObject({ plan: null, organisation: null, brands: null });

    control.seed("tenants", "ten_E", brand("Echo", "us", { organisationId: "org_ten_A", orgPlan: "pro" }));
    const drift = await organisationUsage(ctxOf("ten_E", "us", "usr_owner"), deps);
    expect(drift.organisation).toBeNull();
    expect(drift.plan).toBe("pro");
  });
});

describe("allowances", () => {
  it("checkAllowance is allowed with plans off, or with no organisation", async () => {
    vi.stubEnv("PLANS_ENABLED", "false");
    expect(await checkAllowance(ctxOf("ten_A", "us", "usr_owner"), "brands", 5, deps)).toMatchObject({ allowed: true, organisationId: null });
    vi.stubEnv("PLANS_ENABLED", "true");
    control.seed("tenants", "ten_D", brand("Delta", "us"));
    expect(await checkAllowance(ctxOf("ten_D", "us", "usr_owner"), "brands", 1, deps)).toMatchObject({ allowed: true, organisationId: null });
  });

  it("checkAllowance is not allowed at the limit, and allowed with no limit or no count", async () => {
    const ctx = ctxOf("ten_A", "us", "usr_owner");
    expect(await checkAllowance(ctx, "brands", 1, deps)).toEqual({ allowed: true, used: 2, limit: 3, organisationId: "org_ten_A" });
    expect(await checkAllowance(ctx, "brands", 2, deps)).toMatchObject({ allowed: false, used: 2, limit: 3 });
    expect(await checkAllowance(ctx, "users", 50, deps)).toMatchObject({ allowed: true, used: 2, limit: null });
    expect(await checkAllowance(ctx, "emailsPerMonth", 10_000, deps)).toMatchObject({ allowed: true });

    control.seed("organisations", "org_ten_A", { ...control.raw("organisations", "org_ten_A"), plan: "free" });
    expect(await checkAllowance(ctx, "liveIdeas", 1, deps)).toMatchObject({ allowed: false, used: 2, limit: 1 });
    expect(await checkAllowance(ctx, "people", 1, deps)).toMatchObject({ allowed: true, used: 5, limit: 1000 });
  });

  it("organisationAllowance counts each allowance against the plan", async () => {
    const org = { plan: "pro" as const, brandIds: ["ten_A", "ten_B"] };
    expect(await organisationAllowance(org, "brands", deps)).toEqual({ used: 2, limit: 3, counted: true });
    expect(await organisationAllowance(org, "people", deps)).toEqual({ used: 5, limit: 10000, counted: true });
    expect(await organisationAllowance(org, "aiCreditsPerMonth", deps)).toEqual({ used: null, limit: 500, counted: false });
    expect(await organisationAllowance(org, "liveIdeas", deps)).toEqual({ used: null, limit: 5, counted: false });
    expect(await organisationAllowance(org, "liveIdeas", deps, { tenantId: "ten_B", region: "eu" })).toEqual({ used: 1, limit: 5, counted: true });
  });

  it("mayAddUser lets in someone already there, and stops at the users limit", () => {
    const free = planById("free");
    const two = new Set(["usr_1", "usr_2"]);
    expect(mayAddUser({ plan: "free" }, free, "usr_3", two)).toBe(false);
    expect(mayAddUser({ plan: "free" }, null, "usr_2", two)).toBe(true);
    expect(mayAddUser({ plan: "free" }, null, "usr_3", new Set(["usr_1"]))).toBe(true);
    expect(mayAddUser({ plan: "pro" }, null, "usr_3", two)).toBe(true);
    expect(mayAddUser({ plan: "free" }, planById("ultra"), "usr_3", two)).toBe(true);
  });
});

describe("AI credits on Plan and usage (AI_CREDITS_ENABLED)", () => {
  const meterDoc = (tenantId: string, actions: Record<string, number>, extra: Record<string, unknown> = {}) => ({ tenantId, month: "2026-11", meters: {}, actions, updatedAt: T0, ...extra });
  const credits = () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
  };

  beforeEach(() => {
    // Acme (us) and Beta (eu): each brand's counts in its own region.
    us.seed("usage_meters", "um_ten_A_2026-11", meterDoc("ten_A", { blog_article: 2, vizzy_message: 10 }));
    eu.seed("usage_meters", "um_ten_B_2026-11", meterDoc("ten_B", { image: 3 }));
  });

  it("adds the brands up across regions, by brand and by action, against the plan's per user allowance", async () => {
    credits();
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(s.credits).toMatchObject({ month: "2026-11", resetsOn: "2026-12-01", used: 70 + 40 + 12, limit: 500, setForOrganisation: false, thisBrand: 110, provisional: true });
    expect(s.credits!.byBrand).toEqual([
      { id: "ten_A", name: "Acme", credits: 110, moved: false },
      { id: "ten_B", name: "Beta", credits: 12, moved: false },
    ]);
    expect(s.credits!.byAction.map((a) => [a.label, a.count, a.credits])).toEqual([
      ["Blog article", 2, 70],
      ["Ask Vizzy", 10, 40],
      ["Image", 3, 12],
    ]);
    const a = Object.fromEntries(s.allowances!.map((r) => [r.key, r]));
    expect(a.aiCreditsPerMonth).toMatchObject({ used: 122, counted: true, limit: 500, perUser: true, over: false });
    expect(a.emailsPerMonth).toMatchObject({ counted: false });
  });

  it("shows anyone else only this brand's own credits", async () => {
    credits();
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_member"), deps);
    expect(s.organisation?.view).toBe("brand");
    expect(s.credits).toMatchObject({ used: null, limit: null, byBrand: null, thisBrand: 110 });
    expect(s.credits!.byAction.map((a) => a.label)).toEqual(["Blog article", "Ask Vizzy"]);
  });

  it("keeps a member who isn't an owner in brand view while a brand that left this month still counts here", async () => {
    credits();
    // Beta moved out on the 15th, with 3 images counted for Acme group, and its new owners renamed it.
    const org = control.raw("organisations", "org_ten_A")!;
    control.seed("organisations", "org_ten_A", { ...org, brandIds: ["ten_A"], formerBrands: [{ brandId: "ten_B", region: "eu", month: "2026-11", name: "Beta" }] });
    control.seed("tenants", "ten_B", brand("Gamma", "eu", { organisationId: "org_ten_B", orgPlan: "pro" }));
    eu.seed("usage_meters", "um_ten_B_2026-11", meterDoc("ten_B", { image: 5 }, { orgParts: { org_ten_A: { actions: { image: 3 }, at: "2026-11-15T12:00:00.000Z" } } }));
    const member = await organisationUsage(ctxOf("ten_A", "us", "usr_member"), deps);
    expect(member.organisation).toMatchObject({ id: null, name: null, view: "brand" });
    expect(member.credits).toMatchObject({ used: null, limit: null, byBrand: null, thisBrand: 110 });
    expect(member.credits!.byAction.map((a) => a.label)).toEqual(["Blog article", "Ask Vizzy"]);
    expect(JSON.stringify(member)).not.toMatch(/Beta|Gamma/);
    // Its owner sees it, named as it was when it left.
    const owner = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(owner.credits).toMatchObject({ used: 110 + 12 });
    expect(owner.credits!.byBrand).toEqual([
      { id: "ten_A", name: "Acme", credits: 110, moved: false },
      { id: "ten_B", name: "Beta", credits: 12, moved: true },
    ]);
    // Next month the organisation is just their brand again.
    control.seed("organisations", "org_ten_A", { ...org, brandIds: ["ten_A"], formerBrands: [{ brandId: "ten_B", region: "eu", month: "2026-10", name: "Beta" }] });
    expect((await organisationUsage(ctxOf("ten_A", "us", "usr_member"), deps)).organisation?.view).toBe("organisation");
  });

  it("says couldn't count when a brand's meter can't be read, never a low total", async () => {
    credits();
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), { ...deps, dataDb: (r) => (r === "eu" ? failingFirestore(eu, { collections: ["usage_meters"] }) : us) });
    expect(s.credits?.used).toBeNull();
    expect(s.credits?.byBrand?.find((b) => b.id === "ten_B")?.credits).toBeNull();
  });

  it("uses the organisation's own allowance when one is set for it", async () => {
    credits();
    const org = control.raw("organisations", "org_ten_A")!;
    control.seed("organisations", "org_ten_A", { ...org, aiCreditsOverride: 2600 });
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(s.credits).toMatchObject({ limit: 2600, setForOrganisation: true });
    expect(Object.fromEntries(s.allowances!.map((r) => [r.key, r])).aiCreditsPerMonth).toMatchObject({ limit: 2600 });
  });

  it("counts nothing with the switch off: as before", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    const s = await organisationUsage(ctxOf("ten_A", "us", "usr_owner"), deps);
    expect(s.credits).toBeUndefined();
    expect(Object.fromEntries(s.allowances!.map((r) => [r.key, r])).aiCreditsPerMonth).toMatchObject({ used: null, counted: false });
  });

  it("splits a brand moved on the 15th between the two organisations, by id, so the move shifts no past count", async () => {
    credits();
    const { splitMonthAtMove } = await import("./meter");
    const { organisationCreditsThisMonth } = await import("./usage");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const mid = { db: eu, now: () => new Date("2026-11-15T12:00:00.000Z") };
    // Beta leaves Acme group on the 15th with 3 images counted, then makes 2 more in its new organisation.
    expect(await splitMonthAtMove({ tenantId: "ten_B", region: "eu" }, "org_ten_A", mid)).toBe(true);
    const doc = eu.raw("usage_meters", "um_ten_B_2026-11")!;
    eu.seed("usage_meters", "um_ten_B_2026-11", { ...doc, actions: { image: 5 } });
    const acme = { id: "org_ten_A", formerBrands: [{ brandId: "ten_B", region: "eu" as const, month: "2026-11", name: "Beta" }] };
    // Its new organisation renamed it: Acme group still sees the name it knew.
    control.seed("tenants", "ten_B", brand("Gamma", "eu", { organisationId: "org_ten_B", orgPlan: "pro" }));
    const old = await organisationCreditsThisMonth(acme, [{ id: "ten_A", name: "Acme", region: "us" }], deps, NOW);
    expect(old.used).toBe(110 + 12);
    expect(old.byBrand).toEqual([
      { id: "ten_A", name: "Acme", credits: 110, moved: false },
      { id: "ten_B", name: "Beta", credits: 12, moved: true },
    ]);
    // One that left with no name kept shows by its id, never a name read now.
    const unnamed = await organisationCreditsThisMonth({ id: "org_ten_A", formerBrands: [{ brandId: "ten_B", region: "eu", month: "2026-11" }] }, [], deps, NOW);
    expect(unnamed.byBrand).toEqual([{ id: "ten_B", name: "ten_B", credits: 12, moved: true }]);
    const joined = await organisationCreditsThisMonth({ id: "org_ten_B" }, [{ id: "ten_B", name: "Beta", region: "eu" }], deps, NOW);
    expect(joined.used).toBe(8);
    // A former brand from last month is not this month's.
    const stale = await organisationCreditsThisMonth({ id: "org_ten_A", formerBrands: [{ brandId: "ten_B", region: "eu", month: "2026-10" }] }, [], deps, NOW);
    expect(stale.used).toBe(0);
  });

  it("writes no split while AI credits are off, or when the brand has counted nothing this month", async () => {
    const { splitMonthAtMove } = await import("./meter");
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    expect(await splitMonthAtMove({ tenantId: "ten_B", region: "eu" }, "org_ten_A", { db: eu, now: () => NOW })).toBe(false);
    credits();
    expect(await splitMonthAtMove({ tenantId: "ten_C", region: "eu" }, "org_ten_A", { db: eu, now: () => NOW })).toBe(false);
  });
});
