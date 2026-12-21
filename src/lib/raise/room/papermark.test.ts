import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { deterministicContactId } from "@/lib/crm/identifiers";
import type { UseAsk, UseRead, UseResult } from "@/lib/connectors/byUse";
import { LIVE_LIMITS, rowsCapOf } from "@/lib/connectors/manifest";
import { papermarkManifest } from "@/lib/connectors/manifests/papermark";
import { detailFailedNote } from "@/lib/connectors/mcp/hooks";
import { unnamedNote } from "@/lib/connectors/people";
import { driveFile, driveTransport, seedDriveConnection, stubDriveEnv } from "@/lib/connectors/testing/drive";
import { ACME, FERNHILL, NOW } from "@/lib/raise/docs/testing/fixtures";
import { roomAdminChange, roomRead, viewsRefusal, type RoomRead } from "./api";
import { ROOM_VIEWS_BATCH, ROOM_VIEWS_BATCH_PEOPLE, ROOM_VIEWS_LIMIT, UNNAMED_PERSON, checkRoomViews, checkViewsInBackground, papermarkLinkKey, papermarkViewId, staleViews, viewersOf, withViewerNames } from "./papermark";
import { RoomNamesErasedPerson, clearRoomViewsPeople, eraseRoomViews, readRoom, recordRoomViews, roomDocId } from "./store";
import { openedBy, papermarkRoomDocument, roomView, type RoomItemView, type RoomViews } from "./types";
import { roomAgentRead, type RoomForVizzy } from "./vizzy";
import { ROOM_MESSAGES, ROOM_VIEWS_WORDS, durationWords, viewsItemLines, viewsLines } from "./words";

// Who opened the data room's Papermark links: matched by the item's link (both sides read the same
// way, or by a /view/ link's id), totals read for a document link, the brand's own people (by id)
// only with personal data on, anyone else counted, each check kept without changing who edited the
// item, and a check that can't finish kept as a try beside it. Papermark is never called: a fake
// read by use answers as the connector does. Every brand, person and link is made up.

const LINK = "https://papermark.com/view/lnk_deck";
const ROOM_LINK = "https://papermark.com/view/lnk_room";
const HOUR = 3_600_000;
const ada = deterministicContactId("ten_acme", "ada@example.test");
const ben = deterministicContactId("ten_acme", "ben@example.test");
const gone = deterministicContactId("ten_acme", "gone@example.test");

let db: FakeFirestore;
let clock: Date;
let asks: UseAsk[];
let answers: { list: UseResult; totals: UseResult; people: UseResult };

const readOf = (rows: UseRead["rows"], over: Partial<UseRead> = {}): UseRead => ({
  connectionId: "dcn_pppppppppppppppppppp",
  connectorId: "papermark",
  connector: "Papermark",
  stream: "links",
  from: "live",
  period: null,
  rows,
  more: false,
  notes: [],
  meanings: {},
  ...over,
});
const LISTED: UseResult = {
  reads: [
    readOf([
      { keys: { link: "lnk_deck", url: LINK, target: "document", document: "doc_1", dataroom: null }, m: {} },
      { keys: { link: "lnk_room", url: ROOM_LINK, target: "dataroom", document: null, dataroom: "dr_1" }, m: {} },
    ]),
  ],
  failed: [],
};
const TOTALS: UseResult = { reads: [readOf([{ keys: { link: "lnk_deck" }, m: { pmLinkViews: 7, pmLinkViewers: 3, pmViewSeconds: 438.5 } }], { stream: "link_totals" })], failed: [] };
const PEOPLE: UseResult = {
  reads: [
    readOf(
      [
        { keys: { view: "v3", person: ada, viewedAt: "2026-11-24T09:00:00.000Z" }, m: { pmViewSeconds: 240 } },
        { keys: { view: "v2", person: ben, viewedAt: "2026-11-19T09:00:00.000Z" }, m: { pmViewSeconds: 60 } },
        { keys: { view: "v1", person: ada, viewedAt: "2026-11-18T09:00:00.000Z" }, m: {} },
      ],
      { stream: "link_views", unmatchedPeople: 1 },
    ),
  ],
  failed: [],
};

const read = vi.fn(async (_ctx: unknown, _use: string, ask: UseAsk) => {
  asks.push(ask);
  if (ask.shape === "records") return answers.list;
  if (ask.shape === "events") return answers.people;
  return answers.totals;
});
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: () => clock, granted: async () => true, log: () => {}, read: read as never, ...extra });
const setItem = (id: string, link: string, where = "papermark", ctx = ACME) => roomAdminChange(ctx, { op: "item", id, link, where }, deps());
const stored = async (ctx = ACME) => (await readRoom(ctx, db))!;
const itemOf = (room: { items: RoomItemView[] }, id: string) => room.items.find((i) => i.id === id)!;
const tab = async (ctx = ACME) => ((await roomRead(ctx, deps())).body as RoomRead).room;

beforeEach(async () => {
  db = new FakeFirestore();
  __resetRateLimitState();
  clock = NOW;
  asks = [];
  answers = { list: LISTED, totals: TOTALS, people: PEOPLE };
  read.mockClear();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_ROOM_ENABLED", "true");
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
  vi.stubEnv("CONNECTOR_PAPERMARK_ENABLED", "true");
  vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", "true");
  db.seed("contacts", ada, { tenantId: "ten_acme", contactKey: "ada@example.test", email: "ada@example.test", status: "active", firstName: "Ada", lastName: "Lovelace" });
  db.seed("contacts", ben, { tenantId: "ten_acme", contactKey: "ben@example.test", email: "ben@example.test", status: "active", firstName: "Ben", lastName: "Okafor" });
  expect((await setItem("s_key_numbers", LINK)).status).toBe(200);
});
afterEach(() => vi.unstubAllEnvs());

describe("checking a Papermark item", () => {
  it("keeps the link's totals and no one while personal data is off, and never asks about people", async () => {
    const before = await stored();
    const round = await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect(round).toEqual({ recorded: 1, failed: 0, stopped: null, failures: [] });
    expect(asks.some((a) => a.shape === "events" || a.personal)).toBe(false);
    expect(asks.find((a) => a.measures.length)).toMatchObject({ id: "lnk_deck", connectionIds: ["dcn_pppppppppppppppppppp"] });
    const after = await stored();
    expect(after.items.s_key_numbers!.views).toEqual({ at: NOW.toISOString(), link: LINK, state: "ok", views: 7, viewers: 3, seconds: 438.5, people: [], others: 0 });
    // Who edited the item, and when, stay.
    expect(after.items.s_key_numbers!.at).toBe(before.items.s_key_numbers!.at);
    expect(after.updatedAt).toBe(before.updatedAt);
    const item = itemOf(await tab(), "s_key_numbers");
    expect(item.views).toMatchObject({ state: "ok", views: 7, viewers: 3, people: [], others: 0 });
  });

  it("with personal data on, keeps each of the brand's people by id with their last time and latest seconds, and counts the rest", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect(asks.find((a) => a.shape === "events")).toMatchObject({ personal: true, id: "lnk_deck", by: "person" });
    const kept = (await stored()).items.s_key_numbers!.views!;
    expect(kept.people).toEqual([
      { person: ada, at: "2026-11-24T09:00:00.000Z", seconds: 240 },
      { person: ben, at: "2026-11-19T09:00:00.000Z", seconds: 60 },
    ]);
    expect(kept.others).toBe(1);
    // It says the check asked who opened it; how many times each person opened it is never kept.
    expect(kept.withPeople).toBe(true);
    expect(kept.untimed).toBeUndefined();
    expect(JSON.stringify(await forTenant(ACME, db).raiseDocs.getById(roomDocId("ten_acme")))).not.toContain("example.test");
    // The tab names them from the brand's own people, read now.
    const item = itemOf(await tab(), "s_key_numbers");
    expect(item.views!.people.map((p) => p.name)).toEqual(["Ada Lovelace", "Ben Okafor"]);
    expect(item.views!.others).toBe(1);
  });

  it("drops a person deleted from the brand when shown, and names one without a name plainly", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    await forTenant(ACME, db).contacts.update(ben, { status: "deleted" } as never);
    db.seed("contacts", ada, { tenantId: "ten_acme", contactKey: "ada@example.test", email: "ada@example.test", status: "active" });
    const item = itemOf(await tab(), "s_key_numbers");
    expect(item.views!.people.map((p) => p.name)).toEqual([UNNAMED_PERSON]);
    // Ben, deleted, is counted with the one who was never in the brand.
    expect(item.views!.others).toBe(2);
    expect(JSON.stringify(item)).not.toContain("example.test");
    // Read as deleted, he comes off the kept check too, counted with everyone else there.
    const swept = (await stored()).items.s_key_numbers!.views!;
    expect(swept.people.map((p) => p.person)).toEqual([ada]);
    expect(swept.others).toBe(2);
    // With no one named, the count says they aren't in People, never to turn on Require email.
    await forTenant(ACME, db).contacts.update(ada, { status: "deleted" } as never);
    const none = itemOf(await tab(), "s_key_numbers").views!;
    expect(viewsLines(none, NOW.getTime(), true)).toEqual([ROOM_VIEWS_WORDS.opened(7, 3), ROOM_VIEWS_WORDS.outside(3)]);
    expect(JSON.stringify(await stored())).not.toContain(ada);
    // Someone who isn't in People at all is counted too, as is one whose read fails.
    const shown = await withViewerNames(ACME, { items: [{ views: { people: [{ person: gone }], others: 0 } }] }, db);
    expect(shown.items[0]!.views).toEqual({ people: [], others: 1 });
    db.seed("contacts", ben, { tenantId: "ten_acme", contactKey: "ben@example.test", email: "ben@example.test", status: "active", firstName: "Ben" });
    db.getFails = (col, id) => col === "contacts" && id === ben;
    const failed = await withViewerNames(ACME, { items: [{ views: { people: [{ person: ben }], others: 2 } }] }, db);
    expect(failed.items[0]!.views).toEqual({ people: [], others: 3 });
    db.getFails = undefined;
  });

  it("showing names erases from the room anyone read as gone (no record, or deleted), not one whose read failed", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    await setItem("s_cap_table", LINK);
    await checkRoomViews(ACME, ["s_cap_table"], deps());
    expect((await roomAdminChange(ACME, { op: "hide", id: "s_cap_table" }, deps())).status).toBe(200);
    // A read that fails names no one, and erases no one.
    db.getFails = (col, id) => col === "contacts" && id === ada;
    expect(itemOf(await tab(), "s_key_numbers").views!.people.map((p) => p.name)).toEqual(["Ben Okafor"]);
    db.getFails = undefined;
    expect(JSON.stringify(await stored())).toContain(ada);
    // Gone from the brand (as when a check wrote her after her erase): off every item, hidden ones too.
    await forTenant(ACME, db).contacts.delete(ada);
    await tab();
    const after = await stored();
    for (const id of ["s_key_numbers", "s_cap_table"]) expect(after.items[id]!.views!.people.map((p) => p.person), id).toEqual([ben]);
    // Vizzy's read does the same, for someone named on a hidden item only.
    db.seed("contacts", ada, { tenantId: "ten_acme", contactKey: "ada@example.test", email: "ada@example.test", status: "active", firstName: "Ada" });
    clock = new Date(NOW.getTime() + 2 * HOUR);
    const at = clock.toISOString();
    await recordRoomViews(ACME, [{ itemId: "s_cap_table", views: { at, link: LINK, state: "ok", views: 7, viewers: 3, seconds: null, people: [{ person: ada, at, seconds: 30 }], others: 0, withPeople: true } }], db);
    expect((await stored()).items.s_cap_table!.hidden).toBe(true);
    expect(JSON.stringify((await stored()).items.s_key_numbers)).not.toContain(ada);
    expect(JSON.stringify((await stored()).items.s_cap_table)).toContain(ada);
    await forTenant(ACME, db).contacts.update(ada, { status: "deleted" } as never);
    expect((await roomAgentRead(ACME, deps())).status).toBe(200);
    expect(JSON.stringify(await stored())).not.toContain(ada);
  });

  it("once personal data is off, the next read of the Room tab clears people from every item, hidden ones too, without calling Papermark", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await setItem("s_cap_table", LINK);
    // One item a round while people are asked for.
    for (const id of ["s_key_numbers", "s_cap_table"]) await checkRoomViews(ACME, [id], deps());
    expect((await roomAdminChange(ACME, { op: "hide", id: "s_cap_table" }, deps())).status).toBe(200);
    const before = await stored();
    expect(before.items.s_cap_table!.views!.people).toHaveLength(2);
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    read.mockClear();
    expect(itemOf(await tab(), "s_key_numbers").views).toMatchObject({ people: [], others: 0 });
    expect(read).not.toHaveBeenCalled();
    const after = await stored();
    for (const id of ["s_key_numbers", "s_cap_table"]) {
      // Nothing about people is left: not who, how many others, or whether it asked.
      expect(after.items[id]!.views, id).toEqual({ at: NOW.toISOString(), link: LINK, state: "ok", views: 7, viewers: 3, seconds: 438.5, people: [], others: 0 });
      // Who edited it, and when, stay.
      expect(after.items[id]!.at).toBe(before.items[id]!.at);
    }
    expect(after.items.s_cap_table!.hidden).toBe(true);
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(JSON.stringify(after)).not.toContain(ada);
    // Nothing left to clear: the next read writes nothing.
    expect(await clearRoomViewsPeople(ACME, db)).toBeNull();
    // A later check keeps no one either.
    clock = new Date(NOW.getTime() + 2 * HOUR);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers!.views).toMatchObject({ people: [], others: 0 });
  });

  it("as it clears them, drops a check that doesn't read but names people, as the room reads, and leaves another brand alone", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await setItem("s_cap_table", LINK);
    for (const id of ["s_key_numbers", "s_cap_table"]) await checkRoomViews(ACME, [id], deps());
    await setItem("s_key_numbers", LINK, "papermark", FERNHILL);
    await recordRoomViews(FERNHILL, [{ itemId: "s_key_numbers", views: { at: NOW.toISOString(), link: LINK, state: "ok", views: 1, viewers: 1, seconds: null, people: [{ person: ada, at: NOW.toISOString(), seconds: null }], others: 0 } }], db);
    const raw = db.raw("raise_docs", roomDocId("ten_acme")) as { items: Record<string, { views: Record<string, unknown> }> };
    db.seed("raise_docs", roomDocId("ten_acme"), { ...raw, items: { ...raw.items, s_key_numbers: { ...raw.items.s_key_numbers!, views: { ...raw.items.s_key_numbers!.views, views: 1.5 } } } });
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    await tab();
    const after = db.raw("raise_docs", roomDocId("ten_acme")) as { items: Record<string, { views?: { people: unknown[] } }> };
    expect(JSON.stringify(after)).not.toContain(ada);
    expect(after.items.s_key_numbers!.views).toBeUndefined();
    expect(after.items.s_cap_table!.views!.people).toEqual([]);
    expect(JSON.stringify(await stored(FERNHILL))).toContain(ada);
  });

  it("clears people from a room that doesn't read too, written as it is with only that taken off", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await setItem("s_cap_table", LINK);
    for (const id of ["s_key_numbers", "s_cap_table"]) await checkRoomViews(ACME, [id], deps());
    expect((await roomAdminChange(ACME, { op: "hide", id: "s_cap_table" }, deps())).status).toBe(200);
    const id = roomDocId("ten_acme");
    const raw = db.raw("raise_docs", id) as { items: Record<string, Record<string, unknown>> };
    // The room no longer reads; one check also names people in a shape no check has.
    const odd = { ...(raw.items.s_cap_table!.views as Record<string, unknown>), people: { [ada]: true } };
    db.seed("raise_docs", id, { ...raw, kit: "not a kit", items: { ...raw.items, s_cap_table: { ...raw.items.s_cap_table!, views: odd } } });
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    read.mockClear();
    await tab();
    expect(read).not.toHaveBeenCalled();
    const after = db.raw("raise_docs", id) as { kit: string; items: Record<string, Record<string, unknown>> };
    expect(JSON.stringify(after)).not.toContain(ada);
    expect(JSON.stringify(after)).not.toContain(ben);
    expect(after.kit).toBe("not a kit");
    for (const item of ["s_key_numbers", "s_cap_table"]) {
      // The totals and the rest of the item stay; nothing about people does.
      expect(after.items[item]!.views, item).toEqual({ at: NOW.toISOString(), link: LINK, state: "ok", views: 7, viewers: 3, seconds: 438.5, people: [], others: 0 });
      expect(after.items[item]!.at).toBe(raw.items[item]!.at);
    }
    expect(after.items.s_cap_table!.hidden).toBe(true);
    // Nothing left to clear: the next read writes nothing.
    const before = JSON.stringify(after);
    await tab();
    expect(JSON.stringify(db.raw("raise_docs", id))).toBe(before);
  });

  it("clears a check that keeps only a count, whether it asked, went on or missed times, and one that won't load, the gate and the clear alike", async () => {
    const id = roomDocId("ten_acme");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    const raw = db.raw("raise_docs", id) as { items: Record<string, { views: Record<string, unknown> }> };
    const k = raw.items.s_key_numbers!;
    for (const extra of [{ others: 2 }, { withPeople: true }, { more: true }, { untimed: true }, { views: 1.5, people: [{ person: ada, at: NOW.toISOString(), seconds: null }] }]) {
      db.seed("raise_docs", id, { ...raw, items: { ...raw.items, s_key_numbers: { ...k, views: { ...k.views, ...extra } } } });
      read.mockClear();
      await tab();
      expect(read, JSON.stringify(extra)).not.toHaveBeenCalled();
      const v = (db.raw("raise_docs", id) as { items: Record<string, { views?: Record<string, unknown> }> }).items.s_key_numbers!.views;
      if ("views" in extra) expect(v, "a check that won't load is dropped").toBeUndefined();
      else expect(v, JSON.stringify(extra)).toEqual({ at: NOW.toISOString(), link: LINK, state: "ok", views: 7, viewers: 3, seconds: 438.5, people: [], others: 0 });
    }
    // Nothing about people: the tab writes nothing.
    db.seed("raise_docs", id, raw);
    const before = JSON.stringify(db.raw("raise_docs", id));
    await tab();
    expect(JSON.stringify(db.raw("raise_docs", id))).toBe(before);
  });

  it("reads no totals for a data room link, which has none", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await setItem("s_cap_table", ROOM_LINK);
    await checkRoomViews(ACME, ["s_cap_table"], deps());
    expect(asks.some((a) => a.measures.length)).toBe(false);
    expect((await stored()).items.s_cap_table!.views).toMatchObject({ state: "ok", views: null, viewers: null, seconds: null });
  });

  it("says when the link isn't in the connected account, or no connection may be read, and records nothing when a read fails", async () => {
    await setItem("s_key_numbers", "https://papermark.com/view/lnk_other");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers!.views).toMatchObject({ state: "not_listed", views: null, people: [] });

    answers.list = { reads: [], failed: [] };
    clock = new Date(NOW.getTime() + 2 * HOUR);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers!.views).toMatchObject({ state: "no_connection" });

    const before = (await stored()).items.s_key_numbers!.views;
    answers.list = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "rate_limited" }] };
    clock = new Date(NOW.getTime() + 4 * HOUR);
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toEqual({ recorded: 1, failed: 1, stopped: "slow_down", failures: [{ itemId: "s_key_numbers", state: "failed", code: "rate_limited" }] });
    // The last check stays; the try is kept beside it.
    expect((await stored()).items.s_key_numbers!.views).toEqual(before);
    expect((await stored()).items.s_key_numbers!.viewsTried).toEqual({ at: clock.toISOString(), link: "https://papermark.com/view/lnk_other", state: "failed" });
  });

  it("keeps a try, not a check, for a link not found in a list cut short, or when the totals or people read fails", async () => {
    answers.list = { reads: [readOf([], { more: true })], failed: [] };
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toMatchObject({ recorded: 1, failed: 1, failures: [{ itemId: "s_key_numbers", state: "cut_short", code: null }] });
    expect((await stored()).items.s_key_numbers!.viewsTried).toMatchObject({ state: "cut_short" });
    answers.list = LISTED;
    clock = new Date(NOW.getTime() + HOUR);
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "provider_error" }] };
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toMatchObject({ recorded: 1, failed: 1, stopped: null, failures: [{ state: "failed", code: "provider_error" }] });
    answers.totals = TOTALS;
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    clock = new Date(NOW.getTime() + 2 * HOUR);
    // Papermark refusing who opened it (YouGrow's own lookup failing keeps no try: tested below).
    answers.people = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "timeout" }] };
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toMatchObject({ recorded: 1, failed: 1, failures: [{ state: "failed", code: "timeout" }] });
    expect((await stored()).items.s_key_numbers!.views).toBeUndefined();
    expect((await stored()).items.s_key_numbers!.viewsTried).toEqual({ at: clock.toISOString(), link: LINK, state: "failed" });
  });

  it("reads a link Papermark has no totals for (item_not_found) as having none, not as a failure", async () => {
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "item_not_found" }] };
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toMatchObject({ recorded: 1, failed: 0, failures: [] });
    expect((await stored()).items.s_key_numbers!.views).toMatchObject({ state: "ok", views: null, viewers: null, seconds: null });
    // A document link: not the data room line.
    expect(viewsLines(itemOf(await tab(), "s_key_numbers").views!, NOW.getTime(), false)).toEqual([ROOM_VIEWS_WORDS.noLinkTotals]);
  });

  it("with two Papermark connections, a link not found while one couldn't list is a failure, not not listed", async () => {
    await setItem("s_key_numbers", "https://papermark.com/view/lnk_other");
    answers.list = { reads: LISTED.reads, failed: [{ connectionId: "dcn_qqqqqqqqqqqqqqqqqqqq", code: "provider_error" }] };
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toMatchObject({ failed: 1, failures: [{ state: "failed", code: "provider_error" }] });
    expect((await stored()).items.s_key_numbers!.views).toBeUndefined();
    expect((await stored()).items.s_key_numbers!.viewsTried).toMatchObject({ state: "failed" });
  });

  it("does nothing with room views off, or for an item that isn't a Papermark link", async () => {
    vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", "TRUE");
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toEqual({ recorded: 0, failed: 0, stopped: "off", failures: [] });
    vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_PAPERMARK_ENABLED", "false");
    expect((await checkRoomViews(ACME, ["s_key_numbers"], deps())).stopped).toBe("off");
    vi.stubEnv("CONNECTOR_PAPERMARK_ENABLED", "true");
    // Papermark is read through its MCP server: with MCP connectors off, room views are off too.
    vi.stubEnv("CONNECTOR_MCP_ENABLED", "false");
    expect((await checkRoomViews(ACME, ["s_key_numbers"], deps())).stopped).toBe("off");
    vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
    await setItem("s_cap_table", LINK, "dropbox");
    expect(await checkRoomViews(ACME, ["s_cap_table"], deps())).toEqual({ recorded: 0, failed: 0, stopped: null, failures: [] });
    expect(read).not.toHaveBeenCalled();
  });

  it("shows a check only while the item's link is still the one checked, and keeps no check for an old link", async () => {
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    await setItem("s_key_numbers", ROOM_LINK);
    expect(itemOf(await tab(), "s_key_numbers").views).toBeNull();
    // A slow round about the old link finishing now writes nothing.
    const old: RoomViews = { at: new Date(NOW.getTime() + HOUR).toISOString(), link: LINK, state: "ok", views: 1, viewers: 1, seconds: null, people: [], others: 0 };
    expect(await recordRoomViews(ACME, [{ itemId: "s_key_numbers", views: old }], db)).toBe(0);
    // Nor does an older check of the same link.
    await checkRoomViews(ACME, ["s_key_numbers"], { ...deps(), now: () => new Date(NOW.getTime() + 3 * HOUR) });
    const older = { ...(await stored()).items.s_key_numbers!.views!, at: NOW.toISOString(), views: 99 };
    expect(await recordRoomViews(ACME, [{ itemId: "s_key_numbers", views: older }], db)).toBe(0);
  });

  it("leaves another brand alone: its room, its people and its check", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await setItem("s_key_numbers", LINK, "papermark", FERNHILL);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored(FERNHILL)).items.s_key_numbers!.views).toBeUndefined();
    // Acme's person ids name no one in Fernhill.
    const shown = await withViewerNames(FERNHILL, { items: [{ views: { people: [{ person: ada }] } }] }, db);
    expect(shown.items[0]!.views!.people).toEqual([]);
  });
});

describe("which Papermark items a round checks", () => {
  it("checks up to 3 shown Papermark items not checked for an hour, oldest first, after the response and within the brand's limit", async () => {
    for (const id of ["s_cap_table", "s_forecast", "s_founder_bios"]) await setItem(id, LINK);
    const room = await stored();
    expect(staleViews(room, NOW)).toHaveLength(ROOM_VIEWS_BATCH);
    // While it asks who opened each, 1 a round, so a Check again straight after still fits in Papermark's 50 calls a minute.
    expect(staleViews(room, NOW, undefined, true)).toHaveLength(ROOM_VIEWS_BATCH_PEOPLE);
    expect(ROOM_VIEWS_BATCH_PEOPLE).toBe(1);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    const after = await stored();
    expect(staleViews(after, NOW)).not.toContain("s_key_numbers");
    // An hour on it is due again, behind the three never checked.
    expect(staleViews(after, new Date(NOW.getTime() + 2 * HOUR))).toEqual(["s_cap_table", "s_forecast", "s_founder_bios"]);
    expect(staleViews(after, new Date(NOW.getTime() + 2 * HOUR), 10)).toEqual(["s_cap_table", "s_forecast", "s_founder_bios", "s_key_numbers"]);
    let task: (() => Promise<unknown>) | null = null;
    checkViewsInBackground(ACME, after, { ...deps(), schedule: (t: () => Promise<unknown>) => (task = t), limited: async () => true });
    await task!();
    // The brand's limit was reached: the round read nothing more.
    expect(read).toHaveBeenCalledTimes(2);
    vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", "false");
    task = null;
    checkViewsInBackground(ACME, after, { ...deps(), schedule: (t: () => Promise<unknown>) => (task = t) });
    expect(task).toBeNull();
  });
});

describe("viewersOf", () => {
  it("keeps each person's latest time and its seconds, never how many times, and leaves out rows that name no person id", () => {
    const rows = [
      { keys: { person: ben, viewedAt: "2026-11-19T09:00:00.000Z" }, m: {} },
      { keys: { person: ben, viewedAt: "2026-11-20T09:00:00.000Z" }, m: { pmViewSeconds: 30 } },
      { keys: { person: "ada@example.test", viewedAt: "2026-11-20T09:00:00.000Z" }, m: {} },
      { keys: { person: gone, viewedAt: "not a date" }, m: {} },
    ];
    expect(viewersOf(rows)).toEqual([{ person: ben, at: "2026-11-20T09:00:00.000Z", seconds: 30 }]);
  });

  it("keeps the newest 20 of the brand's people and counts the rest with everyone else", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    const many = Array.from({ length: 25 }, (_, n) => ({ keys: { view: `v${n}`, person: deterministicContactId("ten_acme", `p${n}@example.test`), viewedAt: new Date(Date.UTC(2026, 10, 1 + n)).toISOString() }, m: {} }));
    // Each is one of the brand's people, as the connector only names those.
    for (let n = 0; n < 25; n++) db.seed("contacts", deterministicContactId("ten_acme", `p${n}@example.test`), { tenantId: "ten_acme", contactKey: `p${n}@example.test`, status: "active" });
    answers.people = { reads: [readOf(many, { stream: "link_views", unmatchedPeople: 2 })], failed: [] };
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    const kept = (await stored()).items.s_key_numbers!.views!;
    expect(kept.people).toHaveLength(20);
    expect(kept.people[0]!.at).toBe(new Date(Date.UTC(2026, 10, 25)).toISOString());
    expect(kept.others).toBe(7);
  });
});

describe("the view's options", () => {
  it("shows a Papermark check only with views on, and people only with people on too", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    const room = await stored();
    expect(itemOf(roomView(room), "s_key_numbers").views).toBeNull();
    expect(itemOf(roomView(room, undefined, { views: true }), "s_key_numbers").views!.people).toEqual([]);
    expect(itemOf(roomView(room, undefined, { views: true, people: true }), "s_key_numbers").views!.people).toHaveLength(2);
    expect(itemOf(roomView(room, undefined, { people: true }), "s_key_numbers").views).toBeNull();
  });
});

describe("Vizzy's read of the room", () => {
  const vizzy = async () => {
    for (const k of ["VIZZY_RAISE_ENABLED", "RAISE_ROOM_VIZZY_ENABLED"]) vi.stubEnv(k, "true");
    const r = await roomAgentRead(ACME, deps());
    expect(r.status).toBe(200);
    return r.body as RoomForVizzy;
  };

  it("gives each Papermark item the Room tab's lines, people by name only with personal data on, never an email", async () => {
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    let room = await vizzy();
    expect(room.items.find((i) => i.id === "s_key_numbers")!.opened).toEqual([ROOM_VIEWS_WORDS.opened(7, 3)]);
    expect(room.items.find((i) => i.id === "s_cap_table")!.opened).toBeNull();

    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    clock = new Date(NOW.getTime() + 2 * HOUR);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    room = await vizzy();
    const opened = room.items.find((i) => i.id === "s_key_numbers")!.opened!;
    expect(opened[0]).toBe(ROOM_VIEWS_WORDS.opened(7, 3));
    expect(opened[1]).toMatch(/^Ada Lovelace, .+ · Ben Okafor, .+ · 1 more person$/);
    expect(JSON.stringify(room)).not.toContain("example.test");
    expect(JSON.stringify(room)).not.toContain(ada);

    vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", "false");
    room = await vizzy();
    expect(room.items.find((i) => i.id === "s_key_numbers")!.opened).toBeNull();
  });
});

describe("Check again, and a person's erase", () => {
  const again = (id: string, extra: Record<string, unknown> = {}) => roomAdminChange(ACME, { op: "views", id }, deps(extra));

  it("checks one item now: off, not on Papermark, Papermark refusing, then the room as the tab shows it", async () => {
    vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", "false");
    expect((await again("s_key_numbers")).status).toBe(404);
    vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", "true");
    expect(await again("s_cap_table")).toEqual({ status: 409, body: { error: "no_papermark_link" } });
    answers.list = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "rate_limited" }] };
    const later = await again("s_key_numbers");
    expect(later).toMatchObject({ status: 503, body: { error: "views_later", granted: true } });
    expect((await stored()).items.s_key_numbers!.views).toBeUndefined();
    // The refusal comes with the room as it is now, so the tab shows the try it kept under the item.
    const triedItem = itemOf((later.body as RoomRead).room, "s_key_numbers");
    expect(triedItem.viewsTried).toEqual({ at: NOW.toISOString(), state: "failed" });
    expect(viewsItemLines(triedItem, NOW.getTime(), false)).toEqual({ lines: [ROOM_VIEWS_WORDS.failed], when: [ROOM_VIEWS_WORDS.notChecked, ROOM_VIEWS_WORDS.tried("just now")] });
    answers.list = LISTED;
    const r = await again("s_key_numbers");
    expect(r.status).toBe(200);
    expect(itemOf((r.body as RoomRead).room, "s_key_numbers").views).toMatchObject({ state: "ok", views: 7, viewers: 3 });
  });

  it("a person's erase takes their id off every item, keeps the totals and who edited it, and leaves another brand alone", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await setItem("s_forecast", "https://papermark.com/view/lnk_deck");
    for (const id of ["s_key_numbers", "s_forecast"]) await checkRoomViews(ACME, [id], deps());
    // A check kept in Fernhill's room that names the same id (as no check could: it isn't a Fernhill person).
    await setItem("s_key_numbers", LINK, "papermark", FERNHILL);
    const fern: RoomViews = { at: NOW.toISOString(), link: LINK, state: "ok", views: 1, viewers: 1, seconds: null, people: [{ person: ada, at: NOW.toISOString(), seconds: null }], others: 0 };
    expect(await recordRoomViews(FERNHILL, [{ itemId: "s_key_numbers", views: fern }], db)).toBe(1);
    const before = await stored();
    expect(await eraseRoomViews(ACME, ada, db)).toBe(2);
    const after = await stored();
    for (const id of ["s_key_numbers", "s_forecast"]) {
      expect(after.items[id]!.views!.people.map((p) => p.person)).toEqual([ben]);
      // Counted with everyone else now.
      expect(after.items[id]!.views).toMatchObject({ views: 7, viewers: 3, others: 2 });
      expect(after.items[id]!.at).toBe(before.items[id]!.at);
    }
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(JSON.stringify(after)).not.toContain(ada);
    expect(JSON.stringify(await stored(FERNHILL))).toContain(ada);
    expect(await eraseRoomViews(ACME, ada, db)).toBe(0);
  });

  it("another link, another tool, or clearing where it lives drops the kept check and the people in it", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    const check = async () => {
      clock = new Date(clock.getTime() + 2 * HOUR);
      await checkRoomViews(ACME, ["s_key_numbers"], deps());
      expect((await stored()).items.s_key_numbers!.views!.people).toHaveLength(2);
    };
    await check();
    // A note or status change keeps it.
    await roomAdminChange(ACME, { op: "item", id: "s_key_numbers", note: "Sent to two funds" }, deps());
    expect((await stored()).items.s_key_numbers!.views).toBeDefined();
    await setItem("s_key_numbers", "https://papermark.com/view/lnk_other");
    expect((await stored()).items.s_key_numbers!.views).toBeUndefined();
    await setItem("s_key_numbers", LINK);
    await check();
    await roomAdminChange(ACME, { op: "item", id: "s_key_numbers", where: "dropbox" }, deps());
    expect((await stored()).items.s_key_numbers!.views).toBeUndefined();
    await setItem("s_key_numbers", LINK);
    await check();
    await roomAdminChange(ACME, { op: "item", id: "s_key_numbers", where: null }, deps());
    expect((await stored()).items.s_key_numbers!.views).toBeUndefined();
  });

  it("picking a file from Drive for a Papermark item drops its last check, its try and the people in them", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    clock = new Date(NOW.getTime() + HOUR);
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "provider_error" }] };
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers).toMatchObject({ views: { state: "ok" }, viewsTried: { state: "failed" } });
    stubDriveEnv();
    const conn = "dcn_aaaaaaaaaaaaaaaaaaaa";
    const file = "1AbCdEfGhIjKlMnOpQrStUv";
    await seedDriveConnection(ACME, db, { id: conn, now: NOW, tokenValidMs: 30 * 24 * HOUR });
    const drive = { transport: driveTransport({ [file]: driveFile(file) }), limit: async () => false, log: () => {} };
    const r = await roomAdminChange(ACME, { op: "pick", id: "s_key_numbers", connectionId: conn, fileId: file }, deps({ drive }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const kept = (await stored()).items.s_key_numbers!;
    expect(kept.where).toBe("google_drive");
    expect(kept.views).toBeUndefined();
    expect(kept.viewsTried).toBeUndefined();
    expect(JSON.stringify(await forTenant(ACME, db).raiseDocs.getById(roomDocId("ten_acme")))).not.toContain(ada);
  });

  it("an erase whose write fails throws, so the erase job stops before the person is deleted", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    db.onBeforeCommit = () => {
      throw new Error("UNAVAILABLE: the write was turned down");
    };
    await expect(eraseRoomViews(ACME, ada, db)).rejects.toThrow("UNAVAILABLE");
    expect(JSON.stringify(await stored())).toContain(ada);
    // No room at all is nothing to erase, not a failure.
    expect(await eraseRoomViews(FERNHILL, ada, db)).toBe(0);
  });

  it("is called by the erase job before the contact is read, before the person is deleted, and once more after the company step", async () => {
    const worker = await readFile("src/lib/crm/eraseWorker.ts", "utf8");
    const call = "await eraseRoomViews(ctx, contactId, db);";
    expect(worker.split(call)).toHaveLength(4);
    expect(worker.indexOf(call)).toBeLessThan(worker.indexOf("if (!contact) {"));
    expect(worker.indexOf(call, worker.indexOf("if (!contact) {"))).toBeLessThan(worker.indexOf("5. Hard-delete the contact record"));
    expect(worker.lastIndexOf(call)).toBeGreaterThan(worker.indexOf("await repo.contacts.delete(contactId)"));
    // After step 6, so one that fails there has skipped nothing a retry (which finds no contact) would miss.
    expect(worker.lastIndexOf(call)).toBeGreaterThan(worker.indexOf("await repo.companies.delete(companyId)"));
    expect(worker.lastIndexOf(call)).toBeLessThan(worker.indexOf("7. PII-free audit"));
    // A product user's erase takes the person off the room as one of the steps that each run even when one
    // before it throws (src/lib/ontology/erase.test.ts tests that).
    const gone = await readFile("src/lib/ontology/erase.ts", "utf8");
    const fn = gone.slice(gone.indexOf("export async function forgetGonePersonHistory"), gone.indexOf("const LEFT_BEHIND_READ"));
    expect(fn).toContain("await everyStep([");
    expect(fn).toContain("await eraseRoomViews(ctx, personId, opts.db);");
  });

  it("a room that doesn't read but names the person stops the erase; a check that doesn't read but names them is dropped", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    const id = roomDocId("ten_acme");
    const raw = db.raw("raise_docs", id) as { items: Record<string, { views: Record<string, unknown> }> };
    // One item's check doesn't read (a count that isn't whole): writing the room as read drops it.
    db.seed("raise_docs", id, { ...raw, items: { ...raw.items, s_key_numbers: { ...raw.items.s_key_numbers!, views: { ...raw.items.s_key_numbers!.views, views: 1.5 } } } });
    expect(await eraseRoomViews(ACME, ada, db)).toBe(1);
    const after = db.raw("raise_docs", id) as { items: Record<string, { views?: unknown }> };
    expect(JSON.stringify(after)).not.toContain(ada);
    expect(after.items.s_key_numbers!.views).toBeUndefined();
    // The room itself doesn't read, and names them: it is written as it is, with that check taken off.
    await setItem("s_cap_table", LINK);
    await checkRoomViews(ACME, ["s_cap_table"], deps());
    const both = db.raw("raise_docs", id) as { items: Record<string, Record<string, unknown>> };
    db.seed("raise_docs", id, { ...both, kit: "not a kit" });
    expect(await eraseRoomViews(ACME, ada, db)).toBe(1);
    const unread = db.raw("raise_docs", id) as { kit: string; items: Record<string, Record<string, unknown>> };
    expect(JSON.stringify(unread)).not.toContain(ada);
    expect(unread.kit).toBe("not a kit");
    expect(unread.items.s_cap_table!.views).toBeUndefined();
    expect(unread.items.s_cap_table).toMatchObject({ link: LINK, where: "papermark" });
    expect(unread.items.s_key_numbers).toEqual(both.items.s_key_numbers);
    // One that doesn't read and doesn't name them is nothing to erase.
    expect(await eraseRoomViews(ACME, gone, db)).toBe(0);
    // Only when that write fails, or its items can't be written, does the erase throw, so the job stops before the person goes.
    db.seed("raise_docs", id, { ...both, kit: "not a kit" });
    db.onBeforeCommit = () => {
      throw new Error("UNAVAILABLE: the write was turned down");
    };
    await expect(eraseRoomViews(ACME, ada, db)).rejects.toBeInstanceOf(RoomNamesErasedPerson);
    expect(JSON.stringify(db.raw("raise_docs", id))).toContain(ada);
    db.seed("raise_docs", id, { ...both, kit: "not a kit", items: `a room naming ${ada}` });
    await expect(eraseRoomViews(ACME, ada, db)).rejects.toBeInstanceOf(RoomNamesErasedPerson);
  });
});

describe("matching an item to a Papermark link", () => {
  it("reads both sides the same way: host in lower case without www., no trailing slash, query or hash", () => {
    expect(papermarkLinkKey("https://WWW.Papermark.com/view/lnk_deck/?utm_source=x#top")).toBe("papermark.com/view/lnk_deck");
    expect(papermarkLinkKey("https://papermark.com/view/lnk_deck")).toBe("papermark.com/view/lnk_deck");
    expect(papermarkLinkKey("https://docs.acme.example.test/Seed-Deck/")).toBe("docs.acme.example.test/Seed-Deck");
    expect(papermarkLinkKey("not a link")).toBeNull();
    expect(papermarkViewId("https://www.papermark.io/view/lnk_deck/")).toBe("lnk_deck");
    expect(papermarkViewId("https://papermark.com/view/lnk_deck/d/doc_1")).toBe("lnk_deck");
    expect(papermarkViewId("https://papermark.com/views/lnk_deck")).toBeNull();
    expect(papermarkViewId("https://docs.acme.example.test/seed-deck")).toBeNull();
  });

  const listOf = (rows: Array<{ link: string; url: string }>): UseResult => ({
    reads: [readOf(rows.map((r) => ({ keys: { link: r.link, url: r.url, target: "document", document: "doc_1", dataroom: null }, m: {} })))],
    failed: [],
  });
  const found = async (itemLink: string) => {
    await setItem("s_key_numbers", itemLink);
    asks = [];
    clock = new Date(clock.getTime() + 2 * HOUR);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    return { state: (await stored()).items.s_key_numbers!.views?.state, id: asks.find((a) => a.measures.length)?.id };
  };

  it("finds an item whatever its capitals, www., trailing slash, query or hash, on papermark.com, papermark.io or a custom domain", async () => {
    answers.list = listOf([
      { link: "lnk_deck", url: "https://papermark.com/view/lnk_deck/" },
      { link: "lnk_io", url: "https://www.papermark.io/view/lnk_io" },
      { link: "lnk_own", url: "https://Docs.Acme.example.test/seed-deck" },
    ]);
    expect(await found("https://WWW.papermark.com/view/lnk_deck?ref=mail")).toEqual({ state: "ok", id: "lnk_deck" });
    expect(await found("https://papermark.io/view/lnk_io/#page=2")).toEqual({ state: "ok", id: "lnk_io" });
    expect(await found("https://www.docs.acme.example.test/seed-deck/")).toEqual({ state: "ok", id: "lnk_own" });
    // The path is matched as it is: another slug is another link.
    expect(await found("https://docs.acme.example.test/Seed-Deck-2")).toEqual({ state: "not_listed", id: undefined });
  });

  it("falls back to the link id in a /view/ address, as when Papermark lists the link on another host", async () => {
    answers.list = listOf([{ link: "lnk_deck", url: "https://papermark.com/view/lnk_deck" }]);
    expect(await found("https://papermark.io/view/lnk_deck")).toEqual({ state: "ok", id: "lnk_deck" });
    expect(await found("https://docs.acme.example.test/view/lnk_deck")).toEqual({ state: "ok", id: "lnk_deck" });
    expect(await found("https://papermark.io/view/lnk_gone")).toEqual({ state: "not_listed", id: undefined });
  });

  it("asks nothing about a link to one document inside a data room, keeps no one, and says to add the room's own link", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "true");
    const DOC_IN_ROOM = "https://papermark.com/view/lnk_room/d/doc_model";
    expect(papermarkRoomDocument(DOC_IN_ROOM)).toBe(true);
    expect(papermarkRoomDocument("https://papermark.com/view/lnk_room/d/doc_model/")).toBe(true);
    expect(papermarkRoomDocument(ROOM_LINK)).toBe(false);
    expect(papermarkRoomDocument("not a link")).toBe(false);
    // The deck Ada opened is checked as before; the financial model is one document in the data room.
    await setItem("s_forecast", DOC_IN_ROOM);
    // It is due at once, without taking the round's one place.
    expect(staleViews(await stored(), NOW, undefined, true)).toEqual(["s_forecast", "s_key_numbers"]);
    asks = [];
    const round = await checkRoomViews(ACME, ["s_forecast", "s_key_numbers"], deps());
    expect(round).toMatchObject({ recorded: 2, failed: 0 });
    // The deck's list, totals and people: nothing for the document in the room.
    expect(asks.filter((a) => a.id === "lnk_room")).toEqual([]);
    expect(asks).toHaveLength(3);
    expect((await stored()).items.s_forecast!.views).toEqual({ at: NOW.toISOString(), link: DOC_IN_ROOM, state: "in_room", views: null, viewers: null, seconds: null, people: [], others: 0 });
    // Never due again.
    expect(staleViews(await stored(), new Date(NOW.getTime() + 2 * HOUR), undefined, true)).toEqual(["s_key_numbers"]);
    read.mockClear();
    await recordRoomViews(ACME, [{ itemId: "s_forecast", views: { at: NOW.toISOString(), link: DOC_IN_ROOM, state: "ok", views: 9, viewers: 4, seconds: 10, people: [{ person: ada, at: NOW.toISOString(), seconds: 30 }], others: 3 } }], db);
    // A check kept before this (the whole room's viewers) shows none of it, on the tab, a person's page or for Vizzy.
    const shown = itemOf(await tab(), "s_forecast");
    expect(shown.views).toMatchObject({ state: "in_room", views: null, people: [], others: 0 });
    expect(viewsLines(shown.views!, NOW.getTime(), true)).toEqual([ROOM_VIEWS_WORDS.inRoom]);
    expect(openedBy(roomView(await stored(), undefined, { views: true, people: true }), ada).map((o) => o.item)).not.toContain(shown.name);
    const vizzy = (await roomAgentRead(ACME, deps())).body as RoomForVizzy;
    expect(vizzy.items.find((i) => i.id === "s_forecast")!.opened).toEqual([ROOM_VIEWS_WORDS.inRoom]);
    // While no one is named, the data room's own link would show nothing either: no promise of names.
    expect(viewsLines(shown.views!, NOW.getTime(), false)).toEqual([ROOM_VIEWS_WORDS.inRoomNoNames]);
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    expect(((await roomAgentRead(ACME, deps())).body as RoomForVizzy).items.find((i) => i.id === "s_forecast")!.opened).toEqual([ROOM_VIEWS_WORDS.inRoomNoNames]);
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    // The next check replaces it, alone in a round, with no call at all.
    clock = new Date(NOW.getTime() + 2 * HOUR);
    await checkRoomViews(ACME, ["s_forecast"], deps());
    expect(read).not.toHaveBeenCalled();
    expect((await stored()).items.s_forecast!.views).toMatchObject({ state: "in_room", people: [], others: 0 });
    expect(JSON.stringify((await stored()).items.s_forecast)).not.toContain(ada);
  });

  it("checks a hidden link to a document inside a data room too, so a check kept on it before loses its people", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    const DOC_IN_ROOM = "https://papermark.com/view/lnk_room/d/doc_model";
    await setItem("s_forecast", DOC_IN_ROOM);
    expect((await roomAdminChange(ACME, { op: "hide", id: "s_forecast" }, deps())).status).toBe(200);
    // A check kept before the link was one (the whole room's viewers), naming Ada.
    await recordRoomViews(ACME, [{ itemId: "s_forecast", views: { at: NOW.toISOString(), link: DOC_IN_ROOM, state: "ok", views: 9, viewers: 4, seconds: 10, people: [{ person: ada, at: NOW.toISOString(), seconds: 30 }], others: 3, withPeople: true } }], db);
    clock = new Date(NOW.getTime() + 2 * HOUR);
    const due = staleViews(await stored(), clock, undefined, true);
    expect(due).toContain("s_forecast");
    read.mockClear();
    await checkRoomViews(ACME, due, deps());
    expect(read.mock.calls.filter((c) => (c[2] as UseAsk).id === "lnk_room")).toEqual([]);
    expect((await stored()).items.s_forecast!.views).toEqual({ at: clock.toISOString(), link: DOC_IN_ROOM, state: "in_room", views: null, viewers: null, seconds: null, people: [], others: 0 });
    expect(JSON.stringify((await stored()).items.s_forecast)).not.toContain(ada);
    // Once it says so, it is never due again, hidden or not.
    expect(staleViews(await stored(), new Date(clock.getTime() + 2 * HOUR), undefined, true)).not.toContain("s_forecast");
  });

  it("reads a data room link whatever the capitals Papermark gives its target in", async () => {
    answers.list = { reads: [readOf([{ keys: { link: "lnk_room", url: ROOM_LINK, target: "DataRoom", document: null, dataroom: "dr_1" }, m: {} }])], failed: [] };
    expect(await found(ROOM_LINK)).toEqual({ state: "ok", id: undefined });
    expect((await stored()).items.s_key_numbers!.views).toMatchObject({ views: null, viewers: null, dataroom: true });
    // It says a data room link keeps no totals.
    expect(viewsLines(itemOf(await tab(), "s_key_numbers").views!, NOW.getTime(), false)).toEqual([ROOM_VIEWS_WORDS.noTotals]);
    // On a check that asked who opened it and named no one, it says to turn on Require email only when
    // some views named no one, as for a document link.
    const W = ROOM_VIEWS_WORDS;
    const dr = { state: "ok" as const, views: null, viewers: null, people: [], others: 0, dataroom: true, withPeople: true, unnamed: true };
    expect(viewsLines(dr, NOW.getTime(), true)).toEqual([W.noTotals, W.needsEmail]);
    expect(viewsLines({ ...dr, unnamed: false }, NOW.getTime(), true)).toEqual([W.noTotals]);
    expect(viewsLines({ ...dr, withPeople: false }, NOW.getTime(), true)).toEqual([W.noTotals]);
    expect(viewsLines({ ...dr, others: 2 }, NOW.getTime(), true)).toEqual([W.noTotals, W.outside(2)]);
    expect(viewsLines(dr, NOW.getTime(), false)).toEqual([W.noTotals]);
    // A check kept before that was known: nothing to go on for a data room link; its count for a document link.
    expect(viewsLines({ ...dr, unnamed: null }, NOW.getTime(), true)).toEqual([W.noTotals]);
    const doc = { state: "ok" as const, views: 7, viewers: 3, people: [], others: 0, withPeople: true };
    expect(viewsLines({ ...doc, unnamed: null }, NOW.getTime(), true)).toEqual([W.opened(7, 3), W.needsEmail]);
    expect(viewsLines({ ...doc, unnamed: false }, NOW.getTime(), true)).toEqual([W.opened(7, 3)]);
    expect(viewsLines({ ...doc, unnamed: true }, NOW.getTime(), true)).toEqual([W.opened(7, 3), W.needsEmail]);
  });

  it("keeps whether some views named no one, and says to turn on Require email only then, a data room link too", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    answers.list = { reads: [readOf([{ keys: { link: "lnk_room", url: ROOM_LINK, target: "dataroom", document: null, dataroom: "dr_1" }, m: {} }])], failed: [] };
    await setItem("s_cap_table", ROOM_LINK);
    // No views at all: nothing to say beyond the missing totals.
    answers.people = { reads: [readOf([], { stream: "link_views" })], failed: [] };
    await checkRoomViews(ACME, ["s_cap_table"], deps());
    expect((await stored()).items.s_cap_table!.views).toMatchObject({ withPeople: true, unnamed: false, dataroom: true });
    expect(viewsLines(itemOf(await tab(), "s_cap_table").views!, NOW.getTime(), true)).toEqual([ROOM_VIEWS_WORDS.noTotals]);
    // Views by visitors who typed no email: Papermark's rows that name nobody are left out, with a note.
    clock = new Date(NOW.getTime() + 2 * HOUR);
    answers.people = { reads: [readOf([], { stream: "link_views", notes: [unnamedNote] })], failed: [] };
    await checkRoomViews(ACME, ["s_cap_table"], deps());
    expect((await stored()).items.s_cap_table!.views).toMatchObject({ withPeople: true, unnamed: true });
    expect(viewsLines(itemOf(await tab(), "s_cap_table").views!, NOW.getTime(), true)).toEqual([ROOM_VIEWS_WORDS.noTotals, ROOM_VIEWS_WORDS.needsEmail]);
    // It is about people: personal data off clears it with the rest.
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    await tab();
    expect((await stored()).items.s_cap_table!.views!.unnamed).toBeUndefined();
  });
});

describe("a check that can't finish", () => {
  it("keeps a try beside the last check, so an item that keeps failing goes behind the rest", async () => {
    for (const id of ["s_cap_table", "s_forecast", "s_founder_bios"]) await setItem(id, LINK);
    expect(staleViews(await stored(), NOW)).toEqual(["s_key_numbers", "s_cap_table", "s_forecast"]);
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "provider_error" }] };
    const round = await checkRoomViews(ACME, staleViews(await stored(), NOW), deps());
    expect(round).toMatchObject({ recorded: 3, failed: 3, stopped: null });
    const after = await stored();
    expect(after.items.s_key_numbers!.viewsTried).toEqual({ at: NOW.toISOString(), link: LINK, state: "failed" });
    // Within the hour only the one never tried is due; after it, the one never tried still goes first.
    expect(staleViews(after, new Date(NOW.getTime() + HOUR / 2))).toEqual(["s_founder_bios"]);
    expect(staleViews(after, new Date(NOW.getTime() + 2 * HOUR))).toEqual(["s_founder_bios", "s_key_numbers", "s_cap_table"]);
    // The tab says it couldn't read Papermark, and when it last tried, with no check yet.
    const shown = itemOf(await tab(), "s_key_numbers");
    expect(shown.views).toBeNull();
    expect(viewsItemLines(shown, NOW.getTime(), false)).toEqual({ lines: [ROOM_VIEWS_WORDS.failed], when: [ROOM_VIEWS_WORDS.notChecked, ROOM_VIEWS_WORDS.tried("just now")] });
    // A check that finishes later drops the try.
    answers.totals = TOTALS;
    clock = new Date(NOW.getTime() + 2 * HOUR);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers!.viewsTried).toBeUndefined();
    expect(itemOf(await tab(), "s_key_numbers").viewsTried).toBeNull();
    // A try older than the last check is left out.
    expect(await recordRoomViews(ACME, [{ itemId: "s_key_numbers", tried: { at: NOW.toISOString(), link: LINK, state: "failed" } }], db)).toBe(0);
  });

  it("shows a try after the last check under its lines, and Not checked yet for an item never checked", async () => {
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    clock = new Date(NOW.getTime() + 2 * HOUR);
    answers.list = { reads: [readOf([], { more: true })], failed: [] };
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    const shown = itemOf(await tab(), "s_key_numbers");
    const nowMs = clock.getTime();
    expect(viewsItemLines(shown, nowMs, false).lines).toEqual([ROOM_VIEWS_WORDS.opened(7, 3), ROOM_VIEWS_WORDS.cutShort]);
    expect(viewsItemLines(shown, nowMs, false).when).toEqual([ROOM_VIEWS_WORDS.checked("2 hours ago"), ROOM_VIEWS_WORDS.tried("just now")]);
    await setItem("s_cap_table", ROOM_LINK);
    const fresh = itemOf(await tab(), "s_cap_table");
    expect(fresh).toMatchObject({ where: "papermark", views: null, viewsTried: null });
    expect(viewsItemLines(fresh, nowMs, false)).toEqual({ lines: [], when: [ROOM_VIEWS_WORDS.notChecked] });
  });

  it("stops a round at the first answer that says to slow down, leaving the rest untried", async () => {
    for (const id of ["s_cap_table", "s_forecast"]) await setItem(id, LINK);
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "rate_limited" }] };
    const round = await checkRoomViews(ACME, ["s_key_numbers", "s_cap_table", "s_forecast"], deps());
    expect(round).toEqual({ recorded: 1, failed: 1, stopped: "slow_down", failures: [{ itemId: "s_key_numbers", state: "failed", code: "rate_limited" }] });
    // The list, then one totals read: nothing more.
    expect(read).toHaveBeenCalledTimes(2);
    const after = await stored();
    expect(after.items.s_cap_table!.viewsTried).toBeUndefined();
    expect(staleViews(after, new Date(NOW.getTime() + 60_000))).toEqual(["s_cap_table", "s_forecast"]);
    // One background round a brand a minute.
    expect(ROOM_VIEWS_LIMIT.burstLimit).toBe(1);
  });

  it("keeps no try when our own limiter says busy: the round stops and the item stays due, to go first next time", async () => {
    for (const id of ["s_cap_table", "s_forecast"]) await setItem(id, LINK);
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "busy" }] };
    const round = await checkRoomViews(ACME, ["s_key_numbers", "s_cap_table", "s_forecast"], deps());
    expect(round).toEqual({ recorded: 0, failed: 1, stopped: "slow_down", failures: [{ itemId: "s_key_numbers", state: "failed", code: "busy" }] });
    expect(read).toHaveBeenCalledTimes(2);
    const after = await stored();
    for (const id of ["s_key_numbers", "s_cap_table", "s_forecast"]) expect(after.items[id]!.viewsTried, id).toBeUndefined();
    expect(staleViews(after, new Date(NOW.getTime() + 60_000))).toEqual(["s_key_numbers", "s_cap_table", "s_forecast"]);
    // Check again says to try in a minute.
    const busy = await roomAdminChange(ACME, { op: "views", id: "s_key_numbers" }, deps());
    expect(busy).toMatchObject({ status: 503, body: { error: "views_later" } });
    // The room comes with it, with no try under the item.
    expect(itemOf((busy.body as RoomRead).room, "s_key_numbers").viewsTried).toBeNull();
  });

  it("keeps a try that waits 10 minutes, not an hour, when YouGrow's own lookup of who is in the brand fails, so another item is checked meanwhile", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await setItem("s_cap_table", LINK);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    clock = new Date(NOW.getTime() + HOUR / 2);
    await checkRoomViews(ACME, ["s_cap_table"], deps());
    const before = (await stored()).items.s_key_numbers!;
    // Both are due later; the one checked first goes first, alone while people are named.
    const t = NOW.getTime() + 2 * HOUR;
    clock = new Date(t);
    expect(staleViews(await stored(), clock, undefined, true)).toEqual(["s_key_numbers"]);
    answers.people = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "people_unavailable" }] };
    const round = await checkRoomViews(ACME, staleViews(await stored(), clock, undefined, true), deps());
    expect(round).toMatchObject({ recorded: 1, failed: 1, failures: [{ itemId: "s_key_numbers", state: "people_unavailable", code: "people_unavailable" }] });
    const after = await stored();
    // The last check stays; the try beside it says what happened.
    expect(after.items.s_key_numbers!.views).toEqual(before.views);
    expect(after.items.s_key_numbers!.viewsTried).toEqual({ at: clock.toISOString(), link: LINK, state: "people_unavailable" });
    expect(viewsItemLines(itemOf(await tab(), "s_key_numbers"), t, true).lines.at(-1)).toBe(ROOM_VIEWS_WORDS.peopleTried);
    // The next round checks the other item.
    answers.people = PEOPLE;
    clock = new Date(t + 60_000);
    expect(staleViews(await stored(), clock, undefined, true)).toEqual(["s_cap_table"]);
    await checkRoomViews(ACME, ["s_cap_table"], deps());
    expect((await stored()).items.s_cap_table!.views!.at).toBe(clock.toISOString());
    // It comes back after 10 minutes, not an hour.
    expect(staleViews(await stored(), new Date(t + 9 * 60_000), undefined, true)).toEqual([]);
    expect(staleViews(await stored(), new Date(t + 10 * 60_000 + 1), undefined, true)).toEqual(["s_key_numbers"]);
    // Check again says so, with the try under the item; its words name YouGrow's own check, not Papermark.
    answers.people = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "people_unavailable" }] };
    clock = new Date(t + 20 * 60_000);
    const again = await roomAdminChange(ACME, { op: "views", id: "s_key_numbers" }, deps());
    expect(again).toMatchObject({ status: 503, body: { error: "views_people" } });
    expect(itemOf((again.body as RoomRead).room, "s_key_numbers").viewsTried).toEqual({ at: clock.toISOString(), state: "people_unavailable" });
    expect(ROOM_MESSAGES.views_people).not.toContain("shown");
    expect(ROOM_MESSAGES.views_people).not.toContain("Papermark");
    expect(ROOM_VIEWS_WORDS.peopleTried).not.toContain("Papermark");
  });

  it("Check again says what happened: too many requests, slow, paused, people, a list cut short, or another refusal", async () => {
    const again = () => roomAdminChange(ACME, { op: "views", id: "s_key_numbers" }, deps());
    const triedOf = (r: { body: unknown }) => itemOf((r.body as RoomRead).room, "s_key_numbers").viewsTried?.state;
    answers.list = { reads: [readOf([], { more: true })], failed: [] };
    const cut = await again();
    expect(cut).toMatchObject({ status: 409, body: { error: "views_cut_short" } });
    expect(triedOf(cut)).toBe("cut_short");
    answers.list = LISTED;
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "token_refused" }] };
    const refused = await again();
    expect(refused).toMatchObject({ status: 502, body: { error: "views_failed" } });
    expect(triedOf(refused)).toBe("failed");
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "timeout" }] };
    const slow = await again();
    expect(slow).toMatchObject({ status: 503, body: { error: "views_slow" } });
    expect(triedOf(slow)).toBe("failed");
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "address_private" }] };
    const privateAddress = await again();
    expect(privateAddress).toMatchObject({ status: 503, body: { error: "views_slow" } });
    expect(triedOf(privateAddress)).toBe("failed");
    expect(viewsRefusal({ state: "failed", code: "network" })).toEqual({ status: 503, body: { error: "views_slow" } });
    expect(viewsRefusal({ state: "failed", code: "address_private" })).toEqual({ status: 503, body: { error: "views_slow" } });
    expect(viewsRefusal({ state: "failed", code: "busy" })).toEqual({ status: 503, body: { error: "views_later" } });
    expect(viewsRefusal({ state: "failed", code: "paused" })).toEqual({ status: 409, body: { error: "views_paused" } });
    expect(viewsRefusal({ state: "failed", code: "people_unavailable" })).toEqual({ status: 503, body: { error: "views_people" } });
    expect(viewsRefusal({ state: "failed", code: null })).toEqual({ status: 502, body: { error: "views_failed" } });
    for (const e of ["views_cut_short", "views_failed", "views_slow", "views_later", "views_paused", "views_people"]) expect(ROOM_MESSAGES[e], e).toBeTruthy();
    expect(ROOM_MESSAGES.views_later).not.toContain("refused");
  });
});

describe("what a check keeps", () => {
  it("reads up to 500 views for who opened it, and says the list may go on when Papermark has more", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    answers.people = { reads: [{ ...PEOPLE.reads[0]!, more: true }], failed: [] };
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect(asks.find((a) => a.shape === "events")).toMatchObject({ limit: LIVE_LIMITS.maxListRows });
    // The help says a check reads a link's newest 500 views: what the manifest's pages for who opened a link hold.
    const linkViews = papermarkManifest.produces.find((p) => p.stream === "link_views")!;
    expect(linkViews.mcp?.cursor?.maxPages).toBe(5);
    expect(rowsCapOf(linkViews)).toBe(500);
    expect(LIVE_LIMITS.maxListRows).toBe(rowsCapOf(linkViews));
    expect((await stored()).items.s_key_numbers!.views!.more).toBe(true);
    const lines = viewsLines(itemOf(await tab(), "s_key_numbers").views!, NOW.getTime(), true);
    expect(lines.at(-1)).toBe(ROOM_VIEWS_WORDS.peopleMore);
    // With personal data off it isn't said.
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    expect(itemOf(await tab(), "s_key_numbers").views!.more).toBe(false);
  });

  it("leaves out a person deleted while the check ran, counted with everyone else", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    const erasing = vi.fn(async (ctx: unknown, use: string, ask: UseAsk) => {
      const r = await read(ctx, use, ask);
      if (ask.shape === "events") await forTenant(ACME, db).contacts.update(ben, { status: "deleted" } as never);
      return r;
    });
    await checkRoomViews(ACME, ["s_key_numbers"], deps({ read: erasing as never }));
    const kept = (await stored()).items.s_key_numbers!.views!;
    expect(kept.people.map((p) => p.person)).toEqual([ada]);
    expect(kept.others).toBe(2);
    expect(JSON.stringify(kept)).not.toContain(ben);
  });

  it("takes off a person deleted after the read before the write, and before it commits", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    // Inside the write itself, after its read of the room: Ada's erase deletes her contact.
    db.onBeforeCommit = async () => {
      await forTenant(ACME, db).contacts.delete(ada);
    };
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect(db.onBeforeCommit).toBeUndefined();
    const kept = (await stored()).items.s_key_numbers!.views!;
    // Read again after the write, she is gone: her id comes off at once. Ben stays.
    expect(kept.people.map((p) => p.person)).toEqual([ben]);
    expect(JSON.stringify(db.raw("raise_docs", roomDocId("ten_acme")))).not.toContain(ada);
  });

  it("after the write, takes anyone it can't read off what it wrote, and tries a failed erase once more before the round fails with it", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    const adaUnread = () => {
      db.getFails = (col, id) => col === "contacts" && id === ada;
    };
    // Read before the write, then not after it: she comes off at once.
    db.onBeforeCommit = adaUnread;
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    db.getFails = undefined;
    expect((await stored()).items.s_key_numbers!.views!.people.map((p) => p.person)).toEqual([ben]);
    // The erase fails once: tried again, it goes through.
    const turnedDown = () => {
      throw new Error("UNAVAILABLE: the write was turned down");
    };
    clock = new Date(NOW.getTime() + 2 * HOUR);
    db.onBeforeCommit = () => {
      adaUnread();
      db.onBeforeCommit = turnedDown;
    };
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    db.getFails = undefined;
    expect(JSON.stringify(await stored())).not.toContain(ada);
    // It fails twice: the round fails with it, so the check is never left naming her quietly.
    clock = new Date(NOW.getTime() + 4 * HOUR);
    db.onBeforeCommit = () => {
      adaUnread();
      db.onBeforeCommit = () => {
        db.onBeforeCommit = turnedDown;
        turnedDown();
      };
    };
    await expect(checkRoomViews(ACME, ["s_key_numbers"], deps())).rejects.toThrow("UNAVAILABLE");
    db.getFails = undefined;
    db.onBeforeCommit = undefined;
  });

  it("after the write, someone whose read fails twice comes off only the items this round wrote; one read on the second try stays", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await setItem("s_cap_table", LINK);
    // Ada is confirmed on both items by earlier checks.
    for (const id of ["s_key_numbers", "s_cap_table"]) await checkRoomViews(ACME, [id], deps());
    const before = await stored();
    for (const id of ["s_key_numbers", "s_cap_table"]) expect(before.items[id]!.views!.people.map((p) => p.person), id).toEqual([ada, ben]);
    // A round checks the first; after its write, every read of her fails.
    let reads = 0;
    db.onBeforeCommit = () => {
      db.getFails = (col, id) => col === "contacts" && id === ada && ++reads > 0;
    };
    clock = new Date(NOW.getTime() + 2 * HOUR);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    db.getFails = undefined;
    // Read, then read once more.
    expect(reads).toBe(2);
    const after = await stored();
    expect(after.items.s_key_numbers!.views!.people.map((p) => p.person)).toEqual([ben]);
    // Nothing says she went: the other item keeps her.
    expect(after.items.s_cap_table!.views!.people.map((p) => p.person)).toEqual([ada, ben]);
    expect(after.items.s_cap_table!.views).toEqual(before.items.s_cap_table!.views);
    // A read that fails once and works the second time keeps her on what the round wrote.
    let once = 0;
    db.onBeforeCommit = () => {
      db.getFails = (col, id) => col === "contacts" && id === ada && once++ === 0;
    };
    clock = new Date(NOW.getTime() + 4 * HOUR);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    db.getFails = undefined;
    expect((await stored()).items.s_key_numbers!.views!.people.map((p) => p.person)).toEqual([ada, ben]);
  });

  it("after the write, leaves someone it can't read on an item whose new check was kept as a try: the earlier check still names her", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    const before = (await stored()).items.s_key_numbers!.views!;
    expect(before.people.map((p) => p.person)).toEqual([ada, ben]);
    // Totals that aren't whole: the new check doesn't read, so it is kept as a failed try.
    answers.totals = { reads: [readOf([{ keys: { link: "lnk_deck" }, m: { pmLinkViews: 7.5, pmLinkViewers: 3, pmViewSeconds: 1 } }], { stream: "link_totals" })], failed: [] };
    db.onBeforeCommit = () => {
      db.getFails = (col, id) => col === "contacts" && id === ada;
    };
    clock = new Date(NOW.getTime() + 2 * HOUR);
    const round = await checkRoomViews(ACME, ["s_key_numbers"], deps());
    db.getFails = undefined;
    expect(round.recorded).toBe(1);
    const after = (await stored()).items.s_key_numbers!;
    expect(after.viewsTried).toEqual({ at: clock.toISOString(), link: LINK, state: "failed" });
    expect(after.views).toEqual(before);
  });

  it("keeps a failed try, not the check, when a check doesn't read as kept", async () => {
    const bad = { at: NOW.toISOString(), link: LINK, state: "ok", views: 1.5, viewers: 1, seconds: null, people: [], others: 0 } as unknown as RoomViews;
    expect(await recordRoomViews(ACME, [{ itemId: "s_key_numbers", views: bad }], db)).toBe(1);
    expect((await stored()).items.s_key_numbers!.views).toBeUndefined();
    expect((await stored()).items.s_key_numbers!.viewsTried).toEqual({ at: NOW.toISOString(), link: LINK, state: "failed" });
    // So it waits its hour, behind the rest, and the tab says the last check couldn't read Papermark.
    expect(staleViews(await stored(), NOW)).not.toContain("s_key_numbers");
    expect(viewsItemLines(itemOf(await tab(), "s_key_numbers"), NOW.getTime(), false).lines).toEqual([ROOM_VIEWS_WORDS.failed]);
    const wrong = { at: NOW.toISOString(), link: LINK, state: "lost" } as never;
    expect(await recordRoomViews(ACME, [{ itemId: "s_key_numbers", tried: wrong }], db)).toBe(0);
  });

  it("treats a check that still names people as due while personal data is off, so the next open clears them", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect(staleViews(await stored(), NOW)).not.toContain("s_key_numbers");
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    expect(staleViews(await stored(), NOW)).toContain("s_key_numbers");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers!.views!.people).toEqual([]);
    expect(staleViews(await stored(), NOW)).not.toContain("s_key_numbers");
  });

  it("a check made with personal data off is due once it is on, and never says to turn on Require email", async () => {
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers!.views!.withPeople).toBeUndefined();
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    // It didn't ask who opened it, so no one named means nothing yet.
    const shown = itemOf(await tab(), "s_key_numbers");
    expect(shown.views).toMatchObject({ withPeople: false, people: [] });
    expect(viewsLines(shown.views!, NOW.getTime(), true)).toEqual([ROOM_VIEWS_WORDS.opened(7, 3)]);
    expect(staleViews(await stored(), NOW)).toEqual(["s_key_numbers"]);
    // The next check asks, and it isn't due again for an hour.
    answers.people = { reads: [readOf([], { stream: "link_views", unmatchedPeople: 3 })], failed: [] };
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers!.views!.withPeople).toBe(true);
    expect(staleViews(await stored(), NOW)).toEqual([]);
    // A try that failed within the hour still holds it back.
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "provider_error" }] };
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    clock = new Date(NOW.getTime() + 2 * HOUR);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    answers.totals = TOTALS;
    await recordRoomViews(ACME, [{ itemId: "s_key_numbers", views: { at: clock.toISOString(), link: LINK, state: "ok", views: 7, viewers: 3, seconds: null, people: [], others: 0 } }], db);
    await recordRoomViews(ACME, [{ itemId: "s_key_numbers", tried: { at: new Date(clock.getTime() + 60_000).toISOString(), link: LINK, state: "failed" } }], db);
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    expect(staleViews(await stored(), new Date(clock.getTime() + 2 * 60_000))).toEqual([]);
    expect(staleViews(await stored(), new Date(clock.getTime() + 2 * HOUR))).toEqual(["s_key_numbers"]);
  });

  it("says when some times couldn't be read, as when a timing call met a limit", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    answers.people = { reads: [{ ...PEOPLE.reads[0]!, notes: [detailFailedNote("Papermark")] }], failed: [] };
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers!.views!.untimed).toBe(true);
    const lines = viewsLines(itemOf(await tab(), "s_key_numbers").views!, NOW.getTime(), true);
    expect(lines).toContain(ROOM_VIEWS_WORDS.untimed);
    // Not said with personal data off, when no one is shown.
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    expect(itemOf(roomView(await stored(), undefined, { views: true }), "s_key_numbers").views!.untimed).toBe(false);
  });

  it("shows no time for a view Papermark didn't time", () => {
    expect(durationWords(0)).toBe("");
    expect(durationWords(0.2)).toBe("");
    expect(durationWords(null)).toBe("");
    expect(durationWords(40)).toBe("40 sec");
    expect(ROOM_VIEWS_WORDS.personItem("Pitch deck", "2 days ago", durationWords(0))).toBe("Pitch deck 2 days ago");
  });
});

describe("a round from the Room tab", () => {
  it("opening the tab schedules a round after the response that checks the stale items, within the brand's limit", async () => {
    for (const id of ["s_cap_table", "s_forecast"]) await setItem(id, LINK);
    const tasks: Array<() => Promise<unknown>> = [];
    const schedule = (t: () => Promise<unknown>) => tasks.push(t);
    const res = await roomRead(ACME, deps({ checkFiles: true, schedule, limited: async () => false }));
    // The response shows the room as it was; the round runs after it.
    expect(itemOf((res.body as RoomRead).room, "s_key_numbers").views).toBeNull();
    expect(tasks).toHaveLength(1);
    await tasks[0]!();
    const after = await stored();
    for (const id of ["s_key_numbers", "s_cap_table", "s_forecast"]) expect(after.items[id]!.views, id).toMatchObject({ state: "ok", views: 7 });
    expect(asks.filter((a) => a.shape === "records")).toHaveLength(1);
    // Nothing stale now: the next open schedules nothing.
    tasks.length = 0;
    await roomRead(ACME, deps({ checkFiles: true, schedule, limited: async () => false }));
    expect(tasks).toHaveLength(0);
    // Past the brand's limit, a round reads nothing.
    clock = new Date(NOW.getTime() + 2 * HOUR);
    read.mockClear();
    await roomRead(ACME, deps({ checkFiles: true, schedule, limited: async () => true }));
    await Promise.all(tasks.map((t) => t()));
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps the brand's own limit when none is passed in: a second round in a minute does nothing", async () => {
    const run = async () => {
      let task: (() => Promise<unknown>) | null = null;
      checkViewsInBackground(ACME, await stored(), { ...deps(), schedule: (t: () => Promise<unknown>) => (task = t) });
      await (task as (() => Promise<unknown>) | null)?.();
    };
    await run();
    expect(read).toHaveBeenCalledTimes(2);
    clock = new Date(NOW.getTime() + 2 * HOUR);
    await run();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
