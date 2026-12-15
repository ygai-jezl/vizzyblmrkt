import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { addListEntries, expireAgentActions, forTenant, type TenantContext } from "@/lib/tenant";
import { deterministicContactId, deterministicListEntryId } from "@/lib/crm/identifiers";
import { processContactEraseJob } from "@/lib/crm/eraseWorker";
import { authorListDraft } from "@/lib/canvas/kinds/listDraft";
import { authorListEntries } from "@/lib/canvas/kinds/listEntries";
import type { EmailJob } from "@/lib/types/emailJob";
import { changeList, createList, readableList } from "./definitions";
import { cardErrorStatus, decideCardRequest, decideMoveRequest, getListRequest, readCardRequest } from "./adminApi";
import { LIST_MESSAGES, listErrorText } from "./words";
import { closeListDraft, draftList, readListDraft } from "./drafts";
import { loadPersonTimeline } from "@/lib/audience/personTimelineView";
import { addFromCard, decideMove, dismissCard, listReviewItems, proposeListEntries, readAddCard } from "./proposals";

vi.mock("@/lib/mailchimp", () => ({ removeSignupFromAudience: vi.fn(async () => ({ ok: true })) }));

/**
 * Vizzy's list drafts and proposals (LISTS_VIZZY_ENABLED): nothing is written to a list until an
 * admin acts; a draft and a card last 7 days and clear what they held when they close; an add
 * card finds its people again when it is added; a move goes through the entries' one writer.
 */

const admin: TenantContext = { tenantId: "ten_A", region: "eu", source: "agent", role: "admin", userId: "u_admin" };
const member: TenantContext = { ...admin, role: "member", userId: "u_member" };
const T0 = Date.parse("2026-12-01T09:00:00.000Z");
const DAY = 86_400_000;
const ON = { AUDIENCE_PERSON_LINKS_ENABLED: "true", AUDIENCE_ONE_VIEW_ENABLED: "true", ONTOLOGY_PERSON_IDS_ENABLED: "true", AUDIENCE_FIELDS_ENABLED: "true", LISTS_ENABLED: "true", LISTS_VIZZY_ENABLED: "true" };
const made = { unstamped: "loops_off" } as never;

beforeEach(() => {
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
  // The clock sits just after T0, so cards and suggestions made at T0 are still open when Review
  // reads them at the real time. Without it the tests broke a week after T0, when they expired.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(T0 + 10 * 60_000));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

let k = 0;
const id = () => `lst_${String((k += 1)).padStart(12, "0")}`;
const person = (db: FakeFirestore, n: number) => {
  const pid = deterministicContactId("ten_A", `p${n}@example.com`);
  db.seed("contacts", pid, { tenantId: "ten_A", contactKey: `p${n}@example.com`, email: `p${n}@example.com`, memberOf: ["all", "launch:camp1"], campaigns: [], sortKey: `2026-11-0${n % 9}|${pid}` });
  return pid;
};

async function world() {
  const db = new FakeFirestore();
  db.seed("campaigns", "camp1", { tenantId: "ten_A", waitlistName: "Agency audits" });
  const r = await createList({ ...admin, source: "idtoken" }, { template: "beta_testers", currency: "GBP", nowIso: new Date(T0).toISOString(), newId: id }, db);
  if (!r.ok) throw new Error(r.error);
  return { db, list: r.list };
}

describe("draft_list", () => {
  it("fills in New list for an admin, holding no one, kept 7 days, cleared when saved", async () => {
    const { db } = await world();
    const r = await draftList(admin, { name: "Design partners", holds: "people", stages: [{ name: "Asked", role: "in_play" }, { name: "Onboarded", role: "won" }], fields: [{ name: "Calls held", type: "number" }] }, { db, nowMs: T0 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.action.expiresAt).toBe(new Date(T0 + 7 * DAY).toISOString());
    // Nothing is made until an admin saves the form.
    expect((await readableList(admin, "lst_000000000002", db))).toBeNull();
    const view = await readListDraft(admin, r.action.id, { db, nowMs: T0 });
    expect(view).toMatchObject({ name: "Design partners", object: "person", listId: null });
    expect(view?.stages?.map((s) => [s.label, s.role])).toEqual([["Asked", "active"], ["Onboarded", "won"]]);
    expect(await closeListDraft({ ...admin, source: "idtoken" }, r.action.id, "lst_000000000009", { db, nowMs: T0 })).toBe(true);
    const closed = await forTenant(admin, db).agentActions.getById(r.action.id);
    expect(closed).toMatchObject({ state: "acted", proposal: null, result: { listId: "lst_000000000009" } });
  });

  it("is refused while LISTS_VIZZY_ENABLED is off, to a member, and when it tries to send or add consent", async () => {
    const { db } = await world();
    const args = (ctx: TenantContext, input: Record<string, unknown>) => ({ ctx, input: { kind: "list_draft", action: "save_draft", ...input }, brief: "", made });
    expect(await authorListDraft(args(member, { name: "X" }), { db })).toMatchObject({ ok: false, status: 403 });
    expect(await authorListDraft(args(admin, { name: "X", consent: true }), { db })).toMatchObject({ ok: false, status: 400 });
    vi.stubEnv("LISTS_VIZZY_ENABLED", "false");
    expect(await authorListDraft(args(admin, { name: "X" }), { db })).toMatchObject({ ok: false, status: 503, error: "lists_vizzy_unavailable" });
  });

  it("expires after 7 days with its details cleared", async () => {
    const { db } = await world();
    const r = await draftList(admin, { name: "Design partners" }, { db, nowMs: T0 });
    if (!r.ok) throw new Error(r.error);
    await expireAgentActions(admin, { now: new Date(T0 + 8 * DAY).toISOString(), db });
    expect(await forTenant(admin, db).agentActions.getById(r.action.id)).toMatchObject({ state: "declined", proposal: null });
    expect(await readListDraft(admin, r.action.id, { db, nowMs: T0 + 8 * DAY })).toBeNull();
  });
});

describe("the list's own page offers Vizzy's waiting adds", () => {
  it("lists this list's open cards for an admin, by count and stage, and leaves out others, the expired and the decided", async () => {
    const { db, list } = await world();
    person(db, 1);
    person(db, 2);
    const other = await createList({ ...admin, source: "idtoken" }, { template: "beta_testers", label: "Second list", currency: "GBP", nowIso: new Date(T0).toISOString(), newId: id }, db);
    if (!other.ok) throw new Error(other.error);
    const open = await proposeListEntries(admin, { list: "Beta testers", stage: "Accepted", source: { kind: "idea", name: "Agency audits" } }, { db, nowMs: T0 });
    const elsewhere = await proposeListEntries(admin, { list: "Second list", source: { kind: "idea", name: "Agency audits" } }, { db, nowMs: T0 });
    const expired = await proposeListEntries(admin, { list: "Beta testers", source: { kind: "idea", name: "Agency audits" } }, { db, nowMs: T0 - 8 * DAY });
    const dismissed = await proposeListEntries(admin, { list: "Beta testers", source: { kind: "idea", name: "Agency audits" } }, { db, nowMs: T0 });
    if (!open.ok || open.kind !== "add" || !elsewhere.ok || !expired.ok || !dismissed.ok || dismissed.kind !== "add") throw new Error("setup");
    const ctx = { ...admin, source: "idtoken" as const };
    expect(await dismissCard(ctx, dismissed.action.id, dismissed.action.rev, { db, nowMs: T0 })).toEqual({ ok: true, dismissed: true });
    const now = () => new Date(T0 + 60_000);

    const r = await getListRequest(ctx, list.key, { db, now });
    expect(r.status).toBe(200);
    expect((r.body as { waiting?: unknown }).waiting).toEqual([{ id: open.action.id, count: 2, stage: "Accepted" }]);
    // Counts and the stage only: nobody's name or address.
    expect(JSON.stringify(r.body)).not.toContain("@example.com");

    // A member reads the list as before, with nothing waiting.
    const asMember = await getListRequest({ ...member, source: "idtoken" }, list.key, { db, now });
    expect(asMember.status).toBe(200);
    expect(asMember.body).not.toHaveProperty("waiting");
    // So does an admin while LISTS_VIZZY_ENABLED is off.
    vi.stubEnv("LISTS_VIZZY_ENABLED", "false");
    expect((await getListRequest(ctx, list.key, { db, now })).body).not.toHaveProperty("waiting");
  });

  it("says plainly what a card on the list waits for", async () => {
    const { db } = await world();
    person(db, 1);
    const told = await authorListEntries({ ctx: admin, input: { kind: "list_entries", action: "save_draft", list: "Beta testers", source: { kind: "idea", name: "Agency audits" } }, brief: "", made }, { db, nowMs: T0 });
    expect(told).toMatchObject({ ok: true, card: { note: "An admin adds them on the list.", cta: "Open on the list" } });
    expect(told.ok && told.summary).toContain("The card opens the list with them ready to add");
    expect(told.ok && told.summary).not.toContain("Review");
  });
});

describe("propose_list_entries", () => {
  it("counts an idea's sign-ups now, writes nothing, and adds who is there when an admin adds the card", async () => {
    const { db, list } = await world();
    person(db, 1);
    person(db, 2);
    const r = await proposeListEntries(admin, { list: "Beta testers", stage: "Accepted", source: { kind: "idea", name: "Agency audits" } }, { db, nowMs: T0 });
    expect(r).toMatchObject({ ok: true, kind: "add", count: 2 });
    if (!r.ok || r.kind !== "add") return;
    expect(await forTenant(admin, db).listEntries.count()).toBe(0);
    // Review's title names the list and the stage, never a person.
    const items = await listReviewItems(admin, db);
    expect(items.map((i) => [i.kind, i.title])).toEqual([["list_add", "Add 2 people to Beta testers at Accepted"]]);
    expect(JSON.stringify(items)).not.toContain("@example.com");
    // Someone joins the idea before the admin adds: found again now.
    person(db, 3);
    const card = await readAddCard(admin, r.action.id, { db, nowMs: T0 });
    const added = await addFromCard({ ...admin, source: "idtoken" }, r.action.id, card!.action.rev, { db, nowMs: T0 + 60_000 });
    expect(added).toEqual({ ok: true, added: 3, already: 0 });
    const accepted = list.stage.options.find((s) => s.label === "Accepted")!.id;
    expect(await forTenant(admin, db).listEntries.count([["stage", "==", accepted]])).toBe(3);
    expect(await forTenant(admin, db).agentActions.getById(r.action.id)).toMatchObject({ state: "acted" });
    // Done once: a second press finds nothing waiting.
    expect(await addFromCard({ ...admin, source: "idtoken" }, r.action.id, card!.action.rev, { db })).toEqual({ ok: false, error: "card_gone" });
  });

  it("answers a card whose stage went 409 with its own words, not 404", async () => {
    const { db, list } = await world();
    person(db, 1);
    const r = await proposeListEntries(admin, { list: "Beta testers", stage: "Accepted", source: { kind: "idea", name: "Agency audits" } }, { db, nowMs: T0 });
    if (!r.ok || r.kind !== "add") throw new Error("setup");
    const stages = list.stage.options.map((s) => (s.label === "Accepted" ? { ...s, archivedAt: new Date(T0).toISOString() } : s));
    expect((await changeList({ ...admin, source: "idtoken" }, list.key, { version: list.version, stages }, db)).ok).toBe(true);
    const ctx = { ...admin, source: "idtoken" as const };
    const answer = await decideCardRequest(ctx, r.action.id, { action: "add", rev: r.action.rev }, { db, now: () => new Date(T0 + 60_000) });
    expect(answer).toEqual({ status: 409, body: { error: "stage_gone" } });
    expect(listErrorText("stage_gone")).not.toBe(LIST_MESSAGES.failed);
    expect(cardErrorStatus("views_busy")).toBe(429);
    expect(cardErrorStatus("wrong_object")).toBe(409);
    expect(cardErrorStatus("card_gone")).toBe(404);
  });

  it("refuses an add with nothing new, a list or source it can't find, and a move without the person in view", async () => {
    const { db } = await world();
    expect(await proposeListEntries(admin, { list: "Nope", source: { kind: "idea", name: "Agency audits" } }, { db })).toEqual({ ok: false, error: "list_not_found" });
    expect(await proposeListEntries(admin, { list: "Beta testers", source: { kind: "view", name: "Nope" } }, { db })).toEqual({ ok: false, error: "view_not_found" });
    expect(await proposeListEntries(admin, { list: "Beta testers", source: { kind: "idea", name: "Agency audits" } }, { db })).toEqual({ ok: false, error: "nothing_to_add" });
    expect(await proposeListEntries(admin, { list: "Beta testers", moveTo: "Active" }, { db })).toEqual({ ok: false, error: "needs_person" });
  });

  it("suggests a move of the person in view, which an admin confirms and undoes through the one writer", async () => {
    const { db, list } = await world();
    const priya = person(db, 1);
    await addListEntries({ ...admin, source: "idtoken" }, { listId: list.key, recordIds: [priya], by: { type: "member", id: "u_admin" }, how: "hand" }, { db });
    const r = await authorListEntries({ ctx: admin, input: { kind: "list_entry", action: "save_draft", list: "Beta testers", moveTo: "Gave feedback", personId: priya }, brief: "", made }, { db, nowMs: T0 });
    expect(r).toMatchObject({ ok: true, status: "suggested" });
    const action = (await forTenant(admin, db).agentActions.find({ where: [["action", "==", "list_entry.suggest"]] }))[0]!;
    expect(action).toMatchObject({ personId: priya, target: { type: "person", id: priya } });
    const entryId = deterministicListEntryId("ten_A", list.key, priya);
    expect(await forTenant(admin, db).listEntries.getById(entryId)).toMatchObject({ stage: list.stage.options[0]!.id });
    const ctx = { ...admin, source: "idtoken" as const };
    expect(await decideMove(ctx, action.id, "confirm", action.rev, { db, nowMs: T0 })).toEqual({ ok: true });
    const feedback = list.stage.options.find((s) => s.label === "Gave feedback")!.id;
    expect(await forTenant(admin, db).listEntries.getById(entryId)).toMatchObject({ stage: feedback });
    const acted = (await forTenant(admin, db).agentActions.getById(action.id))!;
    expect(await decideMove(ctx, action.id, "undo", acted.rev, { db, nowMs: T0 })).toEqual({ ok: true });
    expect(await forTenant(admin, db).listEntries.getById(entryId)).toMatchObject({ stage: list.stage.options[0]!.id });
    expect(await forTenant(admin, db).agentActions.getById(action.id)).toMatchObject({ state: "undone" });
  });

  it("names the person a card is about for the admin who opens it, read now, never stored or sent to Vizzy", async () => {
    const { db, list } = await world();
    const priya = person(db, 1);
    db.seed("contacts", priya, { ...db.raw("contacts", priya)!, firstName: "Priya", lastName: "Shah" });
    const told = await authorListEntries({ ctx: admin, input: { kind: "list_entries", action: "save_draft", list: "Beta testers", source: { kind: "person" }, personId: priya }, brief: "", made }, { db, nowMs: T0 });
    expect(told.ok).toBe(true);
    // What Vizzy gets back holds no name and no address.
    expect(JSON.stringify(told)).not.toContain("Priya");
    expect(JSON.stringify(told)).not.toContain("@example.com");
    const action = (await forTenant(admin, db).agentActions.find({ where: [["action", "==", "list_entries.add"]] }))[0]!;
    expect(JSON.stringify(action.proposal)).not.toContain("Priya");
    const ctx = { ...admin, source: "idtoken" as const };
    const opened = await readCardRequest(ctx, action.id, { db, now: () => new Date(T0) });
    expect(opened).toMatchObject({ status: 200, body: { card: { from: "Priya Shah (p1@example.com), the person Vizzy was asked about" } } });
    const items = await listReviewItems(admin, db);
    expect(items.find((i) => i.kind === "list_add")).toMatchObject({ detail: "Priya Shah (p1@example.com), the person Vizzy was asked about", action: "Open on the list", href: expect.stringContaining(`/admin/crm/lists/${list.key}`) });
  });

  it("names the person in Review's move suggestion for the admin", async () => {
    const { db, list } = await world();
    const priya = person(db, 1);
    db.seed("contacts", priya, { ...db.raw("contacts", priya)!, firstName: "Priya" });
    await addListEntries({ ...admin, source: "idtoken" }, { listId: list.key, recordIds: [priya], by: { type: "member", id: "u_admin" }, how: "hand" }, { db });
    await authorListEntries({ ctx: admin, input: { kind: "list_entry", action: "save_draft", list: "Beta testers", moveTo: "Gave feedback", personId: priya }, brief: "", made }, { db, nowMs: T0 });
    const items = await listReviewItems(admin, db);
    expect(items.find((i) => i.title.startsWith("Move to"))?.detail).toBe("For Priya (p1@example.com). Vizzy suggested it on their page. Nothing moves until an admin confirms.");
  });

  it("gives Review's move suggestion a Dismiss, through the same decision as their page's, and nothing moves", async () => {
    const { db, list } = await world();
    const priya = person(db, 1);
    await addListEntries({ ...admin, source: "idtoken" }, { listId: list.key, recordIds: [priya], by: { type: "member", id: "u_admin" }, how: "hand" }, { db });
    await authorListEntries({ ctx: admin, input: { kind: "list_entry", action: "save_draft", list: "Beta testers", moveTo: "Gave feedback", personId: priya }, brief: "", made }, { db, nowMs: T0 });
    person(db, 2);
    await proposeListEntries(admin, { list: "Beta testers", stage: "Accepted", source: { kind: "idea", name: "Agency audits" } }, { db, nowMs: T0 });
    const action = (await forTenant(admin, db).agentActions.find({ where: [["action", "==", "list_entry.suggest"]] }))[0]!;
    const items = await listReviewItems(admin, db);
    const move = items.find((i) => i.title.startsWith("Move to"));
    expect(move?.listMove).toEqual({ id: action.id, rev: action.rev });
    // An add card is added or dismissed on its list, so it has no Dismiss here.
    expect(items.find((i) => i.title.startsWith("Add "))?.listMove).toBeUndefined();
    const ctx = { ...admin, source: "idtoken" as const };
    expect(await decideMoveRequest(ctx, move!.listMove!.id, { decision: "dismiss", rev: move!.listMove!.rev }, { db, now: () => new Date(T0 + 60_000) })).toEqual({ status: 200, body: { ok: true } });
    expect((await listReviewItems(admin, db)).some((i) => i.title.startsWith("Move to"))).toBe(false);
    expect(await forTenant(admin, db).agentActions.getById(action.id)).toMatchObject({ state: "declined", declined: { reason: "dismissed" } });
    expect(await forTenant(admin, db).listEntries.getById(deterministicListEntryId("ten_A", list.key, priya))).toMatchObject({ stage: list.stage.options[0]!.id });
  });

  it("puts one entry on the person's timeline for a dismissed move: what Vizzy suggested and who dismissed it", async () => {
    const { db, list } = await world();
    const priya = person(db, 1);
    db.seed("tenant_users", "ten_A_u_admin", { tenantId: "ten_A", userId: "u_admin", role: "admin" });
    await addListEntries({ ...admin, source: "idtoken" }, { listId: list.key, recordIds: [priya], by: { type: "member", id: "u_admin" }, how: "hand", nowIso: new Date(T0).toISOString() }, { db });
    await authorListEntries({ ctx: admin, input: { kind: "list_entry", action: "save_draft", list: "Beta testers", moveTo: "Gave feedback", personId: priya }, brief: "", made }, { db, nowMs: T0 + 60_000 });
    const action = (await forTenant(admin, db).agentActions.find({ where: [["action", "==", "list_entry.suggest"]] }))[0]!;
    expect(await decideMove({ ...admin, source: "idtoken" }, action.id, "dismiss", action.rev, { db, nowMs: T0 + 120_000 })).toEqual({ ok: true });
    const lookup = async (uids: string[]) => uids.map((uid) => ({ uid, displayName: "Maya Patel" }));
    const page = await loadPersonTimeline(admin, priya, { db, lookup, nowMs: T0 + 180_000 });
    const agent = (page?.entries ?? []).filter((e) => e.kind === "agent").map((e) => [e.text, e.detail]);
    expect(agent).toEqual([["Vizzy suggested a change", "Dismissed by Maya Patel"]]);
    // Nothing moved: their join is the only list entry.
    expect((page?.entries ?? []).filter((e) => e.kind === "field").map((e) => e.text)).toEqual(["Added to Beta testers at Invited"]);
  });

  it("goes with the person's erase when it is about them", async () => {
    const { db } = await world();
    const priya = person(db, 1);
    const r = await proposeListEntries(admin, { list: "Beta testers", source: { kind: "person" }, personId: priya }, { db, nowMs: T0 });
    expect(r.ok).toBe(true);
    await processContactEraseJob({ tenantId: "ten_A", region: "eu", source: "system" }, { id: "e1", payload: { contactId: priya } } as unknown as EmailJob, db);
    expect(await forTenant(admin, db).agentActions.count([["personId", "==", priya]])).toBe(0);
  });
});
