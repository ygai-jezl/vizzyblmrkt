import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { readFieldList } from "@/lib/audience/fieldList";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { changeDataConnection, forTenant, getRoomLink } from "@/lib/tenant";
import { driveFile, driveTransport, seedDriveConnection, stubDriveEnv } from "@/lib/connectors/testing/drive";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { checkRoomFiles } from "./drive";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { roomAdminChange } from "./api";
import { eraseRoomLinks, readRoomLinks, roomTokenHash, switchOffRoomLink } from "./links";
import { ROOM_PAGE_HEADERS, roomGoneHtml } from "./pageHtml";
import { roomPage, type RoomPageDeps } from "./public";
import { roomGapReviewItems } from "./review";
import { roomLinkRequest, roomSendContext, roomSentRequest } from "./sendApi";
import { readRoom, recordRoomViews, roomDocId } from "./store";
import { ROOM_TOKEN, roomView } from "./types";
import { ALL_ROOM_STRINGS, ROOM_PAGE_WORDS, ROOM_REVIEW_WORDS, ROOM_SEND_WORDS } from "./words";

/**
 * Data room links (RAISE_ROOM_LINKS_ENABLED, room PR 3): one private room page per investor, Send the
 * room, I sent it and Review's Data room gaps. Made-up brands, people at .test and links.
 */

const NOW = new Date("2026-12-09T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const tenantOf = (id: string) => ({ id, tenantName: id === "ten_acme" ? "Acme" : "Other", timeZone: "Europe/London" }) as unknown as Tenant;

let db: FakeFirestore;
let w: BoardWorld;
let jo: string;
const yes = async () => true;
const no = async () => false;
const sendDeps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, granted: yes, loadTenant: async (id: string) => tenantOf(id), origin: "https://app.example.test", ...extra });
const pageDeps = (extra: Partial<RoomPageDeps> = {}): RoomPageDeps => ({ db, granted: yes, loadTenant: async (id) => tenantOf(id), logo: async () => null, rateLimited: async () => false, ...extra });
const tokenOf = (link: string) => link.split("/room/")[1]!;
const visit = (token: string, extra: Partial<RoomPageDeps> = {}) => roomPage(token, { ip: "203.0.113.9" }, pageDeps(extra));

async function makeLink(personId = jo, op: "make" | "new" = "make") {
  const r = await roomLinkRequest(ACME, { op, personId }, sendDeps());
  expect(r.status).toBe(200);
  return (r.body as { link: string }).link;
}

async function fillRoom(ctx = ACME) {
  const change = (body: unknown) => roomAdminChange(ctx, body, { db, now: () => NOW, granted: yes, log: () => {} });
  expect((await change({ op: "item", id: "s_cap_table", status: "ready", link: "https://drive.example.test/cap", note: "Private note for the team" })).status).toBe(200);
  expect((await change({ op: "item", id: "s_incorporation", status: "ready", link: "https://drive.example.test/inc" })).status).toBe(200);
  expect((await change({ op: "item", id: "s_insurance", status: "not_needed" })).status).toBe(200);
  expect((await change({ op: "item", id: "s_founder_bios", status: "ready" })).status).toBe(200);
  expect((await change({ op: "hide", id: "s_leases" })).status).toBe(200);
}

beforeEach(async () => {
  reasonsOn(["RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED"]);
  db = new FakeFirestore();
  w = await boardWorld(db, { ctx: ACME });
  jo = await w.add({ email: "jo@meadow.example.test", first: "Jo", last: "Example", stage: "contacted", firm: "Meadow Seed Fund" });
});
afterEach(() => vi.unstubAllEnvs());

describe("room links", () => {
  it("makes one link per person, keeps it, and a new one stops the old one", async () => {
    const first = await makeLink();
    const token = tokenOf(first);
    expect(first).toBe(`https://app.example.test/room/${token}`);
    expect(token).toMatch(ROOM_TOKEN);
    // Asked again, the same link.
    expect(await makeLink()).toBe(first);
    // The routing row holds only the hash: no token anywhere in it.
    const row = await getRoomLink(roomTokenHash(token), db);
    expect(row).toMatchObject({ tenantId: "ten_acme", personId: jo });
    expect(JSON.stringify(db.dump("room_links"))).not.toContain(token);
    const second = await makeLink(jo, "new");
    expect(second).not.toBe(first);
    expect(await getRoomLink(roomTokenHash(token), db)).toBeNull();
    expect((await visit(token)).status).toBe(404);
    expect((await visit(tokenOf(second))).status).toBe(200);
  });

  it("switches a link off: it stops routing, leaves the room, and the page says it isn't available", async () => {
    const token = tokenOf(await makeLink());
    expect((await roomLinkRequest(ACME, { op: "off", personId: jo }, sendDeps())).body).toEqual({ link: null, at: null });
    expect(await getRoomLink(roomTokenHash(token), db)).toBeNull();
    expect(await readRoomLinks(ACME, db)).toEqual({});
    const page = await visit(token);
    expect(page).toEqual({ status: 404, html: roomGoneHtml() });
  });

  it("never touches the room's items when links change", async () => {
    await fillRoom();
    const before = JSON.stringify((db.dump("raise_docs") as Array<{ items?: unknown }>)[0]?.items);
    await makeLink();
    await switchOffRoomLink(ACME, jo, { db });
    expect(JSON.stringify((db.dump("raise_docs") as Array<{ items?: unknown }>)[0]?.items)).toBe(before);
  });

  it("is for admins of a brand with the Raise kit, and only for this brand's people", async () => {
    expect((await roomLinkRequest({ ...ACME, role: "member" }, { op: "make", personId: jo }, sendDeps())).status).toBe(403);
    expect((await roomLinkRequest(ACME, { op: "make", personId: jo }, sendDeps({ granted: no }))).body).toEqual({ error: "not_included" });
    expect((await roomLinkRequest(ACME, { op: "make", personId: "jo" }, sendDeps())).status).toBe(400);
    expect((await roomLinkRequest(ACME, { op: "make", personId: `ct_${"0".repeat(40)}` }, sendDeps())).status).toBe(404);
    // Another brand can't make a link for Acme's person.
    expect((await roomLinkRequest(OTHER, { op: "make", personId: jo }, sendDeps())).status).toBe(404);
  });

  it("goes with the person's erase, whatever any switch says", async () => {
    const token = tokenOf(await makeLink());
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "false");
    await eraseRoomLinks(ACME, jo, { db });
    expect(await getRoomLink(roomTokenHash(token), db)).toBeNull();
    expect(await readRoomLinks(ACME, db)).toEqual({});
  });

  it("is called by the erase job", async () => {
    const src = await readFile("src/lib/crm/eraseWorker.ts", "utf8");
    expect(src).toContain("await eraseRoomLinks(ctx, contactId, { db });");
  });
});

describe("the investor's room page", () => {
  it("shows the brand, who it is for, the count, Open for Ready items with a link, and On its way for the rest", async () => {
    await fillRoom();
    const token = tokenOf(await makeLink());
    const page = await visit(token, { logo: async () => "/api/brand-logo/ten_acme/logo.png" });
    expect(page.status).toBe(200);
    expect(page.html).toContain("Acme data room");
    expect(page.html).toContain(ROOM_PAGE_WORDS.sharedWith("Jo Example", "Meadow Seed Fund"));
    expect(page.html).toContain('href="https://drive.example.test/cap"');
    expect(page.html).toContain('rel="noopener noreferrer"');
    expect(page.html).toContain('<meta name="referrer" content="no-referrer">');
    expect(page.html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(page.html).toContain("Founder bios</span><span class=\"soon\">On its way");
    expect(page.html).toContain("IP assignments");
    // Never: notes, Not needed items, hidden items, where a file lives.
    expect(page.html).not.toContain("Private note");
    expect(page.html).not.toContain("Insurance");
    expect(page.html).not.toContain("Leases");
    expect(page.html).not.toContain("Google Drive");
  });

  it("names nobody else on the board", async () => {
    await w.add({ email: "sam@harbour.example.test", first: "Sam", last: "Sample", stage: "diligence", firm: "Harbour Ventures" });
    const page = await visit(tokenOf(await makeLink()));
    expect(page.html).not.toContain("Sam");
    expect(page.html).not.toContain("Harbour");
    expect(page.html).not.toContain("sam@");
    expect(page.html).not.toContain("jo@meadow");
  });

  it("answers the same page for an unknown, a malformed, a switched off and another brand's token", async () => {
    const token = tokenOf(await makeLink());
    // A routing row that names another brand for this token: that brand's room doesn't hold it.
    const forged = "r-AAAAAAAAAAAAAAAAAAAAAAAA";
    db.seed("room_links", roomTokenHash(forged), { hash: roomTokenHash(forged), tenantId: "ten_other", region: "us", personId: jo, createdAt: NOW.toISOString() });
    const results = await Promise.all([visit("r-BBBBBBBBBBBBBBBBBBBBBBBB"), visit("not-a-token"), visit(forged)]);
    await roomLinkRequest(ACME, { op: "off", personId: jo }, sendDeps());
    results.push(await visit(token));
    for (const r of results) expect(r).toEqual({ status: 404, html: roomGoneHtml() });
  });

  it("isn't available once the brand loses the Raise kit, or the person is erased", async () => {
    const token = tokenOf(await makeLink());
    expect((await visit(token, { granted: no })).status).toBe(404);
    await forTenant(ACME, db).contacts.delete(jo);
    expect((await visit(token)).status).toBe(404);
  });

  it("isn't available with either switch off", async () => {
    const token = tokenOf(await makeLink());
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "false");
    expect((await visit(token)).status).toBe(404);
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "true");
    vi.stubEnv("RAISE_ROOM_ENABLED", "false");
    expect((await visit(token)).status).toBe(404);
  });

  it("is rate limited per visitor before anything is read", async () => {
    const page = await roomPage("r-BBBBBBBBBBBBBBBBBBBBBBBB", { ip: "203.0.113.9" }, pageDeps({ rateLimited: async (s) => s === "ip:203.0.113.9" }));
    expect(page.status).toBe(429);
    expect(page.html).toContain(ROOM_PAGE_WORDS.busyTitle);
  });

  it("is kept out of search and sends no Referer, by header here and in next.config.ts", async () => {
    expect(ROOM_PAGE_HEADERS).toMatchObject({ "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" });
    const config = await readFile("next.config.ts", "utf8");
    expect(config).toMatch(/source: "\/room\/:path\*",\s*headers: \[\s*\{ key: "X-Robots-Tag", value: "noindex, nofollow" \},\s*\{ key: "Referrer-Policy", value: "no-referrer" \}/);
  });

  it("never opens a link that isn't https, even one kept before", async () => {
    await fillRoom();
    const id = roomDocId(ACME.tenantId);
    const room = db.raw("raise_docs", id) as { items: Record<string, Record<string, unknown>> };
    db.seed("raise_docs", id, { ...room, items: { ...room.items, s_cap_table: { status: "ready", link: "javascript:alert(1)", at: NOW.toISOString() } } });
    const page = await visit(tokenOf(await makeLink()));
    expect(page.html).not.toContain("javascript:");
  });
});

describe("the investor's room page with a file picked from Drive", () => {
  const CONN = "dcn_aaaaaaaaaaaaaaaaaaaa";
  const FILE = "1AbCdEfGhIjKlMnOpQrStUv";
  const DRIVE_LINK = `https://docs.google.com/presentation/d/${FILE}/edit?usp=drivesdk`;
  /** Drive's answer for the file: its details, or null for Drive's 404. */
  const drive = (answer: ReturnType<typeof driveFile> | null) => ({ transport: driveTransport(answer ? { [FILE]: answer } : {}), limit: async () => false, log: () => {} });
  // The room's own limit counts in memory: these picks leave none used for the tests after them.
  afterEach(() => __resetRateLimitState());

  /** Pick a file for the cap table, mark it Ready, then check it again with Drive answering `then`. */
  async function picked(then: ReturnType<typeof driveFile> | null) {
    stubDriveEnv();
    await seedDriveConnection(ACME, db, { id: CONN, now: NOW });
    const deps = { db, now: () => NOW, granted: yes, log: () => {}, drive: drive(driveFile(FILE)) };
    expect((await roomAdminChange(ACME, { op: "pick", id: "s_cap_table", connectionId: CONN, fileId: FILE }, deps)).status).toBe(200);
    expect((await roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready" }, deps)).status).toBe(200);
    await checkRoomFiles(ACME, ["s_cap_table"], "usr_admin", { db, now: () => NOW, drive: drive(then) });
    return tokenOf(await makeLink());
  }

  it("offers Open for a picked file that opens, and never says its name or who can open it", async () => {
    const page = await visit(await picked(driveFile(FILE, { name: "Seed deck v7 private", permissions: [{ type: "anyone" }] })));
    expect(page.html).toContain(`href="${DRIVE_LINK.replace(/&/g, "&amp;")}"`);
    expect(page.html).toMatch(/>1 of \d+ ready</);
    expect(page.html).not.toContain("Seed deck v7");
    expect(page.html).not.toContain("Anyone with the link");
  });

  it("hides Open for a file in the trash or gone, reading the kept check and never Drive", async () => {
    const token = await picked(driveFile(FILE, { trashed: true }));
    const fetched = vi.spyOn(globalThis, "fetch");
    const page = await visit(token);
    expect(page.status).toBe(200);
    expect(page.html).not.toContain(DRIVE_LINK);
    expect(page.html).toContain("Cap table</span><span class=\"soon\">On its way");
    // The heading doesn't count it as ready either.
    expect(page.html).toMatch(/>0 of \d+ ready</);
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
    __resetRateLimitState();
    db = new FakeFirestore();
    w = await boardWorld(db, { ctx: ACME });
    jo = await w.add({ email: "jo@meadow.example.test", first: "Jo", last: "Example", stage: "contacted", firm: "Meadow Seed Fund" });
    const gone = await visit(await picked(null));
    expect(gone.html).not.toContain(DRIVE_LINK);
    expect(gone.html).toMatch(/>0 of \d+ ready</);
  });

  it("shows Open again with Drive off, as before Drive", async () => {
    const token = await picked(driveFile(FILE, { trashed: true }));
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    const page = await visit(token);
    expect(page.html).toContain("docs.google.com/presentation");
    expect(page.html).toMatch(/>1 of \d+ ready</);
  });

  it("Send the room's note and count say what the page says: a trashed or gone file is still on its way", async () => {
    await picked(driveFile(FILE, { trashed: true }));
    const send = (await roomSendContext(ACME, jo, sendDeps()))!;
    const page = await visit(tokenOf(send.link!));
    expect(send.gaps).toContain("Cap table");
    expect(send.gaps).toHaveLength(send.counted);
    expect(send.ready).toBe(0);
    expect(page.html).toContain(ROOM_PAGE_WORDS.title("Acme"));
    expect(page.html).toMatch(new RegExp(`>${send.ready} of ${send.counted} ready<`));
    expect(ROOM_SEND_WORDS.body(send.firstName, send.link!, send.gaps)).toMatch(/Still on their way: [^\n]*Cap table/);
  });

  it("Send the room names the Papermark items this person opened, only with views and personal data both on", async () => {
    const change = (body: unknown) => roomAdminChange(ACME, body, { db, now: () => NOW, granted: yes, log: () => {} });
    const deck = "https://papermark.com/view/lnk_deck";
    const bios = "https://papermark.com/view/lnk_bios";
    expect((await change({ op: "item", id: "s_cap_table", where: "papermark", link: deck })).status).toBe(200);
    expect((await change({ op: "item", id: "s_founder_bios", where: "papermark", link: bios })).status).toBe(200);
    const kept = (link: string, at: string, seconds: number | null) => ({ at: NOW.toISOString(), link, state: "ok" as const, views: 2, viewers: 2, seconds: null, people: [{ person: jo, at, views: 1, seconds }], others: 1 });
    await recordRoomViews(ACME, [{ itemId: "s_cap_table", views: kept(deck, "2026-11-20T09:00:00.000Z", 240) }, { itemId: "s_founder_bios", views: kept(bios, "2026-11-24T09:00:00.000Z", null) }], db);
    expect((await roomSendContext(ACME, jo, sendDeps()))!.opened).toEqual([]);
    for (const k of ["CONNECTORS_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_PAPERMARK_ENABLED", "RAISE_ROOM_VIEWS_ENABLED"]) vi.stubEnv(k, "true");
    // Views on, personal data off: the totals are on the Room tab, but no person is named here.
    expect((await roomSendContext(ACME, jo, sendDeps()))!.opened).toEqual([]);
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    const send = (await roomSendContext(ACME, jo, sendDeps()))!;
    expect(send.opened).toEqual([
      { item: "Founder bios", at: "2026-11-24T09:00:00.000Z", seconds: null },
      { item: "Cap table", at: "2026-11-20T09:00:00.000Z", seconds: 240 },
    ]);
    expect(send.now).toBe(NOW.toISOString());
    // Someone else on the board opened nothing.
    const sam = await w.add({ email: "sam@harbour.example.test", first: "Sam", last: "Sample", stage: "diligence" });
    expect((await roomSendContext(ACME, sam, sendDeps()))!.opened).toEqual([]);
    // The item's link changed: the old check no longer counts.
    expect((await change({ op: "item", id: "s_cap_table", where: "papermark", link: "https://papermark.com/view/lnk_new" })).status).toBe(200);
    expect((await roomSendContext(ACME, jo, sendDeps()))!.opened.map((o) => o.item)).toEqual(["Founder bios"]);
  });

  it("the panel's words beside the count say on its way, true for a Missing item and a Ready one whose file can't be opened", async () => {
    __resetRateLimitState();
    await picked(driveFile(FILE, { trashed: true }));
    // Every other item is Ready: the Room tab has nothing Missing.
    const others = roomView(await readRoom(ACME, db)).items.filter((i) => i.id !== "s_cap_table" && i.status === "missing");
    for (const i of others) expect((await roomAdminChange(ACME, { op: "item", id: i.id, status: "ready" }, { db, now: () => NOW, granted: yes, log: () => {} })).status).toBe(200);
    expect(roomView(await readRoom(ACME, db)).items.filter((i) => i.status === "missing")).toEqual([]);
    const send = (await roomSendContext(ACME, jo, sendDeps()))!;
    expect(send.gaps).toEqual(["Cap table"]);
    expect(send.ready).toBe(send.counted - 1);
    expect(ROOM_SEND_WORDS.gaps(send.gaps.length)).toBe("1 item is still on its way");
    expect(ROOM_SEND_WORDS.gaps(3)).toBe("3 items are still on their way");
    // Review is for the team, from the team's statuses: nothing is Missing, so it has no row. The Room
    // tab warns about the trashed file on its own line.
    await w.add({ email: "sam@harbour.example.test", first: "Sam", last: "Sample", stage: "diligence" });
    expect(await roomGapReviewItems(ACME, db, { granted: yes })).toEqual([]);
  });

  it("Review still names only the team's Missing items, never a Ready one whose file is in the trash", async () => {
    __resetRateLimitState();
    await picked(driveFile(FILE, { trashed: true }));
    await w.add({ email: "sam@harbour.example.test", first: "Sam", last: "Sample", stage: "diligence" });
    const missing = roomView(await readRoom(ACME, db)).items.filter((i) => i.status === "missing").map((i) => i.name);
    const items = await roomGapReviewItems(ACME, db, { granted: yes });
    expect(items).toHaveLength(1);
    expect(items[0]!.detail).toBe(ROOM_REVIEW_WORDS.rowDetail(missing));
    expect(items[0]!.detail).not.toContain("Cap table");
  });

  it("Send the room keeps a file last seen in the trash on its way after its connection is disconnected", async () => {
    await picked(driveFile(FILE, { trashed: true }));
    await changeDataConnection(ACME, CONN, () => ({ patch: { status: "disconnected" } as never, activity: [] }), db);
    await checkRoomFiles(ACME, ["s_cap_table"], "usr_admin", { db, now: () => new Date(NOW.getTime() + 60_000), drive: drive(driveFile(FILE)) });
    const send = (await roomSendContext(ACME, jo, sendDeps()))!;
    expect(send.gaps).toContain("Cap table");
    expect(send.ready).toBe(0);
    const page = await visit(tokenOf(send.link!));
    expect(page.html).not.toContain("docs.google.com/presentation");
    expect(page.html).toMatch(new RegExp(`>${send.ready} of ${send.counted} ready<`));
  });

  it("Send the room counts a picked file that opens as ready, and with Drive off is as before Drive", async () => {
    await picked(driveFile(FILE));
    let send = (await roomSendContext(ACME, jo, sendDeps()))!;
    expect(send.gaps).not.toContain("Cap table");
    expect(send.ready).toBe(1);
    const missing = send.gaps;
    // A trashed file with Drive off: the team's Ready, as on dev.
    __resetRateLimitState();
    await checkRoomFiles(ACME, ["s_cap_table"], "usr_admin", { db, now: () => new Date(NOW.getTime() + 60_000), drive: drive(driveFile(FILE, { trashed: true })) });
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    send = (await roomSendContext(ACME, jo, sendDeps()))!;
    expect(send.gaps).toEqual(missing);
    expect(send.ready).toBe(1);
  });
});

describe("Send the room on a person", () => {
  it("is offered to an admin for someone on the board, with the link, the gaps and the setup", async () => {
    const before = await roomSendContext(ACME, jo, sendDeps());
    expect(before).toMatchObject({ personId: jo, firstName: "Jo", link: null, brand: "Acme", setUp: true });
    await makeLink();
    const after = await roomSendContext(ACME, jo, sendDeps());
    expect(after?.link).toMatch(/^https:\/\/app\.example\.test\/room\/r-/);
    expect(await roomSendContext({ ...ACME, role: "member" }, jo, sendDeps())).toBeNull();
    const off = await w.add({ email: "kim@example.test", first: "Kim" });
    expect(await roomSendContext(ACME, off, sendDeps())).toBeNull();
  });

  it("I sent it sets Room shared and Last touch to today, and needs the link and the setup", async () => {
    expect((await roomSentRequest(ACME, { personId: jo }, sendDeps())).body).toEqual({ error: "no_link" });
    await makeLink();
    const r = await roomSentRequest(ACME, { personId: jo }, sendDeps());
    expect(r).toEqual({ status: 200, body: { ok: true, roomShared: "2026-12-09" } });
    const rf = raiseFieldsOf((await readFieldList(ACME, "person", db)).items);
    const fields = (db.raw("contacts", jo) as { fields: Record<string, unknown> }).fields;
    expect(fields[rf.byPreset["raise.room_shared"]!.key]).toBe("2026-12-09");
    expect(fields[rf.byPreset["raise.last_touch"]!.key]).toBe("2026-12-09");
    // Stage never moves here.
    expect(fields[w.ids.stage]).toBe(w.stage("contacted"));
    expect((await roomSentRequest({ ...ACME, role: "member" }, { personId: jo }, sendDeps())).status).toBe(403);
  });

  it("asks for Set up for raising when Room shared isn't on the list", async () => {
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "false");
    const db2 = new FakeFirestore();
    const w2 = await boardWorld(db2, { ctx: OTHER });
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "true");
    const p = await w2.add({ email: "ana@example.test", first: "Ana", stage: "contacted" });
    expect(await raiseFieldsOf((await readFieldList(OTHER, "person", db2)).items).byPreset["raise.room_shared"]).toBeUndefined();
    await roomLinkRequest(OTHER, { op: "make", personId: p }, { ...sendDeps(), db: db2 });
    expect((await roomSentRequest(OTHER, { personId: p }, { ...sendDeps(), db: db2 })).body).toEqual({ error: "setup_needed" });
  });
});

describe("Review's Data room gaps", () => {
  it("lists people at Diligence while the room has gaps, and none before a room or with no gaps", async () => {
    const sam = await w.add({ email: "sam@harbour.example.test", first: "Sam", last: "Sample", stage: "diligence" });
    expect(await roomGapReviewItems(ACME, db, { granted: yes })).toEqual([]);
    await fillRoom();
    const items = await roomGapReviewItems(ACME, db, { granted: yes });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: `raise_room_gap:${sam}`, kind: "raise_room_gap", title: "Sam Sample is at Diligence", href: "/admin/raise?tab=room" });
    expect(items[0]!.detail).toMatch(/^Your room has \d+ gaps: /);
    expect(await roomGapReviewItems(ACME, db, { granted: no })).toEqual([]);
  });

  it("uses Decision on a loan or a grant", async () => {
    const db2 = new FakeFirestore();
    const w2 = await boardWorld(db2, { ctx: OTHER, kit: "funding" });
    await w2.add({ email: "lena@lender.example.test", first: "Lena", stage: "decision" });
    await w2.add({ email: "ali@lender.example.test", first: "Ali", stage: "applied" });
    await roomAdminChange(OTHER, { op: "kit", kit: "funding" }, { db: db2, now: () => NOW, granted: yes, log: () => {} });
    const items = await roomGapReviewItems(OTHER, db2, { granted: yes });
    expect(items.map((i) => i.title)).toEqual(["Lena is at Decision"]);
  });
});

describe("the words", () => {
  it("are in house style", () => {
    for (const s of ALL_ROOM_STRINGS) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
  });
});
