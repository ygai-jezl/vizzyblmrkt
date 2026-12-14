import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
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

/** Keeping intros (RAISE_INTRO_KEEP_ENABLED): the draft as typed, I sent it's words beside Vizzy's, and I sent it with no deck. */

const NOW = new Date("2026-12-14T21:30:00.000Z");
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  reasonsOn(["RAISE_INTRO_KEEP_ENABLED"]);
});
afterEach(() => vi.unstubAllEnvs());

const deps = () => ({ db, now: () => NOW, loadTenant: async () => null });
const OFFERED = { channel: "linkedin" as const, subject: "", body: "Hi Jo, we help lenders close loans faster.", privacyLine: "I found your details in a list of investors.", drafted: true };

async function world() {
  const w = await boardWorld(db);
  const jo = await w.add({ email: "jo@example.com", first: "Jo", last: "Okafor", stage: "research" });
  const contact = async () => forTenant(w.ctx, db).contacts.getById(jo);
  return { w, jo, contact };
}

describe("keeping the draft", () => {
  it("keeps the words offered, then the words as typed, with the words offered still beside them", async () => {
    const { w, jo, contact } = await world();
    expect(await keepOffered(w.ctx, jo, OFFERED, deps())).toBe(true);
    expect(keptOf(await contact()).draft).toMatchObject({ channel: "linkedin", body: OFFERED.body, offered: { subject: "", body: OFFERED.body }, drafted: true, by: "u_admin" });
    const r = await saveDraftRequest(w.ctx, { personId: jo, channel: "linkedin", subject: "", body: "Hi Jo, I build Acme.", privacyLine: OFFERED.privacyLine }, deps());
    expect(r).toEqual({ status: 200, body: { ok: true, at: NOW.toISOString() } });
    const draft = keptOf(await contact()).draft!;
    expect(draft.body).toBe("Hi Jo, I build Acme.");
    expect(draft.offered).toEqual({ subject: "", body: OFFERED.body });
  });

  it("starts with nothing offered when the words are saved on another channel, or with no draft before", async () => {
    const { w, jo, contact } = await world();
    await keepOffered(w.ctx, jo, OFFERED, deps());
    await saveDraftRequest(w.ctx, { personId: jo, channel: "email", subject: "Acme", body: "Hello", privacyLine: null }, deps());
    expect(keptOf(await contact()).draft).toMatchObject({ channel: "email", offered: null, drafted: false });
  });

  it("refuses bad input, someone who isn't there and another brand's person, and is gone with the switch off", async () => {
    const { w, jo, contact } = await world();
    expect((await saveDraftRequest(w.ctx, { personId: jo, channel: "fax", subject: "", body: "x", privacyLine: null }, deps())).status).toBe(400);
    expect((await saveDraftRequest(w.ctx, { personId: jo, channel: "email", subject: "", body: "x".repeat(RAISE_INTRO_KEEP.body + 1), privacyLine: null }, deps())).status).toBe(400);
    expect((await saveDraftRequest(w.ctx, { personId: jo, channel: "email", subject: "", body: "x", privacyLine: null, tenantId: "ten_b" }, deps())).status).toBe(400);
    expect((await saveDraftRequest(w.ctx, { personId: "ct_" + "0".repeat(40), channel: "email", subject: "", body: "x", privacyLine: null }, deps())).status).toBe(404);
    // Another brand can't write to this brand's person, even with their id.
    const b = await boardWorld(db, { ctx: { ...w.ctx, tenantId: "ten_b" } });
    expect((await saveDraftRequest(b.ctx, { personId: jo, channel: "email", subject: "", body: "Taken", privacyLine: null }, deps())).status).toBe(404);
    expect(keptOf(await contact()).draft).toBeNull();
    vi.stubEnv("RAISE_INTRO_KEEP_ENABLED", "false");
    expect((await saveDraftRequest(w.ctx, { personId: jo, channel: "email", subject: "", body: "x", privacyLine: null }, deps())).status).toBe(404);
    expect(await keepOffered(w.ctx, jo, OFFERED, deps())).toBe(false);
    expect((await contact())!.raiseIntro).toBeUndefined();
  });

  it("brings the draft back to the Intro panel, and the intros sent newest first", async () => {
    const { w, jo } = await world();
    await keepOffered(w.ctx, jo, OFFERED, deps());
    const ctx1 = await introContext(w.ctx, jo, { db, granted: async () => true });
    expect(ctx1).toMatchObject({ keep: true, draft: { body: OFFERED.body }, sent: [] });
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
    const r = await sentRequest(w.ctx, { personId: jo, docId: made.value.id, channel: "linkedin", subject: "", body: "Hi Jo, I build Acme.", privacyLine: OFFERED.privacyLine }, deps());
    expect(r.status).toBe(200);
    const intro = { channel: "linkedin", subject: "", body: "Hi Jo, I build Acme.", privacyLine: OFFERED.privacyLine, offered: { subject: "", body: OFFERED.body }, drafted: true, edited: true, docId: made.value.id, n: 1, at: NOW.toISOString(), by: "u_admin" };
    expect(r.body).toMatchObject({ stage: "Contacted", kept: true, intro });
    expect(keptOf(await contact())).toEqual({ draft: null, sent: [intro] });
  });

  it("marks words sent as Vizzy drafted them unchanged, and keeps only the newest ones", async () => {
    const { w, jo, contact } = await world();
    await keepOffered(w.ctx, jo, OFFERED, deps());
    const r = await sentRequest(w.ctx, { personId: jo, channel: "linkedin", subject: "", body: `  ${OFFERED.body} `, privacyLine: OFFERED.privacyLine }, deps());
    expect(r.body).toMatchObject({ kept: true, intro: { edited: false, drafted: true, docId: null, n: null } });
    for (let i = 0; i < RAISE_INTRO_KEEP.sent + 2; i++) await sentRequest(w.ctx, { personId: jo, channel: "email", subject: `Note ${i}`, body: `Body ${i}`, privacyLine: null }, deps());
    const sent = keptOf(await contact()).sent;
    expect(sent).toHaveLength(RAISE_INTRO_KEEP.sent);
    expect(sent.at(-1)).toMatchObject({ subject: `Note ${RAISE_INTRO_KEEP.sent + 1}`, offered: null, drafted: false, edited: true });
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
