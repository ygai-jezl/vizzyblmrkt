import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { changeDataConnection, forTenant } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { driveError, driveFile, driveTransport, seedDriveConnection, stubDriveEnv } from "@/lib/connectors/testing/drive";
import { ACME, ACME_MEMBER, FERNHILL, NOW } from "@/lib/raise/docs/testing/fixtures";
import { roomAdminChange, roomRead, type RoomRead } from "./api";
import { ROOM_CHECK_BATCH, ROOM_CHECK_LIMIT, checkRoomFiles, checkStaleInBackground, staleFiles } from "./drive";
import { isRoomDriveEnabled } from "./flags";
import { readRoom, recordRoomChecks, roomDocId } from "./store";
import { ROOM_FILE_ANYONE, carriedFrom, readyForInvestors, type RoomItemView } from "./types";
import { roomAgentRead, type RoomForVizzy } from "./vizzy";
import { ROOM_DRIVE_WORDS, ROOM_MESSAGES, fileCheckLines, shortDay } from "./words";
import { CONNECTOR_ERRORS } from "@/lib/connectors/messages";
import { DRIVE_SHARING, pickedFileMeta } from "@/lib/connectors/files";
import { readRoomPack } from "./chat/pack";
import { roomPageView } from "./pageView";

// The real Drive read, counted: a round asks a connection that can't be used once, not once per file.
vi.mock("@/lib/connectors/files", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/connectors/files")>();
  return { ...real, pickedFileMeta: vi.fn(real.pickedFileMeta) };
});

// Pick from Drive in the data room: the server keeps what Drive says about a picked file, checks it
// again, and records each check without changing who edited the item or when. Google is never
// called: a stub transport answers files.get by file id. Every brand, person and file is made up.

const CONN = "dcn_aaaaaaaaaaaaaaaaaaaa";
const OTHER_CONN = "dcn_bbbbbbbbbbbbbbbbbbbb";
const FILE = "1AbCdEfGhIjKlMnOpQrStUv";
const LINK = `https://docs.google.com/presentation/d/${FILE}/edit?usp=drivesdk`;
const HOUR = 3_600_000;

let db: FakeFirestore;
let transport: ReturnType<typeof driveTransport>;
let lines: Array<Record<string, unknown>>;
let clock: Date;
const deps = (extra: Record<string, unknown> = {}) => ({
  db,
  now: () => clock,
  granted: async () => true,
  log: (l: Record<string, unknown>) => lines.push(l),
  drive: { transport, limit: async () => false, log: () => {} },
  ...extra,
});
const ok = async (r: Promise<{ status: number; body: unknown }>) => {
  const res = await r;
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body as RoomRead).room;
};
const item = (room: { items: RoomItemView[] } | RoomItemView[], id: string) => (Array.isArray(room) ? room : room.items).find((i) => i.id === id)!;
const pick = (over: Record<string, unknown> = {}, ctx = ACME, extra: Record<string, unknown> = {}) => roomAdminChange(ctx, { op: "pick", id: "s_cap_table", connectionId: CONN, fileId: FILE, ...over }, deps(extra));
const stored = async (ctx = ACME) => (await readRoom(ctx, db))!;
const rawDoc = async (ctx = ACME) => (await forTenant(ctx, db).raiseDocs.getById(roomDocId(ctx.tenantId))) as unknown as { updatedAt: string };
/** Change Acme's connection as the connectors' own code would (a pause, a disconnect). */
const patchConnection = (patch: Record<string, unknown>) => changeDataConnection(ACME, CONN, () => ({ patch, activity: [] }), db);
/** A fresh Drive stub: what was called before (a pick in a beforeEach) is forgotten. */
const freshDrive = (answer: Parameters<typeof driveTransport>[0] = { [FILE]: driveFile(FILE) }) => {
  transport = driveTransport(answer);
};

beforeEach(async () => {
  // The room's own limit counts in memory across tests: each test starts with none used.
  __resetRateLimitState();
  db = new FakeFirestore();
  lines = [];
  clock = NOW;
  stubDriveEnv();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_ROOM_ENABLED", "true");
  transport = driveTransport({ [FILE]: driveFile(FILE) });
  // A token that stays fresh for the checks hours later, so no test needs Google's token endpoint.
  await seedDriveConnection(ACME, db, { id: CONN, now: NOW, tokenValidMs: 30 * 24 * HOUR });
});
afterEach(() => vi.unstubAllEnvs());

describe("picking a file from Drive", () => {
  it("keeps what Drive says, makes the link Drive's and where it lives Google Drive, and leaves the status", async () => {
    const room = await ok(pick());
    const cap = item(room.items, "s_cap_table");
    expect(cap).toMatchObject({ status: "missing", link: LINK, where: "google_drive" });
    expect(cap.file).toEqual({ name: "Seed deck v7", mimeType: "application/vnd.google-apps.presentation", editedAt: "2026-12-12T09:30:00.000Z", check: { at: NOW.toISOString(), state: "ok", anyone: "people" } });
    // The tab never gets the ids.
    expect(JSON.stringify(room)).not.toContain(CONN);
    expect(JSON.stringify(cap.file)).not.toContain(FILE);
    // Kept on the server with the ids, and who picked it.
    const kept = (await stored()).items.s_cap_table!;
    expect(kept).toMatchObject({ by: "usr_admin", at: NOW.toISOString(), file: { connectionId: CONN, fileId: FILE } });
    // Where it lives is logged as before, never the link.
    expect(lines).toEqual([expect.objectContaining({ event: "raise_room_where", where: "google_drive" })]);
    expect(JSON.stringify(lines)).not.toContain("docs.google.com");
  });

  it("never keeps what the browser sent: a name or a link in the body is refused", async () => {
    expect((await pick({ name: "Not what Drive says" })).status).toBe(400);
    expect((await pick({ link: "https://evil.example.test/x" })).status).toBe(400);
    expect(transport).not.toHaveBeenCalled();
  });

  it("cleans email addresses and links out of a file's name", async () => {
    transport = driveTransport({ [FILE]: driveFile(FILE, { name: "Deck for jo@example.test see https://example.test/x" }) });
    const cap = item(await ok(pick()), "s_cap_table");
    expect(cap.file!.name).toBe("Deck for see");
  });

  it("is only for the admin who signed in to the connection", async () => {
    await seedDriveConnection(ACME, db, { id: OTHER_CONN, now: NOW, ownerUid: "usr_other_admin", label: "sam@example.com" });
    expect(await pick({ connectionId: OTHER_CONN })).toEqual({ status: 403, body: { error: "not_signer" } });
    // A member can't change the room at all.
    expect((await pick({}, ACME_MEMBER)).status).toBe(403);
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses another brand's connection", async () => {
    // Fernhill's admin names Acme's connection: it isn't one of Fernhill's.
    expect(await pick({}, { ...FERNHILL, userId: "usr_admin" })).toEqual({ status: 403, body: { error: "not_signer" } });
    expect(transport).not.toHaveBeenCalled();
    expect(await readRoom(FERNHILL, db)).toBeNull();
  });

  it("refuses a paused or disconnected connection as not one to pick with", async () => {
    await seedDriveConnection(ACME, db, { id: OTHER_CONN, now: NOW, pausedAt: NOW.toISOString() });
    expect((await pick({ connectionId: OTHER_CONN })).body).toEqual({ error: "not_signer" });
    const GONE_CONN = "dcn_cccccccccccccccccccc";
    await seedDriveConnection(ACME, db, { id: GONE_CONN, now: NOW, status: "disconnected" });
    expect((await pick({ connectionId: GONE_CONN })).body).toEqual({ error: "not_signer" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("is gone with Drive off, and the room reads as before", async () => {
    await ok(pick());
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect(isRoomDriveEnabled()).toBe(false);
    expect(await pick()).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await roomAdminChange(ACME, { op: "check", id: "s_cap_table" }, deps())).toEqual({ status: 404, body: { error: "not_found" } });
    const cap = item(await ok(roomRead(ACME, deps())), "s_cap_table");
    expect(cap.file).toBeNull();
    expect(cap.link).toBe(LINK);
    // Kept for when it is on again.
    expect((await stored()).items.s_cap_table!.file).toBeDefined();
  });

  it("says why when Drive can't read the file, never marking the connection for one file", async () => {
    const before = await forTenant(ACME, db).dataConnections.getById(CONN);
    transport = driveTransport({});
    expect(await pick()).toEqual({ status: 409, body: { error: "file_gone" } });
    transport = driveTransport({ [FILE]: () => driveError(403, "appNotAuthorizedToFile") });
    expect(await pick()).toEqual({ status: 409, body: { error: "file_no_access" } });
    transport = driveTransport({ [FILE]: () => driveError(429, "rateLimitExceeded") });
    expect(await pick()).toEqual({ status: 503, body: { error: "drive_later" } });
    expect((await forTenant(ACME, db).dataConnections.getById(CONN))!.health).toEqual(before!.health);
    expect(await readRoom(ACME, db)).toBeNull();
  });

  it("marks the connection only when Google ended its sign in (a 401)", async () => {
    transport = driveTransport({ [FILE]: () => driveError(401, "authError") });
    expect(await pick()).toEqual({ status: 409, body: { error: "drive_signin_ended" } });
    expect(db.dump("data_connection_activity").map((a) => `${a.kind}:${a.code ?? ""}`)).toContain("failed:signin_refused");
  });

  it("refuses an item that isn't in the room before asking Drive", async () => {
    expect(await pick({ id: "ri_zzzzzzzz" })).toEqual({ status: 404, body: { error: "not_found" } });
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses a file Drive gives no link for", async () => {
    const { webViewLink: _gone, ...noLink } = driveFile(FILE);
    transport = driveTransport({ [FILE]: noLink as ReturnType<typeof driveFile> });
    expect(await pick()).toEqual({ status: 409, body: { error: "file_no_link" } });
  });
});

describe("pasting over a picked file", () => {
  beforeEach(async () => {
    await ok(pick());
  });

  it("drops the file for another link, or another tool, and keeps it for a note or a status", async () => {
    let cap = item(await ok(roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready", note: "Signed copy" }, deps())), "s_cap_table");
    expect(cap.file).not.toBeNull();
    cap = item(await ok(roomAdminChange(ACME, { op: "item", id: "s_cap_table", link: LINK }, deps())), "s_cap_table");
    expect(cap.file).not.toBeNull();
    cap = item(await ok(roomAdminChange(ACME, { op: "item", id: "s_cap_table", link: "https://www.dropbox.com/s/abc/cap.pdf" }, deps())), "s_cap_table");
    expect(cap.file).toBeNull();
    expect((await stored()).items.s_cap_table!.file).toBeUndefined();
  });

  it("keeps the file when where it lives is only cleared, and drops it for another tool", async () => {
    let cap = item(await ok(roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready" }, deps())), "s_cap_table");
    cap = item(await ok(roomAdminChange(ACME, { op: "item", id: "s_cap_table", where: null }, deps())), "s_cap_table");
    expect(cap).toMatchObject({ where: null, link: LINK, status: "ready" });
    expect(cap.file).not.toBeNull();
    expect((await stored()).items.s_cap_table!.file).toMatchObject({ connectionId: CONN, fileId: FILE });
    // Another tool drops it, and the link stays.
    cap = item(await ok(roomAdminChange(ACME, { op: "item", id: "s_cap_table", where: "dropbox" }, deps())), "s_cap_table");
    expect(cap.file).toBeNull();
    expect(cap.link).toBe(LINK);
  });

  it("drops the file when the link is cleared or where it lives changes", async () => {
    await ok(pick({ id: "s_forecast" }));
    expect(item(await ok(roomAdminChange(ACME, { op: "item", id: "s_cap_table", link: "" }, deps())), "s_cap_table").file).toBeNull();
    expect(item(await ok(roomAdminChange(ACME, { op: "item", id: "s_forecast", where: "dropbox" }, deps())), "s_forecast").file).toBeNull();
  });
});

describe("checking a picked file again", () => {
  beforeEach(async () => {
    await ok(pick());
    clock = new Date(NOW.getTime() + 7 * HOUR);
    freshDrive();
  });
  const checkAgain = (ctx = ACME) => roomAdminChange(ctx, { op: "check", id: "s_cap_table" }, deps());

  /** Check again, and what the item keeps: its file, who edited it and when, and the room's updatedAt. */
  async function checked(answer: ReturnType<typeof driveFile> | (() => Response)) {
    transport = driveTransport({ [FILE]: answer });
    const before = await rawDoc();
    const room = await ok(checkAgain());
    const after = await rawDoc();
    // Who edited the item and when, and the room's own time, never change for a check.
    expect(after.updatedAt).toBe(before.updatedAt);
    const s = (await stored()).items.s_cap_table!;
    expect({ at: s.at, by: s.by }).toEqual({ at: NOW.toISOString(), by: "usr_admin" });
    return { view: item(room.items, "s_cap_table").file!, kept: s.file! };
  }

  it("reads the edit date, the name and who can open it again", async () => {
    const { view, kept } = await checked(driveFile(FILE, { name: "Seed deck v8", modifiedTime: "2026-12-13T08:00:00.000Z", permissions: [{ type: "anyone", allowFileDiscovery: false }] }));
    expect(view).toEqual({ name: "Seed deck v8", mimeType: "application/vnd.google-apps.presentation", editedAt: "2026-12-13T08:00:00.000Z", check: { at: clock.toISOString(), state: "ok", anyone: "link" } });
    expect(kept.fileId).toBe(FILE);
  });

  it("says anyone on the internet, anyone at the organisation, or unknown", async () => {
    expect((await checked(driveFile(FILE, { permissions: [{ type: "anyone", allowFileDiscovery: true }] }))).view.check.anyone).toBe("public");
    expect((await checked(driveFile(FILE, { permissions: [{ type: "domain" }] }))).view.check.anyone).toBe("domain");
    expect((await checked(driveFile(FILE, { permissions: null }))).view.check.anyone).toBe("unknown");
  });

  it("says when the file is in the trash", async () => {
    expect((await checked(driveFile(FILE, { trashed: true }))).view.check.state).toBe("trashed");
  });

  it("says gone for Drive's 404 and no access for its 403, keeping who could open it", async () => {
    let r = await checked(() => driveError(404, "notFound"));
    expect(r.view.check).toEqual({ at: clock.toISOString(), state: "gone", anyone: "people" });
    r = await checked(() => driveError(403, "appNotAuthorizedToFile"));
    expect(r.view.check.state).toBe("no_access");
  });

  it("says the sign in ended for a 401", async () => {
    expect((await checked(() => driveError(401, "authError"))).view.check.state).toBe("signin_ended");
  });

  it("says paused or disconnected without asking Drive", async () => {
    await patchConnection({ pausedAt: clock.toISOString(), pausedBy: "usr_admin" });
    expect((await checked(driveFile(FILE))).view.check.state).toBe("paused");
    await patchConnection({ pausedAt: null, pausedBy: null, status: "disconnected" });
    expect((await checked(driveFile(FILE))).view.check.state).toBe("disconnected");
    expect(transport).not.toHaveBeenCalled();
  });

  it("records nothing when Drive asks to try later, and says so", async () => {
    transport = driveTransport({ [FILE]: () => driveError(403, "userRateLimitExceeded") });
    const before = await stored();
    expect(await checkAgain()).toEqual({ status: 503, body: { error: "drive_later" } });
    expect(await stored()).toEqual(before);
  });

  it("says this copy's settings are incomplete, not to sign in again, and records nothing", async () => {
    const before = await stored();
    for (const why of ["vault_unconfigured", "signin_unconfigured"] as const) {
      // The token keeper's answer when this copy lacks its vault key or its Google client settings.
      vi.mocked(pickedFileMeta).mockResolvedValueOnce({ ok: false, why });
      expect(await checkAgain()).toEqual({ status: 503, body: { error: `drive_${why}` } });
      expect(await stored()).toEqual(before);
    }
    expect(ROOM_MESSAGES.drive_signin_unconfigured).toBe(CONNECTOR_ERRORS.signin_unconfigured);
    expect(ROOM_MESSAGES.drive_vault_unconfigured).toBe(CONNECTOR_ERRORS.vault_unconfigured);
    // A round stops there: the next file would get the same answer.
    vi.mocked(pickedFileMeta).mockResolvedValueOnce({ ok: false, why: "signin_unconfigured" });
    expect(await checkRoomFiles(ACME, ["s_cap_table"], "usr_admin", { db, now: () => clock, drive: { transport, limit: async () => false, log: () => {} } })).toEqual({ recorded: 0, later: 0, held: 0, stopped: "signin_unconfigured" });
  });

  it("says a connection held after failures starts again by itself, and our own limit is the busy line too", async () => {
    const before = await stored();
    // Paused for a while after failures (not by an admin): Drive isn't asked.
    await patchConnection({ health: { ...(await forTenant(ACME, db).dataConnections.getById(CONN))!.health, state: "paused", failures: 5, pausedUntil: new Date(clock.getTime() + 30 * 60_000).toISOString() } });
    expect(await checkAgain()).toEqual({ status: 503, body: { error: "drive_held" } });
    expect(await pick()).toEqual({ status: 503, body: { error: "drive_held" } });
    expect(transport).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
    // YouGrow's own limit for the connection: the busy line, which says it is too many requests, not who asked.
    await patchConnection({ health: { ...(await forTenant(ACME, db).dataConnections.getById(CONN))!.health, state: "ok", failures: 0, pausedUntil: null } });
    expect(await roomAdminChange(ACME, { op: "check", id: "s_cap_table" }, deps({ drive: { transport, limit: async () => true, log: () => {} } }))).toEqual({ status: 503, body: { error: "drive_later" } });
    expect(ROOM_MESSAGES.drive_held).toContain("start again by themselves");
    expect(ROOM_MESSAGES.drive_later).toContain("too many requests");
    expect(ROOM_MESSAGES.drive_later).not.toMatch(/slow down|asked/);
  });

  it("is for admins, on an item with a file, in the brand's own room", async () => {
    expect((await checkAgain(ACME_MEMBER)).status).toBe(403);
    expect(await roomAdminChange(ACME, { op: "check", id: "s_forecast" }, deps())).toEqual({ status: 409, body: { error: "no_file" } });
    // Fernhill's room has no such file: nothing of Acme's is read.
    expect(await checkAgain(FERNHILL)).toEqual({ status: 409, body: { error: "no_file" } });
    expect(transport).not.toHaveBeenCalled();
  });

  it("any admin may check a file picked by another", async () => {
    const other = { ...ACME, userId: "usr_second_admin" };
    transport = driveTransport({ [FILE]: driveFile(FILE, { trashed: true }) });
    expect(item(await ok(checkAgain(other)), "s_cap_table").file!.check.state).toBe("trashed");
  });
});

describe("the background check when the Room tab opens", () => {
  const ITEMS = ["s_incorporation", "s_articles", "s_cap_table", "s_earlier_rounds", "s_board_minutes", "s_accounts_12m", "s_forecast", "s_use_of_funds", "s_debts", "s_key_numbers", "s_customer_contracts", "s_product_demo"];

  async function pickAll(ids: readonly string[], hoursAgo: (i: number) => number) {
    for (const [i, id] of ids.entries()) {
      clock = new Date(NOW.getTime() - hoursAgo(i) * HOUR);
      await ok(pick({ id }));
    }
    clock = NOW;
    freshDrive();
  }

  it("checks up to 10 items older than 6 hours, oldest first, and skips hidden ones", async () => {
    // Picked 20 hours ago down to 9 hours ago, then 2 fresh ones.
    await pickAll(ITEMS, (i) => (i < 12 ? 20 - i : 0));
    await pickAll(["s_founder_bios", "s_option_pool"], () => 2);
    await ok(roomAdminChange(ACME, { op: "hide", id: "s_incorporation" }, deps()));
    const stale = staleFiles(await stored(), NOW);
    expect(stale).toHaveLength(ROOM_CHECK_BATCH);
    expect(stale[0]).toBe("s_articles");
    expect(stale).not.toContain("s_incorporation");
    expect(stale).not.toContain("s_founder_bios");
  });

  it("runs after the response, within the brand's limit, and writes no one's edit", async () => {
    await pickAll(["s_cap_table", "s_forecast"], () => 7);
    await pickAll(["s_debts"], () => 1);
    freshDrive({ [FILE]: driveFile(FILE, { trashed: true }) });
    const tasks: Array<() => Promise<unknown>> = [];
    const before = await rawDoc();
    const res = await roomRead(ACME_MEMBER, deps({ checkFiles: true, schedule: (t: () => Promise<unknown>) => tasks.push(t), limited: async () => false }));
    // The response shows the room as it was; the check runs after it.
    expect(item((res.body as RoomRead).room.items, "s_cap_table").file!.check.state).toBe("ok");
    expect(tasks).toHaveLength(1);
    await tasks[0]!();
    expect(transport).toHaveBeenCalledTimes(2);
    const after = await stored();
    expect(after.items.s_cap_table!.file!.check).toMatchObject({ at: NOW.toISOString(), state: "trashed" });
    expect(after.items.s_debts!.file!.check.at).toBe(new Date(NOW.getTime() - HOUR).toISOString());
    expect((await rawDoc()).updatedAt).toBe(before.updatedAt);
    expect(after.items.s_cap_table!.by).toBe("usr_admin");
  });

  it("does nothing past the brand's limit, without the grant, with Drive off, or with nothing stale", async () => {
    await pickAll(["s_cap_table"], () => 7);
    const tasks: Array<() => Promise<unknown>> = [];
    const schedule = (t: () => Promise<unknown>) => tasks.push(t);
    await roomRead(ACME, deps({ checkFiles: true, schedule, limited: async () => true }));
    await Promise.all(tasks.map((t) => t()));
    expect(transport).not.toHaveBeenCalled();
    tasks.length = 0;
    await roomRead(ACME, deps({ checkFiles: true, schedule, granted: async () => false }));
    await roomRead(ACME, deps({ schedule }));
    expect(tasks).toHaveLength(0);
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    await roomRead(ACME, deps({ checkFiles: true, schedule }));
    expect(tasks).toHaveLength(0);
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
    clock = new Date(NOW.getTime() - 6 * HOUR);
    checkStaleInBackground(ACME, await stored(), { ...deps(), schedule });
    expect(tasks).toHaveLength(0);
  });

  it("keeps the brand's own limit on background rounds when none is passed in: the 4th in a minute does nothing", async () => {
    await pickAll(["s_cap_table"], () => 7);
    const room = await stored();
    const tasks: Array<() => Promise<unknown>> = [];
    // No `limited` here: the real limit (ROOM_CHECK_LIMIT) is asked, on this test's own Firestore.
    for (let i = 0; i < 4; i++) checkStaleInBackground(ACME, room, { ...deps(), schedule: (t: () => Promise<unknown>) => tasks.push(t) });
    expect(tasks).toHaveLength(4);
    for (const t of tasks) await t();
    expect(ROOM_CHECK_LIMIT.burstLimit).toBe(3);
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it("stops the round at our own limits for the connection, keeping what was read", async () => {
    await pickAll(["s_cap_table", "s_forecast"], (i) => 9 - i);
    let calls = 0;
    // The connector asks its limit per connection and per brand: the connection's is reached after one call.
    const drive = { transport, log: () => {}, limit: async (_s: string, c: { prefix: string }) => c.prefix.startsWith("connector-conn") && calls++ > 0 };
    const round = await checkRoomFiles(ACME, ["s_cap_table", "s_forecast"], "usr_admin", { db, now: () => NOW, drive });
    expect(round).toEqual({ recorded: 1, later: 0, held: 0, stopped: "busy" });
  });

  const THREE = ["s_cap_table", "s_forecast", "s_debts"];
  const round = () => checkRoomFiles(ACME, THREE, "usr_admin", { db, now: () => NOW, drive: { transport, limit: async () => false, log: () => {} } });
  const states = async () => THREE.map((id) => stored().then((r) => r.items[id]!.file!.check.state));

  it("asks a paused connection once per round, and records it for every file on it", async () => {
    await pickAll(THREE, () => 7);
    await patchConnection({ pausedAt: NOW.toISOString(), pausedBy: "usr_admin" });
    vi.mocked(pickedFileMeta).mockClear();
    expect((await round()).recorded).toBe(3);
    expect(pickedFileMeta).toHaveBeenCalledTimes(1);
    expect(await Promise.all(await states())).toEqual(["paused", "paused", "paused"]);
    expect(transport).not.toHaveBeenCalled();
  });

  it("asks Google once per round when it ended the connection's sign in, and marks the connection once", async () => {
    await pickAll(THREE, () => 7);
    freshDrive({ [FILE]: () => driveError(401, "authError") });
    vi.mocked(pickedFileMeta).mockClear();
    expect((await round()).recorded).toBe(3);
    expect(pickedFileMeta).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(await Promise.all(await states())).toEqual(["signin_ended", "signin_ended", "signin_ended"]);
    expect(db.dump("data_connection_activity").filter((a) => a.kind === "failed")).toHaveLength(1);
  });

  it("asks a disconnected connection once per round", async () => {
    await pickAll(THREE, () => 7);
    await patchConnection({ status: "disconnected" });
    vi.mocked(pickedFileMeta).mockClear();
    expect((await round()).recorded).toBe(3);
    expect(pickedFileMeta).toHaveBeenCalledTimes(1);
    expect(await Promise.all(await states())).toEqual(["disconnected", "disconnected", "disconnected"]);
  });
});

describe("Vizzy's read of a picked file", () => {
  const vizzyRead = async () => {
    const r = await roomAgentRead(ACME_MEMBER, { db, now: () => clock, granted: async () => true, rateLimited: async () => false });
    expect(r.status).toBe(200);
    return r.body as RoomForVizzy;
  };

  beforeEach(() => {
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "true");
  });

  it("gives the name, kind, edit date and warning, never the link or the ids", async () => {
    transport = driveTransport({ [FILE]: driveFile(FILE, { permissions: [{ type: "anyone" }] }) });
    await ok(pick());
    const v = await vizzyRead();
    const cap = v.items.find((i) => i.id === "s_cap_table")!;
    expect(cap.file).toEqual({ name: "Seed deck v7", kind: "Google Slides", editedAt: "2026-12-12T09:30:00.000Z", checkedAt: NOW.toISOString(), warning: ROOM_DRIVE_WORDS.link, info: null });
    expect(cap.hasLink).toBe(true);
    const all = JSON.stringify(v);
    for (const secret of [LINK, "docs.google.com", CONN, FILE]) expect(all).not.toContain(secret);
  });

  it("gives the information line, and when Drive last answered while the connection couldn't be used", async () => {
    await ok(pick());
    expect((await vizzyRead()).items.find((i) => i.id === "s_cap_table")!.file).toMatchObject({ warning: null, info: ROOM_DRIVE_WORDS.people });
    await patchConnection({ status: "disconnected" });
    clock = new Date(NOW.getTime() + 7 * HOUR);
    await checkRoomFiles(ACME, ["s_cap_table"], "usr_admin", { db, now: () => clock, drive: { transport, limit: async () => false, log: () => {} } });
    expect((await vizzyRead()).items.find((i) => i.id === "s_cap_table")!.file).toMatchObject({ checkedAt: NOW.toISOString(), warning: null, info: ROOM_DRIVE_WORDS.disconnected });
  });

  it("keeps a known link or internet warning, as of the last check, when the connection can't be used", async () => {
    transport = driveTransport({ [FILE]: driveFile(FILE, { permissions: [{ type: "anyone" }] }) });
    await ok(pick());
    await patchConnection({ status: "disconnected" });
    clock = new Date(NOW.getTime() + 7 * HOUR);
    await checkRoomFiles(ACME, ["s_cap_table"], "usr_admin", { db, now: () => clock, drive: { transport, limit: async () => false, log: () => {} } });
    expect((await stored()).items.s_cap_table!.file!.check).toMatchObject({ state: "disconnected", anyone: "link", drive: "ok", driveAt: NOW.toISOString() });
    expect((await vizzyRead()).items.find((i) => i.id === "s_cap_table")!.file).toMatchObject({ checkedAt: NOW.toISOString(), warning: ROOM_DRIVE_WORDS.lastLink(shortDay(NOW.toISOString())), info: ROOM_DRIVE_WORDS.disconnected });
    // The Room tab shows both lines, the warning first, with the day Drive last answered.
    const day = shortDay(NOW.toISOString());
    const check = (state: "paused" | "disconnected" | "signin_ended", anyone: "public" | "link" | "domain" | "people" | "unknown") => fileCheckLines({ at: clock.toISOString(), state, anyone, drive: "ok", driveAt: NOW.toISOString() });
    expect(check("disconnected", "link")).toEqual([{ text: ROOM_DRIVE_WORDS.lastLink(day), warning: true }, { text: ROOM_DRIVE_WORDS.disconnected, warning: false }]);
    expect(check("disconnected", "link")[0]!.text).toMatch(/^At the check on \d{1,2} [A-Z][a-z]{2}, anyone with the link could open this file\./);
    expect(check("paused", "public")).toEqual([{ text: ROOM_DRIVE_WORDS.lastPublic(day), warning: true }, { text: ROOM_DRIVE_WORDS.paused, warning: false }]);
    expect(check("signin_ended", "link")[0]).toEqual({ text: ROOM_DRIVE_WORDS.lastLink(day), warning: true });
    // Only people added, an organisation, or unknown: no warning, as before.
    for (const anyone of ["people", "domain", "unknown"] as const) expect(check("paused", anyone)).toEqual([{ text: ROOM_DRIVE_WORDS.paused, warning: false }]);
  });

  it("gives no file with Drive off", async () => {
    await ok(pick());
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect((await vizzyRead()).items.find((i) => i.id === "s_cap_table")!.file).toBeNull();
  });
});

describe("what investors are told is ready", () => {
  const who = { brand: "Acme", logo: null, name: null, firm: null };
  const page = async () => roomPageView(await stored(), who, { files: isRoomDriveEnabled() });
  const capOnPage = async () => (await page()).sections.flatMap((s) => s.items).find((i) => i.name === "Cap table")!;
  const askLines = async () => (await readRoomPack(ACME, { personId: null, lines: [], deckId: null, brand: "Acme" }, { db })).sources.find((s) => s.kind === "room")!.lines;
  const checkAgainWith = async (answer: Parameters<typeof driveTransport>[0]) => {
    freshDrive(answer);
    await ok(roomAdminChange(ACME, { op: "check", id: "s_cap_table" }, deps()));
  };

  beforeEach(async () => {
    await ok(pick());
    await ok(roomAdminChange(ACME, { op: "item", id: "s_cap_table", status: "ready" }, deps()));
    await ok(roomAdminChange(ACME, { op: "item", id: "s_forecast", status: "ready", link: "https://drive.example.test/forecast" }, deps()));
    clock = new Date(NOW.getTime() + 7 * HOUR);
  });

  it("counts a picked file that opens as ready", async () => {
    expect((await page()).ready).toBe(2);
    expect((await capOnPage()).link).toBe(LINK);
    expect(await askLines()).toEqual(expect.arrayContaining(["Cap table: Ready", "Forecast or model: Ready"]));
  });

  it("leaves a file in the trash or gone out of ready on the investor page and in Ask the room", async () => {
    const answers: Array<Parameters<typeof driveTransport>[0]> = [{ [FILE]: driveFile(FILE, { trashed: true }) }, {}];
    for (const answer of answers) {
      await checkAgainWith(answer);
      expect((await page()).ready).toBe(1);
      expect((await capOnPage()).link).toBeNull();
      expect(await askLines()).toEqual(expect.arrayContaining(["Cap table: On its way", "Forecast or model: Ready"]));
    }
    // The Room tab still counts what the team marked.
    expect((await ok(roomRead(ACME, deps()))).ready).toBe(2);
  });

  /** Check the cap table again while its connection can't be used, an hour later. */
  const checkAgainWhile = async (patch: Record<string, unknown>) => {
    if (Object.keys(patch).length) await patchConnection(patch);
    clock = new Date(clock.getTime() + HOUR);
    return item(await ok(roomAdminChange(ACME, { op: "check", id: "s_cap_table" }, deps())), "s_cap_table");
  };
  const vizzyFile = async () => ((await roomAgentRead(ACME_MEMBER, { db, now: () => clock, granted: async () => true, rateLimited: async () => false })).body as RoomForVizzy).items.find((i) => i.id === "s_cap_table")!.file;

  it("keeps a file last seen in the trash out of ready after its connection is disconnected, and says so as of the last check", async () => {
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", "true");
    await checkAgainWith({ [FILE]: driveFile(FILE, { trashed: true }) });
    const cap = await checkAgainWhile({ status: "disconnected" });
    const trashedAt = new Date(NOW.getTime() + 7 * HOUR).toISOString();
    expect(cap.file!.check).toMatchObject({ state: "disconnected", drive: "trashed", driveAt: trashedAt });
    expect((await page()).ready).toBe(1);
    expect((await capOnPage()).link).toBeNull();
    expect(await askLines()).toEqual(expect.arrayContaining(["Cap table: On its way", "Forecast or model: Ready"]));
    expect(fileCheckLines(cap.file!.check)).toEqual([{ text: ROOM_DRIVE_WORDS.lastTrashed(shortDay(trashedAt)), warning: true }, { text: ROOM_DRIVE_WORDS.disconnected, warning: false }]);
    expect(await vizzyFile()).toMatchObject({ checkedAt: trashedAt, warning: ROOM_DRIVE_WORDS.lastTrashed(shortDay(trashedAt)), info: ROOM_DRIVE_WORDS.disconnected });
    // The Room tab still counts what the team marked.
    expect((await ok(roomRead(ACME, deps()))).ready).toBe(2);
    // With Drive off: as before Drive.
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect((await page()).ready).toBe(2);
    expect((await capOnPage()).link).toBe(LINK);
  });

  it("keeps a file last seen gone out of ready after its connection is paused", async () => {
    await checkAgainWith({});
    const cap = await checkAgainWhile({ pausedAt: clock.toISOString(), pausedBy: "usr_admin" });
    const goneAt = new Date(NOW.getTime() + 7 * HOUR).toISOString();
    expect(cap.file!.check).toMatchObject({ state: "paused", drive: "gone", driveAt: goneAt });
    expect((await page()).ready).toBe(1);
    expect((await capOnPage()).link).toBeNull();
    expect(await askLines()).toEqual(expect.arrayContaining(["Cap table: On its way"]));
    expect(fileCheckLines(cap.file!.check)).toEqual([{ text: ROOM_DRIVE_WORDS.lastGone(shortDay(goneAt)), warning: true }, { text: ROOM_DRIVE_WORDS.paused, warning: false }]);
    // Paused again on the next check: what Drive last said, and when, still stays.
    expect((await checkAgainWhile({})).file!.check).toMatchObject({ state: "paused", drive: "gone", driveAt: goneAt });
  });

  it("offers Open for a file last seen ok after its connection is disconnected", async () => {
    const cap = await checkAgainWhile({ status: "disconnected" });
    expect(cap.file!.check).toMatchObject({ state: "disconnected", drive: "ok" });
    expect((await page()).ready).toBe(2);
    expect((await capOnPage()).link).toBe(LINK);
    expect(await askLines()).toEqual(expect.arrayContaining(["Cap table: Ready"]));
    expect(fileCheckLines(cap.file!.check)).toEqual([{ text: ROOM_DRIVE_WORDS.disconnected, warning: false }]);
  });

  it("replaces what Drive last said once Drive answers again, or the file is picked again", async () => {
    await checkAgainWith({ [FILE]: driveFile(FILE, { trashed: true }) });
    await checkAgainWhile({ pausedAt: clock.toISOString(), pausedBy: "usr_admin" });
    await patchConnection({ pausedAt: null, pausedBy: null });
    clock = new Date(clock.getTime() + HOUR);
    await checkAgainWith({ [FILE]: driveFile(FILE) });
    expect((await stored()).items.s_cap_table!.file!.check).toEqual({ at: clock.toISOString(), state: "ok", anyone: "people" });
    expect((await capOnPage()).link).toBe(LINK);
    // Last seen in the trash, then a pick that Drive answers as ok: Open is back.
    await checkAgainWith({ [FILE]: driveFile(FILE, { trashed: true }) });
    await checkAgainWhile({ status: "disconnected" });
    await patchConnection({ status: "connected" });
    freshDrive();
    await ok(pick());
    expect((await stored()).items.s_cap_table!.file!.check).toMatchObject({ state: "ok" });
    expect((await stored()).items.s_cap_table!.file!.check).not.toHaveProperty("drive");
    expect((await stored()).items.s_cap_table!.file!.check).not.toHaveProperty("driveAt");
    expect((await page()).ready).toBe(2);
  });

  it("reads a check kept before Drive's last answer, or its day, was kept, as before", async () => {
    const was = { at: clock.toISOString(), state: "disconnected" as const, anyone: "link" as const };
    expect(fileCheckLines(was)).toEqual([{ text: ROOM_DRIVE_WORDS.lastLink(""), warning: true }, { text: ROOM_DRIVE_WORDS.disconnected, warning: false }]);
    expect(ROOM_DRIVE_WORDS.lastLink("")).toMatch(/^At the last check, /);
    expect(readyForInvestors({ status: "ready", file: { name: "", mimeType: "", editedAt: null, check: was } })).toBe(true);
    // What Drive last said, kept without its day: said as at the last check, and still not ready.
    const noDay = { ...was, drive: "trashed" as const };
    expect(fileCheckLines(noDay)[0]).toEqual({ text: ROOM_DRIVE_WORDS.lastTrashed(""), warning: true });
    expect(readyForInvestors({ status: "ready", file: { name: "", mimeType: "", editedAt: null, check: noDay } })).toBe(false);
    expect(carriedFrom(noDay, "paused")).toEqual({ anyone: "link", drive: "trashed" });
  });

  it("is as before Drive with Drive off", async () => {
    await checkAgainWith({ [FILE]: driveFile(FILE, { trashed: true }) });
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect((await page()).ready).toBe(2);
    expect((await capOnPage()).link).toBe(LINK);
    expect(await askLines()).toEqual(expect.arrayContaining(["Cap table: Ready"]));
  });
});

describe("recording checks", () => {
  const trashedAt = (at: Date) => ({ at: at.toISOString(), state: "trashed" as const, anyone: "people" as const });

  it("writes nothing with no room, or for a file picked again since", async () => {
    const check = trashedAt(NOW);
    expect(await recordRoomChecks(ACME, [{ itemId: "s_cap_table", connectionId: CONN, fileId: FILE, check }], db)).toBe(0);
    expect(await readRoom(ACME, db)).toBeNull();
    await ok(pick());
    expect(await recordRoomChecks(ACME, [{ itemId: "s_cap_table", connectionId: CONN, fileId: "1SomeOtherFile0000", check }], db)).toBe(0);
    expect((await stored()).items.s_cap_table!.file!.check.state).toBe("ok");
  });

  it("never writes a check read with another connection, even a newer one, or one older than the check kept", async () => {
    await ok(pick());
    const later = new Date(NOW.getTime() + HOUR);
    expect(await recordRoomChecks(ACME, [{ itemId: "s_cap_table", connectionId: OTHER_CONN, fileId: FILE, check: trashedAt(later) }], db)).toBe(0);
    expect(await recordRoomChecks(ACME, [{ itemId: "s_cap_table", connectionId: CONN, fileId: FILE, check: trashedAt(new Date(NOW.getTime() - HOUR)) }], db)).toBe(0);
    expect((await stored()).items.s_cap_table!.file!.check).toMatchObject({ state: "ok", at: NOW.toISOString() });
    // The same connection's newer check is written.
    expect(await recordRoomChecks(ACME, [{ itemId: "s_cap_table", connectionId: CONN, fileId: FILE, check: trashedAt(later) }], db)).toBe(1);
  });

  /** A background round whose Drive answer waits until `release`, so something else can happen meanwhile. */
  function slowRound(answer: Parameters<typeof driveTransport>[0], at: Date) {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const drive = driveTransport(answer);
    const slow = vi.fn(async (url: string, init?: RequestInit) => {
      await gate;
      return drive(url, init);
    });
    const done = checkRoomFiles(ACME, ["s_cap_table"], "usr_admin", { db, now: () => at, drive: { transport: slow, limit: async () => false, log: () => {} } });
    return { release, done };
  }

  it("a slow round never puts back trash after the founder restored the file and pressed Check again", async () => {
    await ok(pick());
    const t1 = new Date(NOW.getTime() + 7 * HOUR);
    const round = slowRound({ [FILE]: driveFile(FILE, { trashed: true }) }, t1);
    // The founder restores it in Drive and presses Check again a minute later.
    clock = new Date(t1.getTime() + 60_000);
    freshDrive();
    expect(item(await ok(roomAdminChange(ACME, { op: "check", id: "s_cap_table" }, deps())), "s_cap_table").file!.check.state).toBe("ok");
    round.release();
    expect((await round.done).recorded).toBe(0);
    expect((await stored()).items.s_cap_table!.file!.check).toMatchObject({ state: "ok", at: clock.toISOString() });
  });

  it("a slow round never marks gone a file another admin picked again on their own connection", async () => {
    await ok(pick());
    await seedDriveConnection(ACME, db, { id: OTHER_CONN, now: NOW, ownerUid: "usr_second_admin", label: "sam@example.com", tokenValidMs: 30 * 24 * HOUR });
    const t1 = new Date(NOW.getTime() + 7 * HOUR);
    const round = slowRound({}, t1);
    clock = new Date(t1.getTime() + 60_000);
    freshDrive();
    await ok(pick({ connectionId: OTHER_CONN }, { ...ACME, userId: "usr_second_admin" }));
    round.release();
    expect((await round.done).recorded).toBe(0);
    expect((await stored()).items.s_cap_table!.file).toMatchObject({ connectionId: OTHER_CONN, check: { state: "ok" } });
  });

  it("a round that runs past Check again still records what it read after it, and counts only what it wrote", async () => {
    await ok(pick({ id: "s_forecast" }));
    await ok(pick());
    const t0 = new Date(NOW.getTime() + 7 * HOUR);
    clock = t0;
    // The round's first read (the forecast's file) waits; what Drive says after it is `answer`.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let answer: Parameters<typeof driveTransport>[0] = { [FILE]: driveFile(FILE) };
    let first = true;
    const slow = vi.fn(async (url: string, init?: RequestInit) => {
      if (first) {
        first = false;
        await gate;
      }
      return driveTransport(answer)(url, init);
    });
    const done = checkRoomFiles(ACME, ["s_forecast", "s_cap_table"], "usr_admin", { db, now: () => clock, drive: { transport: slow, limit: async () => false, log: () => {} } });
    // A minute in, the founder presses Check again on the cap table: it opens.
    clock = new Date(t0.getTime() + 60_000);
    freshDrive();
    await ok(roomAdminChange(ACME, { op: "check", id: "s_cap_table" }, deps()));
    // Then the file goes to the trash, and the round reads it after that.
    answer = { [FILE]: driveFile(FILE, { trashed: true }) };
    clock = new Date(t0.getTime() + 120_000);
    release();
    expect((await done).recorded).toBe(2);
    expect((await stored()).items.s_cap_table!.file!.check).toMatchObject({ state: "trashed", at: clock.toISOString() });
    const cap = (await roomPageView(await stored(), { brand: "Acme", logo: null, name: null, firm: null }, { files: true })).sections.flatMap((s) => s.items).find((i) => i.name === "Cap table")!;
    expect(cap.link).toBeNull();
  });

  it("counts only the checks it wrote, not one left out because the file was picked again meanwhile", async () => {
    await ok(pick({ id: "s_forecast" }));
    await ok(pick());
    await seedDriveConnection(ACME, db, { id: OTHER_CONN, now: NOW, ownerUid: "usr_second_admin", label: "sam@example.com", tokenValidMs: 30 * 24 * HOUR });
    clock = new Date(NOW.getTime() + 7 * HOUR);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const drive = driveTransport({ [FILE]: driveFile(FILE) });
    const slow = vi.fn(async (url: string, init?: RequestInit) => {
      await gate;
      return drive(url, init);
    });
    const done = checkRoomFiles(ACME, ["s_forecast", "s_cap_table"], "usr_admin", { db, now: () => clock, drive: { transport: slow, limit: async () => false, log: () => {} } });
    // Another admin picks the cap table again on their own connection while the round waits.
    clock = new Date(clock.getTime() + 60_000);
    freshDrive();
    await ok(pick({ connectionId: OTHER_CONN }, { ...ACME, userId: "usr_second_admin" }));
    release();
    expect((await done).recorded).toBe(1);
  });

  it("a round that can't reach Drive keeps a Check again's trash it never saw, so investors get no Open", async () => {
    const FILE_B = "1ZyXwVuTsRqPoNmLkJiHgFe";
    freshDrive({ [FILE]: driveFile(FILE), [FILE_B]: driveFile(FILE_B) });
    for (const [id, fileId] of [["s_cap_table", FILE], ["s_forecast", FILE_B]] as const) {
      await ok(pick({ id, fileId }));
      await ok(roomAdminChange(ACME, { op: "item", id, status: "ready" }, deps()));
    }
    clock = new Date(NOW.getTime() + 7 * HOUR);
    // The round reads the room (cap table: ok), then the forecast. While that read is out, a Check
    // again finds the cap table in the trash and is recorded, then an admin pauses the connection.
    const slow = driveTransport({
      [FILE_B]: (async () => {
        const at = new Date(clock.getTime() + 1000).toISOString();
        await recordRoomChecks(ACME, [{ itemId: "s_cap_table", connectionId: CONN, fileId: FILE, check: { at, state: "trashed", anyone: "people" } }], db);
        await patchConnection({ pausedAt: at, pausedBy: "usr_admin" });
        clock = new Date(clock.getTime() + 2000);
        return new Response(JSON.stringify(driveFile(FILE_B)), { status: 200, headers: { "content-type": "application/json" } });
      }) as unknown as () => Response,
    });
    expect((await stored()).items.s_cap_table!.file!.check.state).toBe("ok");
    await checkRoomFiles(ACME, ["s_forecast", "s_cap_table"], "usr_admin", { db, now: () => clock, drive: { transport: slow, limit: async () => false, log: () => {} } });
    const after = await stored();
    expect(after.items.s_cap_table!.file!.check).toMatchObject({ state: "paused", anyone: "people", drive: "trashed", driveAt: new Date(NOW.getTime() + 7 * HOUR + 1000).toISOString() });
    const page = roomPageView(after, { brand: "Acme", logo: null, name: null, firm: null }, { files: true });
    expect(page.sections.flatMap((s) => s.items).find((i) => i.name === "Cap table")!.link).toBeNull();
    expect(page.ready).toBe(1);
  });

  it("carries who can open a file from the check kept at write time, not the round's early copy", async () => {
    await ok(pick());
    // A round that read the cap table when only people added could open it, writing gone after a
    // Check again found it open to anyone with the link: who can open it is the newer check's.
    const later = new Date(NOW.getTime() + HOUR).toISOString();
    await recordRoomChecks(ACME, [{ itemId: "s_cap_table", connectionId: CONN, fileId: FILE, check: { at: later, state: "ok", anyone: "link" } }], db);
    const at = new Date(NOW.getTime() + 2 * HOUR).toISOString();
    expect(await recordRoomChecks(ACME, [{ itemId: "s_cap_table", connectionId: CONN, fileId: FILE, carry: true, check: { at, state: "gone", anyone: "people" } }], db)).toBe(1);
    expect((await stored()).items.s_cap_table!.file!.check).toEqual({ at, state: "gone", anyone: "link" });
  });

  it("knows the same kinds of sharing the connector reads", () => {
    expect([...ROOM_FILE_ANYONE]).toEqual([...DRIVE_SHARING]);
  });
});
