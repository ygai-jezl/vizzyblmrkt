import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { changeDataConnection, forTenant, type TenantContext } from "@/lib/tenant";
import { DATA_CONNECTION_ID_RE } from "@/lib/types/dataConnection";
import { GOOGLE_REVOKE_URL } from "./google";
import { purgeConnections, purgeLines } from "./purge";
import { finishSignIn, startSignIn, type FinishedSignIn } from "./signIn";
import { check, disconnect, filesConnectionId, newDataConnectionId } from "./service";

// One Google Drive and Slides connection per brand and Google account, however two admins' sign
// ins for it interleave: its id is fixed by the brand, the connector and the Google account, and
// each finish claims that one record in one transaction. Google is never called: the global fetch
// is a stub. Every account is made up.
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ABOUT_URL = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)";
const ALEX = "01234567890123456789";
const ctx = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as unknown as TenantContext;
const headers = new Headers({ host: "app.yougrow.test" });
const ID = filesConnectionId("ten_A", "google-drive", ALEX);

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let db: FakeFirestore;
/** Runs when Google's about.get is asked, before it answers: a test's hold or hook. */
let onAbout: () => Promise<void> | void;
/** The address about.get answers with. */
let address: string;

beforeEach(() => {
  db = new FakeFirestore();
  onAbout = () => {};
  address = "alex@example.com";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      if (String(url) === TOKEN_URL) return answer({ access_token: "made-up-access", refresh_token: "made-up-refresh", expires_in: 3599, scope: SCOPE, token_type: "Bearer" });
      if (String(url) === ABOUT_URL) {
        await onAbout();
        return answer({ user: { emailAddress: address, permissionId: ALEX } });
      }
      return answer({}, 404);
    }),
  );
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "drive-files-test-vault-root-0123456789ab");
  vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "made-up-client.example.test");
  vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "made-up-client-secret");
  vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", "https://app.yougrow.test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Start a sign in as this admin, and give back how to finish it. */
async function begin(uid: string): Promise<() => Promise<FinishedSignIn>> {
  const actor = { kind: "human" as const, uid, role: "admin" as const };
  const s = await startSignIn(ctx, actor, "google-drive", {}, headers, { db });
  if (!s.ok) throw new Error(`start refused: ${JSON.stringify(s)}`);
  const state = new URL(s.value.url).searchParams.get("state")!;
  const input = { query: new URLSearchParams({ state, code: "made-up-code" }), cookieHeader: `${s.value.cookie.name}=${s.value.cookie.value}`, headers };
  // A random id offered for a new connection: a files connection never uses it.
  return () => finishSignIn(ctx, actor, input, { db, newId: newDataConnectionId });
}

/** Every Drive record the brand has, connected or not. */
const records = () => forTenant(ctx, db).dataConnections.find({ where: [["connectorId", "==", "google-drive"]], limit: 10 });

/** One connected record, on the fixed id, owned by `last`; one finish made it and the other signed in again on it. */
async function expectOne(made: FinishedSignIn, again: FinishedSignIn, last: string) {
  expect(made).toMatchObject({ ok: true, connectionId: ID, reconnected: false });
  expect(again).toMatchObject({ ok: true, connectionId: ID, reconnected: true });
  const all = await records();
  expect(all.map((c) => [c.id, c.status, c.ownerUid])).toEqual([[ID, "connected", last]]);
  expect(all[0]!.health.state).toBe("ok");
  expect(Object.keys(all[0]!.secrets).sort()).toEqual(["access", "refresh"]);
}

describe("a files connection's id", () => {
  it("is fixed by the brand, the connector and the Google account, as a hash in a random id's form, with no Google id in it", () => {
    expect(ID).toMatch(DATA_CONNECTION_ID_RE);
    expect(ID).not.toContain(ALEX);
    expect(ID).not.toContain("ten_A");
    expect(filesConnectionId("ten_A", "google-drive", ALEX)).toBe(ID);
    expect(new Set([ID, filesConnectionId("ten_B", "google-drive", ALEX), filesConnectionId("ten_A", "google-drive", "98765432109876543210"), filesConnectionId("ten_A", "other-files", ALEX)]).size).toBe(4);
    // A numbers connector's id stays random.
    expect(newDataConnectionId()).toMatch(DATA_CONNECTION_ID_RE);
    expect(newDataConnectionId()).not.toBe(newDataConnectionId());
  });
});

// The first sign in of a run opens the vault and loads the handlers, which takes seconds on a busy machine.
describe("two admins signing in to one Google account", { timeout: 20_000 }, () => {
  it("one after the other: the first makes it, the second signs in again on it and picks its files", async () => {
    const first = await begin("usr_admin");
    const second = await begin("usr_admin2");
    const made = await first();
    const again = await second();
    await expectOne(made, again, "usr_admin2");
  });

  it("slow first: the second finishes whole between the first's read and its commit, and the first, finishing last, signs in again", async () => {
    const first = await begin("usr_admin");
    const second = await begin("usr_admin2");
    let secondDone: FinishedSignIn | null = null;
    // When Google answers the first finish, its next transaction is its claim: the second runs whole
    // after that claim read the record as missing and before it commits.
    onAbout = () => {
      onAbout = () => {};
      db.onBeforeCommit = async () => {
        secondDone = await second();
      };
    };
    const firstDone = await first();
    expect(secondDone).not.toBeNull();
    await expectOne(secondDone!, firstDone, "usr_admin");
  });

  it("together: both read the record as missing, one commits, and the other, finishing last, signs in again", async () => {
    const first = await begin("usr_admin");
    const second = await begin("usr_admin2");
    // Both wait at Google's about.get until both are there, so both claim at once.
    let arrived = 0;
    let release!: () => void;
    const together = new Promise<void>((resolve) => (release = resolve));
    onAbout = async () => {
      if (++arrived === 2) release();
      await together;
    };
    const [a, b] = await Promise.all([first(), second()]);
    expect([a, b].filter((r) => r.ok && r.reconnected)).toHaveLength(1);
    const [made, again] = a.ok && a.reconnected ? [b, a] : [a, b];
    const last = again === a ? "usr_admin" : "usr_admin2";
    await expectOne(made, again, last);
  });
});

// The operator purge stops a connection first, erases what it collected, then empties the record.
// With the id fixed by the Google account, a sign in from Browse in between connects that same
// record again, and the purge must leave it alone rather than wipe it while its admin is told
// Connected.
describe("a purge racing a sign in for the same Google account", { timeout: 20_000 }, () => {
  /** Run `fn` just before the nth transaction commit from now (the fake runs one hook per commit). */
  function beforeCommit(n: number, fn: () => Promise<void>) {
    db.onBeforeCommit = n <= 1 ? fn : async () => beforeCommit(n - 1, fn);
  }
  const revokes = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith(GOOGLE_REVOKE_URL));
  const rowsBy = async (uid: string) => db.dump("data_connection_activity").filter((r) => r.connectionId === ID && r.by === uid).map((r) => r.kind);

  beforeEach(() => vi.stubEnv("CONNECTOR_GOOGLE_REVOKE_ENABLED", "true"));

  it("lands after the purge stopped it, while its data is erased: the purge skips it, says to run again, and revokes nothing", async () => {
    await (await begin("usr_admin"))();
    const second = await begin("usr_admin2");
    let during: FinishedSignIn | null = null;
    // The purge's commits: 1 stops it, 2 clears what it had pending to erase, 3 empties it.
    beforeCommit(2, async () => {
      during = await second();
    });
    const r = await purgeConnections(ctx, { apply: true, by: "ops", connectionId: ID, db });
    expect(during).toMatchObject({ ok: true, connectionId: ID, reconnected: false });
    expect(r.removed).toMatchObject([{ connectionId: ID, found: true, changed: true, activityDeleted: 0, secretsDeleted: 0, revoked: false }]);
    expect(purgeLines(r).join("\n")).toContain(`${ID} skipped: changed while purging; run the purge again`);
    expect(revokes()).toHaveLength(0);
    const [c] = await records();
    expect(c).toMatchObject({ id: ID, status: "connected", ownerUid: "usr_admin2", account: ALEX, label: "alex@example.com" });
    expect(Object.keys(c!.secrets).sort()).toEqual(["access", "refresh"]);
    expect(await rowsBy("usr_admin")).toEqual(["connected"]);
    expect(await rowsBy("usr_admin2")).toEqual(["connected"]);

    // Run again, it purges what is there now.
    const again = await purgeConnections(ctx, { apply: true, by: "ops", connectionId: ID, db, log: () => {} });
    expect(again.removed).toMatchObject([{ connectionId: ID, found: true, secretsDeleted: 2 }]);
    expect(again.removed[0]!.changed).toBeUndefined();
    expect(revokes()).toHaveLength(1);
    expect(await records()).toMatchObject([{ id: ID, status: "disconnected", account: "", secrets: {} }]);
  });

  it("lands inside the purge's last step: the purge skips it, and the sign in and its row stay", async () => {
    await (await begin("usr_admin"))();
    const second = await begin("usr_admin2");
    let during: FinishedSignIn | null = null;
    beforeCommit(3, async () => {
      during = await second();
    });
    const r = await purgeConnections(ctx, { apply: true, by: "ops", connectionId: ID, db });
    expect(during).toMatchObject({ ok: true, connectionId: ID, reconnected: false });
    expect(r.removed).toMatchObject([{ connectionId: ID, changed: true, activityDeleted: 1, secretsDeleted: 0, revoked: false }]);
    // The first sign in's row went before the sign in landed, and the line says so.
    expect(purgeLines(r).join("\n")).toContain(`${ID} skipped: changed while purging; run the purge again (1 activity rows, 0 collected snapshots and 0 suggestions were removed first)`);
    expect(revokes()).toHaveLength(0);
    expect(await records()).toMatchObject([{ id: ID, status: "connected", ownerUid: "usr_admin2", account: ALEX }]);
    expect(await rowsBy("usr_admin2")).toEqual(["connected"]);
  });
});

// Check now asks Google who the account is, then writes what it found. Disconnect or the purge can
// land while Google answers: then it writes nothing, so the signer's address never comes back.
describe("Check now still asking Google when the connection goes", { timeout: 20_000 }, () => {
  const admin = { kind: "human" as const, uid: "usr_admin", role: "admin" as const };
  const rows = () => db.dump("data_connection_activity").filter((r) => r.connectionId === ID).map((r) => r.kind);

  it("Disconnect lands: it stays disconnected with no Google id, no address and no verified row", async () => {
    await (await begin("usr_admin"))();
    onAbout = async () => {
      onAbout = () => {};
      expect((await disconnect(ctx, admin, ID, { db })).ok).toBe(true);
    };
    const c = await check(ctx, admin, ID, { db });
    expect(c.ok).toBe(true);
    expect(await records()).toMatchObject([{ id: ID, status: "disconnected", account: "", label: "Google Drive and Slides" }]);
    expect(JSON.stringify(db.raw("data_connections", ID))).not.toContain("alex@example.com");
    expect(rows()).not.toContain("verified");
  });

  it("the purge lands: the same, and the purged row is the only one", async () => {
    await (await begin("usr_admin"))();
    onAbout = async () => {
      onAbout = () => {};
      await purgeConnections(ctx, { apply: true, by: "ops", connectionId: ID, db });
    };
    await check(ctx, admin, ID, { db });
    expect(await records()).toMatchObject([{ id: ID, status: "disconnected", account: "", label: "Google Drive and Slides", secrets: {} }]);
    expect(JSON.stringify(db.raw("data_connections", ID))).not.toContain("alex@example.com");
    expect(rows()).toEqual(["purged"]);
  });

  it("renews the address only on the account it asked about", async () => {
    await (await begin("usr_admin"))();
    address = "alex.new@example.com";
    await check(ctx, admin, ID, { db });
    expect(await records()).toMatchObject([{ label: "alex.new@example.com" }]);
    address = "alex.newer@example.com";
    onAbout = async () => {
      onAbout = () => {};
      await changeDataConnection(ctx, ID, () => ({ patch: { account: "98765432109876543210" }, activity: [] }), db);
    };
    await check(ctx, admin, ID, { db });
    expect(await records()).toMatchObject([{ status: "connected", account: "98765432109876543210", label: "alex.new@example.com" }]);
  });
});
