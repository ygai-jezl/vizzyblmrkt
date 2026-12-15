import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import type { DataConnection } from "@/lib/types/dataConnection";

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

// The tenant layer as it is, with a failure a test can set for the next claim of a files connection.
const tenantHooks = vi.hoisted(() => ({ failClaim: null as null | Error }));
vi.mock("@/lib/tenant", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tenant")>();
  return {
    ...real,
    claimDataConnection: async (...args: Parameters<typeof real.claimDataConnection>) => {
      if (tenantHooks.failClaim) throw tenantHooks.failClaim;
      return real.claimDataConnection(...args);
    },
  };
});

const startRoute = await import("./[connectorId]/start/route");
const callbackRoute = await import("./callback/route");
const pickerRoute = await import("./connections/[connectionId]/picker/route");
const connectionRoute = await import("./connections/[connectionId]/route");
const pauseRoute = await import("./connections/[connectionId]/pause/route");
const checkRoute = await import("./connections/[connectionId]/check/route");
const grantsRoute = await import("./connections/[connectionId]/grants/route");
const listRoute = await import("./route");
const { forTenant, changeDataConnection, createDataConnection } = await import("@/lib/tenant");
const { healthyAt } = await import("@/lib/connectors/health");
const { PICKER_UNCONFIGURED, PICKER_NOT_YOURS, DRIVE_OFF_MESSAGE, SAVE_NOT_YOURS, SAVE_NOT_FILES } = await import("@/lib/connectors/picker");
const { SIGNIN_REASONS, FILES_ACCOUNT_MESSAGE, FILES_GRANTS_MESSAGE, FILES_ERRORS, CONNECTOR_ERRORS } = await import("@/lib/connectors/messages");
const { getForActor, filesConnectionId, filesSaveAccess, recordSaveSignInEnded, saveTargetFor } = await import("@/lib/connectors/service");
const { humanActor } = await import("@/lib/connectors/grants");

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
  tenantHooks.failClaim = null;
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
    // Its id is fixed by the brand, the connector and the Google account, and holds no Google id.
    expect(id).toBe(filesConnectionId("ten_A", "google-drive", ALEX));
    expect(id).toMatch(/^dcn_[a-z2-7]{20}$/);
    expect(id).not.toContain(ALEX);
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
    const sams = await connect();
    expect(sams).toBe(filesConnectionId("ten_A", "google-drive", SAM));
    expect(sams).not.toBe(id);
    expect(connections()).toHaveLength(2);
  });

  /** Alex's Google account's connection, signed in by usr_admin2 some days ago, now working or broken. */
  async function seedDrive(broken: boolean): Promise<string> {
    const id = filesConnectionId("ten_A", "google-drive", ALEX);
    const at = "2026-12-01T09:00:00.000Z";
    const health = broken ? { ...healthyAt(new Date(at)), state: "broken" as const, lastErrorCode: "token_refused" as const, failures: 3, since: at } : healthyAt(new Date(at));
    await createDataConnection(
      admin as never,
      { id, connectorId: "google-drive", method: "oauth_pkce", label: "alex@example.com", account: ALEX, ownerUid: "usr_admin2", grants: [], secrets: {}, tokenExpiresAt: null, refresh: { leaseId: null, leaseUntil: null }, health, pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null },
      [{ kind: "connected", by: "usr_admin2", at }],
      db,
    );
    return id;
  }
  const sameId = (connection: string) => expect(connection).toBe(filesConnectionId("ten_A", "google-drive", ALEX));

  it("reconnects a broken connection when its Google account signs in from Browse, never saving a second", async () => {
    // Google apps in testing end sign ins after 7 days: the card shows Reconnect, but an admin may start from Browse.
    const broken = await seedDrive(true);
    const s = await start();
    expect(Object.fromEntries(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams)).toEqual({ status: "connected", connection: broken, reconnected: "1" });
    expect(connections()).toHaveLength(1);
    expect(db.raw("data_connections", broken)).toMatchObject({ status: "connected", ownerUid: "usr_admin", label: "alex@example.com", health: { state: "ok", lastErrorCode: null } });
    expect((db.raw("data_connections", broken) as { recent: Array<{ kind: string; code: string | null; by: string }> }).recent[0]).toMatchObject({ kind: "connected", code: "signed_in_again", by: "usr_admin" });
    expect((await pick(broken)).status).toBe(200);
  });

  it("connects a disconnected one again in place, with the new sign in, signer and address", async () => {
    const id = await connect();
    sameId(id);
    const off = await connectionRoute.DELETE(new Request(`${ORIGIN}/api/admin/connectors/connections/${id}`, { method: "DELETE", headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: id }) });
    expect(off.status).toBe(200);
    expect(db.raw("data_connections", id)).toMatchObject({ status: "disconnected", account: "", secrets: {} });
    session.getAdminContext.mockResolvedValue(admin2);
    address = "alex.new@example.com";
    const s = await start();
    expect(Object.fromEntries(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams)).toEqual({ status: "connected", connection: id });
    expect(connections()).toHaveLength(1);
    expect(db.raw("data_connections", id)).toMatchObject({ status: "connected", disconnectedAt: null, account: ALEX, label: "alex.new@example.com", ownerUid: "usr_admin2", health: { state: "ok" } });
    expect((await pick(id)).status).toBe(200);
  });

  it("keeps a paused one paused when its Google account signs in again: pausing is an admin's choice", async () => {
    const id = await connect();
    const paused = await pauseRoute.POST(new Request(`${ORIGIN}/api/admin/connectors/connections/${id}/pause`, { method: "POST", headers: { host: "app.yougrow.test", "content-type": "application/json" }, body: JSON.stringify({ paused: true }) }), { params: Promise.resolve({ connectionId: id }) });
    expect(paused.status).toBe(200);
    session.getAdminContext.mockResolvedValue(admin2);
    const s = await start();
    expect(Object.fromEntries(where(await callback({ state: s.state, code: "made-up-code" }, s.cookie)).searchParams)).toEqual({ status: "connected", connection: id, reconnected: "1" });
    expect(db.raw("data_connections", id)).toMatchObject({ status: "connected", ownerUid: "usr_admin2", pausedBy: "usr_admin", pausedAt: expect.any(String) });
    // Pick waits for Resume, as the Listing's words say.
    expect((await pick(id)).status).toBe(409);
  });

  it("saves nothing when the claim fails, says so plainly, and logs only the code", async () => {
    tenantHooks.failClaim = Object.assign(new Error(`made-up failure for alex@example.com, ${ALEX}`), { code: "unavailable" });
    const s = await start();
    const res = await callback({ state: s.state, code: "made-up-code" }, s.cookie);
    expect(res.status).toBeLessThan(400);
    expect(where(res).searchParams.get("reason")).toBe("save_failed");
    expect(connections()).toEqual([]);
    expect(logged.filter((l) => l.includes("files connection's sign in"))).toEqual(["[connectors] saving a files connection's sign in didn't go through (unavailable)"]);
    expect(logged.join("\n")).not.toMatch(new RegExp(`made-up failure|alex@example\\.com|${ALEX}`));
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

  it("says in Disconnect's note that text read into Knowledge stays, only while Knowledge reads Drive files", async () => {
    const kept = "Text read into Knowledge stays until you delete its source.";
    const disconnect = async () => {
      const id = await connect();
      const one = await connectionRoute.GET(new Request(`${ORIGIN}/api/admin/connectors/connections/${id}`, { headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: id }) });
      const view = (await one.json()) as Record<string, unknown>;
      const res = await connectionRoute.DELETE(new Request(`${ORIGIN}/api/admin/connectors/connections/${id}`, { method: "DELETE", headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: id }) });
      expect(res.status).toBe(200);
      return { view, message: ((await res.json()) as { message: string }).message };
    };
    const off = await disconnect();
    expect(off.message).toBe(
      "Disconnecting deletes the sign in YouGrow keeps. Your files stay in your Drive as they are, and files picked for the data room stay listed there, without checks. To end access at Google too, remove YouGrow from your Google account's third party connections.",
    );
    expect(off.view).not.toHaveProperty("feedsKnowledge");
    vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "true");
    const on = await disconnect();
    expect(on.message).toContain(kept);
    // The connection says so before, for Disconnect's confirm.
    expect(on.view.feedsKnowledge).toBe(true);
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

  it("says a Drive card disconnected from another tab has files to pick, on the Picker and on Check now, while a numbers card keeps its words", async () => {
    const id = await connect();
    // Another tab disconnected it after this card was drawn.
    await changeDataConnection(admin as never, id, () => ({ patch: { status: "disconnected", disconnectedAt: "2026-12-13T09:30:00.000Z" }, activity: [] }), db);
    const picked = await pick(id);
    expect(picked.status).toBe(409);
    expect(await picked.json()).toMatchObject({ error: "disconnected", message: FILES_ERRORS.disconnected });
    const check = (cid: string) => checkRoute.POST(new Request(`${ORIGIN}/api/admin/connectors/connections/${cid}/check`, { method: "POST", headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: cid }) });
    const checked = await check(id);
    expect(checked.status).toBe(409);
    expect(await checked.json()).toMatchObject({ error: "disconnected", message: "This connection was disconnected. Connect again to pick its files." });
    // A numbers connection disconnected the same way keeps its own words.
    vi.stubEnv("CONNECTOR_SEARCH_CONSOLE_ENABLED", "true");
    const at = "2026-12-13T09:00:00.000Z";
    const sc = "dcn_cccccccccccccccccccc";
    await createDataConnection(
      admin as never,
      { id: sc, connectorId: "search-console", method: "oauth_pkce", label: "Google Search Console", account: "sc-domain:example.com", ownerUid: "usr_admin", grants: [], secrets: {}, tokenExpiresAt: null, refresh: { leaseId: null, leaseUntil: null }, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "disconnected", createdAt: at, updatedAt: at, disconnectedAt: at },
      [{ kind: "connected", by: "usr_admin", at }],
      db,
    );
    const numbers = await check(sc);
    expect(numbers.status).toBe(409);
    expect(await numbers.json()).toMatchObject({ error: "disconnected", message: CONNECTOR_ERRORS.disconnected });
    expect(CONNECTOR_ERRORS.disconnected).toBe("This connection was disconnected. Connect again to read its numbers.");
  });

  it("answers 404 with connected data off, before reading the session", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "false");
    expect((await pick("dcn_aaaaaaaaaaaaaaaaaaaa")).status).toBe(404);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });
});

describe("saving with a Drive connection (files.save)", () => {
  const actor = (ctx: typeof admin) => humanActor(ctx as never);
  // Saving is offered only with Save to Google Slides on (RAISE_SLIDES_EXPORT_ENABLED, which needs the Raise kit).
  beforeEach(() => {
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    vi.stubEnv("RAISE_SLIDES_EXPORT_ENABLED", "true");
  });

  it("records a sign in Google ended during a save as broken, so the card shows Reconnect", async () => {
    const id = await connect();
    await recordSaveSignInEnded(admin as never, actor(admin), id, { db: db as never });
    expect(db.raw("data_connections", id)).toMatchObject({ status: "connected", health: { state: "broken", lastErrorCode: "token_refused" } });
  });

  it("offers no save while Save to Google Slides is off: no token, and nowhere to save", async () => {
    const id = await connect();
    vi.stubEnv("RAISE_SLIDES_EXPORT_ENABLED", "false");
    const calls = fetchMock.mock.calls.length;
    expect(await filesSaveAccess(admin as never, actor(admin), id, { db: db as never })).toEqual({ ok: false, status: 400, error: "method_not_supported", message: SAVE_NOT_FILES });
    expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toEqual({ state: "none" });
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it("hands server code the signer's fresh token, the manifest and the connection, and logs no token", async () => {
    const id = await connect();
    const r = await filesSaveAccess(admin as never, actor(admin), id, { db: db as never });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.token).toBe("made-up-access");
    expect(r.value.manifest.uses).toContain("files.save");
    expect(r.value.connection).toMatchObject({ id, ownerUid: "usr_admin", connectorId: "google-drive" });
    expect(logged.join("\n")).not.toContain("made-up-access");
  });

  it("refuses another admin, a member, another brand and a paused or disconnected connection", async () => {
    const id = await connect();
    const teammate = await filesSaveAccess(admin2 as never, actor(admin2), id, { db: db as never });
    expect(teammate).toEqual({ ok: false, status: 403, error: "not_signer", message: SAVE_NOT_YOURS });
    expect(await filesSaveAccess(member as never, actor(member), id, { db: db as never })).toMatchObject({ ok: false, status: 403 });
    expect(await filesSaveAccess(otherBrand as never, actor(otherBrand), id, { db: db as never })).toMatchObject({ ok: false, status: 404 });
    await changeDataConnection(admin as never, id, () => ({ patch: { status: "disconnected", disconnectedAt: "2026-12-13T09:30:00.000Z" }, activity: [] }), db);
    expect(await filesSaveAccess(admin as never, actor(admin), id, { db: db as never })).toMatchObject({ ok: false, status: 409, error: "disconnected" });
  });

  it("refuses a numbers connection signed in with Google before its token is opened", async () => {
    vi.stubEnv("CONNECTOR_SEARCH_CONSOLE_ENABLED", "true");
    const at = "2026-12-13T09:00:00.000Z";
    const sc = "dcn_dddddddddddddddddddd";
    await createDataConnection(
      admin as never,
      { id: sc, connectorId: "search-console", method: "oauth_pkce", label: "Google Search Console", account: "sc-domain:example.com", ownerUid: "usr_admin", grants: [], secrets: {}, tokenExpiresAt: null, refresh: { leaseId: null, leaseUntil: null }, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null },
      [{ kind: "connected", by: "usr_admin", at }],
      db,
    );
    expect(await filesSaveAccess(admin as never, actor(admin), sc, { db: db as never })).toEqual({ ok: false, status: 400, error: "method_not_supported", message: SAVE_NOT_FILES });
    expect(fetchMock.mock.calls.filter((c) => String(c[0]) === TOKEN_URL)).toHaveLength(0);
    expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toEqual({ state: "none" });
  });

  it("names where an admin saves without opening a token: ready for the signer, not_signer for a teammate, none elsewhere", async () => {
    expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toEqual({ state: "none" });
    const id = await connect();
    const calls = fetchMock.mock.calls.length;
    expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toEqual({ state: "ready", connectionId: id, label: "alex@example.com" });
    expect(await saveTargetFor(admin2 as never, actor(admin2), { db: db as never })).toEqual({ state: "not_signer" });
    expect(await saveTargetFor(member as never, actor(member), { db: db as never })).toEqual({ state: "none" });
    expect(await saveTargetFor(otherBrand as never, actor(otherBrand), { db: db as never })).toEqual({ state: "none" });
    expect(fetchMock.mock.calls.length).toBe(calls);
    // Turned off on this copy, a connection saves nothing.
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toEqual({ state: "none" });
  });

  it("keeps saving to the connection made most recently, however recently the older one was checked", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-01T09:00:00.000Z"));
      const alex = await connect();
      vi.setSystemTime(new Date("2026-12-10T09:00:00.000Z"));
      address = "sam@example.com";
      googleId = SAM;
      const sam = await connect();
      // Check now on the older connection moves its updatedAt past the newer one's, never the choice.
      vi.setSystemTime(new Date("2026-12-14T09:00:00.000Z"));
      address = "alex@example.com";
      googleId = ALEX;
      const check = (cid: string) => checkRoute.POST(new Request(`${ORIGIN}/api/admin/connectors/connections/${cid}/check`, { method: "POST", headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: cid }) });
      expect((await check(alex)).status).toBe(200);
      const [older, newer] = [db.raw("data_connections", alex) as DataConnection, db.raw("data_connections", sam) as DataConnection];
      expect(older.createdAt < newer.createdAt).toBe(true);
      expect(older.updatedAt > newer.updatedAt).toBe(true);
      expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toEqual({ state: "ready", connectionId: sam, label: "sam@example.com" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the same target when the older account is signed in to again, or disconnected and connected again, in place", async () => {
    // The help says only this: checking or signing in again yourself doesn't change where a save goes.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-01T09:00:00.000Z"));
      const alex = await connect();
      vi.setSystemTime(new Date("2026-12-10T09:00:00.000Z"));
      address = "sam@example.com";
      googleId = SAM;
      const sam = await connect();
      vi.setSystemTime(new Date("2026-12-14T09:00:00.000Z"));
      address = "alex@example.com";
      googleId = ALEX;
      expect(await connect()).toBe(alex);
      expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toMatchObject({ state: "ready", connectionId: sam });
      const off = await connectionRoute.DELETE(new Request(`${ORIGIN}/api/admin/connectors/connections/${alex}`, { method: "DELETE", headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: alex }) });
      expect(off.status).toBe(200);
      expect(await connect()).toBe(alex);
      expect(db.raw("data_connections", alex)).toMatchObject({ status: "connected", createdAt: "2026-12-01T09:00:00.000Z" });
      expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toEqual({ state: "ready", connectionId: sam, label: "sam@example.com" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("names no account when Google gave no address: the label is then the connector's name", async () => {
    address = "";
    const id = await connect();
    expect(db.raw("data_connections", id)).toMatchObject({ label: "Google Drive and Slides" });
    expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toEqual({ state: "ready", connectionId: id, label: null });
  });

  it("breaks a tie in creation time by id, so the choice never moves", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-01T09:00:00.000Z"));
      const alex = await connect();
      address = "sam@example.com";
      googleId = SAM;
      const sam = await connect();
      const first = [alex, sam].sort()[0];
      expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toMatchObject({ state: "ready", connectionId: first });
      vi.setSystemTime(new Date("2026-12-14T09:00:00.000Z"));
      const check = (cid: string) => checkRoute.POST(new Request(`${ORIGIN}/api/admin/connectors/connections/${cid}/check`, { method: "POST", headers: { host: "app.yougrow.test" } }), { params: Promise.resolve({ connectionId: cid }) });
      googleId = first === alex ? SAM : ALEX;
      address = first === alex ? "sam@example.com" : "alex@example.com";
      expect((await check(first === alex ? sam : alex)).status).toBe(200);
      expect(await saveTargetFor(admin as never, actor(admin), { db: db as never })).toMatchObject({ state: "ready", connectionId: first });
    } finally {
      vi.useRealTimers();
    }
  });
});
