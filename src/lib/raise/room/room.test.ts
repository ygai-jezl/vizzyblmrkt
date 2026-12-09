import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { countRaiseDocs, createRaiseDoc, listRaiseDocs } from "@/lib/raise/docs/store";
import { ACME, ACME_MEMBER, FERNHILL, NOW, preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { logRoomWhere, roomAdminChange, roomRead, type RoomRead } from "./api";
import { isRaiseRoomEnabled } from "./flags";
import { readRoom, roomDocId } from "./store";
import { CUSTOM_ITEM_ID, STARTER_LISTS, cleanRoomNote, roomLink, roomView, starterItem } from "./types";
import { ALL_ROOM_STRINGS, ROOM_WORDS } from "./words";

/** The data room (RAISE_ROOM_ENABLED): one checklist per brand, links only, never a file. Made-up brands and links. */

let db: FakeFirestore;
const yes = async () => true;
const no = async () => false;
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, granted: yes, log: () => {}, ...extra });
const room = async (r: Promise<{ status: number; body: unknown }>) => {
  const res = await r;
  expect(res.status).toBe(200);
  return (res.body as RoomRead).room;
};

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_ROOM_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the room's model", () => {
  it("starts from a starter list per kit, every item Missing, with stable ids", () => {
    const v = roomView(null);
    expect(v.kit).toBe("investor");
    expect(v.items).toHaveLength(STARTER_LISTS.investor.length);
    expect(v.items.every((i) => i.status === "missing" && !i.custom)).toBe(true);
    expect(v).toMatchObject({ ready: 0, counted: STARTER_LISTS.investor.length });
    expect(roomView(null, "funding").items.map((i) => i.name)).toContain("Bank statements");
    const ids = Object.values(STARTER_LISTS).flat().map((i) => i.id);
    expect(ids.every((id) => /^s_[a-z0-9_]+$/.test(id))).toBe(true);
    // An item on both lists is one item, so its state follows it.
    expect(starterItem("s_incorporation")?.name).toBe("Certificate of incorporation");
    expect(STARTER_LISTS.funding.map((i) => i.id)).toContain("s_incorporation");
  });

  it("keeps only an https link, and takes email addresses and links out of a note", () => {
    expect(roomLink("https://drive.example.test/folder/abc")).toBe("https://drive.example.test/folder/abc");
    for (const bad of ["http://drive.example.test/a", "javascript:alert(1)", "ftp://x.example.test", "https://user:pw@drive.example.test/a", "https://drive example.test", "drive.example.test/a", "https://localhost/a", `https://x.example.test/${"a".repeat(600)}`]) expect(roomLink(bad)).toBeNull();
    expect(cleanRoomNote("Ask jo@example.test, see https://example.test/x for the signed copy")).toBe("Ask see for the signed copy");
  });

  it("are words in house style", () => {
    for (const s of ALL_ROOM_STRINGS) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
    expect(ROOM_WORDS.progress(9, 14)).toBe("9 of 14 ready");
  });

  it("is on only with the Raise kit", () => {
    expect(isRaiseRoomEnabled()).toBe(true);
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    expect(isRaiseRoomEnabled()).toBe(false);
  });
});

describe("the room's API", () => {
  it("lets an admin mark an item Ready with its link and where it lives, and counts it", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const after = await room(roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready", link: "https://drive.example.test/cap", where: "google_drive", note: "Updated after the SAFE" }, deps({ log: (l: Record<string, unknown>) => lines.push(l) })));
    const cap = after.items.find((i) => i.id === "s_cap_table")!;
    expect(cap).toMatchObject({ status: "ready", link: "https://drive.example.test/cap", where: "google_drive", note: "Updated after the SAFE" });
    expect(after.ready).toBe(1);
    // The log names the tool from the fixed list, never the link.
    expect(lines).toEqual([{ severity: "INFO", message: "[raise] where a data room file lives", event: "raise_room_where", where: "google_drive" }]);
    expect(JSON.stringify(lines)).not.toContain("drive.example.test");
    // A member reads the same room.
    expect((await room(roomRead(ACME_MEMBER, deps()))).items.find((i) => i.id === "s_cap_table")!.status).toBe("ready");
  });

  it("refuses a bad link and writes nothing, and strips an email address from a note", async () => {
    const r = await roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready", link: "http://drive.example.test/cap" }, deps());
    expect(r).toEqual({ status: 400, body: { error: "bad_link" } });
    expect(await readRoom(ACME, db)).toBeNull();
    const noted = await room(roomAdminChange(ACME, { op: "item", id: "s_ip_assignments", note: "Waiting on dev@contractor.example.test to sign" }, deps()));
    expect(noted.items.find((i) => i.id === "s_ip_assignments")!.note).toBe("Waiting on to sign");
  });

  it("clears a link and a note, so an emptied item is Missing again", async () => {
    await roomAdminChange(ACME, { op: "item", id: "s_forecast", status: "ready", link: "https://drive.example.test/f", where: "dropbox", note: "v3" }, deps());
    const cleared = await room(roomAdminChange(ACME, { op: "item", id: "s_forecast", status: "missing", link: "", where: null, note: "" }, deps()));
    expect(cleared.items.find((i) => i.id === "s_forecast")).toMatchObject({ status: "missing", link: null, where: null, note: null });
  });

  it("switches the list and keeps what was filled in, and Not needed doesn't count", async () => {
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready", link: "https://drive.example.test/cap" }, deps());
    await roomAdminChange(ACME, { op: "item", id: "s_incorporation", status: "ready" }, deps());
    const funding = await room(roomAdminChange(ACME, { op: "kit", kit: "funding" }, deps()));
    expect(funding.kit).toBe("funding");
    const ids = funding.items.map((i) => i.id);
    expect(ids).toContain("s_bank_statements");
    expect(ids).toContain("s_cap_table"); // filled in on the investor list, so it stays
    expect(ids.filter((id) => id === "s_incorporation")).toHaveLength(1);
    expect(funding.ready).toBe(2);
    const fewer = await room(roomAdminChange(ACME, { op: "item", id: "s_tax_returns", status: "not_needed" }, deps()));
    expect(fewer.counted).toBe(funding.counted - 1);
    expect((await room(roomAdminChange(ACME, { op: "kit", kit: "investor" }, deps()))).items.find((i) => i.id === "s_cap_table")!.status).toBe("ready");
  });

  it("hides a starter item and shows it again, and adds and removes the brand's own", async () => {
    const hidden = await room(roomAdminChange(ACME, { op: "hide", id: "s_leases" }, deps()));
    expect(hidden.items.some((i) => i.id === "s_leases")).toBe(false);
    expect(hidden.hidden.map((i) => i.id)).toEqual(["s_leases"]);
    expect((await room(roomAdminChange(ACME, { op: "show", id: "s_leases" }, deps()))).hidden).toEqual([]);
    const added = await room(roomAdminChange(ACME, { op: "add", name: "Clinic licence from jo@example.test", group: "legal" }, deps()));
    const mine = added.items.find((i) => i.custom)!;
    expect(mine).toMatchObject({ name: "Clinic licence from", group: "legal", status: "missing" });
    expect(mine.id).toMatch(CUSTOM_ITEM_ID);
    await roomAdminChange(ACME, { op: "item", id: mine.id, status: "ready" }, deps());
    const removed = await room(roomAdminChange(ACME, { op: "remove", id: mine.id }, deps()));
    expect(removed.items.some((i) => i.custom)).toBe(false);
    expect((await roomAdminChange(ACME, { op: "remove", id: mine.id }, deps())).status).toBe(404);
    expect((await roomAdminChange(ACME, { op: "item", id: "s_nothing_like_this", status: "ready" }, deps())).status).toBe(404);
  });

  it("stops at 30 items of the brand's own", async () => {
    for (let i = 0; i < 30; i++) expect((await roomAdminChange(ACME, { op: "add", name: `Extra ${i}`, group: "other" }, deps())).status).toBe(200);
    expect(await roomAdminChange(ACME, { op: "add", name: "One more", group: "other" }, deps())).toEqual({ status: 409, body: { error: "room_full" } });
  });

  it("lets only an admin change it, only with the Raise kit on the plan, and refuses bad input", async () => {
    expect((await roomAdminChange(ACME_MEMBER, { op: "kit", kit: "funding" }, deps())).status).toBe(403);
    expect(await roomAdminChange(ACME, { op: "kit", kit: "funding" }, deps({ granted: no }))).toEqual({ status: 403, body: { error: "not_included" } });
    expect(await readRoom(ACME, db)).toBeNull();
    expect((await roomRead(ACME, deps({ granted: no }))).body).toMatchObject({ granted: false });
    for (const bad of [null, {}, { op: "rename" }, { op: "kit", kit: "grant" }, { op: "item", id: "../x" }, { op: "item", id: "s_cap_table", status: "done" }, { op: "add", name: "  ", group: "legal" }, { op: "add", name: "x", group: "legal", extra: 1 }])
      expect((await roomAdminChange(ACME, bad, deps())).status).toBe(400);
  });

  it("is one doc per brand that no deck list or deck count sees, and another brand's room is its own", async () => {
    expect(roomDocId("ten_acme")).toMatch(/^rr_[0-9a-f]{12}$/);
    const made = await createRaiseDoc(ACME, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First." }, { db });
    expect(made.ok).toBe(true);
    await roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready" }, deps());
    expect((await listRaiseDocs(ACME, { db })).map((d) => d.title)).toEqual(["Acme seed deck"]);
    expect(await countRaiseDocs(ACME, { db })).toBe(1);
    expect(await readRoom(FERNHILL, db)).toBeNull();
    expect((await room(roomRead(FERNHILL, deps()))).ready).toBe(0);
    await roomAdminChange(FERNHILL, { op: "item", id: "s_cap_table", status: "not_needed" }, deps());
    expect((await readRoom(ACME, db))!.items.s_cap_table!.status).toBe("ready");
  });

  it("logs a tool from the fixed list only", () => {
    const lines: Array<Record<string, unknown>> = [];
    logRoomWhere("notion", (l) => lines.push(l));
    expect(lines[0]).toMatchObject({ event: "raise_room_where", where: "notion" });
  });
});
