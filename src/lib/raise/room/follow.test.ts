import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { forTenant, getRoomLink } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { readPersonQuestions } from "./chat/questions";
import { readLinkQuestions, roomLinkIdOf, saveRoomQuestion, setPersonChat } from "./chat/store";
import { movePersonRoom, roomMoved } from "./follow";
import { ensureRoutingRow, eraseRoomLinks, makeRoomLink, readRoomLinks, roomTokenHash } from "./links";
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
let w: BoardWorld;
let from: string;
let to: string;
const at = (iso: string) => ({ db, now: () => new Date(iso) });
type Kept = { chat: { off: string[] }; items: Record<string, { views: unknown }> };
const room = (tenantId = "ten_acme") => db.raw("raise_docs", roomDocId(tenantId)) as unknown as Kept;
const opens = async (token: string) => {
  __resetRateLimitState();
  const r = await roomPage(token, { ip: "203.0.113.9" }, { db, granted: async () => true, loadTenant: async (id) => ({ id, tenantName: "Acme" }) as unknown as Tenant, logo: async () => null, rateLimited: async () => false });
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
    expect(await movePersonRoom(ACME, { from, to }, { db })).toMatchObject({ room: true, questions: 1, skipped: null });
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "true");

    expect(await opens(token)).toBe(true);
    expect(await readRoomLinks(ACME, db)).toEqual({ [to]: expect.objectContaining({ token }) });
    expect(await getRoomLink(roomTokenHash(token), db)).toMatchObject({ tenantId: "ten_acme", personId: to });
    expect((await readPersonQuestions(ACME, to, { db })).rows.map((q) => q.question)).toEqual(["How many clinics?"]);
    expect(await readLinkQuestions(ACME, roomLinkIdOf(token), { db })).toHaveLength(1);
    expect(room().chat.off).toEqual([to]);
    expect(room().items.s_key_numbers!.views).toEqual({ ...views, people: [{ person: to, at: NOW.toISOString(), seconds: 40 }] });
    // Nothing is left under the id they had, in the room, the routing table or the questions.
    for (const c of ["raise_docs", "room_links", "room_questions"]) expect(JSON.stringify(db.dump(c))).not.toContain(from);
    // And nothing changes on a second run.
    const was = JSON.stringify([room(), db.dump("room_links"), db.dump("room_questions")]);
    expect(await movePersonRoom(ACME, { from, to }, { db })).toMatchObject({ room: false, questions: 0 });
    expect(JSON.stringify([room(), db.dump("room_links"), db.dump("room_questions")])).toBe(was);
  });

  it.each([
    ["the one they had", "2026-12-22T10:00:00.000Z", "2026-12-21T10:00:00.000Z"],
    ["the one they have now", "2026-12-20T10:00:00.000Z", "2026-12-21T10:00:00.000Z"],
  ])("keeps the newest link when both had one: %s", async (_which, oldAt, newAt) => {
    const mine = await link(ACME, from, oldAt);
    const theirs = await link(ACME, to, newAt);
    const [kept, stopped] = oldAt > newAt ? [mine, theirs] : [theirs, mine];
    await joined();
    await movePersonRoom(ACME, { from, to }, { db });
    expect(await opens(kept)).toBe(true);
    expect(await opens(stopped)).toBe(false);
    expect(Object.keys(await readRoomLinks(ACME, db))).toEqual([to]);
    expect(await getRoomLink(roomTokenHash(stopped), db)).toBeNull();
  });

  it("finishes a move whose routing row failed, and opening Send the room puts one right too", async () => {
    const token = await link(ACME, from);
    await joined();
    const hash = roomTokenHash(token);
    // The room moved, the row still names the id they had.
    await movePersonRoom(ACME, { from, to }, { db });
    db.seed("room_links", hash, { ...(db.raw("room_links", hash) as object), personId: from });
    expect(await opens(token)).toBe(false);
    await movePersonRoom(ACME, { from, to }, { db });
    expect(await opens(token)).toBe(true);

    db.seed("room_links", hash, { ...(db.raw("room_links", hash) as object), personId: from });
    await ensureRoutingRow(ACME, to, (await readRoomLinks(ACME, db))[to]!, { db });
    expect(await opens(token)).toBe(true);
  });

  it("leaves a record that is still someone in People with its own link", async () => {
    const token = await link(ACME, from);
    await forTenant(ACME, db).contacts.update(from, { memberOf: ["all"] } as never);
    expect(await movePersonRoom(ACME, { from, to }, { db })).toMatchObject({ skipped: "still_a_person", owesSync: false, holds: true });
    expect(await opens(token)).toBe(true);
    expect(Object.keys(await readRoomLinks(ACME, db))).toEqual([from]);
  });

  it("waits for the person they are now to have a record, and erases what is left when nobody has", async () => {
    const token = await link(ACME, from);
    await ask(ACME, token, from, "How many clinics?");
    await forTenant(ACME, db).contacts.delete(to);
    await joined();
    expect(await movePersonRoom(ACME, { from, to }, { db })).toMatchObject({ noTarget: true, holds: true, room: false });
    expect(Object.keys(await readRoomLinks(ACME, db))).toEqual([from]);
    await movePersonRoom(ACME, { from, to, eraseIfNobody: true }, { db });
    expect(await readRoomLinks(ACME, db)).toEqual({});
    for (const c of ["raise_docs", "room_links", "room_questions"]) expect(JSON.stringify(db.dump(c))).not.toContain(from);
  });

  it("keeps nothing when they are erased while it runs", async () => {
    const token = await link(ACME, from);
    await ask(ACME, token, from, "How many clinics?");
    await joined();
    const real = FakeFirestore.prototype.collection;
    // Their record goes as the routing row is written: after the room moved, before the questions do.
    const spy = vi.spyOn(db, "collection").mockImplementation(function (this: FakeFirestore, name: string) {
      if (name === "room_links") db.cols.get("contacts")!.delete(to);
      return real.call(db, name);
    });
    await movePersonRoom(ACME, { from, to }, { db });
    spy.mockRestore();
    for (const c of ["raise_docs", "room_links", "room_questions"]) for (const id of [from, to]) expect(JSON.stringify(db.dump(c))).not.toContain(id);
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
    const was = JSON.stringify([room("ten_other"), db.dump("room_links"), db.dump("room_questions")]);
    await joined();
    await movePersonRoom(ACME, { from, to }, { db });
    expect(JSON.stringify([room("ten_other"), db.dump("room_links"), db.dump("room_questions")])).toBe(was);
    // A routing row of another brand's is never taken over.
    const mine = await link(ACME, to);
    await expect(ensureRoutingRow(OTHER, to, { token: mine, at: "x" }, { db }).then(() => getRoomLink(roomTokenHash(mine), db))).resolves.toMatchObject({ tenantId: "ten_acme", personId: to });
    await expect(ensureRoutingRow(OTHER, from, { token: mine, at: "x" }, { db })).rejects.toThrow(/another tenant/);
  });

  it("an erase of the person they are now takes all of it", async () => {
    const token = await link(ACME, from);
    await joined();
    await movePersonRoom(ACME, { from, to }, { db });
    await eraseRoomLinks(ACME, to, { db });
    expect(await opens(token)).toBe(false);
    expect(db.dump("room_links")).toEqual([]);
  });
});
