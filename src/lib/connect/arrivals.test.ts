import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME_APP, acmeApp } from "@/lib/brandFigures/testing/product";
import type { TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { ProductUser } from "@/lib/types/productUser";
import { recordArrivals, stepsSent } from "./arrivals";
import { patchBatch, patchUser, recordUserEvent } from "./v2/users";

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "api_key", userId: "usr_admin", role: "admin" };
const product = acmeApp({ consentPolicy: { marketingBases: ["consent"], verifyCorporateDomain: true } });
const day = (n: number) => Date.parse(`2026-10-${String(n).padStart(2, "0")}T10:00:00.000Z`);
const iso = (n: number) => new Date(day(n)).toISOString();

let db: FakeFirestore;
const raw = () => db.raw("connection_diagnostics", ACME_APP) as Record<string, unknown> | undefined;
const kept = () => raw()?.arrivedBy;

beforeEach(() => {
  vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
  db = new FakeFirestore();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the day a step or an event first arrived", () => {
  it("is kept once for each, from a write about somebody, a batch or an event", async () => {
    await patchUser(ACME, product, "user-1", { signedUpAt: iso(1), email: "robin@example.com" }, { db, nowMs: day(1) });
    expect(kept()).toBeUndefined();
    await patchUser(ACME, product, "user-1", { steps: { invite_team: iso(1) } }, { db, nowMs: day(2) });
    await patchBatch(ACME, product, [{ userId: "user-2", steps: { invite_team: iso(3) }, traits: { plan: "free" } }, { userId: "user-3", steps: { add_clinic: iso(3) } }], { db, nowMs: day(3) });
    await recordUserEvent(ACME, product, "user-1", { event: "booking_made" }, { db, nowMs: day(4) });
    await recordUserEvent(ACME, product, "user-2", { event: "booking_made" }, { db, nowMs: day(5) });
    expect(kept()).toEqual({ "s:invite_team": iso(2), "s:add_clinic": iso(3), "e:booking_made": iso(4) });
    // Nothing about anyone, and the rest of the product's record as before.
    expect(JSON.stringify(raw())).not.toMatch(/user-\d|pu_|robin/i);
    expect(raw()).toMatchObject({ observedEvents: { booking_made: { count: 2 } }, observedTraits: { plan: { type: "string" } } });
  });

  it("is never staff's, nor one YouGrow doesn't hold", async () => {
    await patchUser(ACME, product, "staff-1", { signedUpAt: iso(1), excluded: { reason: "staff" }, steps: { invite_team: iso(1) } }, { db, nowMs: day(1) });
    await recordUserEvent(ACME, product, "staff-1", { event: "booking_made" }, { db, nowMs: day(1) });
    await recordUserEvent(ACME, product, "nobody", { event: "booking_made" }, { db, nowMs: day(1) });
    expect(kept()).toBeUndefined();
  });

  it("stops at 200, beside the ones the Catalog names", async () => {
    const somebody = { excluded: null } as Pick<ProductUser, "excluded">;
    await recordArrivals(ACME, product, [{ user: somebody, keys: [...Array.from({ length: 230 }, (_, i) => `e:made_up_${i}`), "e:booking_made", "s:add_clinic"] }], { db, now: iso(1) });
    expect(Object.keys(kept() as object)).toHaveLength(202);
    expect(kept()).toMatchObject({ "e:booking_made": iso(1), "s:add_clinic": iso(1) });
  });

  it("writes nothing when nothing is new, or with the switch off, and never fails a write", async () => {
    await patchUser(ACME, product, "user-1", { steps: { invite_team: iso(1) } }, { db, nowMs: day(1) });
    const was = raw();
    await patchUser(ACME, product, "user-2", { steps: { invite_team: iso(2) } }, { db, nowMs: day(2) });
    expect(raw()).toEqual(was);
    vi.stubEnv("BRAND_FIGURES_ENABLED", "false");
    await patchUser(ACME, product, "user-2", { steps: { add_clinic: iso(3) } }, { db, nowMs: day(3) });
    expect(raw()).toEqual(was);
    vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "connection_diagnostics") throw new Error("no answer");
      return real(name);
    });
    expect(await patchUser(ACME, product, "user-3", { steps: { add_clinic: iso(4) } }, { db, nowMs: day(4) })).toMatchObject({ applied: true });
    expect(warn).toHaveBeenCalled();
  });

  it("reads the steps of a write as it was sent", () => {
    expect(stepsSent({ steps: { a: iso(1), b: null }, entities: { x: { steps: { c: iso(1), a: iso(2) } }, y: null, z: {} } })).toEqual(["a", "c"]);
    for (const odd of [null, undefined, "steps", { truncated: true, fields: ["steps"] }, { steps: "all", entities: [1] }]) expect(stepsSent(odd)).toEqual([]);
  });
});
