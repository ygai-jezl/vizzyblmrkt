import { beforeEach, describe, expect, it } from "vitest";
import { aTask, aWrite, T1 } from "@/lib/work/testing/fixtures";
import { aSession } from "@/lib/work/testing/sessions";
import type { Region } from "@/lib/types/tenant";
import { attachBrandToOrganisation, moveBrandToNewOrganisation, ORGANISATIONS } from "./organisations";
import { getTenantById } from "./registry";
import { failingDocReads } from "./testing/failingFirestore";
import { FakeFirestore } from "./testing/fakeFirestore";
import { flakyFirestore } from "./testing/flakyFirestore";
import { createWorkTask, WORK_LOG, WORK_PLANS, WORK_TASKS, WorkMoveCutShortError, type WorkStores } from "./work";
import { WORK_SESSIONS } from "./workSessions";
import { bringWorkAlong, countWorkToGiveBack, giveWorkBack, WORK_MOVE_RETRY_MS, WorkStaysError } from "./workMoves";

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
/** The organisations the Log rows and plans about a task are kept under, each once. */
const aboutIs = (id: string) => [...new Set([...rowsOf(id), ...eu.dump(WORK_PLANS).filter((p) => p.taskId === id)].map((r) => r.organisationId))];
/** Put a task where a move that stopped just after it would have left it. */
const onlyTheTask = (id: string, organisationId: string, over: Record<string, unknown> = {}) => void Object.assign(eu.raw(WORK_TASKS, id)!, { organisationId, ...over });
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

  it("has a session keep its link to a task that got further than it did, when two moves stopped part way", async () => {
    const one = await taskIn(HOME, 1);
    const { id, ...session } = aSession({ organisationId: HOME, brandId: TEA, region: "eu", keyId: `wk_${"mayalaptop".padEnd(20, "a")}`, taskIds: [one], linkedAny: true });
    eu.seed(WORK_SESSIONS, id, session as unknown as Record<string, unknown>);
    onlyTheTask(one, GROUP);
    await attachBrandToOrganisation(TEA, THIRD, { actor: "usr_maya" }, us);
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 1, left: [], why: null });
    expect(eu.raw(WORK_SESSIONS, id)).toMatchObject({ organisationId: THIRD, taskIds: [one] });
    expect([whereIs(one), ...aboutIs(one)]).toEqual([THIRD, THIRD]);
  });

  it("sends the history of a task after it when somebody gave it to another brand before the look", async () => {
    const one = await taskIn(HOME, 1);
    onlyTheTask(one, GROUP, { brandId: "ten_harbour" });
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 0, left: [], why: null });
    expect(aboutIs(one)).toEqual([GROUP]);
  });

  it("ends with everything where the brand is when it goes back while its Work is on its way", async () => {
    const ids = [await taskIn(HOME, 1), await taskIn(HOME, 2)];
    eu.onBeforeCommit = async () => void (await attachBrandToOrganisation(TEA, HOME, { actor: "usr_maya" }, us));
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toMatchObject({ left: [GROUP] });
    expect(ids.map(whereIs)).toEqual([GROUP, GROUP]);
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 2, left: [], why: null });
    expect(ids.flatMap((id) => [whereIs(id), ...aboutIs(id)])).toEqual([HOME, HOME, HOME, HOME]);
  });

  it("has nothing to look for in the organisation the brand is in, if its note names that one", async () => {
    const one = await taskIn(GROUP, 7);
    Object.assign(us.raw("tenants", TEA)!, { workLeft: { from: [{ organisationId: GROUP, at: T1 }], nextAt: T1 } });
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 0, left: [], why: null });
    expect(whereIs(one)).toBe(GROUP);
    expect(us.raw("tenants", TEA)).not.toHaveProperty("workLeft");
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
    const ids: string[] = [];
    for (let ref = 1; ref <= 10; ref++) ids.push(await taskIn(HOME, ref));
    const moved = () => ids.map(whereIs).filter((o) => o === GROUP).length;
    // Enough once the first 8 have gone, which go together.
    const r = await bringWorkAlong(TEA, "system", stores, { now: NOW, enough: () => moved() > 0 });
    expect(r).toEqual({ tasks: 0, left: [HOME], why: null });
    expect(moved()).toBe(8);
    expect((await note())!.nextAt).toBe(NOW.toISOString());
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW, enough: () => false })).toEqual({ tasks: 2, left: [], why: null });
    expect(moved()).toBe(10);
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
    const before = (await note())!;
    Object.assign(us.raw("tenants", TEA)!, { status: "suspended", stoppedAt: T1, deletingAt: T1 });
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 0, left: [HOME], why: null });
    // Not due again at once, so it never keeps another brand waiting.
    expect(await note()).toEqual({ ...before, nextAt: LATER });
    brand(TEA, { workLeft: before });
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 0, left: [HOME], why: "it is in no organisation" });
    expect(await note()).toEqual({ ...before, nextAt: LATER });
    expect(whereIs(one)).toBe(HOME);
    expect(await bringWorkAlong("ten_nope", "system", stores, { now: NOW })).toEqual({ tasks: 0, left: [], why: null });
  });
});

describe("giveWorkBack", () => {
  const refused = async () => {
    const err = await giveWorkBack(HOME, "usr_maya", stores).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WorkStaysError);
    return err as WorkStaysError;
  };

  it("takes what is there for a brand that is somewhere else to that brand, and leaves what is nobody's to be erased", async () => {
    brand("ten_going", { organisationId: THIRD, status: "suspended", stoppedAt: T1, deletingAt: T1 });
    const [tea, gone, going, whole] = [await taskIn(HOME, 1), await taskIn(HOME, 2, "ten_gone"), await taskIn(HOME, 3, "ten_going"), await taskIn(HOME, 4, null)];
    // What a dry run says would go back, before anything does.
    expect(await countWorkToGiveBack(HOME, stores)).toEqual({ tasks: 1, stays: [] });
    expect(whereIs(tea)).toBe(HOME);
    await giveWorkBack(HOME, "usr_maya", stores);
    expect([tea, gone, going, whole].map(whereIs)).toEqual([GROUP, HOME, HOME, HOME]);
    expect(await countWorkToGiveBack(HOME, stores)).toEqual({ tasks: 0, stays: [] });
    expect(aboutIs(tea)).toEqual([GROUP]);
  });

  it("sends what is about a task to where the task is, when the brand has gone on from there", async () => {
    // The move to Harbour Group stopped after the task, and the brand is in a third one by now.
    const one = await taskIn(HOME, 1);
    eu.seed(WORK_PLANS, "wp_1", { organisationId: HOME, taskId: one });
    onlyTheTask(one, GROUP);
    await attachBrandToOrganisation(TEA, THIRD, { actor: "usr_maya" }, us);
    await giveWorkBack(HOME, "usr_maya", stores);
    expect([whereIs(one), ...aboutIs(one)]).toEqual([GROUP, GROUP]);
    await bringWorkAlong(TEA, "system", stores, { now: NOW });
    expect([whereIs(one), ...aboutIs(one)]).toEqual([THIRD, THIRD]);
  });

  it("sends what is about a whole business task there too, with nothing of any brand's own in the way", async () => {
    // Harbour Tea's task went to Harbour Group, where somebody gave it to the whole business.
    const one = await taskIn(HOME, 1);
    onlyTheTask(one, GROUP, { brandId: null });
    for (const row of rowsOf(one)) row.brandId = null;
    eu.seed(WORK_PLANS, "wp_1", { organisationId: HOME, taskId: one });
    expect(aboutIs(one)).toEqual([HOME]);
    await giveWorkBack(HOME, "usr_maya", stores);
    expect(aboutIs(one)).toEqual([GROUP]);
  });

  it("throws while something about another organisation's whole business task came in after that", async () => {
    const one = await taskIn(HOME, 1);
    onlyTheTask(one, GROUP, { brandId: null });
    const [row] = rowsOf(one);
    // A page that was open writes one more line there, just as the lines there before it are taken along.
    eu.onBeforeCommit = async () => void eu.seed(WORK_LOG, "wl_late", { ...row, id: "wl_late", brandId: null });
    expect((await refused()).whose).toEqual([GROUP]);
    expect(eu.raw(WORK_LOG, "wl_late")).toMatchObject({ organisationId: HOME });
  });

  it("stops when it is told to, throwing before anything can be erased, and carries on from there the next time", async () => {
    const ids: string[] = [];
    for (let ref = 1; ref <= 10; ref++) ids.push(await taskIn(HOME, ref));
    const moved = () => ids.map(whereIs).filter((o) => o === GROUP).length;
    await expect(giveWorkBack(HOME, "usr_maya", stores, () => moved() > 0)).rejects.toBeInstanceOf(WorkMoveCutShortError);
    expect(moved()).toBe(8);
    await giveWorkBack(HOME, "usr_maya", stores, () => false);
    expect(moved()).toBe(10);
    // It stops there too while it takes along what is about a task that has gone already.
    const row = { ...rowsOf(ids[0]!)[0], id: "wl_stray", organisationId: HOME };
    eu.seed(WORK_LOG, "wl_stray", row);
    await expect(giveWorkBack(HOME, "usr_maya", stores, () => true)).rejects.toBeInstanceOf(WorkMoveCutShortError);
    expect(eu.raw(WORK_LOG, "wl_stray")).toMatchObject({ organisationId: HOME });
  });

  it("is finished by the scheduled run where it stops part way, for a brand that left before moves were noted too", async () => {
    delete us.raw("tenants", TEA)!.workLeft;
    const ids: string[] = [];
    for (let ref = 1; ref <= 10; ref++) ids.push(await taskIn(HOME, ref));
    const moved = () => ids.map(whereIs).filter((o) => o === GROUP).length;
    // Its first tasks have gone, and what is about them hasn't yet.
    await expect(giveWorkBack(HOME, "usr_maya", stores, () => moved() > 0)).rejects.toBeInstanceOf(WorkMoveCutShortError);
    expect([moved(), aboutIs(ids[0]!).includes(HOME)]).toEqual([8, true]);
    expect((await note())!.from.map((x) => x.organisationId)).toEqual([HOME]);
    expect(await bringWorkAlong(TEA, "system", stores, { now: NOW })).toEqual({ tasks: 2, left: [], why: null });
    expect(ids.flatMap((id) => [whereIs(id), ...aboutIs(id)])).toEqual(Array(20).fill(GROUP));
    expect(us.raw("tenants", TEA)).not.toHaveProperty("workLeft");
  });

  it("notes nothing on a brand with nothing there, nor on one in no organisation, which has nowhere to take it", async () => {
    const own = await taskIn(HOME, 1, "ten_alone");
    brand("ten_alone");
    brand("ten_third", { organisationId: THIRD });
    await giveWorkBack(HOME, "usr_maya", stores);
    expect(whereIs(own)).toBe("org_ten_alone");
    for (const id of ["ten_alone", "ten_third"]) expect(us.raw("tenants", id)).not.toHaveProperty("workLeft");
  });

  it("throws while a task this version can't read is there, which no move can take", async () => {
    const one = await taskIn(HOME, 1);
    eu.seed(WORK_TASKS, "wt_unreadable", { ...eu.raw(WORK_TASKS, one)!, stage: "a stage from a newer version" });
    expect(await countWorkToGiveBack(HOME, stores)).toEqual({ tasks: 1, stays: [TEA] });
    expect((await refused()).whose).toEqual([TEA]);
    // What could go has gone.
    expect([one, "wt_unreadable"].map(whereIs)).toEqual([GROUP, HOME]);
  });

  it("throws for a brand that is in no organisation, until it is in one", async () => {
    brand("ten_homeless");
    organisation("org_ten_homeless", []);
    const theirs = await taskIn(HOME, 1, "ten_homeless");
    expect(await countWorkToGiveBack(HOME, stores)).toEqual({ tasks: 0, stays: ["ten_homeless"] });
    expect(await refused()).toMatchObject({ organisationId: HOME, whose: ["ten_homeless"], message: "some of the Work of ten_homeless is in org_ten_harbour-tea and can't be taken to where it belongs" });
    brand("ten_homeless", { organisationId: "org_ten_homeless" });
    await giveWorkBack(HOME, "usr_maya", stores);
    expect(whereIs(theirs)).toBe("org_ten_homeless");
  });

  it("counts a brand whose record is damaged as one with nowhere to take its Work, and never erases that", async () => {
    const theirs = await taskIn(HOME, 1, "ten_damaged");
    us.seed("tenants", "ten_damaged", { organisationId: GROUP, tenantName: 7 });
    expect(await countWorkToGiveBack(HOME, stores)).toEqual({ tasks: 0, stays: ["ten_damaged"] });
    expect((await refused()).whose).toEqual(["ten_damaged"]);
    expect(whereIs(theirs)).toBe(HOME);
    // A record that can't be read now is another thing: nobody knows, so it is tried again.
    const down = { ...stores, controlDb: failingDocReads(us, "tenants", ["ten_damaged"]) };
    for (const asked of [giveWorkBack(HOME, "usr_maya", down), countWorkToGiveBack(HOME, down)]) await expect(asked).rejects.not.toBeInstanceOf(WorkStaysError);
  });

  it("throws for what is this id's own brand's, when it lost its organisation and left its Work there", async () => {
    const one = await taskIn(HOME, 1);
    brand(TEA);
    expect(await countWorkToGiveBack(HOME, stores)).toEqual({ tasks: 0, stays: [TEA] });
    expect((await refused()).whose).toEqual([TEA]);
    expect(whereIs(one)).toBe(HOME);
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
