import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import {
  addListEntries,
  commitSettingsChange,
  eraseListEntries,
  forTenant,
  moveListEntries,
  moveListEntry,
  proposeAgentAction,
  removeListEntry,
  setListEntryValues,
  undoListEntryRemoval,
} from "./index";
import type { TenantContext } from "./types";
import { deterministicCompanyId, deterministicContactId, deterministicListEntryId } from "@/lib/crm/identifiers";
import { sourceFiles, stripComments } from "@/lib/ontology/storeScan";
import { agentDedupeKey } from "@/lib/types/agentAction";
import type { ListDefinition, ListsSetting } from "@/lib/types/list";

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", userId: "u_admin" };
const other: TenantContext = { ...ctx, tenantId: "ten_B", userId: "u_theirs" };
const by = { type: "member", id: "u_admin" } as const;
const T0 = "2026-12-01T09:00:00.000Z";
const T1 = "2026-12-01T10:00:00.000Z";
const T2 = "2026-12-01T11:00:00.000Z";
const SAM = deterministicContactId("ten_A", "sam@example.com");
const PRIYA = deterministicContactId("ten_A", "priya@example.com");
const JUNIPER = deterministicCompanyId("ten_A", "juniper.example");

const BETA = "lst_betatesters1";
const WHOLESALE = "lst_wholesale001";
const INVITED = "opt_invited1";
const ACTIVE = "opt_active01";
const GONE = "opt_gonestg1";
const DEVICE = "fld_device000001";
const FEEDBACK = "fld_feedback0001";
const OLD = "fld_oldfield0001";
const DESKTOP = "opt_desktop1";
const PHONE = "opt_phone001";

function list(over: Partial<ListDefinition>): ListDefinition {
  return {
    key: BETA,
    label: "Beta testers",
    object: "person",
    description: null,
    stage: {
      options: [
        { id: INVITED, label: "Invited", role: "open", archivedAt: null },
        { id: ACTIVE, label: "Active", role: "active", archivedAt: null },
        { id: GONE, label: "Paused", role: "active", archivedAt: T0 },
      ],
    },
    fields: [
      { key: DEVICE, label: "Device", type: "select", object: "person", options: [{ id: DESKTOP, label: "Desktop" }, { id: PHONE, label: "Phone", archivedAt: T0 }], archivedAt: null, createdAt: T0, createdBy: "u_admin" },
      { key: FEEDBACK, label: "Feedback", type: "text", object: "person", archivedAt: null, createdAt: T0, createdBy: "u_admin" },
      { key: OLD, label: "Old", type: "text", object: "person", archivedAt: T0, createdAt: T0, createdBy: "u_admin" },
    ],
    template: "beta_testers",
    version: 1,
    createdAt: T0,
    createdBy: "u_admin",
    changedAt: T0,
    changedBy: "u_admin",
    archivedAt: null,
    archivedBy: null,
    ...over,
  };
}

async function world(db: FakeFirestore) {
  const items = [list({}), list({ key: WHOLESALE, label: "Wholesale accounts", object: "company", fields: [], template: "wholesale_accounts" })];
  const r = await commitSettingsChange<ListsSetting>(ctx, { subject: "lists", baseRev: 0, value: { items }, by, source: "editor", nowIso: T0 }, db);
  if (!r.ok) throw new Error("setup");
  for (const [id, email] of [
    [SAM, "sam@example.com"],
    [PRIYA, "priya@example.com"],
  ] as const)
    await db.collection("contacts").doc(id).set({ tenantId: "ten_A", contactKey: email, email, memberOf: ["all"], updatedAt: T0 });
  await db.collection("companies").doc(JUNIPER).set({ tenantId: "ten_A", domain: "juniper.example", updatedAt: T0 });
}

const entryId = (listId: string, recordId: string) => deterministicListEntryId("ten_A", listId, recordId);

describe("addListEntries", () => {
  it("adds people at a stage with one record.list_added row each, on their own subject with refs", async () => {
    const db = new FakeFirestore();
    await world(db);
    const r = await addListEntries(ctx, { listId: BETA, recordIds: [SAM, PRIYA], stage: ACTIVE, by, how: "hand", nowIso: T1 }, { db });
    expect(r).toMatchObject({ ok: true, added: 2, already: 0, missing: 0 });
    const entry = await forTenant(ctx, db).listEntries.getById(entryId(BETA, SAM));
    expect(entry).toMatchObject({ listId: BETA, object: "person", recordId: SAM, personId: SAM, companyId: null, stage: ACTIVE, stageAt: T1, values: {}, how: "hand", addedBy: by });
    const events = await forTenant(ctx, db).ontologyEvents.find({ where: [["personId", "==", SAM]] });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "record.list_added",
      subject: { type: "person", id: SAM },
      personId: SAM,
      refs: { listId: BETA, entryId: entryId(BETA, SAM) },
      properties: { object: "person", stage: ACTIVE, how: "hand" },
    });
  });

  it("is safe to repeat: someone already in the list is left as they are and counted", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], stage: ACTIVE, by, how: "hand", nowIso: T1 }, { db });
    const again = await addListEntries(ctx, { listId: BETA, recordIds: [SAM, SAM, PRIYA], by, how: "view", nowIso: T2 }, { db });
    expect(again).toMatchObject({ ok: true, added: 1, already: 1 });
    // Sam keeps his stage and time; Priya starts at the first stage in use.
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, SAM))).toMatchObject({ stage: ACTIVE, stageAt: T1, how: "hand" });
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, PRIYA))).toMatchObject({ stage: INVITED, how: "view" });
    expect(await forTenant(ctx, db).ontologyEvents.count([["personId", "==", SAM]])).toBe(1);
  });

  it("refuses a record of another brand, a company on a people list, and one that isn't there", async () => {
    const db = new FakeFirestore();
    await world(db);
    const theirs = deterministicContactId("ten_B", "sam@example.com");
    await db.collection("contacts").doc(theirs).set({ tenantId: "ten_B", contactKey: "sam@example.com", memberOf: ["all"] });
    const gone = deterministicContactId("ten_A", "nobody@example.com");
    const r = await addListEntries(ctx, { listId: BETA, recordIds: [theirs, JUNIPER, gone], by, how: "hand", nowIso: T1 }, { db });
    expect(r).toMatchObject({ ok: true, added: 0, missing: 3 });
    expect(await forTenant(ctx, db).listEntries.count()).toBe(0);
  });

  it("refuses an archived stage or field, and a value its field doesn't allow, writing nothing", async () => {
    const db = new FakeFirestore();
    await world(db);
    expect(await addListEntries(ctx, { listId: BETA, recordIds: [SAM], stage: GONE, by, how: "hand" }, { db })).toEqual({ ok: false, error: "archived_stage" });
    expect(await addListEntries(ctx, { listId: BETA, recordIds: [SAM], stage: "opt_nowhere1", by, how: "hand" }, { db })).toEqual({ ok: false, error: "unknown_stage" });
    expect(await addListEntries(ctx, { listId: BETA, recordIds: [SAM], values: { [OLD]: "x" }, by, how: "hand" }, { db })).toMatchObject({ ok: false, error: "archived_field" });
    expect(await addListEntries(ctx, { listId: BETA, recordIds: [SAM], values: { [DEVICE]: PHONE }, by, how: "hand" }, { db })).toMatchObject({ ok: false, error: "invalid_value" });
    expect(await forTenant(ctx, db).listEntries.count()).toBe(0);
    expect(await forTenant(ctx, db).ontologyEvents.count()).toBe(0);
  });

  it("adds companies to a company list, on the company's own subject", async () => {
    const db = new FakeFirestore();
    await world(db);
    expect(await addListEntries(ctx, { listId: WHOLESALE, recordIds: [JUNIPER], by, how: "paste", nowIso: T1 }, { db })).toMatchObject({ ok: true, added: 1 });
    const events = await forTenant(ctx, db).ontologyEvents.find({ where: [["subjectKey", "==", `company:${JUNIPER}`]] });
    expect(events[0]).toMatchObject({ kind: "record.list_added", personId: null, refs: { listId: WHOLESALE } });
  });

  it("writes in pages and commits a card's decision with the first page", async () => {
    const db = new FakeFirestore();
    await world(db);
    const ids: string[] = [];
    for (let i = 0; i < 205; i++) {
      const id = deterministicContactId("ten_A", `p${i}@example.com`);
      await db.collection("contacts").doc(id).set({ tenantId: "ten_A", contactKey: `p${i}@example.com`, memberOf: ["all"] });
      ids.push(id);
    }
    const card = await proposeAgentAction(
      ctx,
      {
        dedupeKey: agentDedupeKey("list_entries.add", "test"),
        agent: "vizzy",
        action: "list_entries.add",
        target: { type: "list", id: BETA },
        personId: null,
        proposal: { listId: BETA },
        basis: null,
        fieldIds: [],
        signals: [],
        review: null,
        requestedBy: by,
        expiresAt: "2026-12-08T09:00:00.000Z",
        at: T0,
      },
      { db },
    );
    const r = await addListEntries(ctx, { listId: BETA, recordIds: ids, by, how: "vizzy", nowIso: T1, agentAction: { id: card.action.id, transition: { to: "acted", by, at: T1, expectRev: card.action.rev } } }, { db });
    expect(r).toMatchObject({ ok: true, added: 205 });
    expect(r.ok && r.agentAction?.state).toBe("acted");
    expect(await forTenant(ctx, db).listEntries.count([["listId", "==", BETA]])).toBe(205);
  });
});

describe("moveListEntry", () => {
  it("moves from the stage the board showed, with its record.field_changed row on sys.list_stage", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], by, how: "hand", nowIso: T1 }, { db });
    const r = await moveListEntry(ctx, { listId: BETA, entryId: entryId(BETA, SAM), to: ACTIVE, expect: INVITED, by, nowIso: T2 }, { db });
    expect(r).toMatchObject({ ok: true, outcome: "moved", entry: { stage: ACTIVE, stageAt: T2 } });
    const moves = await forTenant(ctx, db).ontologyEvents.find({ where: [["fieldId", "==", "sys.list_stage"]] });
    expect(moves[0]).toMatchObject({ kind: "record.field_changed", subject: { type: "person", id: SAM }, refs: { listId: BETA, entryId: entryId(BETA, SAM) }, properties: { before: INVITED, after: ACTIVE, source: "editor" } });
  });

  it("answers stale from an old board and writes nothing", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], by, how: "hand", nowIso: T1 }, { db });
    await moveListEntry(ctx, { listId: BETA, entryId: entryId(BETA, SAM), to: ACTIVE, expect: INVITED, by, nowIso: T2 }, { db });
    const before = await forTenant(ctx, db).ontologyEvents.count();
    const stale = await moveListEntry(ctx, { listId: BETA, entryId: entryId(BETA, SAM), to: INVITED, expect: INVITED, by }, { db });
    expect(stale).toEqual({ ok: false, error: "stale" });
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, SAM))).toMatchObject({ stage: ACTIVE });
    expect(await forTenant(ctx, db).ontologyEvents.count()).toBe(before);
  });

  it("refuses a stage no longer in use, and a list or entry that isn't there", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], by, how: "hand" }, { db });
    expect(await moveListEntry(ctx, { listId: BETA, entryId: entryId(BETA, SAM), to: GONE, expect: INVITED, by }, { db })).toEqual({ ok: false, error: "archived_stage" });
    expect(await moveListEntry(ctx, { listId: WHOLESALE, entryId: entryId(BETA, SAM), to: ACTIVE, expect: INVITED, by }, { db })).toEqual({ ok: false, error: "entry_not_found" });
    expect(await moveListEntry(ctx, { listId: "lst_nothere00001", entryId: entryId(BETA, SAM), to: ACTIVE, expect: INVITED, by }, { db })).toEqual({ ok: false, error: "list_not_found" });
  });
});

describe("setListEntryValues", () => {
  it("sets values checked against the list's own fields, one row per change", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], by, how: "hand", nowIso: T1 }, { db });
    const r = await setListEntryValues(ctx, { listId: BETA, entryId: entryId(BETA, SAM), changes: { [DEVICE]: DESKTOP, [FEEDBACK]: "Wants a CSV export" }, by, nowIso: T2 }, { db });
    expect(r).toMatchObject({ ok: true, outcome: "updated", changed: [DEVICE, FEEDBACK] });
    expect((await forTenant(ctx, db).listEntries.getById(entryId(BETA, SAM)))?.values).toEqual({ [DEVICE]: DESKTOP, [FEEDBACK]: "Wants a CSV export" });
    const rows = await forTenant(ctx, db).ontologyEvents.find({ where: [["fieldId", "==", DEVICE]] });
    expect(rows[0]).toMatchObject({ refs: { listId: BETA }, properties: { before: null, after: DESKTOP } });
    // Unchanged writes nothing.
    expect(await setListEntryValues(ctx, { listId: BETA, entryId: entryId(BETA, SAM), changes: { [DEVICE]: DESKTOP }, by }, { db })).toMatchObject({ outcome: "unchanged" });
  });

  it("refuses an archived field, an archived option newly picked, and a field not on the list", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], by, how: "hand" }, { db });
    const e = entryId(BETA, SAM);
    expect(await setListEntryValues(ctx, { listId: BETA, entryId: e, changes: { [OLD]: "x" }, by }, { db })).toMatchObject({ ok: false, error: "archived_field" });
    expect(await setListEntryValues(ctx, { listId: BETA, entryId: e, changes: { [DEVICE]: PHONE }, by }, { db })).toMatchObject({ ok: false, error: "invalid_value" });
    expect(await setListEntryValues(ctx, { listId: BETA, entryId: e, changes: { fld_notonlist001: "x" }, by }, { db })).toMatchObject({ ok: false, error: "unknown_field" });
  });
});

describe("removeListEntry and Undo", () => {
  it("deletes the entry, keeps its stage and values on its row, and Undo puts them back", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], stage: ACTIVE, values: { [FEEDBACK]: "Loves it" }, by, how: "hand", nowIso: T1 }, { db });
    const r = await removeListEntry(ctx, { listId: BETA, entryId: entryId(BETA, SAM), by, nowIso: T2 }, { db });
    expect(r.ok).toBe(true);
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, SAM))).toBeNull();
    const removal = r.ok ? r.event! : null;
    expect(removal).toMatchObject({ kind: "record.list_removed", properties: { stage: ACTIVE, stageAt: T1, values: { [FEEDBACK]: "Loves it" }, valuesKept: true } });
    const back = await undoListEntryRemoval(ctx, { removal: removal!, by, nowIso: "2026-12-01T11:00:05.000Z" }, { db });
    expect(back).toMatchObject({ ok: true, entry: { stage: ACTIVE, stageAt: T1, values: { [FEEDBACK]: "Loves it" }, addedAt: T1 } });
    // Once back, a second Undo has nothing to do.
    expect(await undoListEntryRemoval(ctx, { removal: removal!, by }, { db })).toEqual({ ok: false, error: "entry_exists" });
    // Another brand can't undo it.
    expect(await undoListEntryRemoval(other, { removal: removal!, by }, { db })).toEqual({ ok: false, error: "not_a_removal" });
  });
});

describe("moveListEntries (the repoint job)", () => {
  async function leftBehind(db: FakeFirestore) {
    await world(db);
    // Sam's old record left Everyone when his product user moved to Priya's address.
    await db.collection("contacts").doc(SAM).set({ tenantId: "ten_A", contactKey: "sam@example.com", memberOf: [], updatedAt: T0 });
  }

  it("moves an entry to the person they are now", async () => {
    const db = new FakeFirestore();
    await leftBehind(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], stage: ACTIVE, values: { [FEEDBACK]: "Loves it" }, by, how: "hand", nowIso: T1 }, { db });
    expect(await moveListEntries(ctx, { from: SAM, to: PRIYA, nowIso: T2 }, { db })).toEqual({ moved: 1, merged: 0, skipped: null });
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, SAM))).toBeNull();
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, PRIYA))).toMatchObject({ personId: PRIYA, stage: ACTIVE, values: { [FEEDBACK]: "Loves it" }, how: "repoint" });
    // Nothing moves twice.
    expect(await moveListEntries(ctx, { from: SAM, to: PRIYA, nowIso: T2 }, { db })).toEqual({ moved: 0, merged: 0, skipped: null });
  });

  it("keeps the stage of an entry they already have, and only fills its blanks", async () => {
    const db = new FakeFirestore();
    await leftBehind(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], stage: ACTIVE, values: { [FEEDBACK]: "Old words", [DEVICE]: DESKTOP }, by, how: "hand", nowIso: T1 }, { db });
    await addListEntries(ctx, { listId: BETA, recordIds: [PRIYA], stage: INVITED, values: { [FEEDBACK]: "Her own words" }, by, how: "hand", nowIso: T1 }, { db });
    expect(await moveListEntries(ctx, { from: SAM, to: PRIYA, nowIso: T2 }, { db })).toMatchObject({ merged: 1 });
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, PRIYA))).toMatchObject({ stage: INVITED, values: { [FEEDBACK]: "Her own words", [DEVICE]: DESKTOP } });
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, SAM))).toBeNull();
  });

  it("leaves the entries of a record that is still someone in People", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], by, how: "hand" }, { db });
    expect(await moveListEntries(ctx, { from: SAM, to: PRIYA, nowIso: T2 }, { db })).toEqual({ moved: 0, merged: 0, skipped: "still_a_person" });
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, SAM))).not.toBeNull();
  });
});

describe("eraseListEntries", () => {
  it("deletes a person's entries in every list, and a company's, and nothing else", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM, PRIYA], by, how: "hand" }, { db });
    await addListEntries(ctx, { listId: WHOLESALE, recordIds: [JUNIPER], by, how: "hand" }, { db });
    expect(await eraseListEntries(ctx, { personId: SAM }, { db })).toBe(1);
    expect(await eraseListEntries(ctx, { companyId: JUNIPER }, { db })).toBe(1);
    const left = await forTenant(ctx, db).listEntries.find({});
    expect(left.map((e) => e.recordId)).toEqual([PRIYA]);
  });
});

describe("one brand's entries", () => {
  it("are never read or changed by another brand", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], by, how: "hand" }, { db });
    // Reads: none of theirs.
    expect(await forTenant(other, db).listEntries.find({})).toEqual([]);
    expect(await forTenant(other, db).listEntries.getById(entryId(BETA, SAM))).toBeNull();
    expect(await forTenant(other, db).listEntries.count()).toBe(0);
    // Writes: our entry, named by id from another brand, is refused outright; their lists aren't ours.
    await expect(moveListEntry(other, { listId: BETA, entryId: entryId(BETA, SAM), to: ACTIVE, expect: INVITED, by }, { db })).rejects.toThrow(/another tenant/);
    await expect(removeListEntry(other, { listId: BETA, entryId: entryId(BETA, SAM), by }, { db })).rejects.toThrow(/another tenant/);
    expect(await addListEntries(other, { listId: BETA, recordIds: [SAM], by, how: "hand" }, { db })).toEqual({ ok: false, error: "list_not_found" });
    expect(await eraseListEntries(other, { personId: SAM }, { db })).toBe(0);
    expect(await forTenant(ctx, db).listEntries.getById(entryId(BETA, SAM))).toMatchObject({ stage: INVITED });
  });

  it("can't be reached through another brand's list document", async () => {
    const db = new FakeFirestore();
    await world(db);
    await addListEntries(ctx, { listId: BETA, recordIds: [SAM], by, how: "hand" }, { db });
    // A list document whose id another brand's code would compute holds our tenant: theirs is refused.
    const theirListsDoc = (await db.collection("list_definitions").get()).docs[0]!;
    await db.collection("list_definitions").doc(theirListsDoc.id).set({ ...theirListsDoc.data(), tenantId: "ten_B" });
    await expect(moveListEntry(ctx, { listId: BETA, entryId: entryId(BETA, SAM), to: ACTIVE, expect: INVITED, by }, { db })).rejects.toThrow(/another tenant/);
  });
});

describe("the one writer", () => {
  const WRITER = "src/lib/tenant/listEntries.ts";
  const ALLOWED = new Set([WRITER, "src/lib/tenant/repository.ts", "src/lib/ontology/registry.ts"]);

  it("is the only file that names the store or reaches it to write", () => {
    const problems: string[] = [];
    for (const file of sourceFiles("src")) {
      if (ALLOWED.has(file) || /\.test\.tsx?$/.test(file) || file.includes("/testing/")) continue;
      const code = stripComments(readFileSync(join(process.cwd(), file), "utf8"));
      // Vizzy's canvas kind and the Work key's read tool are called list_entries too: only a database
      // path naming the store counts.
      if (/\b(collection|collectionGroup|doc)\s*\(\s*["'`]list_entries\b|["'`]list_entries\/|\bLIST_ENTRIES\b/.test(code)) problems.push(`${file} names list_entries`);
      if (/\blistEntries\s*\.\s*(create|update|upsert|claim|set|delete|deleteUnless|deleteWhere|updateWhere|increment)\s*\(/.test(code)) problems.push(`${file} writes listEntries`);
    }
    expect(problems).toEqual([]);
  });
});
