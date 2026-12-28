import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { forTenant } from "@/lib/tenant";
import { agentPersonFields } from "@/lib/audience/agentFields";
import { exportWholePerson } from "@/lib/audience/personExport";
import { deterministicContactId } from "@/lib/crm/identifiers";
import { processContactEraseJob } from "@/lib/crm/eraseWorker";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { createRaiseDoc } from "@/lib/raise/docs/store";
import { preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { boardWorld, type BoardPerson } from "@/lib/raise/pipeline/testing/world";
import type { EmailJob } from "@/lib/types/emailJob";
import { introRequest } from "./intro";
import { introContext } from "./introContext";
import { keepOffered, keptOf, saveDraftRequest } from "./kept";
import { eraseMessages, keepMessage, keptIntroId, readMessages } from "./messages";
import { messageSummary } from "./messageView";
import { sentRequest } from "./sent";
import { reasonsOn } from "./testing/env";

// The external audience is out of scope here (the erase job reads the tenant registry for it).
vi.mock("@/lib/mailchimp", () => ({ removeSignupFromAudience: vi.fn(async () => ({ ok: true })) }));

/**
 * Messages to a person (RAISE_MESSAGE_HISTORY_ENABLED): every I sent it kept, the first message
 * only when their record shows nothing before, counted once for the loops. Made-up people only.
 * NOW is weeks from the real date, so a count that took the real clock lands in the wrong week.
 */

const NOW = new Date("2026-11-03T18:00:00.000Z");
const LATER = new Date("2026-11-04T09:00:00.000Z");
let db: FakeFirestore;
beforeEach(() => {
  __resetRateLimitState();
  db = new FakeFirestore();
  reasonsOn(["RAISE_INTRO_KEEP_ENABLED", "RAISE_MESSAGE_HISTORY_ENABLED"]);
});
afterEach(() => vi.unstubAllEnvs());

async function world(person: Partial<BoardPerson> = {}) {
  const w = await boardWorld(db);
  const jo = await w.add({ email: "jo@example.test", first: "Jo", last: "Okafor", stage: "research", firm: "Meadow Seed Fund", ...person });
  const deck = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First draft by Vizzy." }, { db });
  if (!deck.ok) throw new Error(deck.error);
  const deps = (now = NOW) => ({ db, now: () => now, loadTenant: async () => ({ tenantName: "Acme" }) as never, granted: async () => true, limited: async () => false, fund: async () => [] });
  return { w, jo, docId: deck.value.id, deps };
}

const VIZZY = { subject: "Acme and Meadow", body: "Hi Jo, clinics use Acme every day. Could I send you our deck?" };
const generate = (async () => JSON.stringify(VIZZY)) as never;
const draftIdOf = (r: { body: unknown }) => (r.body as { draftId: string }).draftId;
type Week = { c?: Record<string, Record<string, { v0: { none: Record<string, number> } }>>; t?: Record<string, unknown> };
const raiseWriteCounts = () => (sumWeek(db, "ten_a", loopWeekOf(NOW)) as Week).c?.["intro.email"]?.raise_intro?.v0.none;

describe("I sent it keeps every message", () => {
  it("with no draft on the panel keeps only how it went, moves Stage and Last touch, and leaves no draft behind", async () => {
    const { w, jo, deps } = await world();
    const r = await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, stage: "Contacted", deckSent: null, kept: true, complete: true, intro: { channel: "linkedin", body: "", edited: null, drafted: false } });
    const { messages, complete, since } = await readMessages(w.ctx, jo, { db });
    expect([complete, since]).toEqual([true, NOW.toISOString()]);
    expect(messages[0]).toMatchObject({ personId: jo, direction: "out", channel: "linkedin", subject: "", body: "", privacyLine: null, offered: null, drafted: false, edited: null, docId: null, n: null, source: "i_sent_it", at: NOW.toISOString(), by: "u_admin" });
    expect(messages[0]!.id).toMatch(/^pm_[a-z0-9]{20}$/);
    expect((db.raw("contacts", jo) as { raiseIntro?: unknown; raiseMessages?: unknown }).raiseIntro).toBeUndefined();
    expect((db.raw("contacts", jo) as { raiseMessages?: unknown }).raiseMessages).toEqual({ since: NOW.toISOString(), complete: true });
  });

  it("names the deck that went, and with nothing before, the oldest is the first message and each later one a follow-up", async () => {
    const { w, jo, docId, deps } = await world();
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    const second = await sentRequest(w.ctx, { personId: jo, docId, channel: "email" }, deps(LATER));
    // The second send finds Last touch set by the first, and their history still whole.
    expect(second.body).toMatchObject({ kept: true, complete: true });
    const { messages, complete } = await readMessages(w.ctx, jo, { db });
    expect(messages.map((m) => [m.channel, m.docId, m.n])).toEqual([
      ["email", docId, 1],
      ["linkedin", null, null],
    ]);
    expect(messageSummary(messages, complete)).toEqual({ complete: true, first: { at: NOW.toISOString(), channel: "linkedin" }, followUps: 1, last: { at: LATER.toISOString(), channel: "email" } });
    const panel = (await introContext(w.ctx, jo, { db, granted: async () => true }))!;
    expect([panel.history, panel.complete]).toEqual([true, true]);
    expect(panel.sent.map((s) => [s.channel, s.first])).toEqual([
      ["email", false],
      ["linkedin", true],
    ]);
  });

  it.each([
    ["a Last touch", { lastTouch: "2026-10-01" }],
    ["a stage past the first", { stage: "contacted" }],
    ["a deck sent", { deckSent: "Acme seed deck" }],
  ])("calls none the first when their record shows %s before", async (_what, person) => {
    const { w, jo, deps } = await world(person);
    const r = await sentRequest(w.ctx, { personId: jo, channel: "email" }, deps());
    expect(r.body).toMatchObject({ kept: true, complete: false });
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps(LATER));
    const { messages, complete, since } = await readMessages(w.ctx, jo, { db });
    expect([messages.length, complete, since]).toEqual([2, false, NOW.toISOString()]);
    expect(messageSummary(messages, complete)).toEqual({ complete: false, since: NOW.toISOString(), count: 2, last: { at: LATER.toISOString(), channel: "linkedin" } });
    const panel = (await introContext(w.ctx, jo, { db, granted: async () => true }))!;
    expect(panel.complete).toBe(false);
    expect(panel.sent.some((s) => s.first)).toBe(false);
  });

  it("writes nothing for someone with no record, and throws on nothing", async () => {
    const { w } = await world();
    const nobody = deterministicContactId("ten_a", "nobody@example.test");
    expect(await keepMessage(w.ctx, nobody, { channel: "email", subject: "", body: "Hi", privacyLine: null, draftId: null, docId: null, n: null, routeIn: false, touchedBefore: false }, { db, nowIso: NOW.toISOString() })).toBeNull();
    expect(db.dump("person_messages")).toHaveLength(0);
    expect(db.raw("contacts", nobody)).toBeUndefined();
  });
});

describe("a Vizzy intro, stamped and counted for the learning loops", () => {
  it("keeps its stamp on the draft and counts it made, then counts it edited when the words sent differ, and kept when they don't", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { w, jo, docId, deps } = await world();
    const drafted = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate });
    expect(drafted.body).toMatchObject({ kept: true, drafted: true });
    const draftId = draftIdOf(drafted);
    const draft = keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft!;
    expect(draft.made).toMatchObject({ kind: "raise_intro", scope: "intro.email", v: 0, arm: "none" });
    // The panel never gets the stamp.
    expect((await introContext(w.ctx, jo, { db, granted: async () => true }))!.draft).not.toHaveProperty("made");

    // Edited: the admin changed the words before sending.
    expect((await saveDraftRequest(w.ctx, { personId: jo, draftId, rev: 1, channel: "email", subject: VIZZY.subject, body: "Hi Jo, a shorter note from me.", privacyLine: null }, deps())).status).toBe(200);
    const sent = await sentRequest(w.ctx, { personId: jo, docId, channel: "email", subject: VIZZY.subject, body: "Hi Jo, a shorter note from me.", privacyLine: null, draftId }, deps());
    expect(sent.body).toMatchObject({ kept: true, intro: { edited: true, drafted: true, body: "Hi Jo, a shorter note from me." } });
    const [m] = (await readMessages(w.ctx, jo, { db })).messages;
    expect(m).toMatchObject({ offered: VIZZY, drafted: true, edited: true, docId, made: { kind: "raise_intro" } });
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft).toBeNull();

    // Kept: a second intro sent as Vizzy drafted it.
    const again = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(LATER), generate });
    await sentRequest(w.ctx, { personId: jo, channel: "email", ...VIZZY, privacyLine: null, draftId: draftIdOf(again) }, deps(LATER));
    expect((await readMessages(w.ctx, jo, { db })).messages[0]).toMatchObject({ edited: false, drafted: true });

    expect(raiseWriteCounts()).toMatchObject({ made: 2, edited: 1, kept: 1 });
    // Counted under the purpose only, never as a second kind of thing made.
    expect((sumWeek(db, "ten_a", loopWeekOf(NOW)) as Week).t).toBeUndefined();
  });

  it("pairs a draft with one send only: the same draft sent twice counts once, and the second is kept as not drafted", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { w, jo, docId, deps } = await world();
    const draftId = draftIdOf(await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate }));
    const send = { personId: jo, channel: "email" as const, ...VIZZY, privacyLine: null, draftId };
    await sentRequest(w.ctx, send, deps());
    await sentRequest(w.ctx, send, deps(LATER));
    const { messages } = await readMessages(w.ctx, jo, { db });
    expect(messages.map((m) => [m.drafted, m.offered === null, "made" in m])).toEqual([
      [false, true, false],
      [true, false, true],
    ]);
    expect(raiseWriteCounts()).toEqual({ made: 1, kept: 1 });
  });

  it("an I sent it with no words that names the draft clears it, counts nothing, and one that names none leaves it", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { w, jo, docId, deps } = await world();
    const draftId = draftIdOf(await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate }));
    await sentRequest(w.ctx, { personId: jo, channel: "email" }, deps());
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft?.id).toBe(draftId);
    await sentRequest(w.ctx, { personId: jo, channel: "email", draftId }, deps(LATER));
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft).toBeNull();
    const { messages } = await readMessages(w.ctx, jo, { db });
    expect(messages.map((m) => [m.body, m.drafted, m.edited])).toEqual([
      ["", false, null],
      ["", false, null],
    ]);
    expect(raiseWriteCounts()).toEqual({ made: 1 });
  });

  it("counts nothing and keeps no stamp with the history off, and a send with no Vizzy draft counts nothing", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { w, jo, docId, deps } = await world();
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "false");
    const draftId = draftIdOf(await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate }));
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft).not.toHaveProperty("made");
    await sentRequest(w.ctx, { personId: jo, channel: "email", ...VIZZY, privacyLine: null, draftId }, deps(LATER));
    expect(sumWeek(db, "ten_a", loopWeekOf(NOW))).not.toHaveProperty(["c", "intro.email"]);
    expect(db.dump("person_messages")).toHaveLength(1);
  });
});

describe("intros kept on the contact before", () => {
  const OFFERED = { channel: "linkedin" as const, subject: "", body: "Hi Jo, we help clinics.", privacyLine: null, drafted: true, warm: null };

  it("are read beside the store under one id, stay on the contact, mean the history is not whole, and show again with the switch off", async () => {
    const { w, jo, deps } = await world();
    // Kept the old way, with the history off.
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "false");
    await keepOffered(w.ctx, jo, OFFERED, { db, now: () => NOW, newId: () => "ind_old00000000000001" });
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin", subject: "", body: "Hi Jo, we help clinics like yours.", privacyLine: null, draftId: "ind_old00000000000001" }, deps());
    const legacy = keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).sent;
    expect(legacy).toHaveLength(1);
    expect(db.dump("person_messages")).toHaveLength(0);

    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "true");
    const before = await readMessages(w.ctx, jo, { db });
    expect(before.messages.map((m) => m.id)).toEqual([keptIntroId(jo, legacy[0]!)]);
    expect(before.messages[0]).toMatchObject({ body: "Hi Jo, we help clinics like yours.", offered: { subject: "", body: OFFERED.body }, edited: true });
    expect(before.complete).toBe(false);

    const r = await sentRequest(w.ctx, { personId: jo, channel: "email" }, deps(LATER));
    expect(r.body).toMatchObject({ kept: true, complete: false });
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).sent).toEqual(legacy);
    const after = await readMessages(w.ctx, jo, { db });
    expect(after.messages.map((m) => m.channel)).toEqual(["email", "linkedin"]);
    expect(after.messages[1]!.id).toBe(before.messages[0]!.id);
    expect(after.complete).toBe(false);
    expect(db.dump("person_messages")).toHaveLength(1);

    // Switch off again: the panel shows the intro kept on the contact, as before.
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "false");
    const panel = (await introContext(w.ctx, jo, { db, granted: async () => true }))!;
    expect(panel.history).toBe(false);
    expect(panel.sent.map((s) => s.body)).toEqual(["Hi Jo, we help clinics like yours."]);
  });
});

describe("switches, brands and erase", () => {
  it("keeps nothing in the store with the history off, as before, and nothing with keeping intros off", async () => {
    const { w, jo, deps } = await world();
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "false");
    const r = await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    expect(r.body).not.toHaveProperty("kept");
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "true");
    vi.stubEnv("RAISE_INTRO_KEEP_ENABLED", "false");
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    expect(db.dump("person_messages")).toHaveLength(0);
    expect(await readMessages(w.ctx, jo, { db })).toEqual({ messages: [], complete: false, since: null });
  });

  it("another brand never reads, writes or erases them, and erasing the person takes them all", async () => {
    const { w, jo, deps } = await world();
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    await sentRequest(w.ctx, { personId: jo, channel: "email" }, deps(LATER));
    const b = await boardWorld(db, { ctx: { ...w.ctx, tenantId: "ten_b" } });
    expect((await readMessages(b.ctx, jo, { db })).messages).toEqual([]);
    expect(await keepMessage(b.ctx, jo, { channel: "email", subject: "", body: "", privacyLine: null, draftId: null, docId: null, n: null, routeIn: false, touchedBefore: false }, { db, nowIso: NOW.toISOString() })).toBeNull();
    expect(await eraseMessages(b.ctx, jo, { db })).toBe(0);
    expect((await readMessages(w.ctx, jo, { db })).messages).toHaveLength(2);
    expect(await eraseMessages(w.ctx, jo, { db })).toBe(2);
    expect((await readMessages(w.ctx, jo, { db })).messages).toEqual([]);
  });

  it("the person's erase job takes their messages, with the history off", async () => {
    const { w, jo, deps } = await world();
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "false");
    db.seed("contacts", jo, { ...(db.raw("contacts", jo) as object), campaigns: [] });
    const system = { tenantId: "ten_a", region: "us", source: "system" } as const;
    expect(await processContactEraseJob(system, { id: "erase_1", payload: { contactId: jo } } as unknown as EmailJob, db)).toBe("done");
    expect(db.dump("person_messages")).toHaveLength(0);
  });

  it("their export holds every message, oldest first, with no loop stamp on a message or their draft", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { w, jo, docId, deps } = await world();
    const drafted = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate });
    await sentRequest(w.ctx, { personId: jo, channel: "email", ...VIZZY, privacyLine: null, draftId: draftIdOf(drafted) }, deps());
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps(LATER));
    await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(LATER), generate });
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft?.made).toBeDefined();
    const out = await exportWholePerson(w.ctx, jo, { db });
    if (!out.found) throw new Error("not found");
    const messages = out.document.messages as Array<Record<string, unknown>>;
    expect(messages.map((m) => m.channel)).toEqual(["email", "linkedin"]);
    expect(messages[0]).toMatchObject({ body: VIZZY.body, offered: VIZZY, edited: false });
    expect(messages.every((m) => !("made" in m) && !("tenantId" in m))).toBe(true);
    expect(JSON.stringify(out.document)).not.toContain('"made"');
  });
});

describe("two records of one investor joined", () => {
  it("stays whole only when the record joined in shows no contact before, by the same rule as I sent it", async () => {
    const { joinIntoContact } = await import("@/lib/tenant");
    const { w, jo, deps } = await world();
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    const quiet = await w.add({ email: "jo.quiet@example.test", stage: "research" });
    expect(await joinIntoContact(w.ctx, { from: quiet, to: jo }, { db })).toMatchObject({ outcome: "joined" });
    expect((await readMessages(w.ctx, jo, { db })).complete).toBe(true);
    const touched = await w.add({ email: "jo.other@example.test", lastTouch: "2026-10-01" });
    expect(await joinIntoContact(w.ctx, { from: touched, to: jo }, { db })).toMatchObject({ outcome: "joined" });
    const after = await readMessages(w.ctx, jo, { db });
    expect([after.complete, after.messages.length]).toEqual([false, 1]);
  });

  it("is never whole when a message is older than where the history says it starts", async () => {
    const { w, jo, deps } = await world();
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    db.seed("contacts", jo, { ...(db.raw("contacts", jo) as object), raiseMessages: { since: LATER.toISOString(), complete: true } });
    expect((await readMessages(w.ctx, jo, { db })).complete).toBe(false);
  });
});

describe("Vizzy's read of the person", () => {
  type Intro = { sent: Array<{ channel: string; text: string | null; first: boolean; changedVizzysDraft: boolean | null }>; firstMessage: unknown; keptSince: string | null; messagesKept: number };

  it("gives an admin every message: the first, how many went, and one with no words as text null; a member gets none", async () => {
    const { w, jo, docId, deps } = await world();
    const drafted = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate });
    await sentRequest(w.ctx, { personId: jo, channel: "email", ...VIZZY, privacyLine: null, draftId: draftIdOf(drafted) }, deps());
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps(LATER));
    const body = (await agentPersonFields(w.ctx, jo, db)).body as { intro: Intro; note: string };
    expect(body.intro.firstMessage).toEqual({ day: "2026-11-03", channel: "email" });
    expect([body.intro.keptSince, body.intro.messagesKept]).toEqual(["2026-11-03", 2]);
    expect(body.intro.sent.map((s) => [s.channel, s.text === null, s.first, s.changedVizzysDraft])).toEqual([
      ["linkedin", true, false, null],
      ["email", false, true, false],
    ]);
    // Their name never reaches Vizzy.
    expect(JSON.stringify(body.intro)).not.toContain("Jo,");
    expect(body.note).toContain("firstMessage");
    expect((await agentPersonFields({ ...w.ctx, role: "member" }, jo, db)).body).not.toHaveProperty("intro");
  });

  it("names no first message when their record shows contact before the first kept", async () => {
    const { w, jo, deps } = await world({ lastTouch: "2026-10-01" });
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    const body = (await agentPersonFields(w.ctx, jo, db)).body as { intro: Intro };
    expect(body.intro.firstMessage).toBeNull();
    expect([body.intro.keptSince, body.intro.messagesKept]).toEqual(["2026-11-03", 1]);
    expect(body.intro.sent.map((s) => s.first)).toEqual([false]);
  });
});
