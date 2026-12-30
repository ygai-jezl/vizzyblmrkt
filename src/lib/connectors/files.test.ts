import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { changeDataConnection, forTenant, type TenantContext } from "@/lib/tenant";
import { connectedFilesConnectionIds, DRIVE_TEXT_EXPORTS, driveFileOf, exportPickedFile, ownFilesConnections, pickedFileMeta, sharingOf, withoutInlineImages } from "./files";
import { driveError, driveFile, driveTransport, seedDriveConnection, stubDriveEnv } from "./testing/drive";

// The token keeper's answer, overridden for a refusal the real keeper can't give on a test machine.
const tokenAnswer = vi.hoisted(() => ({ code: null as string | null }));
vi.mock("./service", async (importOriginal) => {
  const real = await importOriginal<typeof import("./service")>();
  return {
    ...real,
    connectionToken: (...args: Parameters<typeof real.connectionToken>) =>
      tokenAnswer.code ? Promise.resolve({ ok: false as const, code: tokenAnswer.code as never, retryAfterSec: null, recorded: false }) : real.connectionToken(...args),
  };
});

// One picked file's details from Drive, on the brand's own Google Drive and Slides connection.
// Google is never called: a stub transport answers files.get by file id. Every account is made up.

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { ...A, tenantId: "ten_b" };
const NOW = new Date("2026-12-14T10:00:00.000Z");
const ID = "dcn_aaaaaaaaaaaaaaaaaaaa";
const FILE = "1AbCdEfGhIjKlMnOpQrStUv";

let db: FakeFirestore;
let transport: ReturnType<typeof driveTransport>;
const deps = () => ({ db, transport, limit: async () => false, log: () => {}, now: NOW });
const load = async (ctx = A, id = ID) => forTenant(ctx, db).dataConnections.getById(id);

beforeEach(async () => {
  tokenAnswer.code = null;
  db = new FakeFirestore();
  stubDriveEnv();
  transport = driveTransport({ [FILE]: driveFile(FILE) });
});
afterEach(() => vi.unstubAllEnvs());

describe("pickedFileMeta", () => {
  it("reads the file's details, kinds of sharing only, and asks Drive for no names or addresses", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    const r = await pickedFileMeta(A, ID, FILE, "usr_admin", deps());
    expect(r).toEqual({
      ok: true,
      file: { fileId: FILE, name: "Seed deck v7", mimeType: "application/vnd.google-apps.presentation", webViewLink: `https://docs.google.com/presentation/d/${FILE}/edit?usp=drivesdk`, modifiedTime: "2026-12-12T09:30:00.000Z", trashed: false, sharing: "people" },
    });
    const url = decodeURIComponent(String(transport.mock.calls[0]![0]));
    expect(url).toContain("permissions(type,allowFileDiscovery)");
    expect(url).not.toMatch(/emailAddress|displayName|owners/);
    expect((transport.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ authorization: "Bearer made-up-drive-access" });
  });

  it("says when a file is in the trash", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    transport = driveTransport({ [FILE]: driveFile(FILE, { trashed: true }) });
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", deps())).toMatchObject({ ok: true, file: { trashed: true } });
  });

  it("calls a 404 the file's, never the connection's", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    const before = await load();
    expect(await pickedFileMeta(A, ID, "1MissingFileId0000", "usr_admin", deps())).toEqual({ ok: false, why: "gone" });
    const after = await load();
    expect(after!.health).toEqual(before!.health);
    expect(db.dump("data_connection_activity").map((a) => a.kind)).toEqual(["connected"]);
  });

  it("calls a 403 on one file no access, and a rate limit later, neither marking the connection", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    transport = driveTransport({ [FILE]: () => driveError(403, "appNotAuthorizedToFile"), "1RateLimitedFile00": () => driveError(403, "userRateLimitExceeded"), "1TooManyFile000000": () => driveError(429, "rateLimitExceeded") });
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "no_access" });
    expect(await pickedFileMeta(A, ID, "1RateLimitedFile00", "usr_admin", deps())).toEqual({ ok: false, why: "later" });
    expect(await pickedFileMeta(A, ID, "1TooManyFile000000", "usr_admin", deps())).toEqual({ ok: false, why: "later" });
    expect((await load())!.health.state).toBe("ok");
    expect(db.dump("data_connection_activity").map((a) => a.kind)).toEqual(["connected"]);
  });

  it("calls each of Drive's usage limits later, never no access: the project's daily limit as much as a rate limit", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    // The 403 usage limits in developers.google.com/workspace/drive/api/guides/handle-errors.
    const reasons = ["dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded", "sharingRateLimitExceeded"];
    const ids = reasons.map((_, i) => `1UsageLimitFile${String(i).padStart(4, "0")}`);
    transport = driveTransport(Object.fromEntries(ids.map((id, i) => [id, () => driveError(403, reasons[i]!)])));
    for (const id of ids) expect(await pickedFileMeta(A, ID, id, "usr_admin", deps())).toEqual({ ok: false, why: "later" });
    expect((await load())!.health.state).toBe("ok");
  });

  it("calls a connection paused for a while after failures held, without asking Drive", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    await changeDataConnection(A, ID, (cur) => ({ patch: { health: { ...cur.health, state: "paused", failures: 5, pausedUntil: new Date(NOW.getTime() + 60 * 60_000).toISOString() } }, activity: [] }), db);
    transport = driveTransport({ [FILE]: driveFile(FILE) });
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "held" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("says this copy has no vault key, not that Google ended the sign in, and leaves the connection alone", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    const before = await load();
    tokenAnswer.code = "vault_unconfigured";
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "vault_unconfigured" });
    expect(transport).not.toHaveBeenCalled();
    expect((await load())!.health).toEqual(before!.health);
  });

  it("says this copy has no Google sign in settings, not that Google ended the sign in", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    const before = await load();
    tokenAnswer.code = "signin_unconfigured";
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "signin_unconfigured" });
    expect(transport).not.toHaveBeenCalled();
    expect((await load())!.health).toEqual(before!.health);
    expect(db.dump("data_connection_activity").map((a) => a.kind)).toEqual(["connected"]);
    // With no Google client at all, Google Drive and Slides is off on this copy before any token is asked for.
    tokenAnswer.code = null;
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "");
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "off" });
  });

  it("marks the connection only when Google ended the sign in (a 401)", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    transport = driveTransport({ [FILE]: () => driveError(401, "authError") });
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "signin_ended" });
    expect((await load())!.health.lastErrorCode).toBe("signin_refused");
    expect(db.dump("data_connection_activity").map((a) => `${a.kind}${a.code ? `:${a.code}` : ""}`)).toContain("failed:signin_refused");
  });

  it("calls nothing for a paused or disconnected connection, or with Drive off", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW, pausedAt: NOW.toISOString() });
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "paused" });
    const GONE = "dcn_bbbbbbbbbbbbbbbbbbbb";
    await seedDriveConnection(A, db, { id: GONE, now: NOW, status: "disconnected" });
    expect(await pickedFileMeta(A, GONE, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "disconnected" });
    const ON = "dcn_cccccccccccccccccccc";
    await seedDriveConnection(A, db, { id: ON, now: NOW });
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect(await pickedFileMeta(A, ON, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "off" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses another brand's connection and an id that isn't a file id, before calling Drive", async () => {
    await seedDriveConnection(B, db, { id: ID, now: NOW });
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", deps())).toEqual({ ok: false, why: "disconnected" });
    await seedDriveConnection(A, db, { id: "dcn_dddddddddddddddddddd", now: NOW });
    expect(await pickedFileMeta(A, "dcn_dddddddddddddddddddd", "../about?x", "usr_admin", deps())).toEqual({ ok: false, why: "bad_file" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("stops at our own limits for the connection", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    expect(await pickedFileMeta(A, ID, FILE, "usr_admin", { ...deps(), limit: async () => true })).toEqual({ ok: false, why: "busy" });
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("who can open a file", () => {
  it("reads public, link, organisation and people from the kinds of permission, and unknown without them", () => {
    expect(sharingOf([{ type: "user" }, { type: "anyone", allowFileDiscovery: true }])).toBe("public");
    expect(sharingOf([{ type: "anyone", allowFileDiscovery: false }])).toBe("link");
    expect(sharingOf([{ type: "domain", allowFileDiscovery: false }, { type: "user" }])).toBe("domain");
    expect(sharingOf([{ type: "user" }, { type: "group" }])).toBe("people");
    expect(sharingOf(undefined)).toBe("unknown");
  });

  it("takes only an answer for the file it asked about", () => {
    expect(driveFileOf(driveFile(FILE), "1SomeOtherFile0000")).toBeNull();
    expect(driveFileOf({ ...driveFile(FILE), webViewLink: "javascript:alert(1)" }, FILE)?.webViewLink).toBeNull();
    expect(driveFileOf(driveFile(FILE, { permissions: null }), FILE)?.sharing).toBe("unknown");
  });
});

describe("ownFilesConnections", () => {
  it("lists only this person's own connected, unpaused Drive connections in this brand", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    await seedDriveConnection(A, db, { id: "dcn_bbbbbbbbbbbbbbbbbbbb", now: NOW, ownerUid: "usr_other", label: "sam@example.com" });
    await seedDriveConnection(A, db, { id: "dcn_cccccccccccccccccccc", now: NOW, pausedAt: NOW.toISOString() });
    await seedDriveConnection(A, db, { id: "dcn_dddddddddddddddddddd", now: NOW, status: "disconnected" });
    await seedDriveConnection(B, db, { id: "dcn_eeeeeeeeeeeeeeeeeeee", now: NOW });
    expect(await ownFilesConnections(A, "usr_admin", { db })).toEqual([{ id: ID, label: "alex@example.com" }]);
    expect(await ownFilesConnections(A, "", { db })).toEqual([]);
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect(await ownFilesConnections(A, "usr_admin", { db })).toEqual([]);
  });

  it("lists this person's paused ones too only when asked, each saying whether it is paused", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    await seedDriveConnection(A, db, { id: "dcn_bbbbbbbbbbbbbbbbbbbb", now: NOW, ownerUid: "usr_other", label: "sam@example.com", pausedAt: NOW.toISOString() });
    await seedDriveConnection(A, db, { id: "dcn_cccccccccccccccccccc", now: new Date(NOW.getTime() + 1000), pausedAt: NOW.toISOString() });
    await seedDriveConnection(A, db, { id: "dcn_dddddddddddddddddddd", now: NOW, status: "disconnected" });
    // The default leaves paused ones out, exactly as the room and the Raise page read it.
    expect(await ownFilesConnections(A, "usr_admin", { db })).toEqual([{ id: ID, label: "alex@example.com" }]);
    expect(await ownFilesConnections(A, "usr_admin", { db }, { paused: true })).toEqual([
      { id: ID, label: "alex@example.com", paused: false },
      { id: "dcn_cccccccccccccccccccc", label: "alex@example.com", paused: true },
    ]);
  });
});

describe("connectedFilesConnectionIds", () => {
  it("lists the brand's connected Drive connections, paused or not, whoever signed in", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    await seedDriveConnection(A, db, { id: "dcn_bbbbbbbbbbbbbbbbbbbb", now: NOW, ownerUid: "usr_other", label: "sam@example.com" });
    await seedDriveConnection(A, db, { id: "dcn_cccccccccccccccccccc", now: NOW, pausedAt: NOW.toISOString() });
    await seedDriveConnection(A, db, { id: "dcn_dddddddddddddddddddd", now: NOW, status: "disconnected" });
    await seedDriveConnection(B, db, { id: "dcn_eeeeeeeeeeeeeeeeeeee", now: NOW });
    expect((await connectedFilesConnectionIds(A, { db })).sort()).toEqual([ID, "dcn_bbbbbbbbbbbbbbbbbbbb", "dcn_cccccccccccccccccccc"]);
  });
});

describe("exportPickedFile", () => {
  const DOC = "application/vnd.google-apps.document";
  const SLIDES = "application/vnd.google-apps.presentation";
  const SHEET = "application/vnd.google-apps.spreadsheet";
  const asked = () => transport.mock.calls.map((c) => decodeURIComponent(String(c[0])).replace(/^.*\/export\?mimeType=/, ""));

  it("reads a Doc as Markdown, a Slides deck as plain text and a Sheet as CSV, with the connection's token", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    transport = driveTransport({}, { [FILE]: (as) => `# Plans\r\n\r\nRead as ${as}\r\n` });
    expect(await exportPickedFile(A, ID, FILE, DOC, "usr_admin", deps())).toEqual({ ok: true, text: "# Plans\n\nRead as text/markdown", as: "text/markdown" });
    expect(await exportPickedFile(A, ID, FILE, SLIDES, "usr_admin", deps())).toMatchObject({ ok: true, as: "text/plain" });
    expect(await exportPickedFile(A, ID, FILE, SHEET, "usr_admin", deps())).toMatchObject({ ok: true, as: "text/csv" });
    expect(asked()).toEqual(["text/markdown", "text/plain", "text/csv"]);
    expect(Object.keys(DRIVE_TEXT_EXPORTS)).toEqual([DOC, SLIDES, SHEET]);
    const init = transport.mock.calls[0]![1] as RequestInit;
    expect(init.headers).toMatchObject({ authorization: "Bearer made-up-drive-access", accept: "text/markdown" });
    expect(String(transport.mock.calls[0]![0])).toBe(`https://www.googleapis.com/drive/v3/files/${FILE}/export?mimeType=text%2Fmarkdown`);
  });

  it("refuses any other kind of file without asking Drive", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    for (const kind of ["application/pdf", "application/vnd.google-apps.form", "image/png"]) {
      expect(await exportPickedFile(A, ID, FILE, kind, "usr_admin", deps())).toEqual({ ok: false, why: "not_google_file" });
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it("calls a file with no text empty, once a Doc's pictures are taken out", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    transport = driveTransport({}, { [FILE]: "  \n\n", "1PictureOnlyDoc000": "![][image1]\n\n[image1]: <data:image/png;base64,iVBORw0KGgo=>\n" });
    expect(await exportPickedFile(A, ID, FILE, SLIDES, "usr_admin", deps())).toEqual({ ok: false, why: "empty" });
    expect(await exportPickedFile(A, ID, "1PictureOnlyDoc000", DOC, "usr_admin", deps())).toEqual({ ok: false, why: "empty" });
  });

  it("reads a Doc again as plain text when its Markdown is over the cap, and calls it too large when that is too", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    const big = "x".repeat(512 * 1024 + 1);
    transport = driveTransport({}, { [FILE]: (as) => (as === "text/markdown" ? big : "Plans\n\nPro costs 9 dollars."), "1BigEverywhere0000": big });
    expect(await exportPickedFile(A, ID, FILE, DOC, "usr_admin", deps())).toEqual({ ok: true, text: "Plans\n\nPro costs 9 dollars.", as: "text/plain" });
    expect(await exportPickedFile(A, ID, "1BigEverywhere0000", DOC, "usr_admin", deps())).toEqual({ ok: false, why: "too_large" });
    expect(await exportPickedFile(A, ID, "1BigEverywhere0000", SHEET, "usr_admin", deps())).toEqual({ ok: false, why: "too_large" });
    expect(asked()).toEqual(["text/markdown", "text/plain", "text/markdown", "text/plain", "text/csv"]);
  });

  it("calls Google's own export limit too large, and never marks the connection for it", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    transport = driveTransport({}, { [FILE]: () => driveError(403, "exportSizeLimitExceeded") });
    expect(await exportPickedFile(A, ID, FILE, SLIDES, "usr_admin", deps())).toEqual({ ok: false, why: "too_large" });
    expect((await load())!.health.state).toBe("ok");
  });

  it("reads Drive's failures as the file's, as a details read does, and only a 401 marks the connection", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW });
    transport = driveTransport(
      {},
      { [FILE]: () => driveError(403, "appNotAuthorizedToFile"), "1RateLimitedFile00": () => driveError(403, "userRateLimitExceeded"), "1EndedSignIn000000": () => driveError(401, "authError") },
    );
    expect(await exportPickedFile(A, ID, FILE, SLIDES, "usr_admin", deps())).toEqual({ ok: false, why: "no_access" });
    expect(await exportPickedFile(A, ID, "1RateLimitedFile00", SLIDES, "usr_admin", deps())).toEqual({ ok: false, why: "later" });
    expect(await exportPickedFile(A, ID, "1MissingFileId0000", SLIDES, "usr_admin", deps())).toEqual({ ok: false, why: "gone" });
    expect((await load())!.health.state).toBe("ok");
    expect(await exportPickedFile(A, ID, "1EndedSignIn000000", SLIDES, "usr_admin", deps())).toEqual({ ok: false, why: "signin_ended" });
    expect((await load())!.health.lastErrorCode).toBe("signin_refused");
  });

  it("calls nothing for a disconnected or another brand's connection, a bad id, or our own limits", async () => {
    await seedDriveConnection(A, db, { id: ID, now: NOW, status: "disconnected" });
    expect(await exportPickedFile(A, ID, FILE, DOC, "usr_admin", deps())).toEqual({ ok: false, why: "disconnected" });
    await seedDriveConnection(B, db, { id: "dcn_bbbbbbbbbbbbbbbbbbbb", now: NOW });
    expect(await exportPickedFile(A, "dcn_bbbbbbbbbbbbbbbbbbbb", FILE, DOC, "usr_admin", deps())).toEqual({ ok: false, why: "disconnected" });
    await seedDriveConnection(A, db, { id: "dcn_cccccccccccccccccccc", now: NOW });
    expect(await exportPickedFile(A, "dcn_cccccccccccccccccccc", "../about?x", DOC, "usr_admin", deps())).toEqual({ ok: false, why: "bad_file" });
    expect(await exportPickedFile(A, "dcn_cccccccccccccccccccc", FILE, DOC, "usr_admin", { ...deps(), limit: async () => true })).toEqual({ ok: false, why: "busy" });
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("withoutInlineImages", () => {
  it("takes out pictures Google wrote as data addresses, and keeps the words and real links", () => {
    const md = [
      "# Plans",
      "",
      "![][image1]",
      "",
      "See [our pricing](https://acme.example.test/pricing) and ![a chart](data:image/png;base64,AAAA).",
      "",
      "[image1]: <data:image/png;base64,iVBORw0KGgo=>",
      "[docs]: https://acme.example.test/docs",
    ].join("\n");
    expect(withoutInlineImages(md)).toBe(["# Plans", "", "See [our pricing](https://acme.example.test/pricing) and .", "", "[docs]: https://acme.example.test/docs"].join("\n"));
  });

  it("takes out a drawing whose address holds brackets, all of it", () => {
    const drawing = "![a turned square](data:image/svg+xml,%3Csvg%3E%3Cg%20transform='rotate(45)'%3E%3Cuse%20fill='url(%23a)'/%3E%3C/g%3E%3C/svg%3E)";
    expect(withoutInlineImages(`Our mark ${drawing} on tea.`)).toBe("Our mark  on tea.");
  });

  it("goes through a file of pictures that never close once", () => {
    for (const md of ["![](data:".repeat(50_000), `![](data:${"(a)".repeat(150_000)}`, "![](data:(a)(a)".repeat(30_000)]) {
      const began = performance.now();
      expect(withoutInlineImages(md)).toBe(md);
      expect(performance.now() - began).toBeLessThan(1_000);
    }
  });
});
