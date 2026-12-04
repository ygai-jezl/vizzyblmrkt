import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { addPerson } from "@/lib/audience/addPerson";
import { linkedinKey, linkedinProfile } from "@/lib/audience/linkedin";
import { parseNewPerson } from "@/lib/audience/newPerson";
import { personIdOf } from "@/lib/audience/personSync";
import { deterministicListEntryId } from "@/lib/crm/identifiers";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import { addListEntries, forTenant } from "@/lib/tenant";
import { createList } from "@/lib/lists/definitions";
import { recordLabels } from "@/lib/lists/read";
import type { ListDefinition } from "@/lib/types/list";
import { choicesToSend, initialChoices } from "@/components/admin/crm/pasteApi";
import { addPasteBatch } from "./apply";
import { batchViewOf, PasteProposalSchema, readPaste } from "./batch";
import { isKeepProposal, KeepProposalSchema } from "./keepBatch";

// The external audience is out of scope for the erase below.
vi.mock("@/lib/mailchimp", () => ({ removeSignupFromAudience: vi.fn(async () => ({ ok: true })) }));

/**
 * Where Paste keeps everything (PASTE_KEEP_ALL_ENABLED) meets lists (piece E, LISTS_ENABLED): the
 * keep-all card (version 3) carries the list as version 2 does, a LinkedIn only person joins a
 * list and is never emailed, an erase takes them off a list still waiting, and a LinkedIn only
 * person joined into an address keeps their lists. Made-up people at example.com only.
 */

const admin = { ...ctx, role: "admin" as const, userId: "usr_1" };
const ON = {
  AUDIENCE_PERSON_LINKS_ENABLED: "true",
  AUDIENCE_ONE_VIEW_ENABLED: "true",
  ONTOLOGY_PERSON_IDS_ENABLED: "true",
  AUDIENCE_FIELDS_ENABLED: "true",
  LISTS_ENABLED: "true",
};
const KIM_URL = "linkedin.com/in/kim-sample";
const kimLi = () => personIdOf(TENANT_ID, linkedinKey(linkedinProfile(KIM_URL)!));
const idOf = (email: string) => personIdOf(TENANT_ID, email);
const entry = (db: FakeFirestore, list: ListDefinition, recordId: string) => forTenant(admin, db).listEntries.getById(deterministicListEntryId(TENANT_ID, list.key, recordId));

beforeEach(() => {
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

async function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  const at = new Date(T0).toISOString();
  const a = await createList(admin, { template: "conference_contacts", currency: "GBP", nowIso: at }, db);
  const b = await createList(admin, { template: "beta_testers", currency: "GBP", nowIso: at }, db);
  if (!a.ok || !b.ok) throw new Error("setup");
  return { db, list: a.list, other: b.list };
}

async function person(db: FakeFirestore, input: Record<string, unknown>) {
  const p = parseNewPerson(input);
  if (!p.ok) throw new Error("setup");
  const r = await addPerson(admin, p.value, { db, nowIso: new Date(T0).toISOString() });
  if (r.outcome === "rejected") throw new Error("setup");
  return r.personId;
}

/** Read the keep-all way and press Add with the sheet's own default choices. */
async function keepPaste(db: FakeFirestore, text: string, at: number, list: { listId: string; stage: string | null } | null = null) {
  const r = await readPaste(admin, { text, source: "A test list", from: "box", list }, { db, nowMs: at, fields: true, keepAll: true, meaning: false });
  if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
  return r;
}
async function add(db: FakeFirestore, r: Awaited<ReturnType<typeof keepPaste>>, at: number, rev = r.batch.rev) {
  const choices = choicesToSend(r.batch.keep!, initialChoices(r.batch.keep!));
  return addPasteBatch(admin, r.batch.id, rev, { keepAll: true, db, nowMs: at, fields: true, choices });
}

/** Kim, kept by LinkedIn only, as a first keep-all paste adds her. */
async function kimByLinkedIn(db: FakeFirestore) {
  const r = await keepPaste(db, `Name,LinkedIn\nKim Sample,${KIM_URL}`, T0);
  const added = await add(db, r, T0 + 1000);
  if (!added.ok) throw new Error("setup");
  const kim = await forTenant(admin, db).contacts.getById(kimLi());
  if (!kim || kim.email) throw new Error("setup");
  return kimLi();
}

describe("the card shapes stay apart", () => {
  it("a keep-all card is version 3, never read as a list card, and a version 2 card is never read as keep-all", async () => {
    const { db, list } = await world();
    const r = await keepPaste(db, "Email,Name\nann@example.com,Ann Demo", T0, { listId: list.key, stage: null });
    const stored = (await forTenant(admin, db).agentActions.getById(r.batch.id))!;
    expect((stored.proposal as { v: number }).v).toBe(3);
    expect(isKeepProposal(stored)).toBe(true);
    expect(PasteProposalSchema.safeParse(stored.proposal).success).toBe(false);

    const v2 = await readPaste(admin, { text: "Email,Name\nbo@example.com,Bo Demo", source: "A test list", from: "box", list: { listId: list.key, stage: null } }, { db, nowMs: T0, keepAll: false });
    if (!v2.ok || v2.outcome !== "ready") throw new Error("setup");
    const card = (await forTenant(admin, db).agentActions.getById(v2.batch.id))!;
    expect((card.proposal as { v: number }).v).toBe(2);
    expect(isKeepProposal(card)).toBe(false);
    expect(KeepProposalSchema.safeParse(card.proposal).success).toBe(false);
    expect(batchViewOf(card)?.keep).toBeUndefined();
  });

  it("adds a version 2 card made before keep-all was on to its list, with keep-all on now", async () => {
    const { db, list } = await world();
    const v2 = await readPaste(admin, { text: "Email,Name\nbo@example.com,Bo Demo", source: "A test list", from: "box", list: { listId: list.key, stage: null } }, { db, nowMs: T0, keepAll: false });
    if (!v2.ok || v2.outcome !== "ready") throw new Error("setup");
    const added = await addPasteBatch(admin, v2.batch.id, v2.batch.rev, { keepAll: true, db, nowMs: T0 + 1000 });
    expect(added).toMatchObject({ ok: true, added: { people: 1 }, list: { added: 1, already: 0 } });
    expect(await entry(db, list, idOf("bo@example.com"))).not.toBeNull();
  });
});

describe("a keep-all paste into a list", () => {
  it("carries the list, and new, filled, LinkedIn only and already-here people all join it, with no consent and no email", async () => {
    const { db, list } = await world();
    await person(db, { email: "jo@example.com", firstName: "Jo", lastName: "Example" });
    await person(db, { email: "lee@example.com" });
    const followUp = list.stage.options[1]!.id;
    const text = ["Email,Name,LinkedIn", "jo@example.com,Jo Example,", "lee@example.com,Lee Test,", `,Kim Sample,${KIM_URL}`, "ann@example.com,Ann Demo,"].join("\n");
    const r = await keepPaste(db, text, T0, { listId: list.key, stage: followUp });
    // Jo brings nothing new, so only her id is kept; Lee's name fills an empty one.
    expect(r.batch.list).toMatchObject({ listId: list.key, stage: followUp, existing: 1, name: "Conference contacts", stageName: "Follow up" });
    const stored = KeepProposalSchema.parse((await forTenant(admin, db).agentActions.getById(r.batch.id))!.proposal);
    expect(stored.existing).toEqual([idOf("jo@example.com")]);
    expect(JSON.stringify(stored.existing)).not.toContain("@");

    const added = await add(db, r, T0 + 60_000);
    expect(added).toMatchObject({ ok: true, list: { added: 4, already: 0 } });
    for (const id of [idOf("jo@example.com"), idOf("lee@example.com"), kimLi(), idOf("ann@example.com")]) expect(await entry(db, list, id)).toMatchObject({ stage: followUp, how: "paste" });
    const kim = await forTenant(admin, db).contacts.getById(kimLi());
    expect(kim).toMatchObject({ email: null, consentStatus: "none" });
    // Joining a list sends nothing to anyone.
    expect(await forTenant(admin, db).emailJobs.count()).toBe(0);
  });

  it("makes a card only to add people already here to the list, and says Add to the list", async () => {
    const { db, list } = await world();
    await person(db, { email: "jo@example.com", firstName: "Jo", lastName: "Example" });
    const r = await keepPaste(db, "Email,Name\njo@example.com,Jo Example", T0, { listId: list.key, stage: null });
    expect(r.batch.counts).toMatchObject({ people: 0, companies: 0 });
    expect(r.batch.list?.existing).toBe(1);
    const added = await add(db, r, T0 + 1000);
    expect(added).toMatchObject({ ok: true, list: { added: 1, already: 0 } });
  });

  it("adds the rows but nobody to the list once lists are switched off", async () => {
    const { db, list } = await world();
    const r = await keepPaste(db, "Email,Name\nann@example.com,Ann Demo", T0, { listId: list.key, stage: null });
    vi.stubEnv("LISTS_ENABLED", "false");
    const added = await add(db, r, T0 + 1000);
    expect(added).toMatchObject({ ok: true, added: { people: 1 } });
    expect((added as { list?: unknown }).list).toBeUndefined();
    expect(await forTenant(admin, db).listEntries.count()).toBe(0);
  });
});

describe("a LinkedIn only person and lists", () => {
  it("shows on a list row by name and profile, never as gone", async () => {
    const { db } = await world();
    const kim = await kimByLinkedIn(db);
    const labels = await recordLabels(admin, "person", [kim], db);
    expect(labels.get(kim)).toEqual({ name: "Kim Sample", sub: "linkedin.com/in/kim-sample" });
  });

  it("is taken off a pasted list still waiting by their erase, with their entries, and the rest still adds", async () => {
    const { db, list, other } = await world();
    const kim = await kimByLinkedIn(db);
    await addListEntries(admin, { listId: other.key, recordIds: [kim], by: { type: "member", id: "usr_1" }, how: "hand", nowIso: new Date(T0 + 2000).toISOString() }, { db });
    // Kim's row brings nothing new, so the waiting card holds only her id.
    const r = await keepPaste(db, `Email,Name,LinkedIn\n,Kim Sample,${KIM_URL}\nann@example.com,Ann Demo,`, T0 + 3000, { listId: list.key, stage: null });
    expect(KeepProposalSchema.parse((await forTenant(admin, db).agentActions.getById(r.batch.id))!.proposal).existing).toEqual([kim]);

    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    await processContactEraseJob(ctx, { id: "erase_1", payload: { contactId: kim } } as never, db);
    const waiting = (await forTenant(admin, db).agentActions.getById(r.batch.id))!;
    expect(waiting.state).toBe("proposed");
    expect((waiting.proposal as { existing: string[] }).existing).toEqual([]);
    expect(await entry(db, other, kim)).toBeNull();

    const added = await add(db, r, T0 + 60_000, waiting.rev);
    expect(added).toMatchObject({ ok: true, added: { people: 1 }, list: { added: 1, already: 0 } });
    expect(await entry(db, list, kim)).toBeNull();
    // The erased person isn't made again.
    expect(await forTenant(admin, db).contacts.getById(kim)).toBeNull();
  });

  it("keeps every list when joined into their address: a new entry moves, one already there keeps its stage", async () => {
    const { db, list, other } = await world();
    const kim = await kimByLinkedIn(db);
    const email = await person(db, { email: "kim@example.com" });
    const by = { type: "member" as const, id: "usr_1" };
    const at = new Date(T0 + 2000).toISOString();
    const followUp = list.stage.options[1]!.id;
    const [otherFirst, otherSecond] = [other.stage.options[0]!.id, other.stage.options[1]!.id];
    // Kim by LinkedIn is in both lists; Kim by address is in the second already, at another stage.
    await addListEntries(admin, { listId: list.key, recordIds: [kim], stage: followUp, by, how: "hand", nowIso: at }, { db });
    await addListEntries(admin, { listId: other.key, recordIds: [kim], stage: otherSecond, by, how: "hand", nowIso: at }, { db });
    await addListEntries(admin, { listId: other.key, recordIds: [email], stage: otherFirst, by, how: "hand", nowIso: at }, { db });

    const r = await keepPaste(db, `Email,Name,LinkedIn\nkim@example.com,Kim Sample,${KIM_URL}`, T0 + 3000);
    const added = await add(db, r, T0 + 60_000);
    expect(added).toMatchObject({ ok: true, keep: { joined: 1 } });
    expect(await forTenant(admin, db).contacts.getById(kim)).toBeNull();
    expect(await entry(db, list, email)).toMatchObject({ stage: followUp, personId: email });
    expect(await entry(db, other, email)).toMatchObject({ stage: otherFirst });
    expect(await entry(db, list, kim)).toBeNull();
    expect(await entry(db, other, kim)).toBeNull();
    expect(await forTenant(admin, db).listEntries.count([["personId", "==", kim]])).toBe(0);
  });

  it("stays on a pasted list still waiting as the person they are now, once joined into their address", async () => {
    const { db, list } = await world();
    const kim = await kimByLinkedIn(db);
    const waiting = await keepPaste(db, `Name,LinkedIn\nKim Sample,${KIM_URL}`, T0 + 2000, { listId: list.key, stage: null });
    expect(KeepProposalSchema.parse((await forTenant(admin, db).agentActions.getById(waiting.batch.id))!.proposal).existing).toEqual([kim]);

    const join = await keepPaste(db, `Email,Name,LinkedIn\nkim@example.com,Kim Sample,${KIM_URL}`, T0 + 3000);
    expect(await add(db, join, T0 + 4000)).toMatchObject({ ok: true, keep: { joined: 1 } });
    const now = (await forTenant(admin, db).agentActions.getById(waiting.batch.id))!;
    expect((now.proposal as { existing: string[] }).existing).toEqual([idOf("kim@example.com")]);

    const added = await add(db, waiting, T0 + 60_000, now.rev);
    expect(added).toMatchObject({ ok: true, list: { added: 1, already: 0 } });
    expect(await entry(db, list, idOf("kim@example.com"))).not.toBeNull();
  });
});
