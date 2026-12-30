import { beforeEach, describe, expect, it } from "vitest";
import { aTask, aWrite, T1 } from "@/lib/work/testing/fixtures";
import type { Region } from "@/lib/types/tenant";
import { attachBrandToOrganisation, moveBrandToNewOrganisation, ORGANISATIONS } from "./organisations";
import { getTenantById } from "./registry";
import { FakeFirestore } from "./testing/fakeFirestore";
import { flakyFirestore } from "./testing/flakyFirestore";
import { createWorkTask, WORK_LOG, WORK_TASKS, type WorkStores } from "./work";
import { bringWorkAlong, countWorkToGiveBack, giveWorkBack, WORK_MOVE_RETRY_MS } from "./workMoves";

// Harbour Tea (Europe) has left its own organisation for Harbour Group, and its Work didn't come along:
// the move stopped right after it. Its control records are in the United States. Made-up brands.
const TEA = "ten_harbour-tea";
const HOME = "org_ten_harbour-tea";
const GROUP = "org_ten_harbour";
const THIRD = "org_ten_third";
const NOW = new Date(T1);
const LATER = new Date(NOW.getTime() + WORK_MOVE_RETRY_MS).toISOString();

let us: FakeFirestore;
let eu: FakeFirestore;
let stores: WorkStores;
const regions = (europe: FakeFirestore) => (r: Region) => (r === "eu" ? europe : us);
const organisation = (id: string, brandIds: string[]) =>
  us.seed(ORGANISATIONS, id, { name: id, plan: "ultra", planSince: T1, brandIds, ownerIds: ["usr_maya"], createdBy: "usr_maya", createdAt: T1, updatedAt: T1 });
const brand = (id: string, over: Record<string, unknown> = {}) =>
  us.seed("tenants", id, { tenantName: id, rootDomain: `${id}.example`, status: "active", region: "eu", allowedOrigins: [], ownerId: "usr_maya", createdAt: T1, updatedAt: T1, ...over });
const taskIn = async (organisationId: string, ref: number, brandId: string | null = TEA) =>
  (await createWorkTask(aTask({ organisationId, brandId, addedFrom: brandId ?? TEA, region: "eu", ref, title: `Task ${ref}` }), aWrite(), stores)).task.id;
const whereIs = (id: string) => eu.raw(WORK_TASKS, id)?.organisationId;
const rowsOf = (id: string) => eu.dump(WORK_LOG).filter((r) => r.taskId === id);
const note = async (id = TEA) => (await getTenantById(id, us))?.workLeft;

beforeEach(async () => {
  us = new FakeFirestore();
  eu = new FakeFirestore();
  stores = { controlDb: us, regionDb: regions(eu) };
  organisation(HOME, [TEA]);
  organisation(GROUP, ["ten_harbour"]);
  organisation(THIRD, ["ten_third"]);
  brand(TEA, { organisationId: HOME });
  expect(await attachBrandToOrganisation(TEA, GROUP, { actor: "usr_maya" }, us)).toBe("moved");
});

describe("bringWorkAlong", () => {
  it("takes along what a move that stopped left behind, with its history, and the note goes", async () => {
    const [one, two, whole] = [await taskIn(HOME, 1), await taskIn(HOME, 2), await taskIn(HOME, 3, null)];
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 2, left: [], why: null });
    for (const id of [one, two]) {
      expect(whereIs(id)).toBe(GROUP);
      expect(rowsOf(id).length).toBeGreaterThan(0);
      expect(rowsOf(id).every((r) => r.organisationId === GROUP)).toBe(true);
    }
    // A task for the whole business stays with the organisation it is in.
    expect(whereIs(whole)).toBe(HOME);
    expect(us.raw("tenants", TEA)).not.toHaveProperty("workLeft");
    // Nothing is noted any more, so nothing is looked at.
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 0, left: [], why: null });
  });

  it("looks through every organisation it left before, and a stopped brand's goes along too", async () => {
    const one = await taskIn(HOME, 1);
    const two = await taskIn(GROUP, 7);
    await attachBrandToOrganisation(TEA, THIRD, { actor: "usr_maya" }, us);
    Object.assign(us.raw("tenants", TEA)!, { status: "suspended", stoppedAt: T1 });
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 2, left: [], why: null });
    expect([one, two].map(whereIs)).toEqual([THIRD, THIRD]);
  });

  it("keeps the note when a region doesn't answer, looks again in half an hour, and then finishes", async () => {
    const [one, two] = [await taskIn(HOME, 1), await taskIn(HOME, 2)];
    const r = await bringWorkAlong(TEA, "system", { ...stores, regionDb: regions(flakyFirestore(eu, { failOn: 2 })) }, { now: NOW });
    expect(r).toEqual({ tasks: 0, left: [HOME], why: expect.stringContaining("contention") });
    expect(await note()).toMatchObject({ from: [{ organisationId: HOME }], nextAt: LATER });
    // The first had moved, its history not yet.
    expect([one, two].map(whereIs).sort()).toEqual([GROUP, HOME].sort());
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 1, left: [], why: null });
    expect([one, two].map(whereIs)).toEqual([GROUP, GROUP]);
    expect([one, two].flatMap(rowsOf).every((row) => row.organisationId === GROUP)).toBe(true);
  });

  it("stops when its time is up, keeps what it did, and is due again at once", async () => {
    const ids = [await taskIn(HOME, 1), await taskIn(HOME, 2), await taskIn(HOME, 3)];
    // Asked before the numbers are taken and before each task: enough after the first one.
    let asked = 0;
    const r = await bringWorkAlong(TEA, "system", stores, { now: NOW, enough: () => (asked += 1) > 2 });
    expect(r).toEqual({ tasks: 0, left: [HOME], why: null });
    expect(ids.map(whereIs).filter((o) => o === GROUP)).toHaveLength(1);
    expect((await note())!.nextAt).toBe(NOW.toISOString());
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW, enough: () => false })).toEqual({ tasks: 2, left: [], why: null });
    expect(ids.map(whereIs)).toEqual([GROUP, GROUP, GROUP]);
  });

  it("carries on with the next organisation when one doesn't work, and only that one stays on the note", async () => {
    const one = await taskIn(HOME, 1);
    // A task this version of the code can't read isn't left behind without a word.
    eu.seed(WORK_TASKS, "wt_unreadable", { ...eu.raw(WORK_TASKS, one)!, stage: "a stage from a newer version" });
    const two = await taskIn(GROUP, 7);
    await attachBrandToOrganisation(TEA, THIRD, { actor: "usr_maya" }, us);
    const r = await bringWorkAlong(TEA, "system", stores, { now: NOW });
    expect(r).toEqual({ tasks: 2, left: [HOME], why: expect.stringContaining("1 of its tasks in org_ten_harbour-tea couldn't be read") });
    expect([one, two].map(whereIs)).toEqual([THIRD, THIRD]);
    expect(whereIs("wt_unreadable")).toBe(HOME);
    expect(await note()).toMatchObject({ from: [{ organisationId: HOME }], nextAt: LATER });
  });

  it("notes where it brought the Work when the brand moved on meanwhile, and the next look takes it there", async () => {
    const one = await taskIn(HOME, 1);
    // The brand leaves Harbour Group while its task is on its way there.
    eu.onBeforeCommit = async () => void (await attachBrandToOrganisation(TEA, THIRD, { actor: "usr_maya" }, us));
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toMatchObject({ tasks: 1, left: [GROUP] });
    expect(whereIs(one)).toBe(GROUP);
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 1, left: [], why: null });
    expect(whereIs(one)).toBe(THIRD);
  });

  it("leaves a brand that is being deleted alone, and one in no organisation until it has one", async () => {
    const one = await taskIn(HOME, 1);
    const before = await note();
    Object.assign(us.raw("tenants", TEA)!, { status: "suspended", stoppedAt: T1, deletingAt: T1 });
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 0, left: [HOME], why: null });
    expect(await note()).toEqual(before);
    brand(TEA, { workLeft: before });
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 0, left: [HOME], why: "it is in no organisation" });
    expect(await note()).toEqual({ ...before, nextAt: LATER });
    expect(whereIs(one)).toBe(HOME);
    expect(await bringWorkAlong("ten_nope", "system", stores, { now: NOW })).toEqual({ tasks: 0, left: [], why: null });
  });
});

describe("giveWorkBack", () => {
  it("takes what is there for a brand that is somewhere else to that brand, and leaves the rest to be erased", async () => {
    brand("ten_going", { organisationId: THIRD, status: "suspended", stoppedAt: T1, deletingAt: T1 });
    brand("ten_homeless");
    organisation("org_ten_homeless", []);
    const [tea, gone, going, homeless, whole] = [
      await taskIn(HOME, 1),
      await taskIn(HOME, 2, "ten_gone"),
      await taskIn(HOME, 3, "ten_going"),
      await taskIn(HOME, 4, "ten_homeless"),
      await taskIn(HOME, 5, null),
    ];
    // What a dry run says would go back, before anything does.
    expect(await countWorkToGiveBack(HOME, stores)).toBe(1);
    expect(whereIs(tea)).toBe(HOME);
    await giveWorkBack(HOME, "usr_maya", stores);
    expect([tea, gone, going, homeless, whole].map(whereIs)).toEqual([GROUP, HOME, HOME, HOME, HOME]);
    expect(await countWorkToGiveBack(HOME, stores)).toBe(0);
    expect(rowsOf(tea).every((r) => r.organisationId === GROUP)).toBe(true);
  });

  it("lets a brand take its first organisation up again with nothing of its own lost", async () => {
    const one = await taskIn(HOME, 1);
    await giveWorkBack(HOME, "usr_maya", stores);
    expect(await moveBrandToNewOrganisation(TEA, { plan: "ultra", actor: "usr_maya", takeUp: HOME }, us)).toEqual({ organisationId: HOME, moved: true });
    expect((await note())!.from.map((x) => x.organisationId)).toEqual([GROUP]);
    await bringWorkAlong(TEA, "system", stores, { now: NOW });
    expect(whereIs(one)).toBe(HOME);
  });

  it("throws when a region can't be read, so nothing is erased on a guess", async () => {
    await taskIn(HOME, 1);
    const down = { ...stores, regionDb: regions(flakyFirestore(eu, { failOn: 1 })) };
    await expect(giveWorkBack(HOME, "usr_maya", down)).rejects.toThrow(/contention/);
  });
});
