import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";

// Google Drive and Slides through the routes: Sign in with Google names the Google account as the
// connection's account (nothing to pick), and the picker route hands the brand's admins what
// Google's Picker needs. Google is never called: the global fetch that src/lib/security/ssrf.ts
// uses is a stub answering by address. Every account is made up, at example.com.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

// The tenant layer as it is, with two holds a test can set: one before a connection is created (to
// order two sign in finishes), and a failure for the next change (to see a tidy that throws).
const tenantHooks = vi.hoisted(() => ({ beforeCreate: null as null | (() => Promise<void>), failChange: null as null | Error }));
vi.mock("@/lib/tenant", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tenant")>();
  return {
    ...real,
    createDataConnection: async (...args: Parameters<typeof real.createDataConnection>) => {
      const hold = tenantHooks.beforeCreate;
      tenantHooks.beforeCreate = null;
      if (hold) await hold();
      return real.createDataConnection(...args);
    },
    changeDataConnection: async (...args: Parameters<typeof real.changeDataConnection>) => {
      if (tenantHooks.failChange) throw tenantHooks.failChange;
      return real.changeDataConnection(...args);
    },
  };
});

const startRoute = await import("./[connectorId]/start/route");
const callbackRoute = await import("./callback/route");
const pickerRoute = await import("./connections/[connectionId]/picker/route");
const connectionRoute = await import("./connections/[connectionId]/route");
const checkRoute = await import("./connections/[connectionId]/check/route");
const grantsRoute = await import("./connections/[connectionId]/grants/route");
const listRoute = await import("./route");
const { forTenant, changeDataConnection, createDataConnection } = await import("@/lib/tenant");
const { healthyAt } = await import("@/lib/connectors/health");
const { PICKER_UNCONFIGURED, PICKER_NOT_YOURS, DRIVE_OFF_MESSAGE } = await import("@/lib/connectors/picker");
const { SIGNIN_REASONS, FILES_ACCOUNT_MESSAGE, FILES_GRANTS_MESSAGE, SAME_GOOGLE_ACCOUNT } = await import("@/lib/connectors/messages");
const { getForActor } = await import("@/lib/connectors/service");

const ORIGIN = "https://app.yougrow.test";
const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const admin2 = { ...admin, userId: "usr_admin2" };
const otherBrand = { ...admin, tenantId: "ten_B" };
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ABOUT_URL = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)";
// Drive's stable ids for two made-up Google accounts.
const ALEX = "01234567890123456789";
const SAM = "98765432109876543210";
const PICKER_KEY = "made-up-picker-key-0123456789abcdef";
const PROJECT_NUMBER = "123456789012";

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let tokenAnswer: () => Response;
let address: string;
let googleId: string;
let fetchMock: ReturnType<typeof vi.fn>;
let db: FakeFirestore;
const logged: string[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitState();
  tenantHooks.beforeCreate = null;
  tenantHooks.failChange = null;
  logged.length = 0;
  db = new FakeFirestore();
  store.db = db;
  address = "alex@example.com";
  googleId = ALEX;
  tokenAnswer = () => answer({ access_token: "made-up-access", refresh_token: "made-up-refresh", expires_in: 3599, scope: SCOPE, token_type: "Bearer" });
  fetchMock = vi.fn(async (url: string | URL) => {
    if (String(url) === TOKEN_URL) return tokenAnswer();
    if (String(url) === ABOUT_URL) return answer({ user: { emailAddress: address, permissionId: googleId } });
    return answer({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "drive-route-test-vault-root-0123456789ab");
  vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "made-up-client.example.test");
  vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "made-up-client-secret");
  vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", ORIGIN);
  vi.stubEnv("CONNECTOR_GOOGLE_PICKER_KEY", PICKER_KEY);
  vi.stubEnv("CONNECTOR_GOOGLE_PROJECT_NUMBER", PROJECT_NUMBER);
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const p = (connectorId: string) => ({ params: Promise.resolve({ connectorId }) });
async function start(body?: unknown) {
  const res = await startRoute.POST(
    new Request(`${ORIGIN}/api/admin/connectors/google-drive/start`, {
      method: "POST",
      headers: { "content-type": "application/json", host: "app.yougrow.test" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    p("google-drive"),
  );
  expect(res.status).toBe(200);
  const url = new URL(((await res.json()) as { url: string }).url);
  return { url, state: url.searchParams.get("state")!, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0]! };
}
const callback = (query: Record<string, string>, cookie: string) =>
  callbackRoute.GET(new Request(`${ORIGIN}/api/admin/connectors/callback?${new URLSearchParams(query)}`, { headers: { host: "app.yougrow.test", "sec-fetch-site": "cross-site", cookie } }));
const where = (res: Response) => new URL(res.headers.get("location") ?? "", ORIGIN);
const connections = () => db.dump("data_connections");

async function connect(): Promise<string> {
  const s = await start();
  const to = where(await callback({ state: s.state, code: "made-up-code" }, s.cookie));
  expect(to.searchParams.get("status")).toBe("connected");
  return to.searchParams.get("connection")!;
}

function pick(id: string, headers: Record<string, string> = {}) {
  return pickerRoute.POST(new Request(`${ORIGIN}/api/admin/connectors/connections/${id}/picker`, { method: "POST", headers: { host: "app.yougrow.test", ...headers } }), {
    params: Promise.resolve({ connectionId: id }),
  });
}

describe("signing in to Google Drive and Slides", () => {
  it("asks Google for drive.file alone, and saves the Google account's id as the account and its address as the label, with nothing to pick", async () => {
    const s = await start();
    expect(s.url.searchParams.get("scope")).toBe(SCOPE);
    const to = where(await callback({ state: s.state, code: "made-up-code" }, s.cookie));
    expect(to.pathname).toBe("/admin/account/connections/google-drive");
    const id = to.searchParams.get("connection")!;
    const conn = (await forTenant(admin as never, db).dataConnections.getById(id))!;
    expect(conn).toMatchObject({ connectorId: "google-drive", method: "oauth_pkce", account: ALEX, label: "alex@example.com", ownerUid: "usr_admin", status: "connected", grants: [] });
    expect(JSON.stringify(db.raw("data_connections", id))).not.toMatch(/made-up-(access|refresh)/);
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([TOKEN_URL, ABOUT_URL]);
    // So the Listing doesn't send it on to a picker of sites, and Connected offers the Picker instead.
    const view = await getForActor(admin as never, { kind: "human", uid: "usr_admin", role: "admin" }, id, { db });
    expect(view).toMatchObject({ ok: true, value: { gives: "files", label: "alex@example.com", needsAccount: false, canReadLive: false, details: { account: ALEX } } });
  });

  it("connects one Google account once per brand, known by its id whatever its address says: a second sign in signs that one in again", async () => {
    address = "Alex@Example.com";
    const id = await connect();
    address = "alex@example.com";
    session.getAdminContext.mockResolvedValue(admin2);
    const s = await start();
    expect(Object.fromEntries(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams)).toEqual({ status: "connected", connection: id, reconnected: "1" });
    expect(connections()).toHaveLength(1);
    // The admin who signed in picks its files now, and its address is renewed.
    expect(db.raw("data_connections", id)).toMatchObject({ ownerUid: "usr_admin2", label: "alex@example.com", account: ALEX });
    expect((await pick(id)).status).toBe(200);
    session.getAdminContext.mockResolvedValue(admin);
    address = "sam@example.com";
    googleId = SAM;
    await connect();
    expect(connections()).toHaveLength(2);
  });

  it("keeps one of two finishes for one Google account that both passed the check, the smaller id, and signs the other in on it", async () => {
    const first = await start();
    const second = await start();
    // Both finishes wait at Google's about.get until both are there, so both check before either saves.
    let arrived = 0;
    let release!: () => void;
    const together = new Promise<void>((resolve) => (release = resolve));
    fetchMock.mockImplementation(async (url: string | URL) => {
      if (String(url) === TOKEN_URL) return tokenAnswer();
      if (String(url) === ABOUT_URL) {
        if (++arrived === 2) release();
        await together;
        return answer({ user: { emailAddress: address, permissionId: googleId } });
      }
      return answer({}, 404);
    });
    const finished = await Promise.all([callback({ state: first.state, code: "made-up-code" }, first.cookie), callback({ state: second.state, code: "made-up-code" }, second.cookie)]);
    const outcomes = finished.map((res) => Object.fromEntries(where(res).searchParams));
    // Both were saved: the check after saving caught the second, not the one before.
    const saved = await forTenant(admin as never, db).dataConnections.find({ where: [["connectorId", "==", "google-drive"]], limit: 10 });
    expect(saved).toHaveLength(2);
    const [kept, undone] = [...saved].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(kept).toMatchObject({ status: "connected", account: ALEX, label: "alex@example.com" });
    // Each sign in ends on the kept one: one saved it, the other signed in again on it.
    expect(outcomes.map((o) => [o.status, o.connection, o.reconnected ?? "0"]).sort()).toEqual([
      ["connected", kept!.id, "0"],
      ["connected", kept!.id, "1"],
    ]);
    expect(undone).toMatchObject({ status: "disconnected", account: "", label: "Google Drive and Slides", secrets: {} });
    expect((db.raw("data_connections", undone!.id) as { recent: Array<{ kind: string; code: string | null }> }).recent[0]).toMatchObject({ kind: "disconnected", code: SAME_GOOGLE_ACCOUNT });
    expect(JSON.stringify(db.raw("data_connections", undone!.id))).not.toMatch(new RegExp(`alex@example\\.com|${ALEX}`));
    expect((await pick(kept!.id)).status).toBe(200);
  });

  /**
   * The first finish passes the check and is held just before it saves; the second, started later,
   * checks, saves and looks again while it is alone, so it stays. The first then saves: its record is
   * the older, but it keeps the smaller id and undoes the other, whichever that is.
   */
  async function slowFirst(beforeRelease: () => void = () => {}) {
    const first = await start();
    const second = await start();
    let reached!: () => void;
    let release!: () => void;
    const atSave = new Promise<void>((resolve) => (reached = resolve));
    tenantHooks.beforeCreate = () => {
      reached();
      return new Promise<void>((resolve) => (release = resolve));
    };
    const slow = callback({ state: first.state, code: "made-up-code" }, first.cookie);
    await atSave;
    // So the second finish's clock reads later and the first one's record is the older.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const fast = Object.fromEntries(where(await callback({ state: second.state, code: "made-up-code" }, second.cookie)).searchParams);
    expect(fast.status).toBe("connected");
    beforeRelease();
    release();
    const late = await slow;
    const all = await forTenant(admin as never, db).dataConnections.find({ where: [["connectorId", "==", "google-drive"]], limit: 10 });
    expect(all).toHaveLength(2);
    const fastRecord = all.find((c) => c.id === fast.connection)!;
    const slowRecord = all.find((c) => c.id !== fast.connection)!;
    expect(slowRecord.createdAt < fastRecord.createdAt).toBe(true);
    return { late, fastRecord, slowRecord };
  }

  it("keeps one when the finish that started first saves last, after the other looked again alone", async () => {
    const { late, fastRecord, slowRecord } = await slowFirst();
    const keeper = fastRecord.id < slowRecord.id ? fastRecord : slowRecord;
    const live = await forTenant(admin as never, db).dataConnections.find({ where: [["connectorId", "==", "google-drive"], ["status", "==", "connected"]], limit: 10 });
    expect(live.map((c) => c.id)).toEqual([keeper.id]);
    const answered = Object.fromEntries(where(late).searchParams);
    // The late one saved the keeper, or its own record went and it signed in again on the keeper.
    expect(answered).toEqual(keeper === slowRecord ? { status: "connected", connection: keeper.id } : { status: "connected", connection: keeper.id, reconnected: "1" });
    expect(db.raw("data_connections", keeper.id)).toMatchObject({ status: "connected", health: { state: "ok" } });
    const gone = keeper === slowRecord ? fastRecord : slowRecord;
    expect(db.raw("data_connections", gone.id)).toMatchObject({ status: "disconnected", account: "", label: "Google Drive and Slides", secrets: {} });
  });

  it("answers try again after the save when keeping one fails, logs only the code, and the next sign in tidies up", async () => {
    const { late } = await slowFirst(() => {
      tenantHooks.failChange = Object.assign(new Error(`made-up failure for alex@example.com, ${ALEX}`), { code: "unavailable" });
    });
    expect(late.status).toBeLessThan(400);
    expect(where(late).searchParams.get("reason")).toBe("save_unfinished");
    const said = logged.filter((l) => l.includes("keeping one connection per Google account"));
    expect(said).toEqual(["[connectors] keeping one connection per Google account didn't finish (unavailable); the next sign in for that account tries again"]);
    expect(logged.join("\n")).not.toMatch(new RegExp(`made-up failure|alex@example\\.com|${ALEX}`));
    const live = () => forTenant(admin as never, db).dataConnections.find({ where: [["connectorId", "==", "google-drive"], ["status", "==", "connected"]], limit: 10 });
    expect(await live()).toHaveLength(2);
    // The next sign in for that Google account signs in again on the kept one, and leaves one.
    tenantHooks.failChange = null;
    const next = await start();
    const answered = Object.fromEntries(where(await callback({ state: next.state, code: "made-up-code" }, next.cookie)).searchParams);
    const left = await live();
    expect(left).toHaveLength(1);
    expect(answered).toEqual({ status: "connected", connection: left[0]!.id, reconnected: "1" });
    expect((await pick(left[0]!.id)).status).toBe(200);
  });

  /** A connection for Alex's Google account, signed in by usr_admin2 some days ago, now working or broken. */
  async function seedDrive(id: string, broken: boolean) {
    const at = "2026-12-01T09:00:00.000Z";
    const health = broken ? { ...healthyAt(new Date(at)), state: "broken" as const, lastErrorCode: "token_refused" as const, failures: 3, since: at } : healthyAt(new Date(at));
    await createDataConnection(
      admin as never,
      { id, connectorId: "google-drive", method: "oauth_pkce", label: "alex@example.com", account: ALEX, ownerUid: "usr_admin2", grants: [], secrets: {}, tokenExpiresAt: null, refresh: { leaseId: null, leaseUntil: null }, health, pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null },
      [{ kind: "connected", by: "usr_admin2", at }],
      db,
    );
  }
  const liveDrive = () => forTenant(admin as never, db).dataConnections.find({ where: [["connectorId", "==", "google-drive"], ["status", "==", "connected"]], limit: 10 });

  it("lands a sign in again on the kept one when two were left behind, mending it even when its own sign in broke", async () => {
    // A working connection, then a twin a failed tidy left, with the smaller id, whose sign in broke since.
    const id = await connect();
    const twin = "dcn_22222222222222222222";
    await seedDrive(twin, true);
    // The working one's signer presses Sign in again on it.
    const s = await start({ connectionId: id });
    expect(Object.fromEntries(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams)).toEqual({ status: "connected", connection: twin, reconnected: "1" });
    // One healthy connection, owned by whoever signed in, with the new sign in sealed under its own id.
    expect((await liveDrive()).map((c) => c.id)).toEqual([twin]);
    expect(db.raw("data_connections", twin)).toMatchObject({ ownerUid: "usr_admin", health: { state: "ok", lastErrorCode: null, failures: 0 } });
    expect((await pick(twin)).status).toBe(200);
    expect(db.raw("data_connections", id)).toMatchObject({ status: "disconnected", account: "", label: "Google Drive and Slides", secrets: {} });
  });

  it("reconnects a broken connection when its Google account signs in from Browse, never saving a second", async () => {
    // Google apps in testing end sign ins after 7 days: the card shows Reconnect, but an admin may start from Browse.
    const broken = "dcn_bbbbbbbbbbbbbbbbbbbb";
    await seedDrive(broken, true);
    const s = await start();
    expect(Object.fromEntries(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams)).toEqual({ status: "connected", connection: broken, reconnected: "1" });
    expect(connections()).toHaveLength(1);
    expect(db.raw("data_connections", broken)).toMatchObject({ status: "connected", ownerUid: "usr_admin", label: "alex@example.com", health: { state: "ok", lastErrorCode: null } });
    expect((db.raw("data_connections", broken) as { recent: Array<{ kind: string; code: string | null; by: string }> }).recent[0]).toMatchObject({ kind: "connected", code: "signed_in_again", by: "usr_admin" });
    expect((await pick(broken)).status).toBe(200);
  });

  it("signs in again only as the same Google account, in its own words", async () => {
    const id = await connect();
    googleId = SAM;
    const s = await start({ connectionId: id });
    expect(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams.get("reason")).toBe("other_google_account");
    expect(SIGNIN_REASONS.other_google_account).toContain("another Google account");
    googleId = ALEX;
    const again = await start({ connectionId: id });
    expect(Object.fromEntries(where(await callback({ state: again.state, code: "made-up-code" }, again.cookie)).searchParams)).toEqual({ status: "connected", connection: id, reconnected: "1" });
  });

  it("makes the admin who signs in again the signer, so the Picker moves to them", async () => {
    const id = await connect();
    session.getAdminContext.mockResolvedValue(admin2);
    const s = await start({ connectionId: id });
    expect(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams.get("reconnected")).toBe("1");
    expect(db.raw("data_connections", id)).toMatchObject({ ownerUid: "usr_admin2", account: ALEX });
    expect((await pick(id)).status).toBe(200);
    session.getAdminContext.mockResolvedValue(admin);
    const before = await pick(id);
    expect(before.status).toBe(403);
    expect(await before.json()).toMatchObject({ error: "not_signer" });
  });

  it("keeps a renamed address as the same account, and renews its label on a sign in again and on Check now", async () => {
    const id = await connect();
    address = "alex.new@example.com";
    const s = await start({ connectionId: id });
    expect(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams.get("reconnected")).toBe("1");
    expect(db.raw("data_connections", id)).toMatchObject({ account: ALEX, label: "alex.new@example.com" });
    address = "alex.newer@example.com";
    const checked = await checkRoute.POST(new Request(`${ORIGIN}/api/admin/connectors/connections/${id}/check`, { method: "POST", headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: id }) });
    expect(checked.status).toBe(200);
    expect(await checked.json()).toMatchObject({ check: { ok: true }, connection: { label: "alex.newer@example.com" } });
    expect(db.raw("data_connections", id)).toMatchObject({ account: ALEX, label: "alex.newer@example.com" });
  });

  it("says plainly when the sign in has become another Google account, never to check a pasted ID", async () => {
    const id = await connect();
    googleId = SAM;
    const checked = await checkRoute.POST(new Request(`${ORIGIN}/api/admin/connectors/connections/${id}/check`, { method: "POST", headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: id }) });
    expect(await checked.json()).toMatchObject({ check: { ok: false, code: "account_refused", message: FILES_ACCOUNT_MESSAGE } });
    expect(db.raw("data_connections", id)).toMatchObject({ account: ALEX, label: "alex@example.com" });
  });

  it("forgets the signer's Google id and address on Disconnect", async () => {
    const id = await connect();
    const res = await connectionRoute.DELETE(new Request(`${ORIGIN}/api/admin/connectors/connections/${id}`, { method: "DELETE", headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: id }) });
    expect(res.status).toBe(200);
    expect(db.raw("data_connections", id)).toMatchObject({ status: "disconnected", secrets: {}, account: "", label: "Google Drive and Slides" });
    expect(JSON.stringify(db.raw("data_connections", id))).not.toMatch(new RegExp(`alex@example\\.com|${ALEX}`));
    // The same Google account can connect again afterwards.
    await connect();
    expect(connections().filter((c) => c.status === "connected")).toHaveLength(1);
  });

  it("shows a member the tool's name, never the signer's Google address, in the list and on its own", async () => {
    const id = await connect();
    const list = () => listRoute.GET(new Request(`${ORIGIN}/api/admin/connectors`, { headers: { host: "app.yougrow.test" } }));
    const one = () => connectionRoute.GET(new Request(`${ORIGIN}/api/admin/connectors/connections/${id}`, { headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: id }) });
    session.getAdminContext.mockResolvedValue(member);
    const listed = await list();
    const got = await one();
    expect(listed.status).toBe(200);
    expect(got.status).toBe(200);
    const listedBody = (await listed.json()) as { connections: Array<Record<string, unknown>> };
    const gotBody = (await got.json()) as Record<string, unknown>;
    expect(listedBody.connections).toEqual([expect.objectContaining({ id, label: "Google Drive and Slides", gives: "files" })]);
    expect(gotBody).toMatchObject({ id, label: "Google Drive and Slides" });
    for (const body of [listedBody, gotBody]) {
      expect(JSON.stringify(body)).not.toContain("alex@example.com");
      expect(JSON.stringify(body)).not.toContain(ALEX);
    }
    // Its admins still see whose Google account it is.
    session.getAdminContext.mockResolvedValue(admin);
    expect(await (await one()).json()).toMatchObject({ label: "alex@example.com", details: { account: ALEX } });
    expect(JSON.stringify(await (await list()).json())).toContain("alex@example.com");
  });

  it("refuses to share a files connection with members or Vizzy, so no grant hands out the signer's address", async () => {
    const id = await connect();
    for (const grants of [[{ to: "agent:vizzy", can: "read" }], [{ to: "members", can: "read" }], []]) {
      const res = await grantsRoute.PUT(
        new Request(`${ORIGIN}/api/admin/connectors/connections/${id}/grants`, { method: "PUT", headers: { host: "app.yougrow.test", "content-type": "application/json" }, body: JSON.stringify({ grants }) }),
        { params: Promise.resolve({ connectionId: id }) },
      );
      expect(res.status, JSON.stringify(grants)).toBe(400);
      expect(await res.json()).toEqual({ error: "method_not_supported", message: FILES_GRANTS_MESSAGE });
    }
    expect(db.raw("data_connections", id)).toMatchObject({ grants: [] });
    // A member still gets 403, as for any connection.
    session.getAdminContext.mockResolvedValueOnce(member);
    const asMember = await grantsRoute.PUT(
      new Request(`${ORIGIN}/api/admin/connectors/connections/${id}/grants`, { method: "PUT", headers: { host: "app.yougrow.test", "content-type": "application/json" }, body: JSON.stringify({ grants: [] }) }),
      { params: Promise.resolve({ connectionId: id }) },
    );
    expect(asMember.status).toBe(403);
  });

  it("says the files permission was left unticked when Google didn't grant drive.file", async () => {
    tokenAnswer = () => answer({ access_token: "a", refresh_token: "r", expires_in: 3599, scope: "openid" });
    const s = await start();
    expect(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams.get("reason")).toBe("files_scope_not_granted");
    expect(connections()).toEqual([]);
  });
});

describe("the picker route", () => {
  it("gives the brand's admin a fresh token, the Picker's key and app id, never cached and never logged", async () => {
    const id = await connect();
    const res = await pick(id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ accessToken: "made-up-access", apiKey: PICKER_KEY, appId: PROJECT_NUMBER, expiresAt: expect.any(String) });
    expect(logged.join("\n")).not.toContain("made-up-access");
  });

  it("refreshes a token that has run out before handing it over", async () => {
    const id = await connect();
    await changeDataConnection(admin as never, id, () => ({ patch: { tokenExpiresAt: "2020-01-01T00:00:00.000Z" }, activity: [] }), db);
    tokenAnswer = () => answer({ access_token: "made-up-access-2", expires_in: 3599, scope: SCOPE, token_type: "Bearer" });
    const body = (await (await pick(id)).json()) as { accessToken: string; expiresAt: string };
    expect(body.accessToken).toBe("made-up-access-2");
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
  });

  it("answers 503 with Google Drive and Slides off, or with no Picker key or project number", async () => {
    const id = await connect();
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    let res = await pick(id);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "connector_off", message: DRIVE_OFF_MESSAGE });
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
    for (const [key, value] of [
      ["CONNECTOR_GOOGLE_PICKER_KEY", ""],
      ["CONNECTOR_GOOGLE_PICKER_KEY", "not a key"],
      ["CONNECTOR_GOOGLE_PROJECT_NUMBER", ""],
      ["CONNECTOR_GOOGLE_PROJECT_NUMBER", "my-project"],
    ] as const) {
      vi.stubEnv("CONNECTOR_GOOGLE_PICKER_KEY", PICKER_KEY);
      vi.stubEnv("CONNECTOR_GOOGLE_PROJECT_NUMBER", PROJECT_NUMBER);
      vi.stubEnv(key, value);
      res = await pick(id);
      expect(res.status, `${key}=${value}`).toBe(503);
      expect(await res.json()).toEqual({ error: "picker_unconfigured", message: PICKER_UNCONFIGURED });
    }
  });

  it("refuses the signed out, a member, a cross-site call, another admin and another brand's connection", async () => {
    const id = await connect();
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await pick(id)).status).toBe(401);
    session.getAdminContext.mockResolvedValueOnce(member);
    expect((await pick(id)).status).toBe(403);
    expect((await pick(id, { "sec-fetch-site": "cross-site", origin: "https://evil.example.test" })).status).toBe(403);
    // Another admin of the brand: the Picker would show the signer's whole Drive, so never.
    session.getAdminContext.mockResolvedValueOnce(admin2);
    const teammate = await pick(id);
    expect(teammate.status).toBe(403);
    expect(await teammate.json()).toEqual({ error: "not_signer", message: PICKER_NOT_YOURS });
    session.getAdminContext.mockResolvedValueOnce(otherBrand);
    const other = await pick(id);
    expect(other.status).toBe(404);
    expect(JSON.stringify(await other.json())).not.toContain("made-up");
    expect((await pick("dcn_zzzzzzzzzzzzzzzzzzzz")).status).toBe(404);
  });

  it("refuses a connection that doesn't give files, and one that is paused or disconnected", async () => {
    const id = await connect();
    await changeDataConnection(admin as never, id, () => ({ patch: { pausedAt: "2026-12-13T09:00:00.000Z", health: { state: "paused", lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null } }, activity: [] }), db);
    expect((await pick(id)).status).toBe(409);
    await changeDataConnection(admin as never, id, () => ({ patch: { status: "disconnected", disconnectedAt: "2026-12-13T09:30:00.000Z" }, activity: [] }), db);
    expect((await pick(id)).status).toBe(409);
    // A numbers connection signed in with Google: no Picker for it, before its token is opened.
    vi.stubEnv("CONNECTOR_SEARCH_CONSOLE_ENABLED", "true");
    const at = "2026-12-13T09:00:00.000Z";
    const sc = "dcn_bbbbbbbbbbbbbbbbbbbb";
    await createDataConnection(
      admin as never,
      { id: sc, connectorId: "search-console", method: "oauth_pkce", label: "Google Search Console", account: "sc-domain:example.com", ownerUid: "usr_admin", grants: [], secrets: {}, tokenExpiresAt: null, refresh: { leaseId: null, leaseUntil: null }, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null },
      [{ kind: "connected", by: "usr_admin", at }],
      db,
    );
    const res = await pick(sc);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "method_not_supported" });
    expect(fetchMock.mock.calls.filter((c) => String(c[0]) === TOKEN_URL)).toHaveLength(1);
  });

  it("answers 404 with connected data off, before reading the session", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "false");
    expect((await pick("dcn_aaaaaaaaaaaaaaaaaaaa")).status).toBe(404);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });
});
