import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultCampaignSettings, toCampaignSettings, type CampaignSettings } from "@/lib/admin/campaignSettings";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Campaign } from "@/lib/types/campaign";

// Saving an idea's settings (Work task 87): who it's for and its tone are stored only when a person
// picked them, and picking the brand's own words again clears what was stored.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/i18n/launchTranslations", () => ({ queueLaunchSoftly: async () => undefined }));

const { PUT } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const DEVELOPERS = { targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER" } as const;
const REST = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, defaultLocale: "en", supportedLocales: ["en"] } as const;

let db: FakeFirestore;
const seed = (strategy: object) =>
  db.seed("campaigns", "biscuits", { ...defaultCampaignSettings(), waitlistName: "Dog biscuits", strategy, tenantId: "ten_A", createdAt: "2026-12-01T00:00:00.000Z" });
const stored = () => db.raw("campaigns", "biscuits")!.strategy;
/** What the Settings tab opens with. */
const opened = () => toCampaignSettings({ ...db.raw("campaigns", "biscuits")!, id: "biscuits" } as unknown as Campaign);
const save = async (settings: CampaignSettings) => {
  const res = await PUT(
    new Request("http://localhost/api/admin/campaigns/biscuits", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(settings) }),
    { params: Promise.resolve({ campaignId: "biscuits" }) },
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { settings: CampaignSettings }).settings.strategy;
};

beforeEach(() => {
  db = new FakeFirestore();
  store.db = db;
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("PUT /api/admin/campaigns/[campaignId], who it's for and its tone", () => {
  it("clears the two nobody picked when an old idea is opened and saved", async () => {
    seed({ ...REST, ...DEVELOPERS });
    expect(await save(opened())).toEqual(REST);
    expect(stored()).toEqual(REST);
  });

  it("stores neither from a tab opened before this change", async () => {
    seed({ ...REST });
    const old = opened();
    await save({ ...old, strategy: { ...old.strategy, ...DEVELOPERS } });
    expect(stored()).toEqual(REST);
  });

  it("keeps a pick of developers, and clears it when they choose the brand's own words", async () => {
    seed({ ...REST });
    const form = opened();
    await save({ ...form, strategy: { ...form.strategy, ...DEVELOPERS, chosen: ["audience", "tone"] } });
    expect(stored()).toEqual({ ...REST, ...DEVELOPERS, chosen: ["audience", "tone"] });
    // Opened and saved again with nothing changed.
    await save(opened());
    expect(stored()).toEqual({ ...REST, ...DEVELOPERS, chosen: ["audience", "tone"] });
    const { targetAudience: _audience, ...rest } = opened().strategy;
    await save({ ...opened(), strategy: { ...rest, chosen: ["tone"] } });
    expect(stored()).toEqual({ ...REST, brandTone: DEVELOPERS.brandTone, chosen: ["tone"] });
  });
});
