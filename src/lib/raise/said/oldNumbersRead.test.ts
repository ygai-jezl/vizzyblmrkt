import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { forTenant } from "@/lib/tenant";
import { agentPersonFields } from "@/lib/audience/agentFields";
import { exportWholePerson } from "@/lib/audience/personExport";
import { copyRaiseDoc, createRaiseDoc, deleteRaiseDoc, readRaiseDoc, saveRaiseVersion } from "@/lib/raise/docs/store";
import { block, preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { agentRaisePipeline } from "@/lib/raise/pipeline/agentApi";
import { boardRequest } from "@/lib/raise/pipeline/board";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { introRequest } from "./intro";
import { introContext } from "./introContext";
import { keptOf, saveDraftRequest } from "./kept";
import { sentRequest } from "./sent";
import { reasonsOn } from "./testing/env";

/** Intros written before the numbers changed (RAISE_STALE_INTROS_ENABLED), from the draft to every place that says so. */

const NOW = new Date("2026-12-14T21:30:00.000Z");
const ON = ["RAISE_INTRO_KEEP_ENABLED", "RAISE_STALE_INTROS_ENABLED"];
let db: FakeFirestore;
beforeEach(() => {
  __resetRateLimitState();
  db = new FakeFirestore();
  reasonsOn(ON);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const WAITLIST = { id: "mb_waitlist", name: "People on the waitlist", value: 1100, display: "1,100", periodWords: "last 12 weeks" };
const slides = (display: string | null) => preSeedSlides().map((s) => (s.section === "traction" && display ? { ...s, blocks: [block({ ...WAITLIST, display })] } : s));

async function world() {
  const w = await boardWorld(db);
  const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "pre_seed", title: "Acme seed deck", outline: "investor_pre_seed", slides: slides("1,100"), sources: [], by: "u_admin", note: "First draft." }, { db });
  if (!made.ok) throw new Error(made.error);
  const docId = made.value.id;
  let base = made.value.version;
  const jo = await w.add({ email: "jo@example.com", first: "Jo", last: "Okafor", firm: "Meadow Seed Fund", stage: "research" });
  const deps = { db, now: () => NOW, loadTenant: async () => ({ tenantName: "Acme" }) as never, granted: async () => true, limited: async () => false };
  const draft = async (personId = jo, body = "Hi Jo, 1,100 people are waiting for Acme.") => {
    const r = await introRequest(w.ctx, { personId, docId, channel: "email", privacy: false }, { ...deps, generate: (async () => JSON.stringify({ subject: "Acme", body })) as never });
    expect(r.status).toBe(200);
    return r.body as { draftId: string; drafted: boolean };
  };
  const deck = async (display: string | null) => {
    const r = await saveRaiseVersion(w.ctx, docId, { baseVersion: base, slides: slides(display), by: "u_admin" }, { db });
    if (!r.ok) throw new Error(r.error);
    base = r.value.doc.version;
  };
  const kept = async (id = jo) => keptOf(await forTenant(w.ctx, db).contacts.getById(id)).draft!;
  const board = async (role: "admin" | "member" = "admin") => (await boardRequest({ ...w.ctx, role }, { db, now: () => NOW, loadTenant: deps.loadTenant })).body as { oldNumbers?: { people: string[]; gone: string[]; unchecked: boolean } };
  const panel = async () => (await introContext(w.ctx, jo, { db, granted: async () => true }))!;
  const vizzy = async (role: "admin" | "member" = "admin") => (await agentPersonFields({ ...w.ctx, role }, jo, db)).body as { note: string; intro?: { draft: Record<string, unknown> } };
  return { w, jo, docId, draft, deck, kept, board, panel, vizzy };
}

describe("a new draft", () => {
  it("keeps the deck, its version and the numbers it was given, through every save", async () => {
    const { w, jo, docId, draft, kept } = await world();
    const { draftId } = await draft();
    const from = { docId, n: 1, numbers: [{ id: "mb_waitlist", name: "People on the waitlist", display: "1,100" }] };
    expect((await kept()).numbersFrom).toEqual(from);
    await saveDraftRequest(w.ctx, { personId: jo, draftId, rev: 1, channel: "email", subject: "Acme", body: "Hi Jo, 1,100 people wait.", privacyLine: null }, { db, now: () => NOW });
    expect(await kept()).toMatchObject({ body: "Hi Jo, 1,100 people wait.", numbersFrom: from });
  });

  it("keeps none with the switch off, or without a deck", async () => {
    const { w, jo, draft, kept } = await world();
    vi.stubEnv("RAISE_STALE_INTROS_ENABLED", "false");
    await draft();
    expect(await kept()).not.toHaveProperty("numbersFrom");
    vi.stubEnv("RAISE_STALE_INTROS_ENABLED", "true");
    await introRequest(w.ctx, { personId: jo, channel: "email", privacy: false }, { db, now: () => NOW, loadTenant: async () => null, granted: async () => true, limited: async () => false, generate: async () => null as never });
    expect(await kept()).not.toHaveProperty("numbersFrom");
  });
});

describe("the Intro panel", () => {
  it("gets the deck's numbers as they are now, and nothing with the switch off", async () => {
    const { draft, deck, panel } = await world();
    await draft();
    expect((await panel()).deckNow).toEqual({ from: [{ id: "mb_waitlist", name: "People on the waitlist", display: "1,100" }], beside: null });
    await deck("1,240");
    expect((await panel()).deckNow).toMatchObject({ from: [{ display: "1,240" }], beside: null });
    vi.stubEnv("RAISE_STALE_INTROS_ENABLED", "false");
    const off = await panel();
    expect(off.deckNow).toBeNull();
    expect(off.draft).not.toHaveProperty("numbersFrom");
  });

  it("is told the deck can't be read once it is deleted", async () => {
    const { w, docId, draft, panel } = await world();
    await draft();
    await deleteRaiseDoc(w.ctx, docId, { db });
    expect(await readRaiseDoc(w.ctx, docId, { db })).toBeNull();
    expect(await panel()).toMatchObject({ deckNow: { from: null, beside: null }, draft: { numbersFrom: { docId } } });
  });

  it("gets the numbers on their fund's own copy too, once there is one", async () => {
    const { w, docId, draft, panel } = await world();
    await draft();
    const copy = await copyRaiseDoc(w.ctx, docId, { fund: "Meadow Seed Fund", look: "clean", by: "u_admin" }, { db });
    if (!copy.ok) throw new Error(copy.error);
    await saveRaiseVersion(w.ctx, copy.value.id, { baseVersion: copy.value.version, slides: slides("1,240"), by: "u_admin" }, { db });
    expect((await panel()).deckNow).toMatchObject({ from: [{ display: "1,100" }], beside: { id: copy.value.id, numbers: [{ display: "1,240" }] } });
  });
});

describe("the board", () => {
  it("names an admin's people whose drafts say an old number, and only them", async () => {
    const { w, jo, draft, deck, board } = await world();
    const ana = await w.add({ email: "ana@example.com", first: "Ana", stage: "contacted" });
    await w.add({ email: "kim@example.com", first: "Kim", stage: "contacted" });
    const passed = await w.add({ email: "lee@example.com", first: "Lee", stage: "passed" });
    await draft();
    await draft(ana, "Hi Ana, could I send you our deck?");
    await draft(passed);
    expect((await board()).oldNumbers).toEqual({ people: [], gone: [], unchecked: false });
    await deck("1,240");
    expect((await board()).oldNumbers).toEqual({ people: [jo], gone: [], unchecked: false });
  });

  it("names whose deck was deleted apart, and only when the draft says one of its numbers", async () => {
    const { w, jo, docId, draft, board } = await world();
    const ana = await w.add({ email: "ana@example.com", first: "Ana", stage: "contacted" });
    await draft();
    await draft(ana, "Hi Ana, could I send you our deck?");
    await deleteRaiseDoc(w.ctx, docId, { db });
    expect((await board()).oldNumbers).toEqual({ people: [], gone: [jo], unchecked: false });
  });

  it("goes by their fund's own copy, as their page and Vizzy do", async () => {
    const { w, jo, docId, draft, deck, board, vizzy } = await world();
    await draft();
    const copy = await copyRaiseDoc(w.ctx, docId, { fund: "Meadow Seed Fund", look: "clean", by: "u_admin" }, { db });
    if (!copy.ok) throw new Error(copy.error);
    // The main deck moves on, and their copy still shows what the draft says.
    await deck("1,240");
    expect((await board()).oldNumbers).toEqual({ people: [], gone: [], unchecked: false });
    expect((await vizzy()).intro!.draft).not.toHaveProperty("oldNumbers");
    // Their copy moves on.
    await saveRaiseVersion(w.ctx, copy.value.id, { baseVersion: copy.value.version, slides: slides("1,300"), by: "u_admin" }, { db });
    expect((await board()).oldNumbers!.people).toEqual([jo]);
    expect((await vizzy()).intro!.draft).toMatchObject({ oldNumbers: [{ draftSays: "1,100", deckSays: "1,300" }] });
    // The deck it was written from goes: the copy still answers for it.
    await deleteRaiseDoc(w.ctx, docId, { db });
    expect((await board()).oldNumbers).toEqual({ people: [jo], gone: [], unchecked: false });
  });

  it("says it wasn't checked in all three places when that copy can't be read", async () => {
    const { w, jo, docId, draft, board, panel, vizzy } = await world();
    await draft();
    const copy = await copyRaiseDoc(w.ctx, docId, { fund: "Meadow Seed Fund", look: "clean", by: "u_admin" }, { db });
    if (!copy.ok) throw new Error(copy.error);
    await saveRaiseVersion(w.ctx, copy.value.id, { baseVersion: copy.value.version, slides: slides("1,240"), by: "u_admin" }, { db });
    db.seed("raise_docs", copy.value.id, { ...(db.raw("raise_docs", copy.value.id) as object), current: "broken" });
    expect((await board()).oldNumbers).toEqual({ people: [], gone: [], unchecked: true });
    expect((await vizzy()).intro!.draft).toMatchObject({ numbersUnchecked: true });
    expect((await panel()).deckNow!.beside).toEqual({ id: copy.value.id, numbers: null });
    expect(jo).toMatch(/^ct_/);
  });

  it("finds that copy by the company they're linked to, unless their Firm names another", async () => {
    const { w, jo, docId, draft, board } = await world();
    await forTenant(w.ctx, db).companies.create("co_larch", { name: "Larch River Partners", domain: "larchriver.example" } as never);
    const link = (firm: string) => forTenant(w.ctx, db).contacts.claim(jo, (c) => ({ companyId: "co_larch", fields: { ...c.fields, [w.ids.firm]: firm } }) as never);
    await draft();
    const copy = await copyRaiseDoc(w.ctx, docId, { fund: "Larch River Partners", look: "clean", by: "u_admin" }, { db });
    if (!copy.ok) throw new Error(copy.error);
    await saveRaiseVersion(w.ctx, copy.value.id, { baseVersion: copy.value.version, slides: slides("1,240"), by: "u_admin" }, { db });
    await link("Larch River");
    expect((await board()).oldNumbers!.people).toEqual([jo]);
    await link("Meadow Seed Fund");
    expect((await board()).oldNumbers!.people).toEqual([]);
  });

  it("stops naming someone once the words change", async () => {
    const { w, jo, draft, deck, board } = await world();
    const { draftId } = await draft();
    await deck("1,240");
    await saveDraftRequest(w.ctx, { personId: jo, draftId, rev: 1, channel: "email", subject: "Acme", body: "Hi Jo, 1,240 people are waiting.", privacyLine: null }, { db, now: () => NOW });
    expect((await board()).oldNumbers!.people).toEqual([]);
  });

  it("stops naming someone once they were sent it", async () => {
    const { w, jo, docId, draft, deck, board } = await world();
    const { draftId } = await draft();
    await deck("1,240");
    const r = await sentRequest(w.ctx, { personId: jo, docId, channel: "email", subject: "Acme", body: "Hi Jo, 1,100 people are waiting.", privacyLine: null, draftId }, { db, now: () => NOW, loadTenant: async () => null, granted: async () => true } as never);
    expect(r.status).toBe(200);
    expect((await board()).oldNumbers!.people).toEqual([]);
  });

  it("never reads or names a draft for a member, or with the switch off", async () => {
    const { draft, deck, board } = await world();
    await draft();
    await deck("1,240");
    expect(await board("member")).not.toHaveProperty("oldNumbers");
    vi.stubEnv("RAISE_STALE_INTROS_ENABLED", "false");
    expect(await board()).not.toHaveProperty("oldNumbers");
  });

  it("sends who, never a word or a figure of the draft", async () => {
    const { draft, deck, board } = await world();
    await draft();
    await deck("1,240");
    expect(JSON.stringify(await board())).not.toMatch(/1,100|1,240|waiting|raiseIntro/);
  });

  it("says so when the decks can't be read, and still shows the board", async () => {
    const { draft, deck, board } = await world();
    await draft();
    await deck("1,240");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = await import("@/lib/raise/docs/store");
    const spy = vi.spyOn(store, "listDecksForSearch").mockRejectedValue(new Error("unavailable"));
    const b = await board();
    spy.mockRestore();
    expect(b).toMatchObject({ setUp: true, oldNumbers: { people: [], unchecked: true } });
  });
});

describe("Vizzy", () => {
  it("reads which figures are old in an admin's chat, and what the deck says now", async () => {
    const { draft, deck, vizzy } = await world();
    await draft();
    expect((await vizzy()).intro!.draft).not.toHaveProperty("oldNumbers");
    expect((await vizzy()).note).not.toContain("oldNumbers");
    await deck("1,240");
    const r = await vizzy();
    expect(r.intro!.draft).toMatchObject({ oldNumbers: [{ number: "People on the waitlist", draftSays: "1,100", deckSays: "1,240" }] });
    expect(r.note).toContain("oldNumbers");
    expect((await vizzy("member")).intro).toBeUndefined();
    vi.stubEnv("RAISE_STALE_INTROS_ENABLED", "false");
    expect((await vizzy()).intro!.draft).not.toHaveProperty("oldNumbers");
  });

  it("is told when the numbers couldn't be checked", async () => {
    const { w, docId, draft, vizzy } = await world();
    await draft();
    await deleteRaiseDoc(w.ctx, docId, { db });
    const r = await vizzy();
    expect(r.intro!.draft).toMatchObject({ numbersUnchecked: true });
    expect(r.note).toContain("numbersUnchecked");
  });

  it("counts them on the board for an admin only", async () => {
    const { w, draft, deck } = await world();
    await draft();
    await deck("1,240");
    const count = async (role: "admin" | "member") => (await agentRaisePipeline({ ...w.ctx, role }, { db, now: () => NOW, loadTenant: async () => null })).body as { drafts?: unknown; meanings: Record<string, unknown>; note: string };
    const admin = await count("admin");
    expect(admin).toMatchObject({ drafts: { oldNumberDrafts: 1 }, meanings: { oldNumberDrafts: { name: "Drafts with old numbers" } } });
    expect(admin.note).toContain("drafts counts");
    expect(await count("member")).not.toHaveProperty("drafts");
    vi.stubEnv("RAISE_STALE_INTROS_ENABLED", "false");
    expect(await count("admin")).not.toHaveProperty("drafts");
  });
});

describe("a person's export", () => {
  it("has their draft without the deck's numbers behind it", async () => {
    const { w, jo, draft } = await world();
    await draft();
    const out = JSON.stringify(await exportWholePerson(w.ctx, jo, { db, nowMs: NOW.getTime() } as never));
    expect(out).toContain("1,100 people are waiting");
    expect(out).not.toContain("numbersFrom");
  });
});
