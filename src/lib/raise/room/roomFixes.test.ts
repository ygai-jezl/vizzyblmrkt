import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ACME, NOW } from "@/lib/raise/docs/testing/fixtures";
import { itemChanges } from "@/components/admin/raise-room/RoomView";
import { roomAdminChange, type RoomRead } from "./api";
import { readRoom, roomDocId } from "./store";
import { opensFile, roomLink } from "./types";
import { ALL_ROOM_STRINGS, ROOM_MESSAGES } from "./words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/** The review's fixes to the data room: no data lost, no untouched item counted, one log line per change. Made-up links. */

let db: FakeFirestore;
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, granted: async () => true, log: () => {}, ...extra });
const view = (r: { body: unknown }) => (r.body as RoomRead).room;
const longLink = `https://drive.example.test/${"é".repeat(300)}`;

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_ROOM_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a link that grows when it is kept", () => {
  it("is refused, so the room is never saved past what it reads back", async () => {
    expect(longLink.length).toBeLessThan(500);
    expect(roomLink(longLink)).toBeNull();
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready" }, deps());
    expect(await roomAdminChange(ACME, { op: "item", id: "s_forecast", link: longLink }, deps())).toEqual({ status: 400, body: { error: "bad_link" } });
    const kept = await readRoom(ACME, db);
    expect(kept?.items.s_cap_table?.status).toBe("ready");
  });
});

describe("a kept room that doesn't read", () => {
  it("is never started again from empty: changes are refused and it stays as it was", async () => {
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready" }, deps());
    const id = roomDocId(ACME.tenantId);
    const broken = { ...(db.raw("raise_docs", id) as Record<string, unknown>), kit: "not_a_kit" };
    db.seed("raise_docs", id, broken);
    const r = await roomAdminChange(ACME, { op: "item", id: "s_forecast", status: "ready" }, deps());
    expect(r).toEqual({ status: 409, body: { error: "room_unreadable" } });
    expect(db.raw("raise_docs", id)).toEqual(broken);
    expect(ROOM_MESSAGES.room_unreadable).toBeTruthy();
  });
});

describe("an untouched or emptied item", () => {
  it("isn't filled in: it doesn't follow to the other list or count, and saving Missing keeps nothing", async () => {
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "missing" }, deps());
    expect((await readRoom(ACME, db))?.items.s_cap_table).toBeUndefined();
    const funding = view(await roomAdminChange(ACME, { op: "kit", kit: "funding" }, deps()));
    expect(funding.items.some((i) => i.id === "s_cap_table")).toBe(false);
    // Filled, then emptied again: it no longer follows either.
    await roomAdminChange(ACME, { op: "kit", kit: "investor" }, deps());
    await roomAdminChange(ACME, { op: "item", id: "s_forecast", status: "ready", note: "v3" }, deps());
    await roomAdminChange(ACME, { op: "item", id: "s_forecast", status: "missing", note: "" }, deps());
    expect((await readRoom(ACME, db))?.items.s_forecast).toBeUndefined();
    const again = view(await roomAdminChange(ACME, { op: "kit", kit: "funding" }, deps()));
    expect(again.items.some((i) => i.id === "s_forecast")).toBe(false);
  });
});

describe("the where log", () => {
  it("names the tool only when it changes", async () => {
    const lines: unknown[] = [];
    const log = (l: unknown) => lines.push(l);
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", where: "dropbox" }, deps({ log }));
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", where: "dropbox", note: "Signed copy" }, deps({ log }));
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", where: "notion" }, deps({ log }));
    expect(lines.map((l) => (l as { where: string }).where)).toEqual(["dropbox", "notion"]);
  });
});

describe("a refused first change", () => {
  it("writes no room", async () => {
    expect((await roomAdminChange(ACME, { op: "remove", id: "ri_abcdefgh" }, deps())).status).toBe(404);
    expect((await roomAdminChange(ACME, { op: "item", id: "s_not_an_item", status: "ready" }, deps())).status).toBe(404);
    expect(db.raw("raise_docs", roomDocId(ACME.tenantId))).toBeUndefined();
    // Picking the list the room already has writes nothing either.
    expect((await roomAdminChange(ACME, { op: "kit", kit: "investor" }, deps())).status).toBe(200);
    expect(db.raw("raise_docs", roomDocId(ACME.tenantId))).toBeUndefined();
  });
});

describe("the tab", () => {
  it("sends only the fields a person changed", () => {
    const item = { status: "ready" as const, link: "https://drive.example.test/cap", where: "google_drive" as const, note: "Signed" };
    expect(itemChanges(item, { status: "ready", link: "https://drive.example.test/cap", where: "google_drive", note: "Signed" })).toEqual({});
    expect(itemChanges(item, { status: "missing", link: "https://drive.example.test/cap", where: "google_drive", note: "Signed" })).toEqual({ status: "missing" });
    expect(itemChanges(item, { status: "ready", link: "", where: "", note: " Signed " })).toEqual({ link: "", where: null });
  });

  it("offers Open only on a Ready item with a link", () => {
    expect(opensFile({ status: "ready", link: "https://drive.example.test/cap" })).toBe(true);
    expect(opensFile({ status: "missing", link: "https://drive.example.test/cap" })).toBe(false);
    expect(opensFile({ status: "ready", link: null })).toBe(false);
  });

  it("says every new message in house style", () => {
    for (const s of ALL_ROOM_STRINGS) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
  });
});
