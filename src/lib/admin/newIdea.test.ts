import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { defaultCampaignSettings } from "./campaignSettings";
import { newIdea } from "./newIdea";

// Made up brands. How an id gets its number is createLaunch.test.ts's; the route's answers are the route's.
const FERN: TenantContext = { tenantId: "ten_fern", region: "eu", source: "idtoken", userId: "uid_ada", role: "admin", email: "ada@fern.example" };
const NOW = Date.parse("2027-01-04T09:00:00.000Z");
const settings = (waitlistName: string) => ({ ...defaultCampaignSettings(), waitlistName });

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
});
afterEach(() => vi.unstubAllEnvs());
const make = (name: string, id = "") => newIdea(FERN, { id, settings: settings(name) }, { db, nowMs: NOW });

describe("newIdea", () => {
  it("makes it under an id from its name, or the one somebody typed, in their own brand", async () => {
    expect(await make("Supper club")).toEqual({ ok: true, id: "supper-club" });
    expect(await make("Supper club", "fern-suppers")).toEqual({ ok: true, id: "fern-suppers" });
    expect(db.raw("campaigns", "supper-club")).toMatchObject({ tenantId: "ten_fern", waitlistName: "Supper club", createdAt: "2027-01-04T09:00:00.000Z" });
    expect(db.raw("campaigns", "supper-club")).not.toHaveProperty("waitlistEngine");
    expect(db.dump("lifecycle_journeys")).toEqual([]);
  });

  it("says when an id can't be made, or the one they typed is taken", async () => {
    expect(await make("夕食会")).toMatchObject({ ok: false, error: "invalid_id" });
    await make("Supper club");
    expect(await make("Another", "supper-club")).toMatchObject({ ok: false, error: "id_taken" });
    expect(db.dump("campaigns")).toHaveLength(1);
  });

  it("finds a founder's first idea again rather than make another, and never takes one they made themselves for it", async () => {
    const first = () => newIdea(FERN, { id: "", settings: settings("Supper club") }, { db, nowMs: NOW, fromSignup: { id: "idea-1" } });
    await make("Supper club");
    expect(db.raw("campaigns", "supper-club")).not.toHaveProperty("fromSignup");
    expect(await first()).toEqual({ ok: true, id: "supper-club-2" });
    expect(await first()).toEqual({ ok: true, id: "supper-club-2" });
    expect(db.raw("campaigns", "supper-club-2")).toMatchObject({ tenantId: "ten_fern", fromSignup: true });
    expect(db.dump("campaigns")).toHaveLength(2);
    // Told which one an earlier try left, it finishes that one, whatever the name is now.
    expect(await newIdea(FERN, { id: "", settings: settings("Kitchen") }, { db, nowMs: NOW, fromSignup: { id: "idea-1", earlier: { id: "supper-club-2" } } })).toEqual({ ok: true, id: "supper-club-2" });
    expect(db.dump("campaigns")).toHaveLength(2);
  });

  it("starts one on the newer email engine, with its welcome journey waiting in draft, for a brand on the pilot", async () => {
    for (const name of ["WAITLIST_ENGINE_ENABLED", "NEXT_PUBLIC_WAITLIST_ENGINE_UI_ENABLED"]) vi.stubEnv(name, "true");
    vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", "ten_fern");
    await make("Supper club");
    expect(db.raw("campaigns", "supper-club")).toMatchObject({
      waitlistEngine: "lifecycle",
      waitlistEngineSince: "2027-01-04T09:00:00.000Z",
      waitlistEngineHistory: [{ engine: "lifecycle", at: "2027-01-04T09:00:00.000Z", by: "ada@fern.example" }],
    });
    expect(db.dump("lifecycle_journeys")).toMatchObject([{ tenantId: "ten_fern", status: "draft", audience: { kind: "waitlist", campaignId: "supper-club" } }]);
  });

  it("keeps the idea when its welcome journey couldn't be made, and says so in the log", async () => {
    for (const name of ["WAITLIST_ENGINE_ENABLED", "NEXT_PUBLIC_WAITLIST_ENGINE_UI_ENABLED"]) vi.stubEnv(name, "true");
    vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", "*");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    db.createFails = (collection) => collection === "lifecycle_journeys";
    expect(await make("Supper club")).toEqual({ ok: true, id: "supper-club" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("supper-club"));
    warn.mockRestore();
  });
});
