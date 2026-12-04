import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { addListEntries, forTenant, type TenantContext } from "@/lib/tenant";
import type { EmailJob } from "@/lib/types/emailJob";
import { deterministicCompanyId, deterministicContactId, deterministicListEntryId } from "@/lib/crm/identifiers";
import { processContactEraseJob } from "@/lib/crm/eraseWorker";
import { removeCompany } from "@/lib/crm/companyRemove";
import { exportWholePerson } from "@/lib/audience/personExport";
import { archiveList, createList } from "./definitions";

// The external audience is out of scope here (and reads the tenant registry directly).
vi.mock("@/lib/mailchimp", () => ({ removeSignupFromAudience: vi.fn(async () => ({ ok: true })) }));

/**
 * A person's and a company's list entries go with their erase and their company's removal, and a
 * person's export lists them, labelled, whatever LISTS_ENABLED says (it is off here).
 */

const admin: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", userId: "u_admin" };
const system: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const by = { type: "member", id: "u_admin" } as const;
const T0 = "2026-12-01T09:00:00.000Z";
const SAM = deterministicContactId("ten_A", "sam@example.com");
const PRIYA = deterministicContactId("ten_A", "priya@example.com");
const LONE = deterministicCompanyId("ten_A", "lone.example");
const HILL = deterministicCompanyId("ten_A", "hill.example");

let k = 0;
const id = () => `lst_${String((k += 1)).padStart(12, "0")}`;

async function world(db: FakeFirestore) {
  const people = await createList(admin, { template: "beta_testers", currency: "GBP", nowIso: T0, newId: id }, db);
  const companies = await createList(admin, { template: "wholesale_accounts", currency: "GBP", nowIso: T0, newId: id }, db);
  if (!people.ok || !companies.ok) throw new Error("setup");
  db.seed("contacts", SAM, { tenantId: "ten_A", contactKey: "sam@example.com", email: "sam@example.com", memberOf: ["all"], companyId: HILL, campaigns: [] });
  db.seed("contacts", PRIYA, { tenantId: "ten_A", contactKey: "priya@example.com", email: "priya@example.com", memberOf: ["all"], companyId: null, campaigns: [] });
  db.seed("companies", HILL, { tenantId: "ten_A", domain: "hill.example", contactCount: 1 });
  db.seed("companies", LONE, { tenantId: "ten_A", domain: "lone.example", contactCount: 0 });
  const device = people.list.fields.find((f) => f.label === "Device")!;
  const desktop = device.options![0]!.id;
  await addListEntries(admin, { listId: people.list.key, recordIds: [SAM, PRIYA], values: { [device.key]: desktop }, by, how: "hand", nowIso: T0 }, { db });
  await addListEntries(admin, { listId: companies.list.key, recordIds: [HILL, LONE], by, how: "hand", nowIso: T0 }, { db });
  return { people: people.list, companies: companies.list, device };
}

describe("a person's erase", () => {
  it("takes their entries in every list, and their company's when it goes, and nobody else's", async () => {
    const db = new FakeFirestore();
    const { people, companies } = await world(db);
    const job = { id: "erase_1", payload: { contactId: SAM } } as unknown as EmailJob;
    expect(await processContactEraseJob(system, job, db)).toBe("done");
    const left = await forTenant(admin, db).listEntries.find({});
    expect(left.map((e) => e.recordId).sort()).toEqual([PRIYA, LONE].sort());
    // Their record.list_added rows went with their history.
    expect(await forTenant(admin, db).ontologyEvents.count([["personId", "==", SAM]])).toBe(0);
    expect(await forTenant(admin, db).listEntries.getById(deterministicListEntryId("ten_A", people.key, SAM))).toBeNull();
    expect(await forTenant(admin, db).listEntries.getById(deterministicListEntryId("ten_A", companies.key, HILL))).toBeNull();
  });

  it("still takes their entries on a retry, when the contact is already gone", async () => {
    const db = new FakeFirestore();
    await world(db);
    await forTenant(admin, db).contacts.delete(SAM);
    const job = { id: "erase_1", payload: { contactId: SAM } } as unknown as EmailJob;
    expect(await processContactEraseJob(system, job, db)).toBe("done");
    expect(await forTenant(admin, db).listEntries.count([["personId", "==", SAM]])).toBe(0);
  });
});

describe("Remove company", () => {
  it("takes the company's entries with it", async () => {
    const db = new FakeFirestore();
    await world(db);
    expect(await removeCompany(admin, LONE, { db })).toMatchObject({ ok: true });
    expect(await forTenant(admin, db).listEntries.count([["companyId", "==", LONE]])).toBe(0);
    expect(await forTenant(admin, db).listEntries.count([["companyId", "==", HILL]])).toBe(1);
  });
});

describe("a person's export", () => {
  it("lists each list with its stage and labelled values, an archived list marked", async () => {
    const db = new FakeFirestore();
    const { people } = await world(db);
    await archiveList(admin, people.key, { version: 1 }, db);
    const r = await exportWholePerson(admin, SAM, { db });
    expect(r.found).toBe(true);
    const lists = (r as unknown as { document: { lists: Array<Record<string, unknown>> } }).document.lists;
    expect(lists).toHaveLength(1);
    expect(lists[0]).toMatchObject({ list: "Beta testers", listArchived: true, stage: "Invited", addedAt: T0, how: "hand" });
    expect(lists[0]!.values).toEqual([expect.objectContaining({ label: "Device", text: "Desktop" })]);
  });
});

describe("a person's timeline", () => {
  it("shows joining a list, a move and a value in the list's own words", async () => {
    const { loadPersonTimeline } = await import("@/lib/audience/personTimelineView");
    const { moveListEntry, setListEntryValues } = await import("@/lib/tenant");
    const db = new FakeFirestore();
    const { people, device } = await world(db);
    const entryId = deterministicListEntryId("ten_A", people.key, SAM);
    const [invited, accepted] = people.stage.options;
    await moveListEntry(admin, { listId: people.key, entryId, to: accepted!.id, expect: invited!.id, by, nowIso: "2026-12-02T09:00:00.000Z" }, { db });
    await setListEntryValues(admin, { listId: people.key, entryId, changes: { [device.key]: device.options![1]!.id }, by, nowIso: "2026-12-03T09:00:00.000Z" }, { db });
    db.seed("tenant_users", "ten_A_u_admin", { tenantId: "ten_A", userId: "u_admin", role: "admin" });
    const lookup = async (uids: string[]) => uids.map((uid) => ({ uid, displayName: "Maya Patel" }));
    const page = await loadPersonTimeline(admin, SAM, { db, lookup });
    const texts = (page?.entries ?? []).map((e) => `${e.text} | ${e.detail ?? ""}`);
    expect(texts).toEqual([
      "Device changed in Beta testers | Phone · By Maya Patel",
      "Moved to Accepted in Beta testers | By Maya Patel",
      "Added to Beta testers at Invited | By Maya Patel",
    ]);
  });
});

describe("a person's timeline after an Undo", () => {
  it("says the person was brought back, not added a second time", async () => {
    const { loadPersonTimeline } = await import("@/lib/audience/personTimelineView");
    const { removeListEntry, undoListEntryRemoval } = await import("@/lib/tenant");
    const db = new FakeFirestore();
    const { people } = await world(db);
    const entryId = deterministicListEntryId("ten_A", people.key, SAM);
    const removed = await removeListEntry(admin, { listId: people.key, entryId, by, nowIso: "2026-12-02T09:00:00.000Z" }, { db });
    if (!removed.ok) throw new Error("setup");
    const removal = (await forTenant(admin, db).ontologyEvents.find({ where: [["kind", "==", "record.list_removed"]] }))[0]!;
    expect((await undoListEntryRemoval(admin, { removal, by, nowIso: "2026-12-02T09:00:05.000Z" }, { db })).ok).toBe(true);
    db.seed("tenant_users", "ten_A_u_admin", { tenantId: "ten_A", userId: "u_admin", role: "admin" });
    const lookup = async (uids: string[]) => uids.map((uid) => ({ uid, displayName: "Maya Patel" }));
    const page = await loadPersonTimeline(admin, SAM, { db, lookup });
    const texts = (page?.entries ?? []).map((e) => `${e.text} | ${e.detail ?? ""}`);
    expect(texts).toEqual([
      "Brought back to Beta testers at Invited | By Maya Patel",
      "Removed from Beta testers | By Maya Patel",
      "Added to Beta testers at Invited | By Maya Patel",
    ]);
  });
});

describe("a board or table that finds an entry whose record is gone", () => {
  it("leaves the row out and deletes the entry, keeping the rest", async () => {
    const db = new FakeFirestore();
    const { people } = await world(db);
    // Deleted by a path that didn't take its entries.
    await forTenant(admin, db).contacts.delete(PRIYA);
    const { readBoard, readTable } = await import("./read");
    const board = await readBoard(admin, people, { db });
    expect(board.columns.flatMap((c) => c.rows.map((r) => r.recordId))).toEqual([SAM]);
    expect(await forTenant(admin, db).listEntries.getById(deterministicListEntryId("ten_A", people.key, PRIYA))).toBeNull();
    const table = await readTable(admin, people, { stage: null, sort: null, dir: "desc", filter: null, q: null, cursor: null }, db);
    expect(table.rows.map((r) => r.recordId)).toEqual([SAM]);
    expect(await forTenant(admin, db).listEntries.getById(deterministicListEntryId("ten_A", people.key, SAM))).not.toBeNull();
  });
});
