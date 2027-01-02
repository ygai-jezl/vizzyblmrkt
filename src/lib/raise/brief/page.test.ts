import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { seedDriveConnection, stubDriveEnv } from "@/lib/connectors/testing/drive";
import { ADMIN, foundFirmsSwitches } from "@/lib/raise/find/testing/world";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { investorsPage } from "./page";

/** Who gets Find investors' own page, and which of its buttons they have. Every brand and account is made up. */

let db: FakeFirestore;
let inPlan: { granted: () => Promise<boolean>; db: FakeFirestore };
beforeEach(() => {
  db = new FakeFirestore();
  inPlan = { granted: async () => true, db };
  foundFirmsSwitches((k, v) => vi.stubEnv(k, v));
  for (const k of ["RAISE_BRIEF_ENABLED", "RAISE_KIT_ENABLED", "RAISE_REASONS_ENABLED", "RAISE_APPLICATIONS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

it("is for an admin on an investor board, on every plan", async () => {
  expect(await investorsPage(ADMIN, "raising", inPlan)).toEqual({ kit: true, programmes: true, drives: [] });
  expect(await investorsPage(ADMIN, "raising", { granted: async () => false, db })).toEqual({ kit: false, programmes: false, drives: [] });
  // A plan that can't be read never takes the page away.
  expect(await investorsPage(ADMIN, "raising", { granted: async () => Promise.reject(new Error("down")), db })).toEqual({ kit: false, programmes: false, drives: [] });
});

it("isn't there for a member, on a funding board or with its switch off", async () => {
  expect(await investorsPage({ ...ADMIN, role: "member" }, "raising", inPlan)).toBeNull();
  expect(await investorsPage(ADMIN, "funding", inPlan)).toBeNull();
  vi.stubEnv("RAISE_BRIEF_ENABLED", "false");
  expect(await investorsPage(ADMIN, "raising", inPlan)).toBeNull();
});

it("leaves out what is switched off, whatever the plan", async () => {
  vi.stubEnv("RAISE_REASONS_ENABLED", "false");
  expect(await investorsPage(ADMIN, "raising", inPlan)).toEqual({ kit: false, programmes: true, drives: [] });
  vi.stubEnv("RAISE_REASONS_ENABLED", "true");
  vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "false");
  expect(await investorsPage(ADMIN, "raising", inPlan)).toEqual({ kit: true, programmes: false, drives: [] });
});

it("has the Google accounts this admin signed in to, to pick a sheet from, on every plan", async () => {
  stubDriveEnv();
  const now = new Date("2026-12-01T09:00:00.000Z");
  const add = (id: string, over: Partial<Parameters<typeof seedDriveConnection>[2]> = {}) => seedDriveConnection(ADMIN, db, { id, ownerUid: ADMIN.userId!, now, ...over });
  await add("dcn_aaaaaaaaaaaaaaaaaaaa");
  await add("dcn_bbbbbbbbbbbbbbbbbbbb", { ownerUid: "usr_other" });
  await add("dcn_cccccccccccccccccccc", { pausedAt: now.toISOString() });
  await add("dcn_dddddddddddddddddddd", { status: "disconnected" });
  await seedDriveConnection({ ...ADMIN, tenantId: "ten_other" }, db, { id: "dcn_eeeeeeeeeeeeeeeeeeee", ownerUid: ADMIN.userId!, now });
  const mine = [{ id: "dcn_aaaaaaaaaaaaaaaaaaaa", label: "alex@example.com" }];
  expect(await investorsPage(ADMIN, "raising", { granted: async () => false, db })).toEqual({ kit: false, programmes: false, drives: mine });
  // Connections that can't be read never take the page away, and Google Drive's own switch takes the button.
  const down = { collection: () => { throw new Error("down"); } };
  expect(await investorsPage(ADMIN, "raising", { ...inPlan, db: down as never })).toMatchObject({ kit: true, drives: [] });
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
  expect(await investorsPage(ADMIN, "raising", inPlan)).toMatchObject({ kit: true, drives: [] });
});
