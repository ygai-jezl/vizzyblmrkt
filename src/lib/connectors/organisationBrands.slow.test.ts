import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { SLOW_CLOCK, slowFirestore, timed } from "@/lib/tenant/testing/slowFirestore";
import type { Region } from "@/lib/types/tenant";
import { finishWorkMoves } from "@/lib/work/moves";
import { aStoredTask, taskId } from "@/lib/work/testing/fixtures";
import { bringBrandIn, moveBrandOut } from "./organisationBrands";
import { organisationOwnerOf } from "./organisationOwner";

vi.mock("@/lib/tenant/searchIndex", async () => {
  const { MemorySearchIndex } = await import("@/lib/search/memoryStore");
  const index = new MemorySearchIndex();
  return { searchStoreFor: (ctx: { tenantId: string }) => index.storeFor(ctx) };
});

// Moving a brand that has a lot of Work, on databases as far away as they are in production: what the
// request gets done in its time, what the scheduled runs do after it, and two presses at once. Priya owns
// Fernhill Group and Fernhill Cafe's own organisation. Made-up brands; the clock is faked.
const T = Date.parse("2026-12-01T10:00:00.000Z");
const MIN = 60_000;
const CAFE = "ten_cafe";
const HOME = "org_ten_cafe";
const GROUP = "org_ten_fernhill";
const FAR = 110;
const NEAR = 25;

let dbs: Record<Region, FakeFirestore>;
const slow = () => {
  const [us, eu, asia] = [slowFirestore(dbs.us, NEAR), slowFirestore(dbs.eu, FAR), slowFirestore(dbs.asia, FAR)];
  return { controlDb: us, regionDb: (r: Region) => ({ us, eu, asia })[r] };
};

/** Cafe's Work, kept under one organisation: tasks with three rows of history each, and a plan for one in ten. */
function work(region: Region, n: number, organisationId: string) {
  const at = new Date(T).toISOString();
  for (let i = 1; i <= n; i++) {
    const { id, ...task } = aStoredTask({ id: taskId(), organisationId, brandId: CAFE, addedFrom: CAFE, region, ref: i });
    dbs[region].seed("work_tasks", id, task as unknown as Record<string, unknown>);
    for (const row of ["a", "b", "c"]) dbs[region].seed("work_log", `wl_${id}${row}`, { organisationId, brandId: CAFE, region, kind: "change", taskId: id, field: "status", before: null, after: null, at, day: at.slice(0, 10) });
    if (i % 10 === 0) dbs[region].seed("work_plans", `wp_${id}`, { organisationId, region, taskId: id, step: "plan", n: 1, text: "A plan" });
  }
}
/** How many of each are kept under each organisation, without the rows a move itself writes. */
const kept = (region: Region) =>
  Object.fromEntries(
    ["work_tasks", "work_log", "work_plans"].map((collection) => {
      const under: Record<string, number> = {};
      for (const { organisationId, field } of dbs[region].dump(collection)) if (field !== "organisationId" && field !== "ref") under[String(organisationId)] = (under[String(organisationId)] ?? 0) + 1;
      return [collection, under];
    }),
  );
const everythingIn = (organisationId: string, tasks: number) => ({ work_tasks: { [organisationId]: tasks }, work_log: { [organisationId]: 3 * tasks }, work_plans: { [organisationId]: tasks / 10 } });

function world(cafe: { region: Region; organisationId: string }) {
  dbs = { us: new FakeFirestore(), eu: new FakeFirestore(), asia: new FakeFirestore() };
  const at = new Date(T - 60 * MIN).toISOString();
  const organisation = (id: string, brandIds: string[]) => dbs.us.seed("organisations", id, { name: id, plan: "ultra", planSince: at, brandIds, ownerIds: ["usr_priya"], createdBy: "usr_priya", createdAt: at, updatedAt: at });
  organisation(HOME, cafe.organisationId === HOME ? [CAFE] : []);
  organisation(GROUP, cafe.organisationId === GROUP ? ["ten_fernhill", CAFE] : ["ten_fernhill"]);
  for (const [id, region, organisationId] of [[CAFE, cafe.region, cafe.organisationId], ["ten_fernhill", "us", GROUP]] as const) {
    dbs.us.seed("tenants", id, { tenantName: id, rootDomain: `${id}.example`, status: "active", region, allowedOrigins: [], ownerId: "usr_priya", organisationId, orgPlan: "ultra", createdAt: at, updatedAt: at });
    dbs.us.seed("tenant_users", `usr_priya_${id}`, { userId: "usr_priya", tenantId: id, role: "admin", joinedAt: at });
  }
}
async function priya(deps: ReturnType<typeof slow>) {
  const r = await organisationOwnerOf({ tenantId: "ten_fernhill", region: "us", userId: "usr_priya", role: "admin", source: "idtoken" }, { userId: "usr_priya", homeTenantId: "ten_fernhill", homeRole: "admin" }, { controlDb: deps.controlDb });
  if (!r.ok) throw new Error(r.why);
  return r.owner;
}
const cafeIsIn = () => dbs.us.raw("tenants", CAFE)!.organisationId;

beforeEach(() => {
  vi.useFakeTimers(SLOW_CLOCK);
  vi.setSystemTime(new Date(T));
  vi.stubEnv("PLANS_ENABLED", "true");
  vi.stubEnv("WORK_ENABLED", "true");
  for (const kind of ["info", "log", "warn"] as const) vi.spyOn(console, kind).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Bring in, for a brand with a lot of Work", () => {
  /** The scheduled run, every 2 minutes, until it has nothing more to do for the brand. */
  async function runsUntilDone(deps: ReturnType<typeof slow>) {
    let [runs, longest] = [0, 0];
    for (; runs < 20 && dbs.us.raw("tenants", CAFE)!.workLeft; runs++) {
      const from = Date.now();
      const { ms } = await timed(() => finishWorkMoves({ deadlineMs: Date.now() + 20_000 }, { stores: deps }));
      longest = Math.max(longest, ms);
      vi.setSystemTime(Math.max(Date.now(), from + 2 * MIN));
    }
    return { runs, longest };
  }

  it("takes 1,000 tasks along within the request, and the scheduled run finds nothing left", async () => {
    world({ region: "us", organisationId: HOME });
    work("us", 1_000, HOME);
    const deps = slow();
    const { value: owner } = await timed(() => priya(deps));
    const { value, ms } = await timed(() => bringBrandIn(owner, CAFE, deps));
    expect(value).toMatchObject({ ok: true, value: { message: "ten_cafe joined org_ten_fernhill." } });
    expect(ms).toBeLessThan(20_000);
    expect(kept("us")).toEqual(everythingIn(GROUP, 1_000));
    await runsUntilDone(deps);
    expect(dbs.us.raw("tenants", CAFE)).not.toHaveProperty("workLeft");
  });

  it("gets 5,000 tasks in a far database along in a few runs, none longer than its time, and says so in the request", async () => {
    world({ region: "eu", organisationId: HOME });
    work("eu", 5_000, HOME);
    const deps = slow();
    const { value: owner } = await timed(() => priya(deps));
    const { value, ms } = await timed(() => bringBrandIn(owner, CAFE, deps));
    expect(value).toMatchObject({ ok: true, value: { message: expect.stringContaining("Some of its Work is still on its way") } });
    expect(ms).toBeLessThan(30_000);
    const { runs, longest } = await runsUntilDone(deps);
    expect(kept("eu")).toEqual(everythingIn(GROUP, 5_000));
    expect(dbs.us.raw("tenants", CAFE)).not.toHaveProperty("workLeft");
    // The first two only wait for the 5 minutes after the move.
    expect(runs).toBeLessThan(12);
    expect(longest).toBeLessThan(25_000);
  }, 60_000);
});

describe("Move out pressed twice for one brand, in two tabs or by two owners", () => {
  // Refused as being moved already, and once the first press is over as not in this organisation any more.
  it.each([
    ["with all its Work in the group, 2 seconds apart", 60, 0, 2_000, { status: 409, error: "moving" }],
    ["with some still in its first organisation, 1 second apart", 10, 150, 1_000, { status: 409, error: "moving" }],
    ["with some still in its first organisation, once the first press is over", 10, 150, 60_000, { status: 404, error: "not_found" }],
  ])("loses none of the brand's Work, and moves it once: %s", async (_when, inGroup, inHome, apart, refused) => {
    world({ region: "eu", organisationId: GROUP });
    work("eu", inGroup, GROUP);
    work("eu", inHome, HOME);
    const deps = slow();
    const press = async () => moveBrandOut(await priya(deps), CAFE, deps);
    const { value } = await timed(() => Promise.all([press(), new Promise<void>((go) => setTimeout(go, apart)).then(press).catch((e: Error) => e.message)]));
    const [first, second] = value;
    expect(first).toMatchObject({ ok: true, value: { organisationId: HOME } });
    expect(second).toMatchObject({ ok: false, ...refused });
    expect(cafeIsIn()).toBe(HOME);
    expect(kept("eu")).toEqual(everythingIn(HOME, inGroup + inHome));
    expect(dbs.us.raw("organisations", HOME)).not.toHaveProperty("clearing");
  });
});
