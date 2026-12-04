import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toCampaignSettings } from "@/lib/admin/campaignSettings";
import { listLaunch } from "@/lib/raise/updates/list";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Campaign } from "@/lib/types/campaign";

// An investor updates list keeps what makes it private when anyone saves its launch settings:
// confirmation on, and no counts, leaderboard, referrals, sharing or voice chat.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/i18n/launchTranslations", () => ({ queueLaunchSoftly: async () => undefined }));

const { PUT } = await import("./route");

const LIST = "ul-abcdefghij0123456789";
const member = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_member", role: "member" };
const put = (id: string, body: unknown) =>
  PUT(new Request(`http://localhost/api/admin/campaigns/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ campaignId: id }) });
const launch = listLaunch("Acme", "2026-11-01T00:00:00.000Z");
const settings = (over: Partial<Campaign> = {}) => toCampaignSettings({ ...launch, ...over, id: LIST, tenantId: "ten_A" } as Campaign);

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  store.db = db;
  session.getAdminContext.mockResolvedValue(member);
  db.seed("campaigns", LIST, { ...launch, tenantId: "ten_A" });
  db.seed("campaigns", "spring", { ...launch, raiseUpdates: undefined, linkOnly: undefined, tenantId: "ten_A" });
});
afterEach(() => vi.unstubAllEnvs());

describe("PUT /api/admin/campaigns/[campaignId] on an investor updates list", () => {
  it("refuses a save that turns off confirmation or turns on counts, the leaderboard or voice chat", async () => {
    const res = await put(LIST, settings({ usesSignupVerification: false, usesLeaderboard: true, hideCounts: false }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "updates_list_locked",
      fields: ["usesSignupVerification", "usesLeaderboard", "hideCounts"],
      issues: ["This is your investor updates list, so it always asks people to confirm and shows no counts, leaderboard or voice chat."],
    });
    expect(db.raw("campaigns", LIST)!.usesSignupVerification).toBe(true);
  });

  it("saves its other settings, and leaves any other launch as it was", async () => {
    expect((await put(LIST, settings({ waitlistName: "Acme's monthly note" }))).status).toBe(200);
    expect(db.raw("campaigns", LIST)!.waitlistName).toBe("Acme's monthly note");
    expect((await put("spring", settings({ usesLeaderboard: true, hideCounts: false }))).status).toBe(200);
  });

  it("saves nothing when the launch can't be read, rather than skipping the check", async () => {
    const real = db.collection.bind(db);
    let failed = 0;
    (db as unknown as { collection: (name: string) => unknown }).collection = (name: string) => {
      const c = real(name) as unknown as { doc: (id?: string) => Record<string, unknown> };
      if (name !== "campaigns") return c;
      // Only the first read fails: the lock's. The write's own ownership read would succeed.
      return {
        ...c,
        doc: (id?: string) => {
          const ref = c.doc(id) as { get: () => Promise<unknown> };
          return { ...ref, get: async () => (failed++ === 0 ? Promise.reject(new Error("read failed")) : ref.get()) };
        },
      };
    };
    await expect(put(LIST, settings({ usesLeaderboard: true }))).rejects.toThrow("read failed");
    (db as unknown as { collection: unknown }).collection = real;
    expect(db.raw("campaigns", LIST)!.usesLeaderboard).toBe(false);
  });
});
