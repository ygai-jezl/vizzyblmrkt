import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME_APP, acmeApp } from "@/lib/brandFigures/testing/product";
import type { TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { arrivalChange, keepArrival, recordArrivals, stepsSent } from "./arrivals";
import { productUserDocId } from "./profile";
import { deleteUser, patchBatch, patchUser, recordUserEvent } from "./v2/users";

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "api_key", userId: "usr_admin", role: "admin" };
const product = acmeApp({ consentPolicy: { marketingBases: ["consent"], verifyCorporateDomain: true } });
const day = (n: number) => Date.parse(`2026-10-${String(n).padStart(2, "0")}T10:00:00.000Z`);
const iso = (n: number) => new Date(day(n)).toISOString();

let db: FakeFirestore;
const raw = () => db.raw("connection_diagnostics", ACME_APP) as Record<string, unknown> | undefined;
const kept = () => raw()?.arrivals as Record<string, { accounts: number; day?: string }>;

beforeEach(() => {
  vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
  db = new FakeFirestore();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("since when a step or an event has been arriving", () => {
  const step = (id: string, n: number) => ({ steps: { [id]: iso(n) } });

  it("is the day it had come from 10 different accounts, by a write about somebody, a batch or an event", async () => {
    await patchUser(ACME, product, "user-0", { signedUpAt: iso(1), email: "robin@example.com" }, { db, nowMs: day(1) });
    expect(kept()).toBeUndefined();
    // The same person again, with another step, or with the step put back at a clinic of theirs, is still one.
    await patchUser(ACME, product, "user-0", step("invite_team", 1), { db, nowMs: day(1) });
    await patchUser(ACME, product, "user-0", { steps: { invite_team: iso(1), add_clinic: iso(2) } }, { db, nowMs: day(2) });
    await patchUser(ACME, product, "user-0", { traits: { plan: "free" } }, { db, nowMs: day(2) });
    expect(kept()).toEqual({ "s:invite_team": { accounts: 1 }, "s:add_clinic": { accounts: 1 } });
    await patchBatch(ACME, product, Array.from({ length: 8 }, (_, i) => ({ userId: `user-${i + 1}`, ...step("invite_team", 3) })), { db, nowMs: day(3) });
    expect(kept()).toMatchObject({ "s:invite_team": { accounts: 9 } });
    expect(kept()["s:invite_team"]).not.toHaveProperty("day");
    await patchUser(ACME, product, "user-9", step("invite_team", 4), { db, nowMs: day(4) });
    await patchUser(ACME, product, "user-10", step("invite_team", 5), { db, nowMs: day(5) });
    for (let i = 0; i < 11; i++) for (const again of [0, 1]) await recordUserEvent(ACME, product, `user-${i}`, { event: "booking_made" }, { db, nowMs: day(6 + i) + again });
    expect(kept()).toEqual({ "s:invite_team": { accounts: 10, day: "2026-10-04" }, "s:add_clinic": { accounts: 1 }, "e:booking_made": { accounts: 10, day: "2026-10-15" } });
    // Nothing about anyone, and the rest of the product's record as before.
    expect(JSON.stringify(raw())).not.toMatch(/user-\d|pu_|robin/i);
    expect(raw()).toMatchObject({ observedEvents: { booking_made: { count: 22 } }, observedTraits: { plan: { type: "string" } } });
  });

  it("leaves out staff, and anyone YouGrow doesn't hold", async () => {
    await patchUser(ACME, product, "staff-1", { signedUpAt: iso(1), excluded: { reason: "staff" }, ...step("invite_team", 1) }, { db, nowMs: day(1) });
    await recordUserEvent(ACME, product, "staff-1", { event: "booking_made" }, { db, nowMs: day(1) });
    await recordUserEvent(ACME, product, "nobody", { event: "booking_made" }, { db, nowMs: day(1) });
    expect(kept()).toBeUndefined();
  });

  it("takes an account off when it loses the step, is deleted or turns out to be staff, until it has its day", async () => {
    const count = () => kept()["s:invite_team"];
    // One account the team starts over with every night, two ways.
    for (let n = 1; n <= 12; n++) {
      await patchUser(ACME, product, "demo-1", step("invite_team", n), { db, nowMs: day(n) });
      expect(count()).toEqual({ accounts: 1 });
      await patchUser(ACME, product, "demo-1", { steps: { invite_team: null } }, { db, nowMs: day(n) + 1 });
      expect(count()).toEqual({ accounts: 0 });
    }
    for (let n = 1; n <= 12; n++) {
      await patchUser(ACME, product, "demo-2", step("invite_team", n), { db, nowMs: day(n) });
      expect(count()).toEqual({ accounts: 1 });
      await deleteUser(ACME, product, "demo-2", { db, nowMs: day(n) + 1 });
      expect(count()).toEqual({ accounts: 0 });
    }
    for (let i = 0; i < 9; i++) await patchUser(ACME, product, `user-${i}`, step("invite_team", 13), { db, nowMs: day(13) });
    expect(count()).toEqual({ accounts: 9 });
    await patchUser(ACME, product, "user-0", { excluded: { reason: "staff" } }, { db, nowMs: day(13) });
    expect(count()).toEqual({ accounts: 8 });
    // In one batch, one more has it and one has it no longer.
    await patchBatch(ACME, product, [{ userId: "user-9", ...step("invite_team", 14) }, { userId: "user-1", steps: { invite_team: null } }], { db, nowMs: day(14) });
    expect(count()).toEqual({ accounts: 8 });
    for (const id of ["user-10", "user-11"]) await patchUser(ACME, product, id, step("invite_team", 15), { db, nowMs: day(15) });
    expect(count()).toEqual({ accounts: 10, day: "2026-10-15" });
    await deleteUser(ACME, product, "user-2", { db, nowMs: day(16) });
    expect(count()).toEqual({ accounts: 10, day: "2026-10-15" });
  });

  it("takes off a step that landed while its account was being deleted", async () => {
    await patchUser(ACME, product, "user-1", { signedUpAt: iso(1) }, { db, nowMs: day(1) });
    const real = db.collection.bind(db);
    let landed = false;
    // The delete reads who they moved from between reading them and claiming them.
    const spy = vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "person_moves" && !landed) {
        landed = true;
        const id = productUserDocId(ACME_APP, "user-1");
        db.seed("product_users", id, { ...(db.raw("product_users", id) as Record<string, unknown>), steps: { invite_team: { doneAt: iso(1) } } });
        db.seed("connection_diagnostics", ACME_APP, { tenantId: "ten_acme", observedEvents: {}, observedTraits: {}, recentRejections: [], updatedAt: iso(1), arrivals: { "s:invite_team": { accounts: 1 } } });
      }
      return real(name);
    });
    await deleteUser(ACME, product, "user-1", { db, nowMs: day(2) });
    spy.mockRestore();
    expect(landed).toBe(true);
    expect(kept()).toEqual({ "s:invite_team": { accounts: 0 } });
  });

  it("passes over a record it can't read", () => {
    const odd = { status: "active", steps: {}, milestones: {}, entities: { clinic_1: null } } as never;
    expect(arrivalChange(null, odd).size).toBe(0);
    expect(arrivalChange(odd, null).size).toBe(0);
  });

  it("counts a clinic's step for whoever owns it, not for everyone who joined", async () => {
    vi.stubEnv("CONNECT_ENTITIES_ENABLED", "true");
    const at = (id: string, over: Record<string, unknown>) => ({ entities: { [id]: { kind: "clinic", ...over } } });
    const team = Array.from({ length: 10 }, (_, i) => ({ userId: `user-${i}`, ...at("clinic_1", { role: i ? "member" : "owner", ...step("add_clinic", 1) }) }));
    await patchBatch(ACME, product, team, { db, nowMs: day(1) });
    expect(kept()).toEqual({ "s:add_clinic": { accounts: 1 } });
    // Theirs, said once. The write that finishes the step needn't say it again.
    await patchUser(ACME, product, "user-20", at("clinic_2", { role: "owner" }), { db, nowMs: day(2) });
    expect(kept()).toEqual({ "s:add_clinic": { accounts: 1 } });
    await patchUser(ACME, product, "user-20", at("clinic_2", step("add_clinic", 3)), { db, nowMs: day(3) });
    expect(kept()).toEqual({ "s:add_clinic": { accounts: 2 } });
  });

  it("stops at 200 names, beside the ones the Catalog has", async () => {
    const keys = [...Array.from({ length: 230 }, (_, i) => `e:made_up_${i}`), "e:booking_made", "s:add_clinic"];
    await recordArrivals(ACME, product, [new Map(keys.map((key) => [key, 1]))], { db, now: iso(1) });
    expect(Object.keys(kept())).toHaveLength(202);
    expect(kept()).toMatchObject({ "e:booking_made": { accounts: 1 }, "s:add_clinic": { accounts: 1 } });
  });

  it("keeps the earlier day of two", async () => {
    await keepArrival(ACME, ACME_APP, "s:add_clinic", "2026-09-30", { db, now: iso(1) });
    await keepArrival(ACME, ACME_APP, "s:add_clinic", "2026-10-31", { db, now: iso(2) });
    expect(kept()).toEqual({ "s:add_clinic": { accounts: 10, day: "2026-09-30" } });
    await keepArrival(ACME, ACME_APP, "s:add_clinic", "2026-08-31", { db, now: iso(3) });
    expect(kept()).toEqual({ "s:add_clinic": { accounts: 10, day: "2026-08-31" } });
  });

  it("writes nothing once it has its day, or with the switch off, and never fails a write", async () => {
    await keepArrival(ACME, ACME_APP, "s:invite_team", "2026-09-30", { db, now: iso(1) });
    const was = raw();
    await patchUser(ACME, product, "user-2", step("invite_team", 2), { db, nowMs: day(2) });
    expect(raw()).toEqual(was);
    vi.stubEnv("BRAND_FIGURES_ENABLED", "false");
    await patchUser(ACME, product, "user-2", step("add_clinic", 3), { db, nowMs: day(3) });
    await keepArrival(ACME, ACME_APP, "s:add_clinic", "2026-09-30", { db, now: iso(3) });
    expect(raw()).toEqual(was);
    vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "connection_diagnostics") throw new Error("no answer");
      return real(name);
    });
    expect(await patchUser(ACME, product, "user-3", step("add_clinic", 4), { db, nowMs: day(4) })).toMatchObject({ applied: true });
    await keepArrival(ACME, ACME_APP, "s:add_clinic", "2026-09-30", { db, now: iso(4) });
    expect(warn).toHaveBeenCalled();
  });

  it("reads the steps of a write as it was sent", () => {
    expect(stepsSent({ steps: { a: iso(1), b: null }, entities: { x: { steps: { c: iso(1), a: iso(2) } }, y: null, z: {} } })).toEqual([{ step: "a", entityId: null }, { step: "c", entityId: "x" }, { step: "a", entityId: "x" }]);
    for (const odd of [null, undefined, "steps", { truncated: true, fields: ["steps"] }, { steps: "all", entities: [1] }]) expect(stepsSent(odd)).toEqual([]);
  });
});
