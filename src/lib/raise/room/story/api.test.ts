import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyRaiseDoc, createRaiseDoc, deleteRaiseDoc, readRaiseDoc, saveRaiseVersion } from "@/lib/raise/docs/store";
import type { RaiseDoc, Slide } from "@/lib/raise/docs/types";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { roomAdminChange, roomRead } from "../api";
import { isRoomStoryEnabled } from "../flags";
import { roomDocId } from "../store";
import { roomStoryChange, roomStoryRead, type RoomStoryRead, type StoryDeps, type StoryDraft } from "./api";
import { LAUNCH_WEEKS, MRR, TYPED, investorSlides, lenderSlides } from "./testing/deck";
import { STORY_LIMITS } from "./types";

/**
 * Room › Your story's API (RAISE_ROOM_STORY_ENABLED): filled from a deck without saving, saved with the
 * deck's own figures read again, previewed, and turned on by an admin. Made-up brands and decks.
 */

const NOW = new Date("2026-12-20T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const ACME_MEMBER: TenantContext = { ...ACME, userId: "usr_member", role: "member" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const WHAT = "Acme fills empty slots at small clinics";

let db: FakeFirestore;
const deps = (over: Partial<StoryDeps> = {}): StoryDeps => ({
  db,
  now: () => NOW,
  granted: async () => true,
  loadTenant: async (id) => ({ id, tenantName: id === "ten_acme" ? "Acme" : "Other" }) as unknown as Tenant,
  logo: async () => null,
  rateLimited: async () => false,
  ...over,
});
/** What a page just loaded shows: the story as kept now. */
const seenNow = (id: string) => {
  const s = stored(id)?.story as { at: string; on: boolean } | undefined;
  return s ? { at: s.at, on: s.on } : null;
};
/** One change as the card sends it. A save and Turn on name the story the page showed, the one kept now unless a case says. */
const change = (body: unknown, ctx: TenantContext = ACME, over: Partial<StoryDeps> = {}) => {
  const b = body as Record<string, unknown> | null;
  return roomStoryChange(ctx, b && ["save", "on"].includes(String(b.op)) && !("seen" in b) ? { ...b, seen: seenNow(ctx.tenantId) } : body, deps(over));
};
const read = async (ctx: TenantContext = ACME) => (await roomStoryRead(ctx, deps())).body as RoomStoryRead;
const deckOf = async (audience: "investor" | "lender" = "investor", slides: Slide[] = investorSlides(), over: { title?: string; language?: string } = {}, ctx: TenantContext = ACME) => {
  const r = await createRaiseDoc(
    ctx,
    { audience, stage: audience === "lender" ? "loan" : "seed", title: over.title ?? "Acme seed", slides, note: "First draft", by: "vizzy", sources: [], outline: audience === "lender" ? "lender_loan" : "investor_seed", ...(over.language ? { language: over.language } : {}) },
    { db, now: () => NOW },
  );
  if (!r.ok) throw new Error(`no deck: ${r.error}`);
  return r.value;
};
const newVersion = async (doc: RaiseDoc, slides: Slide[], n: number) => {
  const r = await saveRaiseVersion(ACME, doc.id, { baseVersion: n, title: doc.title, slides, note: "Edited", by: "usr_admin" }, { db, now: () => NOW });
  if (!r.ok) throw new Error(`no version: ${r.error}`);
};
const stored = (id = "ten_acme") => db.raw("raise_docs", roomDocId(id)) as Record<string, unknown> | undefined;
const save = (doc: { id: string; n: number } | null, over: Record<string, unknown> = {}) => ({ op: "save", kit: "investor", parts: { what: WHAT }, numbers: [], deck: doc, ...over });

beforeEach(() => {
  db = new FakeFirestore();
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED", "RAISE_ROOM_STORY_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the switch", () => {
  it("is on only with data room links, and only for exactly true", () => {
    expect(isRoomStoryEnabled()).toBe(true);
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "false");
    expect(isRoomStoryEnabled()).toBe(false);
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "true");
    vi.stubEnv("RAISE_ROOM_STORY_ENABLED", "yes");
    expect(isRoomStoryEnabled()).toBe(false);
  });
});

describe("filling it from a deck", () => {
  it("gives the deck's own words and numbers, three ticked, and saves nothing", async () => {
    const deck = await deckOf();
    db.seed("brand_maps", "bm_ten_acme", { tenantId: "ten_acme", rev: 1, identity: { name: "Acme", category: "Clinic software", statement: "Acme runs bookings for small clinics." }, subjects: [], names: [], suggestions: [] });
    const r = await change({ op: "fill", kit: "investor", docId: deck.id });
    expect(r.status).toBe(200);
    const draft = (r.body as { draft: StoryDraft }).draft;
    expect(draft).toMatchObject({ parts: { what: WHAT, ask: "We're raising £400,000 to reach 500 clinics" }, missing: [], deck: { id: deck.id, n: 1, title: "Acme seed" }, language: null, ticked: [LAUNCH_WEEKS.id, MRR.id, TYPED.id] });
    expect(draft.offered.find((n) => n.id === MRR.id)).toEqual({ id: MRR.id, display: "£31,400", words: "Monthly recurring revenue, Nov 2026", from: "From Stripe, 2 Dec" });
    expect(stored()).toBeUndefined();
  });

  it("offers a number named as a valuation, and never ticks it for them", async () => {
    const slides = investorSlides().map((s) => ({ ...s, blocks: s.blocks.map((b) => (b.id === TYPED.id ? { ...b, name: "Pre-money valuation" } : b)) }));
    const deck = await deckOf("investor", slides);
    const { draft } = (await change({ op: "fill", kit: "investor", docId: deck.id })).body as { draft: StoryDraft };
    expect(draft.offered.map((n) => n.id)).toContain(TYPED.id);
    expect(draft.ticked).toEqual([LAUNCH_WEEKS.id, MRR.id]);
  });

  it("never starts from another list's deck, a fund's own copy, another brand's deck or one that has gone", async () => {
    const lender = await deckOf("lender", lenderSlides());
    const deck = await deckOf();
    const fund = await copyRaiseDoc(ACME, deck.id, { fund: "Meadow Seed Fund", look: "clean", by: "usr_admin" }, { db, now: () => NOW });
    if (!fund.ok) throw new Error("no copy");
    const theirs = await deckOf("investor", investorSlides(), {}, OTHER);
    for (const id of [lender.id, fund.value.id, theirs.id, "rd_goneaaaaaaaa"]) {
      expect(await change({ op: "fill", kit: "investor", docId: id }), id).toEqual({ status: 404, body: { error: "deck_gone" } });
      // Nor may a save or a preview name one.
      for (const op of ["save", "preview"]) expect(await change({ ...save({ id, n: 1 }), op, numbers: [] }), `${op} ${id}`).toEqual({ status: 404, body: { error: "deck_gone" } });
    }
    expect(stored()).toBeUndefined();
    // The list to choose from leaves both out too.
    expect((await read()).decks).toEqual([{ id: deck.id, title: "Acme seed", n: 1 }]);
  });
});

/** The store, with one brand record that can't be read for a moment. */
const failing = (id: string) =>
  new Proxy(db, {
    get(target, key) {
      const v = Reflect.get(target, key) as unknown;
      if (key !== "doc" && key !== "collection") return typeof v === "function" ? v.bind(target) : v;
      return (...a: unknown[]) => wrapped((v as (...x: unknown[]) => object).apply(target, a), id);
    },
  });
const wrapped = (ref: object, id: string): object =>
  new Proxy(ref, {
    get(target, key) {
      const v = Reflect.get(target, key) as unknown;
      if (typeof v !== "function") return v;
      if (key === "doc") return (d: string) => wrapped((v as (x: string) => object).call(target, d), id);
      if (key === "get" && String(Reflect.get(target, "id")) === id) return async () => Promise.reject(new Error("unavailable"));
      return (v as (...x: unknown[]) => unknown).bind(target);
    },
  });

describe("saving it", () => {
  it("keeps the words and the deck's own figures, never a figure from the page, and starts off", async () => {
    const deck = await deckOf();
    const r = await change(save({ id: deck.id, n: 1 }, { parts: { what: ` ${WHAT}\n`, problem: "Mail alex@acme.example.test", ask: "" }, numbers: [MRR.id, "mb_nothere0"] }));
    expect(r.status).toBe(200);
    expect((r.body as RoomStoryRead).story).toEqual({ kit: "investor", on: false, at: NOW.toISOString(), parts: { what: WHAT, problem: "Mail" }, ticked: [MRR.id], deck: { id: deck.id, n: 1, title: "Acme seed", newest: 1, gone: false }, language: null });
    expect(stored()!.story).toEqual({
      on: false,
      kit: "investor",
      parts: { what: WHAT, problem: "Mail" },
      numbers: [{ id: MRR.id, display: "£31,400", name: "Monthly recurring revenue", period: "Nov 2026", source: { kind: "connected", connector: "Stripe" }, asOf: MRR.asOf }],
      deck: { id: deck.id, n: 1 },
      at: NOW.toISOString(),
      by: "usr_admin",
    });
    // A figure sent by the page is refused outright.
    expect((await change(save({ id: deck.id, n: 1 }, { numbers: [{ id: MRR.id, display: "£9,000,000" }] }))).status).toBe(400);
    expect((await change(save({ id: deck.id, n: 1 }, { numbers: [LAUNCH_WEEKS.id, MRR.id, TYPED.id, "mb_onemore0"] }))).status).toBe(400);
  });

  it("changes nothing else in the room, and never another brand's", async () => {
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready", link: "https://drive.example.test/cap", where: "google_drive" }, { db, now: () => NOW, granted: async () => true, log: () => {} });
    await roomAdminChange(OTHER, { op: "item", id: "s_cap_table", status: "not_needed" }, { db, now: () => NOW, granted: async () => true, log: () => {} });
    const before = stored()!;
    const theirs = stored("ten_other");
    await change(save(null));
    await change({ op: "on", kit: "investor", on: true });
    const { story, ...rest } = stored()!;
    expect(story).toMatchObject({ on: true });
    expect(rest).toEqual(before);
    expect(stored("ten_other")).toEqual(theirs);
    // And a change to the room's items leaves the story as it was.
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "missing" }, { db, now: () => new Date("2026-12-21T10:00:00.000Z"), granted: async () => true, log: () => {} });
    expect(stored()!.story).toEqual(story);
    expect(((await roomRead(ACME, { db, now: () => NOW, granted: async () => true })).body as { room: { items: Array<{ id: string; status: string }> } }).room.items.find((i) => i.id === "s_cap_table")?.status).toBe("missing");
  });

  it("stays on when it is changed, and goes off when nothing is left to show", async () => {
    await change(save(null));
    await change({ op: "on", kit: "investor", on: true });
    const live = await change(save(null, { parts: { what: "Acme books the empty slots" } }));
    expect((live.body as RoomStoryRead).story).toMatchObject({ on: true, parts: { what: "Acme books the empty slots" } });
    const empty = await change(save(null, { parts: { what: "  " } }));
    expect((empty.body as RoomStoryRead).story).toMatchObject({ on: false, parts: {} });
  });

  it("keeps the figures it has when the deck, or that version of it, has gone", async () => {
    const deck = await deckOf();
    await change(save({ id: deck.id, n: 1 }, { numbers: [MRR.id] }));
    // The number moved on in the deck: the story still says what it said in version 1.
    await newVersion(deck, investorSlides().map((s) => ({ ...s, blocks: s.blocks.map((b) => (b.id === MRR.id ? { ...b, display: "£40,000", value: 40000 } : b)) })), 1);
    expect((await read()).story?.deck).toEqual({ id: deck.id, n: 1, title: "Acme seed", newest: 2, gone: false });
    await change(save({ id: deck.id, n: 1 }, { numbers: [MRR.id] }));
    expect((stored()!.story as { numbers: Array<{ display: string }> }).numbers.map((n) => n.display)).toEqual(["£31,400"]);

    await deleteRaiseDoc(ACME, deck.id, { db });
    expect((await read()).story?.deck).toEqual({ id: deck.id, n: 1, title: null, newest: null, gone: true });
    // Its words can still change, and the kept number still be shown or unticked.
    const kept = await change(save({ id: deck.id, n: 1 }, { parts: { what: "New words" }, numbers: [MRR.id] }));
    expect((kept.body as RoomStoryRead).story).toMatchObject({ parts: { what: "New words" }, ticked: [MRR.id] });
    expect((kept.body as RoomStoryRead).offered.map((n) => n.display)).toEqual(["£31,400"]);
    // Another deck that has gone was never this story's, so its numbers are nobody's.
    expect(await change(save({ id: "rd_goneaaaaaaaa", n: 1 }))).toEqual({ status: 404, body: { error: "deck_gone" } });
    // A version the deck never had, or doesn't keep any more, is the same.
    const two = await deckOf("investor", investorSlides(), { title: "Another" });
    expect(await change(save({ id: two.id, n: 7 }))).toEqual({ status: 404, body: { error: "deck_gone" } });
  });

  it("keeps the deck's language when it isn't English", async () => {
    const deck = await deckOf("investor", investorSlides(), { language: "fr" });
    expect((await readRaiseDoc(ACME, deck.id, { db }))?.language).toBe("fr");
    await change(save({ id: deck.id, n: 1 }));
    expect(stored()!.story).toMatchObject({ language: "fr" });
    await change(save(null));
    expect(stored()!.story).not.toHaveProperty("language");
  });
});

describe("two admins at once", () => {
  const LATER = { now: () => new Date("2026-12-20T10:05:00.000Z") };
  const bea = { ...ACME, userId: "usr_bea" };

  it("never turns on words the page didn't show", async () => {
    await change(save(null));
    const alexSaw = seenNow("ten_acme");
    await change(save(null, { parts: { what: "To do: ask legal about this line" } }), bea, LATER);
    expect(await change({ op: "on", kit: "investor", on: true, seen: alexSaw })).toEqual({ status: 409, body: { error: "changed" } });
    expect(stored()!.story).toMatchObject({ on: false });
    // After a reload it shows them, and turns them on.
    expect((await change({ op: "on", kit: "investor", on: true })).status).toBe(200);
  });

  it("never saves over words another admin saved, or puts a draft live because they turned it on", async () => {
    await change(save(null));
    const alexSaw = seenNow("ten_acme");
    await change({ op: "on", kit: "investor", on: true }, bea, LATER);
    expect(await change(save(null, { parts: { what: "Half a draft" }, seen: alexSaw }))).toEqual({ status: 409, body: { error: "changed" } });
    expect(stored()!.story).toMatchObject({ on: true, parts: { what: WHAT } });
    await change(save(null, { parts: { what: "Words from Bea" } }), bea, LATER);
    expect(await change(save(null, { seen: { ...alexSaw!, on: true } }))).toEqual({ status: 409, body: { error: "changed" } });
    // A page that showed no story, when there is one now, is the same.
    expect(await change(save(null, { seen: null }))).toEqual({ status: 409, body: { error: "changed" } });
    expect(stored()!.story).toMatchObject({ parts: { what: "Words from Bea" }, by: "usr_bea" });
  });

  it("always lets either of them take it off", async () => {
    await change(save(null));
    await change({ op: "on", kit: "investor", on: true });
    const alexSaw = seenNow("ten_acme");
    await change(save(null, { parts: { what: "Words from Bea" } }), bea, LATER);
    expect((await change({ op: "on", kit: "investor", on: false, seen: alexSaw })).status).toBe(200);
    expect(stored()!.story).toMatchObject({ on: false, parts: { what: "Words from Bea" } });
  });
});

describe("a store that doesn't answer for a moment", () => {
  it("is never taken for a deck that has gone, so no ticked number is dropped", async () => {
    const deck = await deckOf();
    await change(save({ id: deck.id, n: 1 }, { numbers: [MRR.id] }));
    const before = stored();
    const down = { db: failing(deck.id) as unknown as StoryDeps["db"] };
    const three = save({ id: deck.id, n: 1 }, { numbers: [LAUNCH_WEEKS.id, MRR.id, TYPED.id] });
    for (const body of [three, { ...three, op: "preview" }, { op: "fill", kit: "investor", docId: deck.id }]) expect(await change(body, ACME, down), body.op).toEqual({ status: 503, body: { error: "unread" } });
    expect(stored()).toEqual(before);
    // The card keeps the numbers it has and doesn't say the deck has gone.
    const now = (await roomStoryRead(ACME, deps(down))).body as RoomStoryRead;
    expect(now.story).toMatchObject({ ticked: [MRR.id], deck: { id: deck.id, title: null, newest: null, gone: false } });
    expect(now.offered.map((n) => n.id)).toEqual([MRR.id]);
  });

  it("is never shown as a room with no story", async () => {
    await change(save(null));
    const down = { db: failing(roomDocId("ten_acme")) as unknown as StoryDeps["db"] };
    await expect(roomStoryRead(ACME, deps(down))).rejects.toThrow("unavailable");
    expect(await change({ ...save(null), op: "preview" }, ACME, down)).toEqual({ status: 503, body: { error: "unread" } });
  });
});

describe("one story, for one list", () => {
  it("leaves the page when the list changes, comes back with it, and is replaced by one for the other list", async () => {
    await change(save(null));
    await change({ op: "on", kit: "investor", on: true });
    await roomAdminChange(ACME, { op: "kit", kit: "funding" }, { db, now: () => NOW, granted: async () => true, log: () => {} });
    const other = await read();
    expect(other).toMatchObject({ kit: "funding", story: { kit: "investor", on: true } });
    // The page still showed the other list: nothing is saved over it, and it can't be turned on for this one.
    expect(await change(save(null))).toEqual({ status: 409, body: { error: "wrong_kit" } });
    expect(await change({ op: "on", kit: "funding", on: true })).toEqual({ status: 409, body: { error: "empty" } });
    expect(stored()!.story).toMatchObject({ kit: "investor", on: true, parts: { what: WHAT } });
    // Saving one for a loan or a grant replaces it, and starts off.
    const r = await change(save(null, { kit: "funding", parts: { what: "A plant shop", repays: "Out of sales" } }));
    expect((r.body as RoomStoryRead).story).toMatchObject({ kit: "funding", on: false, parts: { what: "A plant shop", repays: "Out of sales" } });
  });

  it("can always be turned off, whichever list it was written for", async () => {
    await change(save(null));
    await change({ op: "on", kit: "investor", on: true });
    await roomAdminChange(ACME, { op: "kit", kit: "funding" }, { db, now: () => NOW, granted: async () => true, log: () => {} });
    expect((await change({ op: "on", kit: "funding", on: false })).status).toBe(200);
    expect(stored()!.story).toMatchObject({ on: false, kit: "investor" });
  });
});

describe("turning it on", () => {
  it("needs something written, and says how many links will show it", async () => {
    expect(await change({ op: "on", kit: "investor", on: true })).toEqual({ status: 409, body: { error: "empty" } });
    // The refusal made no room.
    expect(stored()).toBeUndefined();
    await change(save(null));
    db.seed("raise_docs", roomDocId("ten_acme"), { ...stored()!, links: { [`ct_${"a".repeat(40)}`]: { token: "r-AAAAAAAAAAAAAAAAAAAAAAAA", at: NOW.toISOString(), by: "usr_admin" } } });
    expect((await read()).links).toBe(1);
    expect(((await change({ op: "on", kit: "investor", on: true })).body as RoomStoryRead).story).toMatchObject({ on: true });
  });
});

describe("seeing it first", () => {
  it("gives the investor's page with the words as typed, whether or not it is on, and saves nothing", async () => {
    const deck = await deckOf();
    const r = await change({ ...save({ id: deck.id, n: 1 }, { parts: { what: "Typed just now <b>" }, numbers: [MRR.id] }), op: "preview" });
    expect(r.status).toBe(200);
    const { html } = r.body as { html: string };
    expect(html).toContain("Typed just now &lt;b&gt;");
    expect(html).toContain("£31,400");
    expect(html).toContain("Acme data room");
    // No one's name, no question box and no script.
    expect(html).not.toContain("Jo Example");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<script");
    expect(stored()).toBeUndefined();
    const nothing = (await change({ ...save(null, { parts: {} }), op: "preview" })).body as { html: string };
    expect(nothing.html).not.toContain('class="story"');
  });

  it("never shows one list's story above the other list's files", async () => {
    await roomAdminChange(ACME, { op: "kit", kit: "funding" }, { db, now: () => NOW, granted: async () => true, log: () => {} });
    expect(await change({ ...save(null), op: "preview" })).toEqual({ status: 409, body: { error: "wrong_kit" } });
  });
});

describe("who may, and what is refused", () => {
  it("lets a member read it and change nothing, and only a brand with the Raise kit change it", async () => {
    await change(save(null));
    expect((await read(ACME_MEMBER)).story).toMatchObject({ parts: { what: WHAT } });
    for (const body of [save(null), { op: "on", kit: "investor", on: true }, { op: "fill", kit: "investor", docId: "rd_aaaaaaaaaaaa" }, { ...save(null), op: "preview" }]) {
      expect(await change(body, ACME_MEMBER), String((body as { op: string }).op)).toEqual({ status: 403, body: { error: "forbidden" } });
      expect(await change(body, ACME, { granted: async () => false })).toEqual({ status: 403, body: { error: "not_included" } });
      expect(await change(body, ACME, { rateLimited: async () => true })).toEqual({ status: 429, body: { error: "rate_limited" } });
    }
    expect(((await roomStoryRead(ACME, deps({ granted: async () => false }))).body as RoomStoryRead).included).toBe(false);
    expect((await read(OTHER)).story).toBeNull();
  });

  it("refuses anything the card never sends", async () => {
    for (const body of [null, {}, { op: "nope" }, { ...save(null), tenantId: "ten_other" }, { ...save(null), on: true }, save(null, { parts: { what: WHAT, extra: "x" } }), save(null, { parts: { what: "x".repeat(STORY_LIMITS.part + 1) } }), save(null, { kit: "loan" }), save({ id: "rd_x", n: 1 }), { op: "on", kit: "investor", on: "true" }, save(null, { seen: "now" }), save(null, { seen: undefined }), { op: "on", kit: "investor", on: true, seen: undefined }]) {
      expect((await change(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(stored()).toBeUndefined();
  });

  it("never writes over a room that doesn't read", async () => {
    db.seed("raise_docs", roomDocId("ten_acme"), { tenantId: "ten_acme", kind: "room", kit: "investor", items: "broken", custom: [], updatedAt: NOW.toISOString() });
    const before = stored();
    expect(await change(save(null))).toEqual({ status: 409, body: { error: "room_unreadable" } });
    expect(await change({ op: "on", kit: "investor", on: false })).toEqual({ status: 409, body: { error: "room_unreadable" } });
    expect(stored()).toEqual(before);
    expect(await read()).toMatchObject({ kit: "investor", story: null, links: 0 });
  });
});
