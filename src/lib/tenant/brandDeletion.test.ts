import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sourceFiles, stripComments } from "@/lib/ontology/storeScan";
import { wholeBrandRows, type RowsPlace } from "./brandDeletion";
import { databaseIdForRegion, DEFAULT_DATABASE_ID } from "./region";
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

it("nothing but Delete a brand can reach this", () => {
  const names = /\b(?:wholeBrandRows|brandFolderStore|removeForBrand|eraseBrandHistory)\b/;
  const uses = sourceFiles("src").filter((file) => {
    const text = readFileSync(file, "utf8");
    return names.test(text) && names.test(stripComments(text));
  });
  const itsOwn = ["src/lib/tenant/brandDeletion.ts", "src/lib/tenant/builtPageStore.ts", "src/lib/tenant/index.ts", "src/lib/tenant/ontologyEvents.ts", "src/lib/workspace/assetStore.ts"];
  expect(uses.filter((file) => !itsOwn.includes(file) && file !== "src/lib/brands/delete.ts")).toEqual([]);
});
