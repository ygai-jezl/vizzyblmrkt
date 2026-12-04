import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { addPerson } from "@/lib/audience/addPerson";
import { parseNewPerson } from "@/lib/audience/newPerson";
import { personIdOf } from "@/lib/audience/personSync";
import { deterministicListEntryId } from "@/lib/crm/identifiers";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import { forTenant } from "@/lib/tenant";
import { createList } from "@/lib/lists/definitions";
import { addPasteBatch } from "./apply";
import { batchViewOf, PasteProposalSchema, readPaste } from "./batch";
import { DONE_WHEN_TSV } from "./testing/samples";

// The external audience is out of scope for the erase below.
vi.mock("@/lib/mailchimp", () => ({ removeSignupFromAudience: vi.fn(async () => ({ ok: true })) }));

/**
 * Paste a list's "Add them to a list" (piece E, LISTS_ENABLED): the card becomes version 2 with a
 * list and a stage, the rows already in People join the list too, by id only, and a version 1 card
 * still reads and adds as before.
 */

const admin = { ...ctx, role: "admin" as const, userId: "usr_1" };
const ON = {
  AUDIENCE_PERSON_LINKS_ENABLED: "true",
  AUDIENCE_ONE_VIEW_ENABLED: "true",
  ONTOLOGY_PERSON_IDS_ENABLED: "true",
  AUDIENCE_FIELDS_ENABLED: "true",
  LISTS_ENABLED: "true",
};

beforeEach(() => {
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

async function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  const made = await createList(admin, { template: "conference_contacts", currency: "GBP", nowIso: new Date(T0).toISOString() }, db);
  if (!made.ok) throw new Error(made.error);
  return { db, list: made.list };
}

describe("Paste a list into a list", () => {
  it("keeps the list and the stage on a version 2 card, and the rows already here by id", async () => {
    const { db, list } = await world();
    // One of the sheet's people is already in People.
    const p = parseNewPerson({ email: "jo@northfield-ventures.test" });
    if (!p.ok) throw new Error("setup");
    await addPerson(admin, p.value, { db, nowIso: new Date(T0).toISOString() });
    const followUp = list.stage.options[1]!.id;
    const r = await readPaste(admin, { text: DONE_WHEN_TSV, source: "A conference sheet", from: "box", list: { listId: list.key, stage: followUp } }, { db, nowMs: T0 });
    expect(r.ok && r.outcome).toBe("ready");
    if (!r.ok || r.outcome !== "ready") return;
    expect(r.batch.list).toMatchObject({ listId: list.key, stage: followUp, existing: 1, name: "Conference contacts", stageName: "Follow up" });
    const stored = (await forTenant(admin, db).agentActions.getById(r.batch.id))!.proposal;
    const parsed = PasteProposalSchema.parse(stored);
    expect(parsed.v).toBe(2);
    if (parsed.v !== 2) return;
    // Only an id: never the address of someone already here.
    expect(parsed.existing).toEqual([personIdOf(TENANT_ID, "jo@northfield-ventures.test")]);
    expect(JSON.stringify(parsed.existing)).not.toContain("@");

    const added = await addPasteBatch(admin, r.batch.id, r.batch.rev, { db, nowMs: T0 + 60_000 });
    expect(added).toMatchObject({ ok: true, added: { people: 9 }, list: { added: 10, already: 0 } });
    const jo = await forTenant(admin, db).listEntries.getById(deterministicListEntryId(TENANT_ID, list.key, personIdOf(TENANT_ID, "jo@northfield-ventures.test")));
    expect(jo).toMatchObject({ stage: followUp, how: "paste" });
    // Joining a list adds no consent.
    const contact = await forTenant(admin, db).contacts.getById(personIdOf(TENANT_ID, "jo@northfield-ventures.test"));
    expect(contact?.consentStatus).toBe("none");
  });

  it("refuses a list that isn't this brand's, or is off", async () => {
    const { db, list } = await world();
    expect(await readPaste({ ...admin, tenantId: "ten_other" }, { text: DONE_WHEN_TSV, source: "x", from: "box", list: { listId: list.key, stage: null } }, { db, nowMs: T0 })).toEqual({ ok: false, error: "list_not_found" });
    vi.stubEnv("LISTS_ENABLED", "false");
    expect(await readPaste(admin, { text: DONE_WHEN_TSV, source: "x", from: "box", list: { listId: list.key, stage: null } }, { db, nowMs: T0 })).toEqual({ ok: false, error: "list_not_found" });
  });

  it("adds a version 2 card's people but nobody to the list once lists are switched off", async () => {
    const { db, list } = await world();
    const r = await readPaste(admin, { text: DONE_WHEN_TSV, source: "A conference sheet", from: "box", list: { listId: list.key, stage: null } }, { db, nowMs: T0 });
    if (!r.ok || r.outcome !== "ready") throw new Error("setup");
    vi.stubEnv("LISTS_ENABLED", "false");
    const added = await addPasteBatch(admin, r.batch.id, r.batch.rev, { db, nowMs: T0 + 60_000 });
    expect(added).toMatchObject({ ok: true, added: { people: 10 } });
    expect((added as { list?: unknown }).list).toBeUndefined();
    expect(await forTenant(admin, db).listEntries.count()).toBe(0);
  });

  it("lets an erase take a person's id off a list still waiting, leaving the rest of it", async () => {
    const { db, list } = await world();
    const p = parseNewPerson({ email: "jo@northfield-ventures.test" });
    if (!p.ok) throw new Error("setup");
    await addPerson(admin, p.value, { db, nowIso: new Date(T0).toISOString() });
    const jo = personIdOf(TENANT_ID, "jo@northfield-ventures.test");
    const r = await readPaste(admin, { text: DONE_WHEN_TSV, source: "A conference sheet", from: "box", list: { listId: list.key, stage: null } }, { db, nowMs: T0 });
    if (!r.ok || r.outcome !== "ready") throw new Error("setup");
    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    await processContactEraseJob(ctx, { id: "erase_1", payload: { contactId: jo } } as never, db);
    const waiting = (await forTenant(admin, db).agentActions.getById(r.batch.id))!;
    expect(waiting.state).toBe("proposed");
    expect((waiting.proposal as { existing: string[] }).existing).toEqual([]);
    expect(((waiting.proposal as { rows: unknown[] }).rows ?? []).length).toBeGreaterThan(0);
    // The rest still adds, and the erased person is in no list.
    const added = await addPasteBatch(admin, r.batch.id, waiting.rev, { db, nowMs: T0 + 60_000 });
    expect(added).toMatchObject({ ok: true, list: { added: 9, already: 0 } });
    expect(await forTenant(admin, db).listEntries.getById(deterministicListEntryId(TENANT_ID, list.key, jo))).toBeNull();
  });

  it("still reads and adds a version 1 card, with no list", async () => {
    const { db } = await world();
    const r = await readPaste(admin, { text: DONE_WHEN_TSV, source: "Our advisers' sheet", from: "box" }, { db, nowMs: T0 });
    if (!r.ok || r.outcome !== "ready") throw new Error("setup");
    const a = (await forTenant(admin, db).agentActions.getById(r.batch.id))!;
    expect((a.proposal as { v?: number }).v).toBe(1);
    expect(batchViewOf(a)?.list).toBeUndefined();
    const added = await addPasteBatch(admin, r.batch.id, r.batch.rev, { db, nowMs: T0 + 60_000 });
    expect(added).toEqual({ ok: true, added: { people: 10, companies: 3 }, already: { people: 0, companies: 0 }, fieldsNotSaved: 0 });
    expect(await forTenant(admin, db).listEntries.count()).toBe(0);
  });
});
