import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { deterministicContactId } from "@/lib/crm/identifiers";
import type { UseAsk, UseRead, UseResult } from "@/lib/connectors/byUse";
import { ACME, FERNHILL, NOW } from "@/lib/raise/docs/testing/fixtures";
import { roomAdminChange, roomRead, type RoomRead } from "./api";
import { ROOM_VIEWS_BATCH, UNNAMED_PERSON, checkRoomViews, checkViewsInBackground, staleViews, viewersOf, withViewerNames } from "./papermark";
import { eraseRoomViews, readRoom, recordRoomViews, roomDocId } from "./store";
import { roomView, type RoomItemView, type RoomViews } from "./types";
import { roomAgentRead, type RoomForVizzy } from "./vizzy";
import { ROOM_VIEWS_WORDS, viewsLines } from "./words";

// Who opened the data room's Papermark links: matched by the item's exact link, totals read for a
// document link, the brand's own people (by id) only with personal data on, anyone else counted,
// and each check kept without changing who edited the item. Papermark is never called: a fake read
// by use answers as the connector does. Every brand, person and link is made up.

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
    expect(round).toEqual({ recorded: 1, failed: 0, stopped: null });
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

  it("with personal data on, keeps each of the brand's people by id with their last time, views and latest seconds, and counts the rest", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect(asks.find((a) => a.shape === "events")).toMatchObject({ personal: true, id: "lnk_deck", by: "person" });
    const kept = (await stored()).items.s_key_numbers!.views!;
    expect(kept.people).toEqual([
      { person: ada, at: "2026-11-24T09:00:00.000Z", views: 2, seconds: 240 },
      { person: ben, at: "2026-11-19T09:00:00.000Z", views: 1, seconds: 60 },
    ]);
    expect(kept.others).toBe(1);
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
    expect(JSON.stringify(item)).not.toContain("example.test");
    // With no one named, the count says where they are from.
    await forTenant(ACME, db).contacts.update(ada, { status: "deleted" } as never);
    const none = itemOf(await tab(), "s_key_numbers").views!;
    expect(viewsLines(none, NOW.getTime(), true)).toEqual([ROOM_VIEWS_WORDS.opened(7, 3), ROOM_VIEWS_WORDS.outside(1)]);
  });

  it("hides people kept before once personal data is off, and a later check clears them", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "false");
    expect(itemOf(await tab(), "s_key_numbers").views).toMatchObject({ people: [], others: 0 });
    clock = new Date(NOW.getTime() + 2 * HOUR);
    await checkRoomViews(ACME, ["s_key_numbers"], deps());
    expect((await stored()).items.s_key_numbers!.views).toMatchObject({ people: [], others: 0 });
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
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toEqual({ recorded: 0, failed: 1, stopped: null });
    expect((await stored()).items.s_key_numbers!.views).toEqual(before);
  });

  it("records nothing for a link it can't find in a list cut short, or when the totals or people read fails", async () => {
    answers.list = { reads: [readOf([], { more: true })], failed: [] };
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toMatchObject({ recorded: 0, failed: 1 });
    answers.list = LISTED;
    answers.totals = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "item_not_found" }] };
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toMatchObject({ recorded: 0, failed: 1 });
    answers.totals = TOTALS;
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    answers.people = { reads: [], failed: [{ connectionId: "dcn_pppppppppppppppppppp", code: "people_unavailable" }] };
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toMatchObject({ recorded: 0, failed: 1 });
    expect((await stored()).items.s_key_numbers!.views).toBeUndefined();
  });

  it("does nothing with room views off, or for an item that isn't a Papermark link", async () => {
    vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", "TRUE");
    expect(await checkRoomViews(ACME, ["s_key_numbers"], deps())).toEqual({ recorded: 0, failed: 0, stopped: "off" });
    vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_PAPERMARK_ENABLED", "false");
    expect((await checkRoomViews(ACME, ["s_key_numbers"], deps())).stopped).toBe("off");
    vi.stubEnv("CONNECTOR_PAPERMARK_ENABLED", "true");
    await setItem("s_cap_table", LINK, "dropbox");
    expect(await checkRoomViews(ACME, ["s_cap_table"], deps())).toEqual({ recorded: 0, failed: 0, stopped: null });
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
  it("counts each person's views, keeps their latest time and its seconds, and leaves out rows that name no person id", () => {
    const rows = [
      { keys: { person: ben, viewedAt: "2026-11-19T09:00:00.000Z" }, m: {} },
      { keys: { person: ben, viewedAt: "2026-11-20T09:00:00.000Z" }, m: { pmViewSeconds: 30 } },
      { keys: { person: "ada@example.test", viewedAt: "2026-11-20T09:00:00.000Z" }, m: {} },
      { keys: { person: gone, viewedAt: "not a date" }, m: {} },
    ];
    expect(viewersOf(rows)).toEqual([{ person: ben, at: "2026-11-20T09:00:00.000Z", views: 2, seconds: 30 }]);
  });

  it("keeps the newest 20 of the brand's people and counts the rest with everyone else", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    const many = Array.from({ length: 25 }, (_, n) => ({ keys: { view: `v${n}`, person: deterministicContactId("ten_acme", `p${n}@example.test`), viewedAt: new Date(Date.UTC(2026, 10, 1 + n)).toISOString() }, m: {} }));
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
    expect(await again("s_key_numbers")).toEqual({ status: 503, body: { error: "views_later" } });
    expect((await stored()).items.s_key_numbers!.views).toBeUndefined();
    answers.list = LISTED;
    const r = await again("s_key_numbers");
    expect(r.status).toBe(200);
    expect(itemOf((r.body as RoomRead).room, "s_key_numbers").views).toMatchObject({ state: "ok", views: 7, viewers: 3 });
  });

  it("a person's erase takes their id off every item, keeps the totals and who edited it, and leaves another brand alone", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await setItem("s_forecast", "https://papermark.com/view/lnk_deck");
    await checkRoomViews(ACME, ["s_key_numbers", "s_forecast"], deps());
    await setItem("s_key_numbers", LINK, "papermark", FERNHILL);
    await checkRoomViews(FERNHILL, ["s_key_numbers"], deps());
    const before = await stored();
    expect(await eraseRoomViews(ACME, ada, db)).toBe(2);
    const after = await stored();
    for (const id of ["s_key_numbers", "s_forecast"]) {
      expect(after.items[id]!.views!.people.map((p) => p.person)).toEqual([ben]);
      expect(after.items[id]!.views).toMatchObject({ views: 7, viewers: 3, others: 1 });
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

  it("is called by the erase job", async () => {
    expect(await readFile("src/lib/crm/eraseWorker.ts", "utf8")).toContain("await eraseRoomViews(ctx, contactId, db);");
  });
});
