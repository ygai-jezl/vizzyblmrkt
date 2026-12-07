import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { addListEntries, forTenant, type TenantContext } from "@/lib/tenant";
import { deterministicContactId } from "@/lib/crm/identifiers";
import { previewRestore } from "@/lib/settings/restorePlan";
import { restoreHistoryVersion } from "@/lib/settings/restore";
import { KINDS, listHistory, parseHistorySubject, shownKinds } from "@/lib/settings/sources";
import { KIND_GROUPS, KIND_LABEL, shownGroups } from "@/lib/search/labels";
import { SEARCH_KINDS } from "@/lib/search/types";
import { archiveList, changeList, createList, readableList } from "./definitions";
import { FREE_NOTICE } from "./words";
import { indexListAfterSave, listSource, listStub } from "./search";

// What a save writes through, without the index itself.
const indexer = vi.hoisted(() => ({ indexInBackground: vi.fn(), removeInBackground: vi.fn() }));
vi.mock("@/lib/search/indexer", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/search/indexer")>()), ...indexer }));

const admin: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", userId: "u_admin" };
const T0 = "2026-12-01T09:00:00.000Z";
const T1 = "2026-12-01T10:00:00.000Z";
const ON = { AUDIENCE_PERSON_LINKS_ENABLED: "true", AUDIENCE_ONE_VIEW_ENABLED: "true", ONTOLOGY_PERSON_IDS_ENABLED: "true", AUDIENCE_FIELDS_ENABLED: "true", LISTS_ENABLED: "true" };

beforeEach(() => {
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

let k = 0;
const id = () => `lst_${String((k += 1)).padStart(12, "0")}`;

describe("lists in brand search", () => {
  it("are a kind of their own, labelled and grouped, shown while lists are on", () => {
    expect(SEARCH_KINDS).toContain("list");
    expect(KIND_LABEL.list).toBe("List");
    expect(KIND_GROUPS.find((g) => g.key === "lists")?.kinds).toEqual(["list"]);
    expect(shownGroups({ decks: true, lists: false }).map((g) => g.key)).not.toContain("lists");
    expect(shownGroups({ decks: true, lists: true }).map((g) => g.key)).toContain("lists");
  });

  it("hold a list's name, purpose, what it holds, its stages and field labels, and no one in it", async () => {
    const db = new FakeFirestore();
    const made = await createList(admin, { template: "wholesale_accounts", currency: "GBP", description: "Cafes we supply each week", nowIso: T0, newId: id }, db);
    if (!made.ok) throw new Error(made.error);
    const juniper = "co_" + "a".repeat(40);
    db.seed("companies", juniper, { tenantId: "ten_A", name: "Juniper Cafe", domain: "juniper.example" });
    const weekly = made.list.fields.find((f) => f.label === "Weekly order")!;
    await addListEntries(admin, { listId: made.list.key, recordIds: [juniper], values: { [weekly.key]: 24000 }, by: { type: "member", id: "u_admin" }, how: "hand" }, { db });
    const src = listSource((await readableList(admin, made.list.key, db))!);
    expect(src).toMatchObject({ kind: "list", ref: made.list.key, title: "Wholesale accounts", url: `/admin/crm/lists/${made.list.key}` });
    expect(src.body).toContain("Cafes we supply each week");
    expect(src.body).toContain("Holds companies.");
    expect(src.body).toContain("Lead (Not started)");
    expect(src.body).toContain("Weekly order (currency)");
    // Nobody in it, and no value.
    expect(src.body).not.toContain("Juniper");
    expect(src.body).not.toContain("24000");
    expect(listStub(made.list).version).not.toBe(listStub({ ...made.list, version: 2 }).version);
  });

  it("are written through with the version the sweep reads, so its next check finds a saved list unchanged", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    const made = await createList(admin, { template: "wholesale_accounts", currency: "GBP", nowIso: T0, newId: id }, new FakeFirestore());
    if (!made.ok) throw new Error(made.error);
    indexer.indexInBackground.mockClear();
    indexListAfterSave(admin, made.list);
    expect(indexer.indexInBackground).toHaveBeenCalledWith(admin, listSource(made.list), listStub(made.list).version);
  });
});

describe("lists in Settings › History", () => {
  it("are a kind shown while lists are on, restored one list at a time", async () => {
    expect(KINDS.lists).toMatchObject({ label: "Lists", store: "settings", subjects: ["lists"] });
    expect(shownKinds()).toContain("lists");
    expect(parseHistorySubject("lists")).toEqual({ kind: "lists", store: "settings", subject: "lists" });
    vi.stubEnv("LISTS_ENABLED", "false");
    expect(shownKinds()).not.toContain("lists");
  });

  it("list each save, preview a restore, and restore one list without touching who is in it", async () => {
    const db = new FakeFirestore();
    vi.stubEnv("SETTINGS_HISTORY_ENABLED", "true");
    const made = await createList(admin, { template: "beta_testers", currency: "GBP", nowIso: T0, newId: id }, db);
    if (!made.ok) throw new Error(made.error);
    const sam = deterministicContactId("ten_A", "sam@example.com");
    db.seed("contacts", sam, { tenantId: "ten_A", contactKey: "sam@example.com", memberOf: ["all"] });
    await addListEntries(admin, { listId: made.list.key, recordIds: [sam], by: { type: "member", id: "u_admin" }, how: "hand" }, { db });
    await changeList(admin, made.list.key, { version: 1, label: "Design partners", nowIso: T1 }, db);
    const lookup = async (uids: string[]) => uids.map((uid) => ({ uid, displayName: "Maya Chen" }));
    const page = await listHistory(admin, { kind: "lists" }, { db, lookup });
    expect(page.ok && page.page.entries.map((e) => [e.rev, e.message])).toEqual([
      [2, "Renamed list ‘Beta testers’ to ‘Design partners’"],
      [1, "Made list ‘Beta testers’"],
    ]);
    const subject = parseHistorySubject("lists")!;
    const preview = await previewRestore(admin, subject, 1, { db, lookup, nowIso: T1 });
    expect(preview.ok && preview.preview).toMatchObject({ kind: "lists", title: "Restore list ‘Beta testers’ to version 1?", becomes: 3, base: 2, refused: null });
    const r = await restoreHistoryVersion(admin, { subject, rev: 1, base: 2 }, { db });
    expect(r).toMatchObject({ status: 200, body: { ok: true, rev: 3 } });
    expect((await readableList(admin, made.list.key, db))?.label).toBe("Beta testers");
    expect(await forTenant(admin, db).listEntries.count([["listId", "==", made.list.key]])).toBe(1);
    // A save in between: 409, nothing written.
    expect((await restoreHistoryVersion(admin, { subject, rev: 1, base: 2 }, { db })).status).toBe(409);
  });

  it("count a list a restore brings back against Free's 3, in the preview and the restore", async () => {
    const db = new FakeFirestore();
    vi.stubEnv("SETTINGS_HISTORY_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    db.seed("tenants", "ten_A", { tenantName: "Loaf Lane", rootDomain: "loaflane.example.com", region: "eu", status: "active", organisationId: "org_ten_A", orgPlan: "free", allowedOrigins: [], ownerId: "u_admin", createdAt: T0, updatedAt: T0 });
    db.seed("organisations", "org_ten_A", { name: "Loaf Lane", plan: "free", planSince: T0, brandIds: ["ten_A"], ownerIds: ["u_admin"], createdBy: "backfill", createdAt: T0, updatedAt: T0 });
    const made = [];
    for (let i = 0; i < 3; i++) {
      const r = await createList(admin, { template: "blank", currency: "GBP", label: `List ${i}`, nowIso: T0, newId: id }, db);
      if (!r.ok) throw new Error(r.error);
      made.push(r.list);
    }
    // Version 1 made List 0; archive it (version 4) and make another (version 5): 3 in use.
    await archiveList(admin, made[0]!.key, { version: 1, nowIso: T1 }, db);
    const fourth = await createList(admin, { template: "blank", currency: "GBP", label: "List 3", nowIso: T1, newId: id }, db);
    if (!fourth.ok) throw new Error(fourth.error);
    const subject = parseHistorySubject("lists")!;
    const lookup = async (uids: string[]) => uids.map((uid) => ({ uid, displayName: "Maya Chen" }));
    const preview = await previewRestore(admin, subject, 1, { db, lookup, nowIso: T1 });
    expect(preview.ok && preview.preview).toMatchObject({ refused: FREE_NOTICE, base: null });
    const r = await restoreHistoryVersion(admin, { subject, rev: 1, base: 5 }, { db });
    expect(r).toMatchObject({ status: 409, body: { error: "lists_limit" } });
    expect((await readableList(admin, made[0]!.key, db))?.archivedAt).not.toBeNull();
    // On a plan with no limit, the same restore brings it back.
    db.seed("organisations", "org_ten_A", { name: "Loaf Lane", plan: "pro", planSince: T0, brandIds: ["ten_A"], ownerIds: ["u_admin"], createdBy: "backfill", createdAt: T0, updatedAt: T0 });
    expect(await restoreHistoryVersion(admin, { subject, rev: 1, base: 5 }, { db })).toMatchObject({ status: 200 });
    expect((await readableList(admin, made[0]!.key, db))?.archivedAt).toBeNull();
  });
});
