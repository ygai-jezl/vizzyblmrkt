import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { commitSettingsChange, forTenant, type TenantContext } from "@/lib/tenant";
import { LIST_LIMITS, type ListDefinition, type ListsSetting } from "@/lib/types/list";
import { jsonBytes } from "@/lib/ontology/events";
import { archiveList, changeList, createList, planListsRestore, readableList, readableLists, readListsSetting, restoreList, restoreListsVersion } from "./definitions";

const admin: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", userId: "u_admin" };
const member: TenantContext = { ...admin, role: "member", userId: "u_member" };
const theirs: TenantContext = { ...admin, tenantId: "ten_B", userId: "u_theirs" };
const T0 = "2026-12-01T09:00:00.000Z";
const T1 = "2026-12-01T10:00:00.000Z";
const T2 = "2026-12-01T11:00:00.000Z";

let k = 0;
const id = () => `lst_${String((k += 1)).padStart(12, "0")}`;

async function made(db: FakeFirestore, template: "beta_testers" | "wholesale_accounts" | "blank" = "beta_testers", label?: string) {
  const r = await createList(admin, { template, currency: "GBP", label, nowIso: T0, newId: id }, db);
  if (!r.ok) throw new Error(r.error);
  return r.list;
}

describe("making and changing lists", () => {
  it("saves each change as one settings version holding every list", async () => {
    const db = new FakeFirestore();
    const beta = await made(db);
    const wholesale = await made(db, "wholesale_accounts");
    const versions = await forTenant(admin, db).settingsVersions.find({ where: [["subject", "==", "lists"]] });
    expect(versions.map((v) => v.rev).sort()).toEqual([1, 2]);
    const second = versions.find((v) => v.rev === 2)!;
    expect(second.snapshot.items.map((i) => i.key)).toEqual([beta.key, wholesale.key]);
    expect(second.items).toEqual([expect.objectContaining({ key: wholesale.key, change: "added", label: "Wholesale accounts" })]);
    expect(second.message).toBe("Made list ‘Wholesale accounts’");
    expect(second.by).toEqual({ type: "member", id: "u_admin" });
  });

  it("is for admins only", async () => {
    const db = new FakeFirestore();
    expect(await createList(member, { template: "blank", currency: "GBP" }, db)).toEqual({ ok: false, error: "admins_only" });
    const beta = await made(db);
    expect(await changeList(member, beta.key, { version: 1, label: "Testers" }, db)).toEqual({ ok: false, error: "admins_only" });
  });

  it("renames from the version it was opened at, and answers list_changed from an older copy", async () => {
    const db = new FakeFirestore();
    const beta = await made(db);
    const r = await changeList(admin, beta.key, { version: 1, label: "Design partners", nowIso: T1 }, db);
    expect(r).toMatchObject({ ok: true, list: { label: "Design partners", version: 2, changedAt: T1 }, message: "Renamed list ‘Beta testers’ to ‘Design partners’" });
    expect(await changeList(admin, beta.key, { version: 1, description: "Old tab" }, db)).toEqual({ ok: false, error: "list_changed" });
  });

  it("archives stages, fields and options instead of removing them, and keeps a field's type", async () => {
    const db = new FakeFirestore();
    const beta = await made(db);
    const stages = beta.stage.options.map((s) => ({ id: s.id, label: s.label, role: s.role, archivedAt: s.archivedAt }));
    // A stage left out is refused; archived, it stays.
    expect(await changeList(admin, beta.key, { version: 1, stages: stages.slice(1) }, db)).toEqual({ ok: false, error: "removed_item" });
    const archived = await changeList(admin, beta.key, { version: 1, stages: stages.map((s, i) => (i === 0 ? { ...s, archivedAt: T1 } : s)), nowIso: T1 }, db);
    expect(archived.ok && archived.list.stage.options[0]).toMatchObject({ archivedAt: T1 });
    // A field's type is fixed; dropping one is refused.
    const fields = beta.fields.map((f) => ({ ...f }));
    expect(await changeList(admin, beta.key, { version: 2, fields: fields.map((f, i) => (i === 1 ? { ...f, type: "number" } : f)) }, db)).toEqual({ ok: false, error: "type_fixed" });
    expect(await changeList(admin, beta.key, { version: 2, fields: fields.slice(1) }, db)).toEqual({ ok: false, error: "removed_item" });
    // An option left out of a select is refused.
    const device = fields.find((f) => f.type === "select")!;
    expect(await changeList(admin, beta.key, { version: 2, fields: fields.map((f) => (f.key === device.key ? { ...f, options: f.options!.slice(1) } : f)) }, db)).toEqual({ ok: false, error: "removed_item" });
    // Every stage archived leaves the board with nowhere to go.
    expect(await changeList(admin, beta.key, { version: 2, stages: stages.map((s) => ({ ...s, archivedAt: T1 })) }, db)).toEqual({ ok: false, error: "no_live_stage" });
    // What a list holds is fixed.
    expect(await changeList(admin, beta.key, { version: 2, object: "company" } as never, db)).toEqual({ ok: false, error: "object_fixed" });
  });

  it("archives a list, which keeps its place, and brings it back", async () => {
    const db = new FakeFirestore();
    const beta = await made(db);
    const a = await archiveList(admin, beta.key, { version: 1, nowIso: T1 }, db);
    expect(a).toMatchObject({ ok: true, list: { archivedAt: T1, archivedBy: "u_admin", version: 2 } });
    expect((await readableLists(admin, {}, db)).map((l) => l.key)).toEqual([]);
    expect((await readableLists(admin, { archived: true }, db)).map((l) => l.key)).toEqual([beta.key]);
    expect(await changeList(admin, beta.key, { version: 2, label: "x" }, db)).toEqual({ ok: false, error: "archived_list" });
    expect(await restoreList(admin, beta.key, { nowIso: T2 }, db)).toMatchObject({ ok: true, list: { archivedAt: null, version: 3 } });
    expect((await readListsSetting(admin, db)).items).toHaveLength(1);
  });
});

describe("the caps", () => {
  it("keeps 50 lists in use, and archived lists don't count", async () => {
    const db = new FakeFirestore();
    const base = await made(db, "blank", "First");
    const items = Array.from({ length: LIST_LIMITS.inUse }, (_, i) => ({ ...base, key: `lst_${String(1000 + i).padStart(12, "0")}`, label: `List ${i}` }));
    const r = await commitSettingsChange<ListsSetting>(admin, { subject: "lists", baseRev: 1, value: { items: [base, ...items.slice(1)] }, by: { type: "member", id: "u_admin" }, source: "editor", nowIso: T1 }, db);
    expect(r.ok).toBe(true);
    expect(await createList(admin, { template: "blank", currency: "GBP", newId: id }, db)).toEqual({ ok: false, error: "lists_full" });
    // Archive one, and there is room again.
    expect((await archiveList(admin, base.key, { version: 1 }, db)).ok).toBe(true);
    expect((await createList(admin, { template: "blank", currency: "GBP", newId: id }, db)).ok).toBe(true);
  });
});

describe("the size of all lists together", () => {
  /** The brand's lists filled to exactly `gap` bytes under the 200 KB the setting keeps, most archived. */
  async function nearlyFull(db: FakeFirestore, gap: number) {
    const base = await made(db, "wholesale_accounts", "Cafes");
    const small = await made(db, "blank", "Spare");
    const items: ListDefinition[] = [base, small];
    let i = 0;
    const copy = (from: ListDefinition, description: string | null, archived: boolean): ListDefinition => ({
      ...from,
      key: `lst_${String(1000 + (i += 1)).padStart(12, "0")}`,
      label: `Copy ${i}`,
      description,
      archivedAt: archived ? T0 : null,
      archivedBy: archived ? "u_admin" : null,
    });
    const target = LIST_LIMITS.listBytes - gap;
    while (jsonBytes({ items: [...items, copy(base, null, true)] }) < target - 3000) items.push(copy(base, null, true));
    // Small ones, in use, as many as fit; then their purposes take up what is left, to the byte.
    const smalls: number[] = [];
    for (;;) {
      const next = copy(small, "", false);
      if (jsonBytes({ items: [...items, next] }) > target) break;
      items.push(next);
      smalls.push(items.length - 1);
    }
    let rest = target - jsonBytes({ items });
    for (const at of [...smalls].reverse()) {
      const k = Math.min(LIST_LIMITS.descriptionChars, rest);
      items[at] = { ...items[at]!, description: "x".repeat(k) };
      rest -= k;
    }
    if (rest !== 0 || jsonBytes({ items }) !== target) throw new Error("setup");
    const r = await commitSettingsChange<ListsSetting>(admin, { subject: "lists", baseRev: 2, value: { items }, by: { type: "member", id: "u_admin" }, source: "editor", nowIso: T1 }, db);
    if (!r.ok) throw new Error("setup");
    return { items, filler: items[items.length - 1]! };
  }

  it("refuses a new list past it with its own error, not the one about a single list", async () => {
    const db = new FakeFirestore();
    const { items } = await nearlyFull(db, 200);
    expect(jsonBytes({ items })).toBeLessThanOrEqual(LIST_LIMITS.listBytes);
    expect(await createList(admin, { template: "blank", currency: "GBP", newId: id }, db)).toEqual({ ok: false, error: "lists_too_large" });
  });

  it("never refuses archiving a list, or bringing it back, for size", async () => {
    const db = new FakeFirestore();
    const { filler } = await nearlyFull(db, 10);
    const archived = await archiveList(admin, filler.key, { version: filler.version, nowIso: T2 }, db);
    expect(archived.ok).toBe(true);
    expect(jsonBytes({ items: (await readListsSetting(admin, db)).items })).toBeGreaterThan(LIST_LIMITS.listBytes);
    expect((await restoreList(admin, filler.key, { nowIso: T2 }, db)).ok).toBe(true);
  });
});

describe("another brand", () => {
  it("reads none of this brand's lists", async () => {
    const db = new FakeFirestore();
    const beta = await made(db);
    expect(await readableLists(theirs, { archived: true }, db)).toEqual([]);
    expect(await readableList(theirs, beta.key, db)).toBeNull();
    expect(await changeList({ ...theirs, role: "admin" }, beta.key, { version: 1, label: "Mine now" }, db)).toEqual({ ok: false, error: "not_found" });
    expect((await readableList(admin, beta.key, db))?.label).toBe("Beta testers");
  });
});

describe("restoring a lists version (Settings › History)", () => {
  it("brings one list back as the version had it, leaving every other list as it is now", async () => {
    const db = new FakeFirestore();
    const beta = await made(db);
    const wholesale = await made(db, "wholesale_accounts");
    // v3 renames Beta testers; v4 renames Wholesale accounts.
    await changeList(admin, beta.key, { version: 1, label: "Design partners", nowIso: T1 }, db);
    await changeList(admin, wholesale.key, { version: 1, label: "Cafes", nowIso: T1 }, db);
    // Restore version 1, the one that made Beta testers.
    const r = await restoreListsVersion(admin, { rev: 1, baseRev: 4, nowIso: T2 }, db);
    expect(r).toEqual({ ok: true, rev: 5, message: "Restored list ‘Beta testers’ as it was in version 1" });
    const now = await readableLists(admin, {}, db);
    expect(now.map((l) => l.label).sort()).toEqual(["Beta testers", "Cafes"]);
    // A save in between: refused, nothing written.
    expect(await restoreListsVersion(admin, { rev: 1, baseRev: 4 }, db)).toEqual({ ok: false, error: "lists_changed" });
  });

  it("brings a stage back with its entries, and archives a stage added since", () => {
    const then = {
      key: "lst_000000000001",
      label: "Beta testers",
      object: "person" as const,
      description: null,
      stage: { options: [{ id: "opt_invited1", label: "Invited", role: "open" as const, archivedAt: null }] },
      fields: [],
      template: "beta_testers" as const,
      version: 1,
      createdAt: T0,
      createdBy: "u_admin",
      changedAt: T0,
      changedBy: "u_admin",
      archivedAt: null,
      archivedBy: null,
    };
    const now: ListDefinition = {
      ...then,
      version: 3,
      stage: {
        options: [
          { id: "opt_invited1", label: "Invited", role: "open", archivedAt: T1 },
          { id: "opt_new00001", label: "Asked", role: "active", archivedAt: null },
        ],
      },
    };
    const p = planListsRestore([now], { snapshot: { items: [then] }, items: [{ key: then.key, after: then }] }, { by: "u_admin", nowIso: T2 });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const back = p.plan.items[0]!;
    // Invited comes back in use; Asked, added since, stays on the list, archived; nothing is removed.
    expect(back.stage.options.map((s) => [s.id, !!s.archivedAt])).toEqual([
      ["opt_invited1", false],
      ["opt_new00001", true],
    ]);
    expect(p.plan.stagesBack).toEqual([{ list: "Beta testers", stage: "Invited" }]);
    expect(p.plan.stagesArchived).toEqual([{ list: "Beta testers", stage: "Asked" }]);
  });
});
