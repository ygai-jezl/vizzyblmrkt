import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { addListEntries, type TenantContext } from "@/lib/tenant";
import { deterministicContactId } from "@/lib/crm/identifiers";
import { MEANINGS } from "@/lib/metrics/meanings";
import { agentLists, listsAgentGate } from "./agentApi";
import { changeList, createList } from "./definitions";
import { LIST_AGENT } from "./words";

const admin: TenantContext = { tenantId: "ten_A", region: "eu", source: "agent", role: "admin", userId: "u_admin" };
const T0 = "2026-11-01T09:00:00.000Z";
const NOW = new Date("2026-12-04T09:00:00.000Z");
const ON = { AUDIENCE_PERSON_LINKS_ENABLED: "true", AUDIENCE_ONE_VIEW_ENABLED: "true", ONTOLOGY_PERSON_IDS_ENABLED: "true", AUDIENCE_FIELDS_ENABLED: "true", LISTS_ENABLED: "true" };

beforeEach(() => {
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

let k = 0;
const id = () => `lst_${String((k += 1)).padStart(12, "0")}`;
const PRIYA = deterministicContactId("ten_A", "priya@example.com");

async function world() {
  const db = new FakeFirestore();
  const made = await createList(admin, { template: "beta_testers", currency: "GBP", nowIso: T0, newId: id }, db);
  if (!made.ok) throw new Error(made.error);
  // A text field Vizzy may not read, and a select it may.
  const fields = made.list.fields.map((f) => ({ ...f }));
  const saved = await changeList(admin, made.list.key, { version: 1, fields: [...fields, { key: "fld_contactnote1", label: "Call notes", type: "email", object: "person", archivedAt: null, createdAt: T0, createdBy: "u_admin" }], nowIso: T0 }, db);
  if (!saved.ok) throw new Error(saved.error);
  db.seed("contacts", PRIYA, { tenantId: "ten_A", contactKey: "priya@example.com", email: "priya@example.com", firstName: "Priya", lastName: "Raman", memberOf: ["all"] });
  const device = saved.list.fields.find((f) => f.label === "Device")!;
  const feedback = saved.list.fields.find((f) => f.label === "Feedback")!;
  const active = saved.list.stage.options.find((s) => s.label === "Active")!;
  await addListEntries(
    admin,
    { listId: made.list.key, recordIds: [PRIYA], stage: active.id, values: { [device.key]: device.options![0]!.id, [feedback.key]: "Priya Raman wants a CSV export", fld_contactnote1: "priya@example.com" }, by: { type: "member", id: "u_admin" }, how: "hand", nowIso: T0 },
    { db },
  );
  return { db, list: saved.list };
}

describe("get_lists", () => {
  it("answers each list as counts with its stages' roles, stale counts and meanings, never a name", async () => {
    const { db } = await world();
    const r = await agentLists(admin, {}, { db, now: () => NOW });
    expect(r.status).toBe(200);
    const body = r.body as { lists: Array<{ name: string; holds: string; listEntries: number; stages: Array<{ name: string; role: string | null; listStageEntries: number; listStageStale?: number }> }>; meanings: Record<string, unknown>; note: string };
    expect(body.lists[0]).toMatchObject({ name: "Beta testers", holds: "people", listEntries: 1 });
    expect(body.lists[0]!.stages.find((s) => s.name === "Active")).toMatchObject({ role: "In play", listStageEntries: 1, listStageStale: 1 });
    expect(body.lists[0]!.stages.find((s) => s.name === "Done")).toMatchObject({ role: "Won", listStageEntries: 0 });
    expect(body.lists[0]!.stages.find((s) => s.name === "Done")).not.toHaveProperty("listStageStale");
    for (const key of ["listEntries", "listStageEntries", "listStageStale"]) {
      expect(Object.keys(body.meanings)).toContain(key);
      expect(MEANINGS).toHaveProperty(key);
    }
    expect(body.note).toBe(LIST_AGENT.note);
    expect(JSON.stringify(body)).not.toMatch(/Priya|priya@example\.com/);
  });

  it("reads the person in view's own lists only while Vizzy's fields are on, with only the values it may read", async () => {
    const { db, list } = await world();
    const off = (await agentLists(admin, { personId: PRIYA }, { db, now: () => NOW })).body as { person: { note: string } };
    expect(off.person).toEqual({ note: LIST_AGENT.personOff });
    vi.stubEnv("AUDIENCE_VIZZY_FIELDS_ENABLED", "true");
    const on = (await agentLists(admin, { personId: PRIYA }, { db, now: () => NOW })).body as { person: { entries: Array<{ list: string; stage: string; daysInStage: number; values: Record<string, unknown> }> } };
    expect(on.person.entries).toEqual([{ listId: list.key, list: "Beta testers", stage: "Active", daysInStage: 33, values: { Device: "Desktop" } }]);
    expect(JSON.stringify(on)).not.toMatch(/Priya|priya@example\.com|CSV/);
  });

  it("answers one list by id, and 404 for another brand's", async () => {
    const { db, list } = await world();
    expect(((await agentLists(admin, { listId: list.key }, { db })).body as { lists: unknown[] }).lists).toHaveLength(1);
    expect((await agentLists({ ...admin, tenantId: "ten_B" }, { listId: list.key }, { db })).status).toBe(404);
  });

  it("says lists are off while LISTS_ENABLED is off", async () => {
    vi.stubEnv("LISTS_ENABLED", "false");
    const r = await listsAgentGate(new Request("http://localhost/api/agent/lists"));
    expect(r).toEqual({ ok: false, result: { status: 503, body: { error: "unavailable", message: LIST_AGENT.off } } });
  });
});
