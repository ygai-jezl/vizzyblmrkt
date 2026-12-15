import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { forTenant } from "@/lib/tenant";
import { agentPersonFields } from "@/lib/audience/agentFields";
import { exportWholePerson } from "@/lib/audience/personExport";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { createRaiseDoc } from "@/lib/raise/docs/store";
import { preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { introRequest } from "./intro";
import { introContext } from "./introContext";
import { keepOffered, keptOf, saveDraftRequest } from "./kept";
import { eraseMessages, keepMessage, listMessages, movedMessageId } from "./messages";
import { messageSummary } from "./messageView";
import { sentRequest } from "./sent";
import { reasonsOn } from "./testing/env";

/** Messages to a person (RAISE_MESSAGE_HISTORY_ENABLED): every I sent it kept, first message and follow-ups, counted for the loops. Made-up people only. */

const NOW = new Date("2026-12-15T18:00:00.000Z");
const LATER = new Date("2026-12-16T09:00:00.000Z");
let db: FakeFirestore;
beforeEach(() => {
  __resetRateLimitState();
  db = new FakeFirestore();
  reasonsOn(["RAISE_INTRO_KEEP_ENABLED", "RAISE_MESSAGE_HISTORY_ENABLED"]);
});
afterEach(() => vi.unstubAllEnvs());

async function world() {
  const w = await boardWorld(db);
  const jo = await w.add({ email: "jo@example.test", first: "Jo", last: "Okafor", stage: "research", firm: "Meadow Seed Fund" });
  const deck = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First draft by Vizzy." }, { db });
  if (!deck.ok) throw new Error(deck.error);
  const deps = (now = NOW) => ({ db, now: () => now, loadTenant: async () => ({ tenantName: "Acme" }) as never, granted: async () => true, limited: async () => false, fund: async () => [] });
  return { w, jo, docId: deck.value.id, deps };
}

const VIZZY = { subject: "Acme and Meadow", body: "Hi Jo, clinics use Acme every day. Could I send you our deck?" };
const generate = (async () => JSON.stringify(VIZZY)) as never;

describe("I sent it keeps every message", () => {
  it("with no draft on the panel keeps only how it went, moves Stage and Last touch, and leaves no draft behind", async () => {
    const { w, jo, deps } = await world();
    const r = await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, stage: "Contacted", deckSent: null, kept: true, intro: { channel: "linkedin", body: "", edited: null, drafted: false, first: false } });
    const [m] = await listMessages(w.ctx, jo, { db });
    expect(m).toMatchObject({ personId: jo, direction: "out", channel: "linkedin", subject: "", body: "", privacyLine: null, offered: null, drafted: false, edited: null, docId: null, n: null, source: "i_sent_it", at: NOW.toISOString(), by: "u_admin" });
    expect(m!.id).toMatch(/^pm_[a-z0-9]{20}$/);
    expect((db.raw("contacts", jo) as { raiseIntro?: unknown }).raiseIntro).toBeUndefined();
  });

  it("names the deck that went, and the oldest is the first message with each later one a follow-up", async () => {
    const { w, jo, docId, deps } = await world();
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    await sentRequest(w.ctx, { personId: jo, docId, channel: "email" }, deps(LATER));
    const all = await listMessages(w.ctx, jo, { db });
    expect(all.map((m) => [m.channel, m.docId, m.n])).toEqual([
      ["email", docId, 1],
      ["linkedin", null, null],
    ]);
    expect(messageSummary(all)).toEqual({ first: { at: NOW.toISOString(), channel: "linkedin" }, followUps: 1, last: { at: LATER.toISOString(), channel: "email" } });
    const panel = (await introContext(w.ctx, jo, { db, granted: async () => true }))!;
    expect(panel.history).toBe(true);
    expect(panel.sent.map((s) => [s.channel, s.first])).toEqual([
      ["email", false],
      ["linkedin", true],
    ]);
  });
});

describe("a Vizzy intro, stamped and counted for the learning loops", () => {
  it("keeps its stamp on the draft and counts it made, then counts it edited when the words sent differ, and kept when they don't", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { w, jo, docId, deps } = await world();
    const drafted = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate });
    expect(drafted.body).toMatchObject({ kept: true, drafted: true });
    const draftId = (drafted.body as { draftId: string }).draftId;
    const draft = keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft!;
    expect(draft.made).toMatchObject({ kind: "raise_write", scope: "raise_write", v: 0, arm: "none" });
    // The panel never gets the stamp.
    expect((await introContext(w.ctx, jo, { db, granted: async () => true }))!.draft).not.toHaveProperty("made");

    // Edited: the admin changed the words before sending.
    expect((await saveDraftRequest(w.ctx, { personId: jo, draftId, rev: 1, channel: "email", subject: VIZZY.subject, body: "Hi Jo, a shorter note from me.", privacyLine: null }, deps())).status).toBe(200);
    const sent = await sentRequest(w.ctx, { personId: jo, docId, channel: "email", subject: VIZZY.subject, body: "Hi Jo, a shorter note from me.", privacyLine: null, draftId }, deps());
    expect(sent.body).toMatchObject({ kept: true, intro: { edited: true, drafted: true, body: "Hi Jo, a shorter note from me." } });
    const [m] = await listMessages(w.ctx, jo, { db });
    expect(m).toMatchObject({ offered: VIZZY, drafted: true, edited: true, docId, made: { kind: "raise_write" } });
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft).toBeNull();

    // Kept: a second intro sent as Vizzy drafted it.
    const again = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(LATER), generate });
    await sentRequest(w.ctx, { personId: jo, channel: "email", ...VIZZY, privacyLine: null, draftId: (again.body as { draftId: string }).draftId }, deps(LATER));
    expect((await listMessages(w.ctx, jo, { db }))[0]).toMatchObject({ edited: false, drafted: true });

    const week = sumWeek(db, w.ctx.tenantId, loopWeekOf(NOW)) as { c?: Record<string, Record<string, { v0: { none: Record<string, number> } }>>; t?: Record<string, { made: number }> };
    expect(week.c?.raise_write?.raise_write?.v0.none).toMatchObject({ made: 2, edited: 1, kept: 1 });
    expect(week.t?.person_message).toEqual({ made: 2 });
  });

  it("counts nothing and keeps no stamp with the history off, and a send with no Vizzy draft counts nothing", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { w, jo, docId, deps } = await world();
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "false");
    await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate });
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft).not.toHaveProperty("made");
    expect(sumWeek(db, w.ctx.tenantId, loopWeekOf(NOW))).not.toHaveProperty("c.raise_write");
  });
});

describe("intros kept on the contact before", () => {
  const OFFERED = { channel: "linkedin" as const, subject: "", body: "Hi Jo, we help clinics.", privacyLine: null, drafted: true };

  it("are read beside the store, then move into it on the next send, once, and leave the contact", async () => {
    const { w, jo, deps } = await world();
    // Kept the old way, with the history off.
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "false");
    await keepOffered(w.ctx, jo, OFFERED, { db, now: () => NOW, newId: () => "ind_old00000000000001" });
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin", subject: "", body: "Hi Jo, we help clinics like yours.", privacyLine: null, draftId: "ind_old00000000000001" }, deps());
    const legacy = keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).sent;
    expect(legacy).toHaveLength(1);
    expect(db.dump("person_messages")).toHaveLength(0);

    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "true");
    const before = await listMessages(w.ctx, jo, { db });
    expect(before.map((m) => m.id)).toEqual([movedMessageId(jo, legacy[0]!)]);
    expect(before[0]).toMatchObject({ body: "Hi Jo, we help clinics like yours.", offered: { subject: "", body: OFFERED.body }, edited: true });

    await sentRequest(w.ctx, { personId: jo, channel: "email" }, deps(LATER));
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).sent).toEqual([]);
    const after = await listMessages(w.ctx, jo, { db });
    expect(after.map((m) => m.channel)).toEqual(["email", "linkedin"]);
    expect(after[1]!.id).toBe(before[0]!.id);

    // A retry that finds them on the contact again copies none twice.
    db.seed("contacts", jo, { ...(db.raw("contacts", jo) as object), raiseIntro: { draft: null, sent: legacy } });
    await sentRequest(w.ctx, { personId: jo, channel: "email" }, deps(LATER));
    expect(db.dump("person_messages")).toHaveLength(3);
    expect(keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).sent).toEqual([]);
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
    expect(await listMessages(w.ctx, jo, { db })).toEqual([]);
  });

  it("another brand never reads, writes or erases them, and the person's erase takes them all", async () => {
    const { w, jo, deps } = await world();
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps());
    await sentRequest(w.ctx, { personId: jo, channel: "email" }, deps(LATER));
    const b = await boardWorld(db, { ctx: { ...w.ctx, tenantId: "ten_b" } });
    expect(await listMessages(b.ctx, jo, { db })).toEqual([]);
    expect(await keepMessage(b.ctx, jo, { channel: "email", subject: "", body: "", privacyLine: null, draftId: null, docId: null, n: null }, { db, nowIso: NOW.toISOString() })).toBeNull();
    expect(await eraseMessages(b.ctx, jo, { db })).toBe(0);
    expect(await listMessages(w.ctx, jo, { db })).toHaveLength(2);
    expect(await eraseMessages(w.ctx, jo, { db })).toBe(2);
    expect(await listMessages(w.ctx, jo, { db })).toEqual([]);
  });

  it("their export holds every message, oldest first, without the loop stamp", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { w, jo, docId, deps } = await world();
    const drafted = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate });
    await sentRequest(w.ctx, { personId: jo, channel: "email", ...VIZZY, privacyLine: null, draftId: (drafted.body as { draftId: string }).draftId }, deps());
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps(LATER));
    const out = await exportWholePerson(w.ctx, jo, { db });
    if (!out.found) throw new Error("not found");
    const messages = out.document.messages as Array<Record<string, unknown>>;
    expect(messages.map((m) => m.channel)).toEqual(["email", "linkedin"]);
    expect(messages[0]).toMatchObject({ body: VIZZY.body, offered: VIZZY, edited: false });
    expect(messages.every((m) => !("made" in m) && !("tenantId" in m))).toBe(true);
  });
});

describe("Vizzy's read of the person", () => {
  it("gives an admin every message: the first, how many went, and one with no words as text null; a member gets none", async () => {
    const { w, jo, docId, deps } = await world();
    const drafted = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps(), generate });
    await sentRequest(w.ctx, { personId: jo, channel: "email", ...VIZZY, privacyLine: null, draftId: (drafted.body as { draftId: string }).draftId }, deps());
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin" }, deps(LATER));
    const body = (await agentPersonFields(w.ctx, jo, db)).body as {
      intro: { sent: Array<{ channel: string; text: string | null; first: boolean; changedVizzysDraft: boolean | null }>; firstMessage: unknown; messagesSent: number };
      note: string;
    };
    expect(body.intro.firstMessage).toEqual({ day: "2026-12-15", channel: "email" });
    expect(body.intro.messagesSent).toBe(2);
    expect(body.intro.sent.map((s) => [s.channel, s.text === null, s.first, s.changedVizzysDraft])).toEqual([
      ["linkedin", true, false, null],
      ["email", false, true, false],
    ]);
    // Their name never reaches Vizzy.
    expect(JSON.stringify(body.intro)).not.toContain("Jo,");
    expect(body.note).toContain("firstMessage");
    expect((await agentPersonFields({ ...w.ctx, role: "member" }, jo, db)).body).not.toHaveProperty("intro");
  });
});
