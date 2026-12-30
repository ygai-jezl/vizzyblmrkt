import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachBrandToOrganisation, createWorkTask, type WorkStores } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { finishWorkMoves, WORK_MOVES } from "./moves";
import { aTask, aWrite } from "./testing/fixtures";

// The scheduled run that finishes what a brand's move left behind. Three made-up brands left their own
// organisations for Harbour Group, a minute apart, and their Work stayed where it was.
const MOVED = Date.parse("2026-12-01T10:00:00.000Z");
const MIN = 60_000;
const BRANDS = ["ten_tea", "ten_coffee", "ten_cocoa"];

let db: FakeFirestore;
let stores: WorkStores;
let warn: ReturnType<typeof vi.spyOn>;
const tasks: Record<string, string> = {};
const whereIs = (brand: string) => db.raw("work_tasks", tasks[brand]!)?.organisationId;
const run = (atMs: number, o: { leftMs?: number; stores?: WorkStores; clock?: () => number } = {}) => finishWorkMoves({ deadlineMs: atMs + (o.leftMs ?? 20_000) }, { stores: o.stores ?? stores, clock: o.clock ?? (() => atMs) });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  db = new FakeFirestore();
  stores = { controlDb: db, regionDb: () => db };
  const at = new Date(MOVED).toISOString();
  const organisation = (id: string, brandIds: string[]) => db.seed("organisations", id, { name: id, plan: "ultra", planSince: at, brandIds, ownerIds: [], createdBy: "usr_maya", createdAt: at, updatedAt: at });
  organisation("org_group", ["ten_harbour"]);
  for (const [i, id] of BRANDS.entries()) {
    organisation(`org_${id}`, [id]);
    db.seed("tenants", id, { tenantName: id, rootDomain: `${id}.example`, status: "active", region: "us", allowedOrigins: [], ownerId: "usr_maya", organisationId: `org_${id}`, createdAt: at, updatedAt: at });
    tasks[id] = (await createWorkTask(aTask({ organisationId: `org_${id}`, brandId: id, addedFrom: id, region: "us", ref: 1 }), aWrite(), stores)).task.id;
    vi.setSystemTime(new Date(MOVED + i * MIN));
    await attachBrandToOrganisation(id, "org_group", { actor: "usr_maya" }, db);
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the scheduled run that finishes brand moves", () => {
  it("leaves a move alone for its first 5 minutes, then takes along what it left", async () => {
    expect(await run(MOVED + 4 * MIN)).toEqual({ brands: 0, tasks: 0, left: 0 });
    expect(await run(MOVED + 5 * MIN)).toEqual({ brands: 1, tasks: 1, left: 0 });
    expect(BRANDS.map(whereIs)).toEqual(["org_group", "org_ten_coffee", "org_ten_cocoa"]);
    expect(await run(MOVED + 10 * MIN)).toEqual({ brands: 2, tasks: 2, left: 0 });
    expect(BRANDS.map(whereIs)).toEqual(["org_group", "org_group", "org_group"]);
    // Each was looked through once.
    expect(await run(MOVED + 60 * MIN)).toEqual({ brands: 0, tasks: 0, left: 0 });
    expect(warn).not.toHaveBeenCalled();
  });

  it("starts no brand without time for it, and stops within one when its time is up", async () => {
    expect(await run(MOVED + 10 * MIN, { leftMs: WORK_MOVES.MIN_LEFT_MS - 1 })).toEqual({ brands: 0, tasks: 0, left: 0 });
    // A second goes by each time the clock is read: the first brand is begun and isn't finished.
    let now = MOVED + 10 * MIN;
    const slow = await run(now, { leftMs: WORK_MOVES.MIN_LEFT_MS + 3_500, clock: () => (now += 1_000) });
    expect(slow).toEqual({ brands: 1, tasks: 0, left: 1 });
    // It is due at once, and nothing was wrong.
    expect(warn).not.toHaveBeenCalled();
    expect(await run(MOVED + 11 * MIN)).toMatchObject({ brands: 3, left: 0 });
    expect(BRANDS.map(whereIs)).toEqual(["org_group", "org_group", "org_group"]);
  });

  it("says when some couldn't be taken along, and goes on with the next brand", async () => {
    const down = failingFirestore(db, { collections: ["work_plans"] });
    expect(await run(MOVED + 10 * MIN, { stores: { ...stores, regionDb: () => down } })).toEqual({ brands: 3, tasks: 0, left: 3 });
    expect(warn).toHaveBeenCalledTimes(3);
    expect(String(warn.mock.calls[0]![0])).toBe("[work-moves] ten_tea still has Work in org_ten_tea, looked for again in half an hour: reading work_plans failed");
    expect(await run(MOVED + 39 * MIN)).toMatchObject({ brands: 0 });
    expect(await run(MOVED + 40 * MIN)).toMatchObject({ brands: 3, left: 0 });
  });

  it("goes on when one brand's own record doesn't read", async () => {
    db.raw("tenants", "ten_tea")!.region = "mars";
    expect(await run(MOVED + 10 * MIN)).toEqual({ brands: 3, tasks: 2, left: 1 });
    expect(String(warn.mock.calls[0]![0])).toBe("[work-moves] ten_tea couldn't be looked through, and is tried again in half an hour:");
    expect(await run(MOVED + 39 * MIN)).toMatchObject({ brands: 0 });
    // Tried again every half an hour, until its record reads.
    expect(await run(MOVED + 40 * MIN)).toMatchObject({ brands: 1, left: 1 });
    db.raw("tenants", "ten_tea")!.region = "us";
    expect(await run(MOVED + 70 * MIN)).toEqual({ brands: 1, tasks: 1, left: 0 });
  });

  it("never lets brands that can't be looked through keep the ones after them waiting", async () => {
    const damaged = { from: [{ organisationId: 5 }], nextAt: new Date(MOVED).toISOString() };
    for (let i = 0; i < WORK_MOVES.BRANDS; i++) {
      const odd = i % 3 === 0 ? { region: "mars" } : i % 3 === 1 ? { workLeft: damaged } : { status: "suspended", stoppedAt: new Date(MOVED).toISOString(), deletingAt: new Date(MOVED).toISOString() };
      db.seed("tenants", `ten_odd${i}`, { ...db.raw("tenants", "ten_tea")!, workLeft: { ...damaged, from: [{ organisationId: "org_gone", at: damaged.nextAt }] }, ...odd });
    }
    expect(await run(MOVED + 10 * MIN)).toMatchObject({ brands: WORK_MOVES.BRANDS, tasks: 0 });
    expect(await run(MOVED + 12 * MIN)).toEqual({ brands: 3, tasks: 3, left: 0 });
  });
});
