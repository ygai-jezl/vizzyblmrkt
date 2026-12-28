import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { forTenant, getRoomLink, repointRoomLink } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { readPersonQuestions } from "./chat/questions";
import { eraseRoomChatPerson, readLinkQuestions, roomLinkIdOf, saveRoomQuestion, setPersonChat } from "./chat/store";
import { movePersonRoom, roomMoved } from "./follow";
import { ensureRoutingRow, eraseRoomLinks, makeRoomLink, readRoomLinks, roomTokenHash, switchOffRoomLink } from "./links";
import { roomPage } from "./public";
import { roomDocId } from "./store";

/**
 * An investor's place in the data room follows them when their id changes: their email came on a
 * paste, or a product changed it. Made-up brands, people at .test and links.
 */

const NOW = new Date("2026-12-28T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const LINK = "https://papermark.example.test/view/abc";

let db: FakeFirestore;
/** The control plane, a database of its own as in production: only the routing rows. */
let control: FakeFirestore;
let w: BoardWorld;
let from: string;
let to: string;
const at = (iso: string) => ({ db, controlDb: control, now: () => new Date(iso) });
type Kept = { chat: { off: string[] }; items: Record<string, { views: unknown }> };
const room = (tenantId = "ten_acme") => db.raw("raise_docs", roomDocId(tenantId)) as unknown as Kept;
const deps = () => ({ db, controlDb: control });
const everything = () => JSON.stringify([db.dump("raise_docs"), db.dump("room_questions"), control.dump("room_links")]);
const opens = async (token: string) => {
  __resetRateLimitState();
  const r = await roomPage(token, { ip: "203.0.113.9" }, { db, controlDb: control, granted: async () => true, loadTenant: async (id) => ({ id, tenantName: "Acme" }) as unknown as Tenant, logo: async () => null, rateLimited: async () => false });
  return r.status === 200;
};
const ask = (ctx: TenantContext, token: string, personId: string, question: string) =>
  saveRoomQuestion(ctx, { roomLinkId: roomLinkIdOf(token), personId, question, reply: "r", outcome: "handed_off", sources: [], trick: false }, { db, now: () => NOW });
/** What a join leaves: the old record gone, the person they are now there. */
const joined = () => forTenant(ACME, db).contacts.delete(from);
async function link(ctx: TenantContext, personId: string, iso = "2026-12-20T10:00:00.000Z"): Promise<string> {
  const r = await makeRoomLink(ctx, personId, { fresh: false }, at(iso));
  if (!r.ok) throw new Error(r.error);
  return r.link.token;
}

beforeEach(async () => {
  reasonsOn(["RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED"]);
  db = new FakeFirestore();
  control = new FakeFirestore();
  w = await boardWorld(db, { ctx: ACME });
  from = await w.add({ email: "jo.old@meadow.example.test", first: "Jo", last: "Example", stage: "contacted", firm: "Meadow Seed Fund" });
  to = await w.add({ email: "jo@meadow.example.test", first: "Jo", last: "Example", stage: "contacted", firm: "Meadow Seed Fund" });
});
afterEach(() => vi.unstubAllEnvs());

describe("movePersonRoom", () => {
  it("keeps their link opening, with their questions, Ask the room off and what they opened, whatever any switch says", async () => {
    const token = await link(ACME, from);
    await ask(ACME, token, from, "How many clinics?");
    await setPersonChat(ACME, from, false, at(NOW.toISOString()));
    const views = { at: NOW.toISOString(), link: LINK, state: "ok", views: 3, viewers: 1, seconds: 40, people: [{ person: from, at: NOW.toISOString(), seconds: 40 }], others: 1 };
    db.seed("raise_docs", roomDocId("ten_acme"), { ...room(), items: { s_key_numbers: { link: LINK, where: "papermark", at: NOW.toISOString(), views } } });
    expect(await opens(token)).toBe(true);
    await joined();
    expect(await opens(token)).toBe(false);

    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "");
    vi.stubEnv("ROOM_CHAT_ENABLED", "");
    expect(await movePersonRoom(ACME, { from, to }, deps())).toMatchObject({ room: true, questions: 1, skipped: null });
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "true");

    expect(await opens(token)).toBe(true);
    expect(await readRoomLinks(ACME, db)).toEqual({ [to]: expect.objectContaining({ token }) });
    expect(await getRoomLink(roomTokenHash(token), control)).toMatchObject({ tenantId: "ten_acme", personId: to });
    expect((await readPersonQuestions(ACME, to, { db })).rows.map((q) => q.question)).toEqual(["How many clinics?"]);
    expect(await readLinkQuestions(ACME, roomLinkIdOf(token), { db })).toHaveLength(1);
    expect(room().chat.off).toEqual([to]);
    expect(room().items.s_key_numbers!.views).toEqual({ ...views, people: [{ person: to, at: NOW.toISOString(), seconds: 40 }] });
    // Nothing is left under the id they had, in the room, the routing table or the questions.
    expect(everything()).not.toContain(from);
    // And nothing changes on a second run.
    const was = JSON.stringify([room(), control.dump("room_links"), db.dump("room_questions")]);
    expect(await movePersonRoom(ACME, { from, to }, deps())).toMatchObject({ room: false, questions: 0 });
    expect(JSON.stringify([room(), control.dump("room_links"), db.dump("room_questions")])).toBe(was);
  });

  it.each([
    ["the one they had", "2026-12-22T10:00:00.000Z", "2026-12-21T10:00:00.000Z"],
    ["the one they have now", "2026-12-20T10:00:00.000Z", "2026-12-21T10:00:00.000Z"],
  ])("keeps the newest link when both had one: %s", async (_which, oldAt, newAt) => {
    const mine = await link(ACME, from, oldAt);
    const theirs = await link(ACME, to, newAt);
    const [kept, stopped] = oldAt > newAt ? [mine, theirs] : [theirs, mine];
    await joined();
    await movePersonRoom(ACME, { from, to }, deps());
    expect(await opens(kept)).toBe(true);
    expect(await opens(stopped)).toBe(false);
    expect(Object.keys(await readRoomLinks(ACME, db))).toEqual([to]);
    expect(await getRoomLink(roomTokenHash(stopped), control)).toBeNull();
  });

  it("finishes a move whose routing row failed, and opening Send the room puts one right too", async () => {
    const token = await link(ACME, from);
    await joined();
    const hash = roomTokenHash(token);
    // The room moved, the row still names the id they had.
    await movePersonRoom(ACME, { from, to }, deps());
    control.seed("room_links", hash, { ...(control.raw("room_links", hash) as object), personId: from });
    expect(await opens(token)).toBe(false);
    await movePersonRoom(ACME, { from, to }, deps());
    expect(await opens(token)).toBe(true);

    control.seed("room_links", hash, { ...(control.raw("room_links", hash) as object), personId: from });
    await ensureRoutingRow(ACME, to, (await readRoomLinks(ACME, db))[to]!, deps());
    expect(await opens(token)).toBe(true);
  });

  it("leaves a record that is still someone in People with its own link", async () => {
    const token = await link(ACME, from);
    await forTenant(ACME, db).contacts.update(from, { memberOf: ["all"] } as never);
    expect(await movePersonRoom(ACME, { from, to }, deps())).toMatchObject({ skipped: "still_a_person", owesSync: false, holds: true });
    expect(await opens(token)).toBe(true);
    expect(Object.keys(await readRoomLinks(ACME, db))).toEqual([from]);
    // Nobody waits for a new record on its account, unless it owes the sync that would make it leave.
    await forTenant(ACME, db).contacts.delete(to);
    expect(await movePersonRoom(ACME, { from, to }, deps())).toMatchObject({ skipped: "still_a_person", noTarget: false });
    await forTenant(ACME, db).contacts.update(from, { needsSync: true } as never);
    expect(await movePersonRoom(ACME, { from, to }, deps())).toMatchObject({ owesSync: true, noTarget: true, holds: true });
  });

  it("waits for the person they are now to have a record, and erases what is left when nobody has", async () => {
    const token = await link(ACME, from);
    await ask(ACME, token, from, "How many clinics?");
    await forTenant(ACME, db).contacts.delete(to);
    await joined();
    expect(await movePersonRoom(ACME, { from, to }, deps())).toMatchObject({ noTarget: true, holds: true, room: false });
    expect(Object.keys(await readRoomLinks(ACME, db))).toEqual([from]);
    await movePersonRoom(ACME, { from, to, eraseIfNobody: true }, deps());
    expect(await readRoomLinks(ACME, db)).toEqual({});
    expect(everything()).not.toContain(from);
  });

  it.each([
    ["before their erase looks", false],
    ["after their erase took the room's entry", true],
  ])("keeps nothing when they are erased while it runs, their record gone %s", async (_when, erased) => {
    const token = await link(ACME, from);
    await ask(ACME, token, from, "How many clinics?");
    await joined();
    const real = FakeFirestore.prototype.collection;
    // As the routing row is looked for: after the room moved, before the questions do.
    let once = false;
    const spy = vi.spyOn(control, "collection").mockImplementation((name: string) => {
      if (!once) {
        once = true;
        if (erased) {
          db.seed("raise_docs", roomDocId("ten_acme"), { ...room(), links: {} });
          control.cols.get("room_links")!.clear();
        }
        db.cols.get("contacts")!.delete(to);
      }
      return real.call(control, name);
    });
    await movePersonRoom(ACME, { from, to }, deps());
    spy.mockRestore();
    expect(once).toBe(true);
    for (const id of [from, to]) expect(everything()).not.toContain(id);
  });

  it("moves every question, however many", async () => {
    const token = await link(ACME, from);
    for (let i = 0; i < 650; i += 1) db.seed("room_questions", `rq_${String(i).padStart(4, "0")}`, { tenantId: "ten_acme", personId: from, roomLinkId: roomLinkIdOf(token) });
    await joined();
    expect(await movePersonRoom(ACME, { from, to }, deps())).toMatchObject({ questions: 650 });
    expect(everything()).not.toContain(from);
  });

  it("takes any other routing row still under the id they had, and nobody else's", async () => {
    await link(ACME, from);
    await joined();
    const row = (n: string, tenantId: string, personId: string) => control.seed("room_links", n.repeat(64), { tenantId, region: "us", personId, createdAt: "x" });
    row("a", "ten_acme", from);
    row("b", "ten_other", from);
    row("c", "ten_acme", to);
    await movePersonRoom(ACME, { from, to }, deps());
    expect(control.raw("room_links", "a".repeat(64))).toBeUndefined();
    expect(control.dump("room_links")).toHaveLength(3);
  });

  it("is never undone by a panel that read the room before it", async () => {
    const token = await link(ACME, from);
    const stale = (await readRoomLinks(ACME, db))[from]!;
    await joined();
    await movePersonRoom(ACME, { from, to }, deps());
    await ensureRoutingRow(ACME, from, stale, deps());
    expect(await opens(token)).toBe(true);
  });

  it.each(["off", "new"] as const)("a link switched off or made again as it moves stops all the same: %s", async (op) => {
    const token = await link(ACME, from);
    await joined();
    const real = db.runTransaction.bind(db);
    // The press read the room; the move lands before its own change.
    const spy = vi.spyOn(db, "runTransaction").mockImplementationOnce(async (fn) => {
      await movePersonRoom(ACME, { from, to }, deps());
      return real(fn);
    });
    if (op === "off") expect(await switchOffRoomLink(ACME, from, deps())).toEqual({ ok: true, had: true });
    else {
      const made = await makeRoomLink(ACME, from, { fresh: true }, deps());
      // The new one is theirs, under the id they have now.
      expect(await opens(made.ok ? made.link.token : "")).toBe(true);
    }
    spy.mockRestore();
    expect(await opens(token)).toBe(false);
    expect(everything()).not.toContain(token);
    expect(everything()).not.toContain(from);
  });

  it("moves in a room that doesn't read, so an erase finds them, and changes nothing else in it", () => {
    const moved = roomMoved({ kind: "room", kit: "not a kit", links: { [from]: { token: "short", at: "x" }, other: 1 }, chat: { off: [from, to, "z"], lines: 7 }, items: { a: { views: `names ${from}`, status: "ready" }, b: 3 } }, from, to);
    expect(moved).toEqual({ dropped: null, patch: { links: { other: 1, [to]: { token: "short", at: "x" } }, chat: { off: [to, "z"], lines: 7 }, items: { a: { status: "ready" }, b: 3 } } });
    expect(roomMoved({ links: {}, chat: { off: [] }, items: {} }, from, to)).toBeNull();
  });

  it("keeps one entry, their latest, where both ids opened an item", () => {
    const people = [{ person: "ct_z", at: "2026-12-27", seconds: 1 }, { person: from, at: "2026-12-26", seconds: 2 }, { person: to, at: "2026-12-25", seconds: 3 }];
    expect(roomMoved({ items: { a: { views: { people, others: 4 } } } }, from, to)!.patch).toEqual({ items: { a: { views: { people: [people[0], { person: to, at: "2026-12-26", seconds: 2 }], others: 4 } } } });
  });

  it("never touches another brand's room, links or questions, even for the same ids", async () => {
    const theirs = await link(OTHER, from);
    await ask(OTHER, theirs, from, "Theirs");
    const was = JSON.stringify([room("ten_other"), control.dump("room_links"), db.dump("room_questions")]);
    await joined();
    await movePersonRoom(ACME, { from, to }, deps());
    expect(JSON.stringify([room("ten_other"), control.dump("room_links"), db.dump("room_questions")])).toBe(was);
    // A routing row of another brand's is never taken over.
    const mine = await link(ACME, to);
    for (const id of [from, to]) await ensureRoutingRow(OTHER, id, { token: mine, at: "x" }, deps());
    expect(await getRoomLink(roomTokenHash(mine), control)).toMatchObject({ tenantId: "ten_acme", personId: to });
    await expect(repointRoomLink(roomTokenHash(mine), "ten_other", from, control)).rejects.toThrow(/another tenant/);
    await eraseRoomLinks(OTHER, to, deps());
    expect(await opens(mine)).toBe(true);
  });

  it("an erase takes their link and place on the off list from a room that doesn't read, and a row the room no longer names", async () => {
    const token = await link(ACME, to);
    const other = await link(ACME, from);
    await setPersonChat(ACME, to, false, at(NOW.toISOString()));
    db.seed("raise_docs", roomDocId("ten_acme"), { ...room(), kit: "not a kit" });
    control.seed("room_links", "a".repeat(64), { tenantId: "ten_acme", region: "us", personId: to, createdAt: "x" });
    control.seed("room_links", "b".repeat(64), { tenantId: "ten_other", region: "us", personId: to, createdAt: "x" });
    await eraseRoomLinks(ACME, to, deps());
    await eraseRoomChatPerson(ACME, to, { db });
    expect(JSON.stringify(room())).not.toContain(to);
    expect(JSON.stringify(room())).toContain(other);
    expect(JSON.stringify(room())).not.toContain(token);
    expect(control.dump("room_links").map((r) => `${r.tenantId}:${r.personId === to ? "to" : "from"}`).sort()).toEqual(["ten_acme:from", "ten_other:to"]);
  });

  it("an erase of the person they are now takes all of it", async () => {
    const token = await link(ACME, from);
    await joined();
    await movePersonRoom(ACME, { from, to }, deps());
    await eraseRoomLinks(ACME, to, deps());
    expect(await opens(token)).toBe(false);
    expect(control.dump("room_links")).toEqual([]);
  });
});
