import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sourceFiles, stripComments } from "@/lib/ontology/storeScan";
import type { Region } from "@/lib/types/tenant";
import {
  beginBrandDeletion,
  closeOrganisation,
  countBrandKeys,
  eraseBrandKeys,
  eraseOrganisationTraces,
  findDeletedBrand,
  forgetBrandIn,
  organisationRows,
  organisationsOfBrand,
  removeBrandRecord,
  wholeBrandRows,
  type RowsPlace,
} from "./brandDeletion";
import { createTenant } from "./control";
import { TenantIsolationError } from "./errors";
import { attachBrandToOrganisation, ensureBrandOrganisation, moveBrandToNewOrganisation } from "./organisations";
import { databaseIdForRegion, DEFAULT_DATABASE_ID } from "./region";
import { seedBrand } from "./testing/brand";
import { missingFirestore } from "./testing/failingFirestore";
import { FakeFirestore } from "./testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "./types";

/** The copy's databases, by id, for the test that opens them by itself. */
const databases = vi.hoisted(() => new Map<string, unknown>());
vi.mock("./firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("./firestore")>()), getDb: (id = "(default)") => databases.get(id) }));

/** Tidewell Bike Repairs is being deleted; Harbour Kiln, on the same copy, is not. */
const tidewell: TenantContext = { tenantId: "ten_tidewell", region: "us", source: "system" };
const signups: RowsPlace = { db: "regional", collection: "signups" };
const knowledge: RowsPlace = { db: "regional", collection: "knowledge_bases", under: "campaigns" };
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
});

describe("a brand's rows in a place", () => {
  it("are counted, then deleted, however many pages they fill", async () => {
    for (let i = 0; i < 450; i++) db.seed("signups", `t_${i}`, { tenantId: "ten_tidewell" });
    for (let i = 0; i < 3; i++) db.seed("signups", `k_${i}`, { tenantId: "ten_kiln" });
    const rows = wholeBrandRows(tidewell, db);
    expect(await rows.count(signups)).toBe(450);
    expect(await rows.deleteAll(signups)).toBe(450);
    expect(await rows.count(signups)).toBe(0);
    expect(await rows.deleteAll(signups)).toBe(0);
    expect([...db.cols.get("signups")!.keys()]).toEqual(["k_0", "k_1", "k_2"]);
  });

  it("are found under each of its ideas, more of them than one page or one round", async () => {
    // The other brand's ideas come between its own.
    for (let i = 0; i < 640; i++) {
      const id = `idea_${String(i).padStart(4, "0")}`;
      const tenantId = i % 2 ? "ten_kiln" : "ten_tidewell";
      db.seed("campaigns", id, { tenantId, waitlistName: "An idea" });
      db.seed(`campaigns/${id}/knowledge_bases`, "chunk", { tenantId });
    }
    const rows = wholeBrandRows(tidewell, db);
    expect(await rows.count(knowledge)).toBe(320);
    expect(await rows.deleteAll(knowledge)).toBe(320);
    // Nobody else's idea is even opened, on the first page of them or the last.
    for (const id of ["idea_0001", "idea_0639"]) expect(db.collectionCalls(`campaigns/${id}/knowledge_bases`), id).toBe(0);
    expect(await wholeBrandRows({ ...tidewell, tenantId: "ten_kiln" }, db).count(knowledge)).toBe(320);
  });

  it("are found under an idea deleted long before, and another brand's there are left", async () => {
    db.seed("campaigns/idea_gone/knowledge_bases", "a", { tenantId: "ten_tidewell" });
    db.seed("campaigns/idea_gone_too/knowledge_bases", "b", { tenantId: "ten_kiln" });
    // Deleting a programme leaves its plans, which nothing on screen shows any more.
    db.seed("workspaces/ws_gone/content_plans", "p", { tenantId: "ten_tidewell" });
    const rows = wholeBrandRows(tidewell, db);
    expect(await rows.deleteAll(knowledge)).toBe(1);
    expect(await rows.deleteAll({ db: "regional", collection: "content_plans", under: "workspaces" })).toBe(1);
    expect(db.raw("campaigns/idea_gone/knowledge_bases", "a")).toBeUndefined();
    expect(db.raw("campaigns/idea_gone_too/knowledge_bases", "b")).toBeDefined();
  });

  it("are asked whether one of them says something, by the fields given alone, and never anybody else's", async () => {
    const ideas: RowsPlace = { db: "regional", collection: "idea_items", under: "workspaces" };
    const any = (says: (row: Record<string, unknown>) => boolean) => wholeBrandRows(tidewell, db).any(ideas, ["screenshotPath"], says);
    const hasPicture = () => any((row) => typeof row.screenshotPath === "string");
    db.seed("workspaces/ws_kiln/idea_items", "theirs", { tenantId: "ten_kiln", screenshotPath: "a.png" });
    db.seed("workspaces/ws_tidewell/idea_items", "without", { tenantId: "ten_tidewell", screenshotPath: null, title: "A tune up day" });
    expect(await hasPicture()).toBe(false);
    expect(await any((row) => "title" in row)).toBe(false);
    db.seed("workspaces/ws_gone/idea_items", "with", { tenantId: "ten_tidewell", screenshotPath: "b.png" });
    expect(await hasPicture()).toBe(true);
  });

  it("are said as they go, and when one is turned down the rest of that round is waited for", async () => {
    for (let i = 10; i < 34; i++) {
      db.seed("campaigns", `idea_${i}`, { tenantId: "ten_tidewell", waitlistName: "An idea" });
      db.seed(`campaigns/idea_${i}/knowledge_bases`, "chunk", { tenantId: "ten_tidewell" });
    }
    // One in the second round has more pages to go when another is turned down.
    for (let i = 1; i < 450; i++) db.seed("campaigns/idea_25/knowledge_bases", `more_${i}`, { tenantId: "ten_tidewell" });
    let asked = 0;
    db.writeFails = () => (asked += 1) === 13;
    let went = 0;
    const cut = await wholeBrandRows(tidewell, db).deleteAll(knowledge, (n) => (went += n)).catch((err: Error) => [err.message.slice(0, 11), went]);
    // Ten, then all but one of the next round, by the time it says so.
    expect(cut).toEqual(["UNAVAILABLE", 10 + 8 + 450]);
    expect(await wholeBrandRows(tidewell, db).count(knowledge)).toBe(5);
  });

  it("are looked for where that place is kept: the control database, or the brand's own region", async () => {
    const control = new FakeFirestore();
    const eu = new FakeFirestore();
    databases.set(DEFAULT_DATABASE_ID, control);
    databases.set(databaseIdForRegion("eu"), eu);
    for (const each of [control, eu]) {
      each.seed("launch_keys", "k", { tenantId: "ten_tidewell" });
      each.seed("signups", "s", { tenantId: "ten_tidewell" });
    }
    const rows = wholeBrandRows({ ...tidewell, region: "eu" });
    expect(await rows.deleteAll({ db: "control", collection: "launch_keys" })).toBe(1);
    expect(await rows.deleteAll(signups)).toBe(1);
    expect([control, eu].map((each) => [each.raw("launch_keys", "k") !== undefined, each.raw("signups", "s") !== undefined])).toEqual([
      [false, true],
      [true, false],
    ]);
  });

  it("are refused without the brand, its region, or a way to find what a deleted idea left", async () => {
    expect(() => wholeBrandRows({ ...tidewell, tenantId: "" }, db)).toThrow(/its id and its region/);
    expect(() => wholeBrandRows({ ...tidewell, region: undefined as never }, db)).toThrow(/its id and its region/);
    const without: FirestoreLike = { collection: (name) => Object.assign(Object.create(db.collection(name)), { listDocuments: undefined }), runTransaction: db.runTransaction.bind(db) };
    await expect(wholeBrandRows(tidewell, without).count(knowledge)).rejects.toThrow(/can't list/);
    expect(await wholeBrandRows(tidewell, without).count(signups)).toBe(0);
  });
});

describe("the brand's own record", () => {
  const STOPPED = "2026-12-28T10:00:00.000Z";
  const now = new Date("2026-12-30T09:00:00.000Z");
  const BY = { actor: "script:sam", now };
  const brand = () => db.raw("tenants", "ten_tidewell");
  const begin = (over: Partial<Parameters<typeof beginBrandDeletion>[1]> = {}) => beginBrandDeletion("ten_tidewell", { stoppedBy: "2026-12-29T09:00:00.000Z", now, ...over }, db);
  const organisation = (id: string, brandIds: string[], over: Record<string, unknown> = {}) => db.seed("organisations", id, { name: "Tidewell", plan: "free", brandIds, ...over });

  it("is marked before anything goes, only for a brand stopped long enough, and once", async () => {
    await expect(begin()).resolves.toEqual({ ok: false, why: "missing" });
    seedBrand(db, "ten_tidewell");
    await expect(begin()).resolves.toEqual({ ok: false, why: "not_stopped" });
    // Marked stopped by hand: nothing says since when.
    seedBrand(db, "ten_tidewell", { status: "suspended" });
    await expect(begin()).resolves.toEqual({ ok: false, why: "not_stopped" });
    seedBrand(db, "ten_tidewell", { status: "suspended", stoppedAt: STOPPED });
    await expect(begin({ stoppedBy: "2026-12-28T09:59:59.999Z" })).resolves.toEqual({ ok: false, why: "too_soon" });
    expect(brand()).not.toHaveProperty("deletingAt");

    await expect(begin({ stoppedBy: STOPPED })).resolves.toEqual({ ok: true, at: now.toISOString(), before: false });
    expect(brand()).toMatchObject({ status: "suspended", deletingAt: now.toISOString() });
    await expect(begin({ now: new Date("2026-12-31T09:00:00Z") })).resolves.toEqual({ ok: true, at: now.toISOString(), before: true });
  });

  it("goes last, with its organisation, and leaves one row that says so", async () => {
    organisation("org_ten_tidewell", ["ten_tidewell"]);
    seedBrand(db, "ten_tidewell", { region: "eu", organisationId: "org_ten_tidewell", status: "suspended", stoppedAt: STOPPED });
    await expect(removeBrandRecord("ten_tidewell", { ...BY, own: ["org_ten_tidewell"] }, db)).rejects.toThrow(/never began/);
    await begin();
    await closeOrganisation("org_ten_tidewell", "ten_tidewell", db);
    await expect(removeBrandRecord("ten_tidewell", { ...BY, own: ["org_ten_tidewell"] }, db)).resolves.toBe("removed");
    expect(brand()).toBeUndefined();
    expect(db.raw("organisations", "org_ten_tidewell")).toBeUndefined();
    expect(db.dump("organisation_changes")).toEqual([
      { organisationId: "org_ten_tidewell", kind: "brand.deleted", tenantId: "ten_tidewell", region: "eu", actor: "script:sam", at: now.toISOString() },
    ]);
    await expect(findDeletedBrand("ten_tidewell", db)).resolves.toEqual({ tenantId: "ten_tidewell", region: "eu", organisationId: "org_ten_tidewell", at: now.toISOString() });
    await expect(findDeletedBrand("ten_kiln", db)).resolves.toBeNull();
    await expect(removeBrandRecord("ten_tidewell", { ...BY, own: [] }, db)).resolves.toBe("missing");
  });

  it("never takes an organisation somebody else's brand is in, even one that joined in that moment", async () => {
    organisation("org_ten_tidewell", ["ten_tidewell"], { closingFor: "ten_tidewell" });
    organisation("org_ten_tidewell_x7k2p9", [], { closingFor: "ten_tidewell" });
    organisation("org_ten_kiln", ["ten_kiln", "ten_tidewell"]);
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_kiln", status: "suspended", stoppedAt: STOPPED });
    await begin();
    // Its own organisation takes a brand in between the look and the write.
    db.onBeforeCommit = async () => void (await db.collection("organisations").doc("org_ten_tidewell").update({ brandIds: ["ten_tidewell", "ten_quayside"] }));
    await removeBrandRecord("ten_tidewell", { ...BY, own: ["org_ten_tidewell", "org_ten_tidewell_x7k2p9"] }, db);
    expect([...db.cols.get("organisations")!].map(([id, org]) => [id, org.brandIds])).toEqual([
      ["org_ten_tidewell", ["ten_quayside"]],
      // The one it was in, though nobody said it was its own.
      ["org_ten_kiln", ["ten_kiln"]],
    ]);
  });

  it("takes nothing while one that is said to be its own isn't closed to others: what is in it was never looked through", async () => {
    // The last other brand left it in that moment.
    organisation("org_ten_tidewell", [], { closingFor: "ten_tidewell" });
    organisation("org_ten_kiln", ["ten_tidewell"]);
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_kiln", status: "suspended", stoppedAt: STOPPED });
    await begin();
    const [tenants, organisations] = [db.dump("tenants"), db.dump("organisations")];
    const remove = () => removeBrandRecord("ten_tidewell", { ...BY, own: ["org_ten_kiln", "org_ten_tidewell"] }, db);
    for (const closingFor of [undefined, "ten_quayside"]) {
      Object.assign(db.raw("organisations", "org_ten_kiln")!, { closingFor });
      await expect(remove()).resolves.toBe("another");
      expect(db.dump("tenants")).toEqual(tenants);
      expect(db.dump("organisations")).toEqual(organisations.map((o) => (Array.isArray(o.brandIds) && o.brandIds.length ? { ...o, closingFor } : o)));
      expect(db.dump("organisation_changes")).toEqual([]);
    }
    await closeOrganisation("org_ten_kiln", "ten_tidewell", db);
    await expect(remove()).resolves.toBe("removed");
    expect([db.dump("tenants"), db.dump("organisations")]).toEqual([[], []]);
  });

  it("leaves the one it is in empty, never deletes it, when nobody said it was its own", async () => {
    organisation("org_ten_kiln", ["ten_tidewell"]);
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_kiln", status: "suspended", stoppedAt: STOPPED });
    await begin();
    await removeBrandRecord("ten_tidewell", { ...BY, own: [] }, db);
    expect(db.raw("organisations", "org_ten_kiln")).toMatchObject({ brandIds: [] });
  });

  it("keeps its id from ever being used again", async () => {
    const make = () => createTenant({ id: "ten_tidewell", tenantName: "Tidewell", rootDomain: "tidewell.test", status: "active", region: "us", allowedOrigins: [], ownerId: "u_new", createdAt: STOPPED, updatedAt: STOPPED });
    databases.set(DEFAULT_DATABASE_ID, db);
    await make();
    await expect(make()).rejects.toThrow(/already exists/);
    seedBrand(db, "ten_tidewell", { status: "suspended", stoppedAt: STOPPED });
    await begin();
    await removeBrandRecord("ten_tidewell", { ...BY, own: [] }, db);
    await expect(make()).rejects.toBeInstanceOf(TenantIsolationError);
    await expect(make()).rejects.toThrow(/never used again/);
    expect(brand()).toBeUndefined();
  });
});

describe("the organisations a brand is in, or was", () => {
  const organisation = (id: string, brandIds: string[]) => db.seed("organisations", id, { name: id, plan: "free", brandIds });
  let rows = 0;
  const was = (tenantId: string, ...ids: string[]) => ids.forEach((organisationId) => db.seed("organisation_changes", `row_${(rows += 1)}`, { organisationId, tenantId, kind: "brand.joined" }));

  it("are its own only when no other brand is in them", async () => {
    // It started in its own, moved out of two it shared, and is on its own again.
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_tidewell_x7k2p9" });
    organisation("org_ten_tidewell_x7k2p9", ["ten_tidewell"]);
    organisation("org_ten_tidewell", ["ten_kiln"]);
    organisation("org_ten_kiln", []);
    was("ten_tidewell", "org_ten_tidewell", "org_ten_kiln", "org_ten_tidewell_x7k2p9", "org_ten_kiln");
    // Rows about another brand say nothing about this one.
    was("ten_kiln", "org_ten_tidewell_aaaaaa");
    await expect(organisationsOfBrand("ten_tidewell", db)).resolves.toEqual({ own: ["org_ten_tidewell_x7k2p9"], shared: null, left: ["org_ten_tidewell", "org_ten_kiln"], tangled: [] });
  });

  it("name the one it still shares, and the one of its own it left empty", async () => {
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_kiln" });
    organisation("org_ten_kiln", ["ten_kiln", "ten_tidewell"]);
    organisation("org_ten_tidewell", []);
    was("ten_tidewell", "org_ten_kiln");
    await expect(organisationsOfBrand("ten_tidewell", db)).resolves.toEqual({ own: ["org_ten_tidewell"], shared: "org_ten_kiln", left: [], tangled: [] });
  });

  it("are its first one alone when it never had one, since its Work is kept under that id", async () => {
    seedBrand(db, "ten_tidewell");
    await expect(organisationsOfBrand("ten_tidewell", db)).resolves.toEqual({ own: ["org_ten_tidewell"], shared: null, left: [], tangled: [] });
    // Another brand's organisation that only looks like one of its own.
    was("ten_tidewell", "org_ten_tidewell_too");
    organisation("org_ten_tidewell_too", []);
    await expect(organisationsOfBrand("ten_tidewell", db)).resolves.toMatchObject({ own: ["org_ten_tidewell"], left: ["org_ten_tidewell_too"] });
  });

  it("count one it took over from the brand that made it, once that one is gone, and put the one it is in first", async () => {
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_kiln" });
    organisation("org_ten_kiln", ["ten_tidewell"]);
    organisation("org_ten_tidewell", []);
    await expect(organisationsOfBrand("ten_tidewell", db)).resolves.toEqual({ own: ["org_ten_kiln", "org_ten_tidewell"], shared: null, left: [], tangled: [] });
  });

  it("are the same once it has gone, going by the row that says so: the one it was in last, unless others are in it", async () => {
    organisation("org_ten_kiln", ["ten_tidewell"]);
    organisation("org_ten_tidewell", []);
    for (const id of ["org_ten_kiln", "org_ten_tidewell"]) await closeOrganisation(id, "ten_tidewell", db);
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_kiln", status: "suspended", stoppedAt: "2026-12-01T00:00:00.000Z", deletingAt: "2026-12-02T00:00:00.000Z" });
    const before = await organisationsOfBrand("ten_tidewell", db);
    expect(before).toMatchObject({ own: ["org_ten_kiln", "org_ten_tidewell"] });
    await expect(removeBrandRecord("ten_tidewell", { own: before.own, actor: "script:sam" }, db)).resolves.toBe("removed");
    expect(db.dump("organisations")).toEqual([]);
    await expect(organisationsOfBrand("ten_tidewell", db)).resolves.toEqual(before);
    organisation("org_ten_kiln", ["ten_kiln"]);
    await expect(organisationsOfBrand("ten_tidewell", db)).resolves.toMatchObject({ own: ["org_ten_tidewell"], shared: "org_ten_kiln" });
  });

  it("count one that still has it on its list, though its record names another and no line on the log does", async () => {
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_tidewell" });
    organisation("org_ten_tidewell", ["ten_tidewell"]);
    organisation("org_ten_kiln", ["ten_kiln", "ten_tidewell"]);
    await expect(organisationsOfBrand("ten_tidewell", db)).resolves.toEqual({ own: ["org_ten_tidewell"], shared: null, left: ["org_ten_kiln"], tangled: [] });
  });

  it("are never its own on the word of a list that leaves out a brand that says it is in there", async () => {
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_kiln" });
    seedBrand(db, "ten_kiln", { organisationId: "org_ten_kiln" });
    organisation("org_ten_kiln", ["ten_tidewell"]);
    // Its first one too, which another brand points at and which has no record.
    seedBrand(db, "ten_quayside", { organisationId: "org_ten_tidewell" });
    const its = await organisationsOfBrand("ten_tidewell", db);
    expect(its).toMatchObject({ own: [], shared: null, left: [] });
    // This one's record is damaged, and the other has none: no brand can be put back in either.
    expect(its.tangled).toEqual([{ organisationId: "org_ten_kiln", others: ["ten_kiln"], reads: false }, { organisationId: "org_ten_tidewell", others: ["ten_quayside"], reads: false }]);
    Object.assign(db.raw("organisations", "org_ten_kiln")!, { planSince: "2026-01-01", ownerIds: [], createdBy: "seed", createdAt: "2026-01-01", updatedAt: "2026-01-01" });
    expect((await organisationsOfBrand("ten_tidewell", db)).tangled[0]).toEqual({ organisationId: "org_ten_kiln", others: ["ten_kiln"], reads: true });
    // Nor on a list that isn't one.
    for (const brandIds of [undefined, { 0: "ten_kiln" }, "ten_tidewell"]) {
      db.seed("organisations", "org_ten_kiln", { name: "Kiln", plan: "free", brandIds });
      Object.assign(db.raw("tenants", "ten_kiln")!, { organisationId: "org_other" });
      expect((await organisationsOfBrand("ten_tidewell", db)).tangled).toContainEqual({ organisationId: "org_ten_kiln", others: [], reads: false });
    }
  });

  it("are closed to everybody else once they are going: nobody joins, and a brand being deleted joins none", async () => {
    seedBrand(db, "ten_tidewell", { organisationId: "org_ten_tidewell", status: "suspended", stoppedAt: "2026-12-01T00:00:00.000Z", deletingAt: "2026-12-02T00:00:00.000Z" });
    seedBrand(db, "ten_kiln", { organisationId: "org_ten_kiln" });
    const full = { planSince: "2026-01-01", ownerIds: [], createdBy: "seed", createdAt: "2026-01-01", updatedAt: "2026-01-01", plan: "free" };
    db.seed("organisations", "org_ten_tidewell", { name: "Tidewell", brandIds: ["ten_tidewell"], ...full });
    db.seed("organisations", "org_ten_kiln", { name: "Kiln", brandIds: ["ten_kiln"], ...full });
    const join = (tenantId: string, to: string) => attachBrandToOrganisation(tenantId, to, { actor: "script:alex", maxBrands: null }, db);
    // Not theirs alone, or not there at all.
    await expect(closeOrganisation("org_ten_kiln", "ten_tidewell", db)).resolves.toBe(false);
    await expect(closeOrganisation("org_never_made", "ten_tidewell", db)).resolves.toBe(true);
    await expect(closeOrganisation("org_ten_tidewell", "ten_tidewell", db)).resolves.toBe(true);
    await expect(closeOrganisation("org_ten_tidewell", "ten_tidewell", db)).resolves.toBe(true);
    await expect(join("ten_kiln", "org_ten_tidewell")).resolves.toBe("going");
    await expect(join("ten_tidewell", "org_ten_kiln")).resolves.toBe("going");
    await expect(moveBrandToNewOrganisation("ten_tidewell", { plan: "free", actor: "script:alex" }, db)).resolves.toMatchObject({ moved: false, going: true });
    expect([db.raw("tenants", "ten_kiln")?.organisationId, db.raw("tenants", "ten_tidewell")?.organisationId]).toEqual(["org_ten_kiln", "org_ten_tidewell"]);
    // Nor does the backfill give it a fresh start.
    Object.assign(db.raw("tenants", "ten_tidewell")!, { organisationId: undefined });
    await expect(ensureBrandOrganisation("ten_tidewell", { plan: "free", createdBy: "backfill" }, db)).resolves.toMatchObject({ status: "conflict" });
    // One left empty, and going, isn't taken up by a brand that moves out.
    db.seed("organisations", "org_ten_kiln", { name: "Kiln", brandIds: ["ten_kiln", "ten_quayside"], ...full });
    db.seed("organisations", "org_ten_quayside", { name: "Quayside", brandIds: [], closingFor: "ten_tidewell", ...full });
    seedBrand(db, "ten_quayside", { organisationId: "org_ten_kiln" });
    const out = await moveBrandToNewOrganisation("ten_quayside", { plan: "free", actor: "script:alex" }, db);
    expect(out).toMatchObject({ moved: true, organisationId: expect.stringMatching(/^org_ten_quayside_[a-z0-9]{6}$/) });
  });

  it("are found on a change log of any length", async () => {
    seedBrand(db, "ten_tidewell");
    for (let i = 0; i < 700; i++) db.seed("organisation_changes", `c_${String(i).padStart(4, "0")}`, { organisationId: `org_ten_${i % 350}`, tenantId: "ten_tidewell" });
    expect((await organisationsOfBrand("ten_tidewell", db)).left).toHaveLength(350);
  });
});

describe("what an organisation keeps", () => {
  it("is counted and deleted by its id, in every region this copy has", async () => {
    const [us, eu] = [new FakeFirestore(), new FakeFirestore()];
    const stores = { regionDb: (region: Region) => ({ us, eu, asia: missingFirestore() })[region] };
    for (let i = 0; i < 305; i++) us.seed("organisation_connections", `a_${i}`, { organisationId: "org_ten_tidewell" });
    eu.seed("organisation_connections", "b", { organisationId: "org_ten_tidewell" });
    eu.seed("organisation_connections", "c", { organisationId: "org_ten_kiln" });
    const rows = organisationRows("org_ten_tidewell", stores);
    await expect(rows.count("organisation_connections")).resolves.toBe(306);
    await expect(rows.deleteAll("organisation_connections")).resolves.toBe(306);
    await expect(rows.count("organisation_connections")).resolves.toBe(0);
    expect([us.dump("organisation_connections"), eu.dump("organisation_connections")]).toEqual([[], [{ organisationId: "org_ten_kiln" }]]);
    expect(() => organisationRows("ten_tidewell", stores)).toThrow(/its id/);
  });

  it("leaves its marks and its old names behind for nobody, and its change log as it was", async () => {
    for (const id of ["o:t:ten_tidewell", "o:org_ten_tidewell", "o:org_ten_kiln", "lane"]) db.seed("loop_lane", id, { d: {} });
    const renamed = { organisationId: "org_ten_tidewell", kind: "organisation.renamed", from: "Tidewell", to: "Tidewell Bike Repairs", actor: "u_sam", at: "2026-11-01T00:00:00.000Z" };
    db.seed("organisation_changes", "a", renamed);
    db.seed("organisation_changes", "b", { ...renamed, kind: "plan.changed", from: "free", to: "pro" });
    db.seed("organisation_changes", "c", { ...renamed, organisationId: "org_ten_kiln" });
    let marks = 0;
    await eraseOrganisationTraces("ten_tidewell", ["org_ten_tidewell", "org_ten_tidewell_x7k2p9"], () => void (marks += 1), db);
    expect(marks).toBe(2);
    expect([...db.cols.get("loop_lane")!.keys()]).toEqual(["o:org_ten_kiln", "lane"]);
    expect(db.raw("organisation_changes", "a")).toEqual({ organisationId: "org_ten_tidewell", kind: "organisation.renamed", actor: "u_sam", at: "2026-11-01T00:00:00.000Z" });
    expect(db.raw("organisation_changes", "b")).toMatchObject({ from: "free", to: "pro" });
    expect(db.raw("organisation_changes", "c")).toMatchObject({ from: "Tidewell" });
  });

  it("forgets a brand that left it this month, or that is still on its list, and no other", async () => {
    const left = (brandId: string) => ({ brandId, region: "us", month: "2026-12", name: brandId });
    db.seed("organisations", "org_ten_kiln", { name: "Kiln", brandIds: ["ten_kiln"], formerBrands: [left("ten_tidewell"), left("ten_quayside")] });
    db.seed("organisations", "org_ten_quayside", { name: "Quayside", brandIds: [] });
    db.seed("organisations", "org_ten_harbour", { name: "Harbour", brandIds: ["ten_harbour", "ten_tidewell", "ten_quayside"] });
    // One whose list isn't one is left as it is.
    db.seed("organisations", "org_ten_odd", { name: "Odd", brandIds: "ten_tidewell" });
    for (const id of ["org_ten_kiln", "org_ten_quayside", "org_ten_harbour", "org_ten_odd", "org_ten_nobody"]) await forgetBrandIn(id, "ten_tidewell", db);
    expect(db.raw("organisations", "org_ten_kiln")).toEqual({ name: "Kiln", brandIds: ["ten_kiln"], formerBrands: [left("ten_quayside")] });
    expect(db.raw("organisations", "org_ten_quayside")).toEqual({ name: "Quayside", brandIds: [] });
    expect(db.raw("organisations", "org_ten_harbour")).toEqual({ name: "Harbour", brandIds: ["ten_harbour", "ten_quayside"] });
    expect(db.raw("organisations", "org_ten_odd")).toEqual({ name: "Odd", brandIds: "ten_tidewell" });
    expect(db.raw("organisations", "org_ten_nobody")).toBeUndefined();
  });
});

describe("a brand's Work keys", () => {
  const key = (c: string) => `wk_${c.repeat(20)}`;

  it("go with every token held through them, and another brand's stay", async () => {
    db.seed("work_keys", key("a"), { brandId: "ten_tidewell", userId: "u_sam" });
    db.seed("work_keys", key("b"), { brandId: "ten_tidewell", userId: "u_ana" });
    db.seed("work_keys", key("c"), { brandId: "ten_kiln", userId: "u_sam" });
    for (const [id, grantId] of [["t1", key("a")], ["t2", key("a")], ["t3", key("c")]] as const) db.seed("oauth_tokens", id, { grantId });
    await expect(countBrandKeys("ten_tidewell", db)).resolves.toEqual({ keys: 2, tokens: 2 });
    await expect(eraseBrandKeys("ten_tidewell", db)).resolves.toEqual({ keys: 2, tokens: 2 });
    await expect(countBrandKeys("ten_tidewell", db)).resolves.toEqual({ keys: 0, tokens: 0 });
    expect([[...db.cols.get("work_keys")!.keys()], [...db.cols.get("oauth_tokens")!.keys()]]).toEqual([[key("c")], ["t3"]]);
  });

  it("all go, more than a page of them, and one with a damaged id too", async () => {
    for (let i = 0; i < 310; i++) db.seed("work_keys", `old_${i}`, { brandId: "ten_tidewell" });
    await expect(eraseBrandKeys("ten_tidewell", db)).resolves.toEqual({ keys: 310, tokens: 0 });
    expect(db.cols.get("work_keys")!.size).toBe(0);
  });
});

it("nothing but Delete a brand can reach this", () => {
  const names = new RegExp(
    `\\b(?:${[
      ...["wholeBrandRows", "brandFolderStore", "removeForBrand", "eraseBrandHistory", "beginBrandDeletion", "removeBrandRecord", "organisationRows"],
      ...["eraseOrganisationTraces", "forgetBrandIn", "makeOrganisationToLeaveFor", "eraseBrandKeys", "livePagesOf", "rehomeAccount", "brandViewsStore", "runMirrorQuery"],
      ...["listBrandChats", "deleteAgentSession", "listBrandMemories", "deleteBrandMemory"],
    ].join("|")})\\b`,
  );
  // The data map names a few of them in words, to say what erases what: what it quotes is no use of them.
  const codeOf = (file: string, text: string) => (file === "src/lib/ontology/registry.ts" ? stripComments(text).replace(/"[^"\n]*"/g, '""') : stripComments(text));
  const uses = sourceFiles("src").filter((file) => {
    const text = readFileSync(file, "utf8");
    return names.test(text) && names.test(codeOf(file, text));
  });
  // Where each is written, then the two files that use them.
  expect(uses.sort()).toEqual(
    [
      ...["agents/agentRuntime.ts", "agents/memoryBank.ts", "analytics/bigquery.ts", "analytics/brandViews.ts", "auth/brandAccounts.ts"],
      ...["tenant/brandDeletion.ts", "tenant/builtPageStore.ts", "tenant/index.ts", "tenant/liveAddresses.ts", "tenant/ontologyEvents.ts", "tenant/organisations.ts", "workspace/assetStore.ts"],
      ...["brands/delete.ts", "brands/deleteSteps.ts"],
    ]
      .map((file) => `src/lib/${file}`)
      .sort(),
  );
});
