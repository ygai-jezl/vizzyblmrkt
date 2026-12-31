import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkTask } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Region } from "@/lib/types/tenant";
import { aTask, aWrite } from "@/lib/work/testing/fixtures";

// The two scripts an operator gives brands an organisation with, run as they are on databases in memory:
// what each says, and what it does. Harbour Group [made up] has Harbour and Bakery (both in Europe) and Tea,
// whose first organisation was left empty a day ago. Dune is on its own.
const held = vi.hoisted(() => ({ dbs: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (original) => {
  const { REGION_CONFIGS } = await import("@/lib/tenant/region");
  const regionOf = (databaseId?: string) => Object.values(REGION_CONFIGS).find((c) => c.databaseId === databaseId)?.code ?? "us";
  return { ...(await original<typeof import("@/lib/tenant/firestore")>()), getDb: (databaseId?: string) => held.dbs[regionOf(databaseId)] };
});
vi.mock("@/lib/tenant/searchIndex", async () => {
  const { MemorySearchIndex } = await import("@/lib/search/memoryStore");
  const index = new MemorySearchIndex();
  return { searchStoreFor: (ctx: { tenantId: string }) => index.storeFor(ctx) };
});

const NOW = Date.parse("2026-12-01T10:00:00.000Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const DAY = 24 * 60;
let dbs: Record<Region, FakeFirestore>;

const organisation = (id: string, brandIds: string[], updatedAt = ago(DAY)) => dbs.us.seed("organisations", id, { name: id, plan: "ultra", planSince: ago(DAY), brandIds, ownerIds: ["usr_priya"], createdBy: "usr_priya", createdAt: ago(DAY), updatedAt });
const brand = (id: string, region: Region, organisationId?: string) =>
  dbs.us.seed("tenants", id, { tenantName: id, rootDomain: `${id}.example`, status: "active", region, allowedOrigins: [], ownerId: "usr_priya", createdAt: ago(DAY), updatedAt: ago(DAY), ...(organisationId ? { organisationId, orgPlan: "ultra" } : {}) });
/** A task in Europe, kept under an organisation. `brandId` null is the whole business's. */
const task = async (organisationId: string, brandId: string | null, over: Record<string, unknown> = {}) => {
  const { id } = (await createWorkTask(aTask({ organisationId, brandId, addedFrom: brandId ?? "ten_tea", region: "eu" }), aWrite())).task;
  Object.assign(dbs.eu.raw("work_tasks", id)!, over);
  return id;
};
const whereIs = (id: string) => dbs.eu.raw("work_tasks", id)?.organisationId;
const isIn = (id: string) => dbs.us.raw("tenants", id)!.organisationId;

let n = 0;
/** Run a script as `npx tsx scripts/<tool>.ts <args>` does, and answer the lines it wrote. */
async function run(tool: "move-brand" | "backfill-organisations", args: string): Promise<string[]> {
  const said: string[] = [];
  const say = (...line: unknown[]) => void said.push(String(line[0]).replace(`[${tool}] `, "").trim());
  const spies = [...(["log", "warn", "error"] as const).map((kind) => vi.spyOn(console, kind).mockImplementation(say)), vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("exit"); })];
  const { argv } = process;
  process.argv = ["node", tool, ...args.split(" ")];
  try {
    // Each run is the module anew, with the libraries it loads left as they are.
    const { done } = (await import(/* @vite-ignore */ `./${tool}.ts?run=${(n += 1)}`)) as { done: Promise<void> };
    await done.catch(() => {});
  } finally {
    process.argv = argv;
    for (const spy of spies) spy.mockRestore();
  }
  return said;
}
const everything = () => JSON.stringify(Object.values(dbs).map((db) => [...db.cols].flatMap(([name, docs]) => (docs.size ? [[name, [...docs]]] : []))));
/** Run it without --apply: it says what it would do, and writes nothing. */
async function dryRun(tool: Parameters<typeof run>[0], args: string): Promise<string[]> {
  const before = everything();
  const said = await run(tool, args);
  expect(everything()).toBe(before);
  return said;
}

beforeEach(() => {
  held.dbs = dbs = { us: new FakeFirestore(), eu: new FakeFirestore(), asia: new FakeFirestore() };
  vi.stubEnv("PLANS_ENABLED", "true");
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "made-up-project");
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  organisation("org_group", ["ten_harbour", "ten_bakery", "ten_tea"]);
  organisation("org_ten_tea", []);
  organisation("org_ten_dune", ["ten_dune"]);
  for (const id of ["ten_harbour", "ten_bakery", "ten_tea"]) brand(id, "eu", "org_group");
  brand("ten_dune", "us", "org_ten_dune");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("move-brand --to new", () => {
  const OUT = "--tenant ten_tea --to new --plan ultra";

  it("takes the brand and its Work to its first organisation, once what others left there has gone to them", async () => {
    const [mine, before, theirs, whole] = [await task("org_group", "ten_tea"), await task("org_ten_tea", "ten_tea"), await task("org_ten_tea", "ten_bakery"), await task("org_ten_tea", null)];
    const said = await dryRun("move-brand", OUT);
    expect(said).toEqual(
      expect.arrayContaining([
        "Would move it to a new organisation of its own, org_ten_tea, on Ultra.",
        "Its 1 Work task would move with it from org_group, each taking a new number in the organisation it joins.",
        "org_ten_tea still holds 2 Work tasks of brands that are somewhere else now, which would go to where each brand is.",
        "org_ten_tea still holds 1 Work task besides those: they and their log would be erased first, so the brand never takes up another team's tasks.",
        "dry run: pass --apply --by <label> to write",
      ]),
    );
    expect(await run("move-brand", `${OUT} --apply --by ops`)).toEqual(expect.arrayContaining(["done: ten_tea is in org_ten_tea on Ultra.", "2 Work tasks moved to org_ten_tea."]));
    expect(isIn("ten_tea")).toBe("org_ten_tea");
    expect([mine, before, theirs, whole].map(whereIs)).toEqual(["org_ten_tea", "org_ten_tea", "org_group", undefined]);
    // Run again, it looks through the one the brand left.
    expect(await run("move-brand", `${OUT} --apply --by ops`)).toEqual(expect.arrayContaining(["Looked through org_group, which it left: 0 Work tasks taken along."]));
  });

  it("leaves the first one as it is while something there can't be read, and gives the brand another", async () => {
    const theirs = await task("org_ten_tea", "ten_bakery", { status: "from a newer version" });
    expect(await dryRun("move-brand", OUT)).toEqual(
      expect.arrayContaining(["Would move it to a new organisation of its own, org_ten_tea_<6 characters>, on Ultra.", "org_ten_tea is left as it is: it still has some of the Work of ten_bakery, which has nowhere to go or can't be read by this version of the code."]),
    );
    await run("move-brand", `${OUT} --apply --by ops`);
    expect(isIn("ten_tea")).toMatch(/^org_ten_tea_[a-z0-9]{6}$/);
    expect(whereIs(theirs)).toBe("org_ten_tea");
  });

  it("leaves the first one as it is for 5 minutes after a brand left it, and says so", async () => {
    organisation("org_ten_tea", [], ago(1));
    const there = await task("org_ten_tea", "ten_tea");
    expect(await dryRun("move-brand", OUT)).toContain("org_ten_tea is empty, and can't be taken up just now: a brand left it in the last 5 minutes, or it goes with one that is being deleted.");
    await run("move-brand", `${OUT} --apply --by ops`);
    expect(isIn("ten_tea")).toMatch(/^org_ten_tea_[a-z0-9]{6}$/);
    expect(whereIs(there)).toBe("org_ten_tea");
  });
});

describe("move-brand --to new, for a brand in no organisation", () => {
  it("leaves its empty first one as it is where its own Work is kept, saying why, and takes that to the new one", async () => {
    brand("ten_solo", "eu");
    organisation("org_ten_solo", []);
    const mine = await task("org_ten_solo", "ten_solo");
    expect(await dryRun("move-brand", "--tenant ten_solo --to new --plan ultra --allow-narrower")).toEqual(
      expect.arrayContaining(["org_ten_solo is left as it is: it is where this brand's Work is kept, and taking it up would erase that.", "Its 1 Work task would move with it from org_ten_solo, each taking a new number in the organisation it joins."]),
    );
    await run("move-brand", "--tenant ten_solo --to new --plan ultra --allow-narrower --apply --by ops");
    expect(isIn("ten_solo")).toMatch(/^org_ten_solo_[a-z0-9]{6}$/);
    expect(whereIs(mine)).toBe(isIn("ten_solo"));
  });
});

describe("move-brand --to an organisation", () => {
  it("takes the brand there with its Work, and run again it takes what a move that stopped had left", async () => {
    const mine = await task("org_group", "ten_tea");
    const TO = "--tenant ten_tea --to org_ten_dune";
    expect(await dryRun("move-brand", TO)).toContain("Its 1 Work task would move with it from org_group, each taking a new number in the organisation it joins.");
    expect(await run("move-brand", `${TO} --apply --by ops`)).toEqual(expect.arrayContaining(["done: ten_tea is in org_ten_dune on Ultra.", "1 Work task moved to org_ten_dune."]));
    expect([isIn("ten_tea"), whereIs(mine)]).toEqual(["org_ten_dune", "org_ten_dune"]);
    const late = await task("org_group", "ten_tea");
    expect(await dryRun("move-brand", TO)).toContain("Some of its Work may still be in org_group, which it left: --apply takes it along.");
    expect(await run("move-brand", `${TO} --apply --by ops`)).toContain("Looked through org_group, which it left: 1 Work task taken along.");
    expect(whereIs(late)).toBe("org_ten_dune");
  });
});

describe("backfill-organisations", () => {
  it("gives each brand without one its own, clears an empty one it takes up again, and leaves one that isn't free to an operator", async () => {
    for (const id of ["ten_new", "ten_back", "ten_late"]) brand(id, "eu");
    organisation("org_ten_back", []);
    organisation("org_ten_late", [], ago(1));
    const whole = await task("org_ten_back", null);
    expect(await dryRun("backfill-organisations", "--plan ultra")).toContain("On Ultra: 1 new organisation, 1 empty one reused, 0 relinked, 1 conflict.");
    expect(await run("backfill-organisations", "--plan ultra --apply --by ops")).toEqual(
      expect.arrayContaining(["done: 2 given an organisation, 0 had one, 1 conflicts, 0 missing, 0 failed.", "conflict: ten_late (org_ten_late is another brand's, or was one's until a few minutes ago)"]),
    );
    expect(["ten_new", "ten_back", "ten_late"].map(isIn)).toEqual(["org_ten_new", "org_ten_back", undefined]);
    expect(whereIs(whole)).toBeUndefined();
  });
});
