import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { forTenant } from "@/lib/tenant";
import { createRaiseDoc } from "@/lib/raise/docs/store";
import { preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { personValues } from "@/lib/raise/pipeline/followups";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { RAISE_INTRO_KEEP } from "@/lib/types/contact";
import { introContext } from "./introContext";
import { keepOffered, keptOf, saveDraftRequest, wasEdited } from "./kept";
import { sentRequest } from "./sent";
import { reasonsOn } from "./testing/env";
import { setFieldValues } from "@/lib/audience/fields";
import { agentPersonFields, introducerName } from "@/lib/audience/agentFields";

/** Keeping intros (RAISE_INTRO_KEEP_ENABLED): the draft as typed, I sent it's words beside Vizzy's, and I sent it with no deck. */

const NOW = new Date("2026-12-14T21:30:00.000Z");
let db: FakeFirestore;
beforeEach(() => {
  __resetRateLimitState();
  db = new FakeFirestore();
  reasonsOn(["RAISE_INTRO_KEEP_ENABLED"]);
});
afterEach(() => vi.unstubAllEnvs());

const OFFERED = { channel: "linkedin" as const, subject: "", body: "Hi Jo, we help lenders close loans faster.", privacyLine: "I found your details in a list of investors.", drafted: true, warm: null };

async function world() {
  const w = await boardWorld(db);
  const jo = await w.add({ email: "jo@example.com", first: "Jo", last: "Okafor", stage: "research" });
  const contact = async () => forTenant(w.ctx, db).contacts.getById(jo);
  return { w, jo, contact };
}

const DRAFT = "ind_draft0000000000001";
const deps = () => ({ db, now: () => NOW, loadTenant: async () => null, newId: () => DRAFT });
const save = (personId: string, more: Record<string, unknown> = {}) => ({ personId, draftId: DRAFT, rev: 1, channel: "linkedin", subject: "", body: "Hi Jo, I build Acme.", privacyLine: OFFERED.privacyLine, ...more });

describe("keeping the draft", () => {
  it("keeps the words offered under a new id, then the words as typed, with the words offered still beside them", async () => {
    const { w, jo, contact } = await world();
    expect(await keepOffered(w.ctx, jo, OFFERED, deps())).toBe(DRAFT);
    expect(keptOf(await contact()).draft).toMatchObject({ id: DRAFT, rev: 0, channel: "linkedin", body: OFFERED.body, offered: { subject: "", body: OFFERED.body }, drafted: true, by: "u_admin" });
    const r = await saveDraftRequest(w.ctx, save(jo), deps());
    expect(r).toEqual({ status: 200, body: { ok: true, at: NOW.toISOString() } });
    const draft = keptOf(await contact()).draft!;
    expect(draft).toMatchObject({ id: DRAFT, rev: 1, body: "Hi Jo, I build Acme.", offered: { subject: "", body: OFFERED.body } });
  });

  it("remembers who it was written to as the words change and once Route in has", async () => {
    const { w, jo, contact } = await world();
    const long = `Sam Rivera, ${"met at a dinner, ".repeat(6)}`;
    await keepOffered(w.ctx, jo, { ...OFFERED, privacyLine: null, warm: long }, deps());
    expect((await saveDraftRequest(w.ctx, save(jo, { privacyLine: null }), deps())).status).toBe(200);
    expect(keptOf(await contact()).draft).toMatchObject({ rev: 1, warm: long.slice(0, RAISE_INTRO_KEEP.warm) });
    expect((await introContext(w.ctx, jo, { db, granted: async () => true }))!).toMatchObject({ routeIn: null, draft: { warm: long.slice(0, RAISE_INTRO_KEEP.warm) } });
    await keepOffered(w.ctx, jo, OFFERED, deps());
    expect(keptOf(await contact()).draft!.warm).toBeNull();
  });

  it("ignores a save older than the last one, so late words never cover newer ones", async () => {
    const { w, jo, contact } = await world();
    await keepOffered(w.ctx, jo, OFFERED, deps());
    expect((await saveDraftRequest(w.ctx, save(jo, { rev: 5, body: "Newer" }), deps())).status).toBe(200);
    expect(await saveDraftRequest(w.ctx, save(jo, { rev: 4, body: "Older" }), deps())).toEqual({ status: 200, body: { ok: true, at: NOW.toISOString(), older: true } });
    expect(keptOf(await contact()).draft).toMatchObject({ rev: 5, body: "Newer" });
  });

  it("refuses a save for a draft replaced, sent, never kept or on another channel, and never makes a draft", async () => {
    const { w, jo, contact } = await world();
    // Never kept.
    expect(await saveDraftRequest(w.ctx, save(jo), deps())).toEqual({ status: 409, body: { error: "draft_replaced" } });
    expect((await contact())!.raiseIntro).toBeUndefined();
    // Replaced by a new draft.
    await keepOffered(w.ctx, jo, OFFERED, { ...deps(), newId: () => "ind_newer0000000000001" });
    expect((await saveDraftRequest(w.ctx, save(jo), deps())).status).toBe(409);
    expect((await saveDraftRequest(w.ctx, save(jo, { draftId: "ind_newer0000000000001", channel: "email" }), deps())).status).toBe(409);
    // Sent: I sent it cleared it, so a late save can't bring it back.
    await sentRequest(w.ctx, { personId: jo, channel: "linkedin", subject: "", body: "Sent words", privacyLine: null, draftId: "ind_newer0000000000001" }, deps());
    expect((await saveDraftRequest(w.ctx, save(jo, { draftId: "ind_newer0000000000001", rev: 99 }), deps())).status).toBe(409);
    expect(keptOf(await contact()).draft).toBeNull();
  });

  it("refuses bad input, someone who isn't there and another brand's person, and is gone with the switch off", async () => {
    const { w, jo, contact } = await world();
    await keepOffered(w.ctx, jo, OFFERED, deps());
    expect((await saveDraftRequest(w.ctx, save(jo, { channel: "fax" }), deps())).status).toBe(400);
    expect((await saveDraftRequest(w.ctx, save(jo, { body: "x".repeat(RAISE_INTRO_KEEP.body + 1) }), deps())).status).toBe(400);
    expect((await saveDraftRequest(w.ctx, save(jo, { tenantId: "ten_b" }), deps())).status).toBe(400);
    expect((await saveDraftRequest(w.ctx, save(jo, { draftId: "draft1" }), deps())).status).toBe(400);
    expect((await saveDraftRequest(w.ctx, save(jo, { rev: 0 }), deps())).status).toBe(400);
    expect((await saveDraftRequest(w.ctx, save("ct_" + "0".repeat(40)), deps())).status).toBe(404);
    // Another brand can't write to this brand's person, even with their id and the draft's.
    const b = await boardWorld(db, { ctx: { ...w.ctx, tenantId: "ten_b" } });
    expect((await saveDraftRequest(b.ctx, save(jo, { body: "Taken" }), deps())).status).toBe(404);
    expect(keptOf(await contact()).draft).toMatchObject({ rev: 0, body: OFFERED.body });
    // A privacy line longer than kept is cut, not refused.
    expect((await saveDraftRequest(w.ctx, save(jo, { privacyLine: "p".repeat(500) }), deps())).status).toBe(200);
    expect(keptOf(await contact()).draft!.privacyLine).toHaveLength(RAISE_INTRO_KEEP.privacyLine);
    vi.stubEnv("RAISE_INTRO_KEEP_ENABLED", "false");
    expect((await saveDraftRequest(w.ctx, save(jo, { rev: 9 }), deps())).status).toBe(404);
    expect(await keepOffered(w.ctx, jo, OFFERED, deps())).toBeNull();
  });

  it("keeps nothing with the switch off", async () => {
    vi.stubEnv("RAISE_INTRO_KEEP_ENABLED", "false");
    const { w, jo, contact } = await world();
    expect(await keepOffered(w.ctx, jo, OFFERED, deps())).toBeNull();
    expect((await contact())!.raiseIntro).toBeUndefined();
  });

  it("brings the draft back to the Intro panel, and the intros sent newest first", async () => {
    const { w, jo } = await world();
    await keepOffered(w.ctx, jo, OFFERED, deps());
    const ctx1 = await introContext(w.ctx, jo, { db, granted: async () => true });
    expect(ctx1).toMatchObject({ keep: true, draft: { id: DRAFT, body: OFFERED.body }, sent: [] });
    for (const body of ["First", "Second"]) await sentRequest(w.ctx, { personId: jo, channel: "linkedin", subject: "", body, privacyLine: null }, deps());
    const ctx2 = await introContext(w.ctx, jo, { db, granted: async () => true });
    expect(ctx2!.draft).toBeNull();
    expect(ctx2!.sent.map((s) => s.body)).toEqual(["Second", "First"]);
    vi.stubEnv("RAISE_INTRO_KEEP_ENABLED", "false");
    expect(await introContext(w.ctx, jo, { db, granted: async () => true })).toMatchObject({ keep: false, draft: null, sent: [] });
  });
});

describe("I sent it with no deck", () => {
  it("moves Research to Contacted and sets Last touch, leaving Deck sent and the decks alone", async () => {
    vi.stubEnv("RAISE_INTRO_KEEP_ENABLED", "false");
    const { w, jo } = await world();
    const r = await sentRequest(w.ctx, { personId: jo }, deps());
    expect(r).toEqual({ status: 200, body: { ok: true, stage: "Contacted", lastTouch: "2026-12-14", deckSent: null } });
    const v = (await personValues(w.ctx, jo, db))!;
    expect(v[w.ids.stage]).toBe(w.stage("contacted"));
    expect(v[w.ids.lastTouch]).toBe("2026-12-14");
    expect(v[w.rf.byPreset["raise.deck_sent"]!.key] ?? null).toBeNull();
    expect((await forTenant(w.ctx, db).contacts.getById(jo))!.raiseFirstSent).toBeUndefined();
  });

  it("refuses a version with no deck", async () => {
    const { w, jo } = await world();
    expect((await sentRequest(w.ctx, { personId: jo, n: 1 }, deps())).status).toBe(400);
  });
});

describe("I sent it keeps the words sent", () => {
  it("beside the words offered, says whether they changed, clears the draft and names the deck", async () => {
    const { w, jo, contact } = await world();
    const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First draft by Vizzy.", look: "clean" }, { db });
    if (!made.ok) throw new Error(made.error);
    await keepOffered(w.ctx, jo, OFFERED, deps());
    const r = await sentRequest(w.ctx, { personId: jo, docId: made.value.id, channel: "linkedin", subject: "", body: "Hi Jo, I build Acme.", privacyLine: OFFERED.privacyLine, draftId: DRAFT }, deps());
    expect(r.status).toBe(200);
    const intro = { channel: "linkedin", subject: "", body: "Hi Jo, I build Acme.", privacyLine: OFFERED.privacyLine, offered: { subject: "", body: OFFERED.body }, drafted: true, edited: true, docId: made.value.id, n: 1, at: NOW.toISOString(), by: "u_admin" };
    expect(r.body).toMatchObject({ stage: "Contacted", kept: true, intro });
    expect(keptOf(await contact())).toEqual({ draft: null, sent: [intro] });
  });

  it("marks words sent as Vizzy drafted them unchanged, and keeps only the newest ones", async () => {
    const { w, jo, contact } = await world();
    await keepOffered(w.ctx, jo, OFFERED, deps());
    const r = await sentRequest(w.ctx, { personId: jo, channel: "linkedin", subject: "", body: `  ${OFFERED.body} `, privacyLine: OFFERED.privacyLine, draftId: DRAFT }, deps());
    expect(r.body).toMatchObject({ kept: true, intro: { edited: false, drafted: true, docId: null, n: null } });
    for (let i = 0; i < RAISE_INTRO_KEEP.sent + 2; i++) await sentRequest(w.ctx, { personId: jo, channel: "email", subject: `Note ${i}`, body: `Body ${i}`, privacyLine: null }, deps());
    const sent = keptOf(await contact()).sent;
    expect(sent).toHaveLength(RAISE_INTRO_KEEP.sent);
    expect(sent.at(-1)).toMatchObject({ subject: `Note ${RAISE_INTRO_KEEP.sent + 1}`, offered: null, drafted: false, edited: true });
  });

  it("cuts words longer than kept instead of refusing I sent it, and pairs words only with the draft they name", async () => {
    const { w, jo, contact } = await world();
    await keepOffered(w.ctx, jo, OFFERED, deps());
    const r = await sentRequest(w.ctx, { personId: jo, channel: "linkedin", subject: "", body: OFFERED.body, privacyLine: "p".repeat(500), draftId: "ind_other000000000001" }, deps());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ stage: "Contacted", kept: true, intro: { offered: null, drafted: false, edited: true } });
    expect(keptOf(await contact()).sent[0]!.privacyLine).toHaveLength(RAISE_INTRO_KEEP.privacyLine);
  });

  it("keeps nothing with the switch off, or when no words were sent", async () => {
    const { w, jo, contact } = await world();
    expect((await sentRequest(w.ctx, { personId: jo }, deps())).body).not.toHaveProperty("kept");
    vi.stubEnv("RAISE_INTRO_KEEP_ENABLED", "false");
    const r = await sentRequest(w.ctx, { personId: jo, channel: "linkedin", subject: "", body: "Hi Jo", privacyLine: null }, deps());
    expect(r.status).toBe(200);
    expect(r.body).not.toHaveProperty("kept");
    expect((await contact())!.raiseIntro).toBeUndefined();
  });
});

describe("wasEdited", () => {
  it("compares the words without the spaces around them, and counts none offered as changed", () => {
    expect(wasEdited({ subject: "Hi", body: "Body" }, { subject: " Hi ", body: "Body\n" })).toBe(false);
    expect(wasEdited({ subject: "Hi", body: "Body" }, { subject: "Hi", body: "Body!" })).toBe(true);
    expect(wasEdited(null, { subject: "", body: "Body" })).toBe(true);
  });
});

describe("Vizzy's read of a warm intro", () => {
  it("takes out the introducer Route in names as well as the investor", async () => {
    const { w, jo } = await world();
    const route = w.rf.byPreset["raise.route_in"]!.key;
    expect((await setFieldValues(w.ctx, { object: "person", recordId: jo, changes: { [route]: "Alex Mbeki" }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db })).ok).toBe(true);
    const id = await keepOffered(w.ctx, jo, { channel: "email", subject: "Jo Okafor at Meadow", body: "Hi Alex, could you introduce me to Jo?", privacyLine: null, drafted: true, warm: "Alex Mbeki" }, deps());
    expect(id).toMatch(/^ind_/);
    const body = (await agentPersonFields(w.ctx, jo, db)).body as { intro: { draft: { subject: string; text: string } } };
    expect(body.intro.draft).toMatchObject({ subject: "[name] [name] at Meadow", text: "Hi [name], could you introduce me to [name]?" });
    expect(JSON.stringify(body.intro)).not.toMatch(/Alex|Mbeki|Okafor/);
  });

  it("takes out whoever the draft asks after Route in is emptied or names someone else", async () => {
    const { w, jo } = await world();
    const route = w.rf.byPreset["raise.route_in"]!.key;
    const routeIn = async (who: string | null) =>
      expect((await setFieldValues(w.ctx, { object: "person", recordId: jo, changes: { [route]: who }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db })).ok).toBe(true);
    await routeIn("Alex Mbeki");
    await keepOffered(w.ctx, jo, { channel: "email", subject: "An intro", body: "Hi Alex, Priya Nair said you know Jo.", privacyLine: null, drafted: true, warm: "Alex Mbeki" }, deps());
    const text = async () => ((await agentPersonFields(w.ctx, jo, db)).body as { intro: { draft: { text: string } } }).intro.draft.text;
    await routeIn(null);
    expect(await text()).toBe("Hi [name], Priya Nair said you know [name].");
    await routeIn("Priya Nair");
    expect(await text()).toBe("Hi [name], [name] [name] said you know [name].");
  });

  it("takes out only the introducer's name, so the rest of the intro reads as written", async () => {
    const { w, jo } = await world();
    const route = w.rf.byPreset["raise.route_in"]!.key;
    expect((await setFieldValues(w.ctx, { object: "person", recordId: jo, changes: { [route]: "Intro via Sam Lee, our angel investor" }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db })).ok).toBe(true);
    await keepOffered(w.ctx, jo, { channel: "email", subject: "An intro to Meadow", body: "Hi Sam, would you be happy to introduce me to investors at Meadow?", privacyLine: null, drafted: true, warm: "Intro via Sam Lee, our angel investor" }, deps());
    const body = (await agentPersonFields(w.ctx, jo, db)).body as { intro: { draft: { subject: string; text: string } } };
    expect(body.intro.draft).toMatchObject({ subject: "An intro to Meadow", text: "Hi [name], would you be happy to introduce me to investors at Meadow?" });
  });

  it("is for an admin's chat only, as the Intro panel is", async () => {
    const { w, jo } = await world();
    await keepOffered(w.ctx, jo, OFFERED, deps());
    expect((await agentPersonFields(w.ctx, jo, db)).body).toHaveProperty("intro");
    expect((await agentPersonFields({ ...w.ctx, role: "member" }, jo, db)).body).not.toHaveProperty("intro");
  });
});

describe("introducerName", () => {
  it("keeps the words of a Route in note that aren't how or the firm", () => {
    expect(introducerName("Intro via Sam Lee")).toBe("Sam Lee");
    expect(introducerName("Sam Lee, our angel investor")).toBe("Sam Lee");
    expect(introducerName("Meadow Ventures partner Sam", "Meadow Ventures")).toBe("Sam");
    expect(introducerName("ask our angel")).toBe("ask");
    expect(introducerName("Zoë O’Neill")).toBe("Zoë O’Neill");
    expect(introducerName("Board member Sam Lee, warm intro")).toBe("Sam Lee");
  });

  it("counts every other word as a name, whatever its capitals or script", () => {
    expect(introducerName("via sam lee")).toBe("sam lee");
    expect(introducerName("sam lee at YC")).toBe("sam lee YC");
    expect(introducerName("intro via sam from LinkedIn")).toBe("sam LinkedIn");
    expect(introducerName("عبر سامي خليل")).toBe("عبر سامي خليل");
    expect(introducerName("Intro via राहुल शर्मा")).toBe("राहुल शर्मा");
  });
});
