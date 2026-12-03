import { describe, expect, it } from "vitest";
import { FieldValue } from "firebase-admin/firestore";
import { FakeFirestore } from "./testing/fakeFirestore";
import {
  clearTenantGitReconnect,
  markTenantGitReconnect,
  refreshTenantGitAppAccount,
  noteTenantGitDelivery,
  pruneTenantGitSeenRepos,
  setTenantGitRepos,
  setTenantGitSeenRepos,
  swapTenantGitToken,
} from "./control";
import { getTenantById } from "./registry";

// Every write to a stored git token, its reconnect mark or its repo choices is a
// compare-and-set transaction: it never writes onto a deleted connection (a partial
// map fails TenantSchema.parse and locks everyone out of the brand), and a slower
// request never overwrites or marks a token another request has just refreshed.
const blob = (ct: string) => ({ ct, iv: `${ct}-iv`, tag: `${ct}-tag` });
const REPO = {
  fullPath: "acme/app",
  owner: "acme",
  private: true,
  defaultBranch: "main",
  webUrl: "https://gitlab.com/acme/app",
};
const gitlab = (over: Record<string, unknown> = {}) => ({
  provider: "gitlab",
  kind: "oauth",
  enc: blob("old-ct"),
  refreshEnc: blob("old-refresh"),
  expiresAt: "2026-11-20T10:00:00.000Z",
  accountLogin: "acme-dev",
  connectedBy: "usr_admin",
  connectedAt: "2026-11-20T08:00:00.000Z",
  repos: [REPO],
  ...over,
});
const github = () => ({
  provider: "github",
  kind: "oauth",
  enc: blob("gh-ct"),
  connectedAt: "2026-11-01T00:00:00.000Z",
});
const tenantDoc = (gitConnections: Record<string, unknown>) => ({
  tenantName: "Example Co",
  rootDomain: "example.com",
  status: "active",
  region: "us",
  allowedOrigins: ["https://example.com"],
  billingTier: "mvp_free",
  ownerId: "usr_owner",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  gitConnections,
});

function seeded(conn: Record<string, unknown> = gitlab()): FakeFirestore {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_A", tenantDoc({ gitlab: conn, github: github() }));
  db.seed("tenants", "ten_B", tenantDoc({ gitlab: gitlab() }));
  return db;
}
const stored = (db: FakeFirestore, id = "ten_A") =>
  (db.raw("tenants", id)?.gitConnections ?? {}) as Record<string, Record<string, unknown> | undefined>;
const NEXT = { enc: blob("new-ct"), refreshEnc: blob("new-refresh"), expiresAt: "2026-11-20T12:00:00.000Z" };
/** Another request removes the connection, as Disconnect does. */
const disconnect = (db: FakeFirestore) => async () => {
  await db.collection("tenants").doc("ten_A").update({ "gitConnections.gitlab": FieldValue.delete() });
};

describe("swapTenantGitToken", () => {
  it("saves the new token, refresh token and expiry, clears the mark and keeps the rest", async () => {
    const db = seeded(gitlab({ reconnect: { at: "2026-11-20T09:00:00.000Z", reason: "refresh_failed" } }));
    expect(await swapTenantGitToken("ten_A", "gitlab", "old-ct", NEXT, db)).toBe("saved");
    const conn = stored(db).gitlab!;
    expect(conn).toMatchObject({ ...NEXT, provider: "gitlab", connectedAt: "2026-11-20T08:00:00.000Z", repos: [REPO] });
    expect(conn).not.toHaveProperty("reconnect");
    expect(db.raw("tenants", "ten_A")?.updatedAt).not.toBe("2026-11-01T00:00:00.000Z");
    expect(await getTenantById("ten_A", db)).not.toBeNull();
  });

  it("is stale and writes nothing when the stored token is not the one it refreshed", async () => {
    const db = seeded(gitlab({ enc: blob("someone-elses-ct") }));
    expect(await swapTenantGitToken("ten_A", "gitlab", "old-ct", NEXT, db)).toBe("stale");
    expect(stored(db).gitlab?.enc).toEqual(blob("someone-elses-ct"));
  });

  it("is stale when another request stores a newer token before it commits", async () => {
    const db = seeded();
    db.onBeforeCommit = async () => {
      await db.collection("tenants").doc("ten_A").update({ "gitConnections.gitlab.enc": blob("racer-ct") });
    };
    expect(await swapTenantGitToken("ten_A", "gitlab", "old-ct", NEXT, db)).toBe("stale");
    expect(stored(db).gitlab?.enc).toEqual(blob("racer-ct"));
    expect(stored(db).gitlab?.refreshEnc).toEqual(blob("old-refresh"));
  });

  it("is gone and writes nothing when the connection was removed", async () => {
    const db = seeded();
    await disconnect(db)();
    expect(await swapTenantGitToken("ten_A", "gitlab", "old-ct", NEXT, db)).toBe("gone");
    expect(stored(db).gitlab).toBeUndefined();
    expect(await getTenantById("ten_A", db)).not.toBeNull();
  });

  it("is gone when a Disconnect lands before it commits, and never brings the connection back", async () => {
    const db = seeded();
    db.onBeforeCommit = disconnect(db);
    expect(await swapTenantGitToken("ten_A", "gitlab", "old-ct", NEXT, db)).toBe("gone");
    expect(stored(db).gitlab).toBeUndefined();
    expect(await getTenantById("ten_A", db)).not.toBeNull();
  });

  it("is gone for a brand that doesn't exist", async () => {
    const db = seeded();
    expect(await swapTenantGitToken("ten_missing", "gitlab", "old-ct", NEXT, db)).toBe("gone");
    expect(db.raw("tenants", "ten_missing")).toBeUndefined();
  });

  it("leaves other providers and other brands untouched", async () => {
    const db = seeded();
    await swapTenantGitToken("ten_A", "gitlab", "old-ct", NEXT, db);
    expect(stored(db).github).toEqual(github());
    expect(stored(db, "ten_B").gitlab).toEqual(gitlab());
  });
});

describe("markTenantGitReconnect", () => {
  it("marks the connection that still holds the token the caller saw", async () => {
    const db = seeded();
    expect(await markTenantGitReconnect("ten_A", "gitlab", "old-ct", "refresh_failed", db)).toBe(true);
    expect(stored(db).gitlab?.reconnect).toMatchObject({ reason: "refresh_failed" });
    expect(typeof (stored(db).gitlab?.reconnect as { at?: unknown }).at).toBe("string");
    expect((await getTenantById("ten_A", db))?.gitConnections?.gitlab?.reconnect?.reason).toBe("refresh_failed");
  });

  it("doesn't mark a connection another request has just refreshed", async () => {
    const db = seeded(gitlab({ enc: blob("new-ct") }));
    expect(await markTenantGitReconnect("ten_A", "gitlab", "old-ct", "provider_rejected", db)).toBe(false);
    expect(stored(db).gitlab).not.toHaveProperty("reconnect");
  });

  it("doesn't mark when a refresh lands before it commits", async () => {
    const db = seeded();
    db.onBeforeCommit = () => swapTenantGitToken("ten_A", "gitlab", "old-ct", NEXT, db).then(() => {});
    expect(await markTenantGitReconnect("ten_A", "gitlab", "old-ct", "refresh_failed", db)).toBe(false);
    expect(stored(db).gitlab).not.toHaveProperty("reconnect");
    expect(stored(db).gitlab?.enc).toEqual(NEXT.enc);
  });

  it("is a no-op on a deleted connection, and the brand still loads", async () => {
    const db = seeded();
    await disconnect(db)();
    expect(await markTenantGitReconnect("ten_A", "gitlab", "old-ct", "refresh_failed", db)).toBe(false);
    expect(stored(db).gitlab).toBeUndefined();
    expect(await getTenantById("ten_A", db)).not.toBeNull();
  });

  it("is a no-op when a Disconnect lands before it commits", async () => {
    const db = seeded();
    db.onBeforeCommit = disconnect(db);
    expect(await markTenantGitReconnect("ten_A", "gitlab", "old-ct", "refresh_failed", db)).toBe(false);
    expect(stored(db).gitlab).toBeUndefined();
    expect(await getTenantById("ten_A", db)).not.toBeNull();
  });

  it("leaves other providers and other brands untouched", async () => {
    const db = seeded();
    await markTenantGitReconnect("ten_A", "gitlab", "old-ct", "refresh_failed", db);
    expect(stored(db).github).toEqual(github());
    expect(stored(db, "ten_B").gitlab).toEqual(gitlab());
  });
});

describe("clearTenantGitReconnect", () => {
  const marked = () => gitlab({ reconnect: { at: "2026-11-20T09:00:00.000Z", reason: "provider_rejected" } });

  it("clears the mark when the token is the one the caller saw", async () => {
    const db = seeded(marked());
    expect(await clearTenantGitReconnect("ten_A", "gitlab", "old-ct", db)).toBe(true);
    expect(stored(db).gitlab).not.toHaveProperty("reconnect");
    expect(stored(db).gitlab).toMatchObject({ provider: "gitlab", repos: [REPO] });
  });

  it("leaves the mark when the stored token is different", async () => {
    const db = seeded({ ...marked(), enc: blob("other-ct") });
    expect(await clearTenantGitReconnect("ten_A", "gitlab", "old-ct", db)).toBe(false);
    expect(stored(db).gitlab?.reconnect).toMatchObject({ reason: "provider_rejected" });
  });

  it("is a no-op on a deleted connection, and the brand still loads", async () => {
    const db = seeded(marked());
    await disconnect(db)();
    expect(await clearTenantGitReconnect("ten_A", "gitlab", "old-ct", db)).toBe(false);
    expect(stored(db).gitlab).toBeUndefined();
    expect(await getTenantById("ten_A", db)).not.toBeNull();
  });
});

describe("setTenantGitRepos", () => {
  const NEW_REPO = { ...REPO, fullPath: "acme/site", webUrl: "https://gitlab.com/acme/site" };

  it("replaces the chosen repos on a live connection", async () => {
    const db = seeded();
    expect(await setTenantGitRepos("ten_A", "gitlab", [NEW_REPO], db)).toBe(true);
    expect(stored(db).gitlab).toMatchObject({ provider: "gitlab", enc: blob("old-ct"), repos: [NEW_REPO] });
    expect(typeof stored(db).gitlab?.reposUpdatedAt).toBe("string");
  });

  it("writes nothing on a deleted connection, so the brand still loads", async () => {
    const db = seeded();
    await disconnect(db)();
    expect(await setTenantGitRepos("ten_A", "gitlab", [NEW_REPO], db)).toBe(false);
    expect(stored(db).gitlab).toBeUndefined();
    expect(await getTenantById("ten_A", db)).not.toBeNull();
  });

  it("writes nothing when a Disconnect lands before it commits (no partial map)", async () => {
    const db = seeded();
    db.onBeforeCommit = disconnect(db);
    expect(await setTenantGitRepos("ten_A", "gitlab", [NEW_REPO], db)).toBe(false);
    expect(stored(db).gitlab).toBeUndefined();
    expect(await getTenantById("ten_A", db)).not.toBeNull();
  });

  it("returns false for a brand that doesn't exist", async () => {
    const db = seeded();
    expect(await setTenantGitRepos("ten_missing", "gitlab", [NEW_REPO], db)).toBe(false);
    expect(db.raw("tenants", "ten_missing")).toBeUndefined();
  });

  it("leaves other providers and other brands untouched", async () => {
    const db = seeded();
    await setTenantGitRepos("ten_A", "gitlab", [NEW_REPO], db);
    expect(stored(db).github).toEqual(github());
    expect(stored(db, "ten_B").gitlab).toEqual(gitlab());
  });
});

describe("refreshTenantGitAppAccount", () => {
  // A GitHub App connection keeps its install's account as GitHub names it now (ADR-0030).
  const app = (over: Record<string, unknown> = {}) => ({
    provider: "github",
    kind: "app",
    installationId: 77,
    accountLogin: "fernhill-web",
    accountType: "Organization",
    scope: "contents:read",
    connectedBy: "usr_admin",
    connectedAt: "2026-11-01T00:00:00.000Z",
    ...over,
  });
  const appDb = (conn: Record<string, unknown> = app()) => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenantDoc({ github: conn }));
    return db;
  };

  it("saves an organisation's new login and keeps the rest of the connection", async () => {
    const db = appDb();
    expect(await refreshTenantGitAppAccount("ten_A", 77, { accountLogin: "fernhill-studio", accountType: "Organization" }, db)).toBe(true);
    expect(stored(db).github).toEqual(app({ accountLogin: "fernhill-studio" }));
    expect(db.raw("tenants", "ten_A")?.updatedAt).not.toBe("2026-11-01T00:00:00.000Z");
    expect((await getTenantById("ten_A", db))?.gitConnections?.github?.accountLogin).toBe("fernhill-studio");
  });

  it("adds the account type to a connection saved before it was kept", async () => {
    const { accountType: _older, ...untyped } = app();
    const db = appDb(untyped);
    expect(stored(db).github).not.toHaveProperty("accountType");
    expect(await refreshTenantGitAppAccount("ten_A", 77, { accountLogin: "fernhill-web", accountType: "Organization" }, db)).toBe(true);
    expect(stored(db).github?.accountType).toBe("Organization");
  });

  it("writes nothing when nothing changed, or GitHub gave no login or type", async () => {
    const db = appDb();
    expect(await refreshTenantGitAppAccount("ten_A", 77, { accountLogin: "fernhill-web", accountType: "Organization" }, db)).toBe(false);
    expect(await refreshTenantGitAppAccount("ten_A", 77, { accountLogin: null, accountType: null }, db)).toBe(false);
    expect(stored(db).github).toEqual(app());
    expect(db.raw("tenants", "ten_A")?.updatedAt).toBe("2026-11-01T00:00:00.000Z");
  });

  it("writes nothing once the brand holds another install, a classic token, or none", async () => {
    const relinked = appDb(app({ installationId: 88, accountLogin: "sam-example", accountType: "User" }));
    expect(await refreshTenantGitAppAccount("ten_A", 77, { accountLogin: "fernhill-studio", accountType: "Organization" }, relinked)).toBe(false);
    expect(stored(relinked).github).toMatchObject({ installationId: 88, accountLogin: "sam-example", accountType: "User" });

    const classic = appDb(github());
    expect(await refreshTenantGitAppAccount("ten_A", 77, { accountLogin: "fernhill-studio", accountType: "Organization" }, classic)).toBe(false);
    expect(stored(classic).github).toEqual(github());

    const gone = new FakeFirestore();
    gone.seed("tenants", "ten_A", tenantDoc({}));
    expect(await refreshTenantGitAppAccount("ten_A", 77, { accountLogin: "fernhill-studio", accountType: "Organization" }, gone)).toBe(false);
    expect(stored(gone).github).toBeUndefined();
    expect(await getTenantById("ten_A", gone)).not.toBeNull();
  });
});

describe("noteTenantGitDelivery", () => {
  // Whether the install accepted Work's delivery reads (ADR-0038): written only when it changes, and
  // only while the brand still holds that install.
  const app = (over: Record<string, unknown> = {}) => ({
    provider: "github",
    kind: "app",
    installationId: 77,
    accountLogin: "fernhill-web",
    connectedAt: "2026-11-01T00:00:00.000Z",
    ...over,
  });
  const appDb = (conn: Record<string, unknown> = app()) => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenantDoc({ github: conn }));
    return db;
  };
  const AT = new Date("2026-11-21T10:00:00.000Z");

  it("notes acceptance once, then only when it changes, and the tenant still reads", async () => {
    const db = appDb();
    expect(await noteTenantGitDelivery("ten_A", 77, false, db, AT)).toBe(true);
    expect(stored(db).github).toEqual(app({ delivery: { accepted: false, at: AT.toISOString() } }));
    expect(await noteTenantGitDelivery("ten_A", 77, false, db, new Date("2026-11-22T10:00:00.000Z"))).toBe(false);
    expect(stored(db).github?.delivery).toEqual({ accepted: false, at: AT.toISOString() });
    expect(await noteTenantGitDelivery("ten_A", 77, true, db, new Date("2026-11-22T10:00:00.000Z"))).toBe(true);
    expect((await getTenantById("ten_A", db))?.gitConnections?.github?.delivery).toEqual({ accepted: true, at: "2026-11-22T10:00:00.000Z" });
  });

  it("writes nothing once the brand holds another install, a classic token, or none", async () => {
    const relinked = appDb(app({ installationId: 88 }));
    expect(await noteTenantGitDelivery("ten_A", 77, true, relinked, AT)).toBe(false);
    expect(stored(relinked).github).not.toHaveProperty("delivery");
    const classic = appDb(github());
    expect(await noteTenantGitDelivery("ten_A", 77, true, classic, AT)).toBe(false);
    expect(stored(classic).github).toEqual(github());
    const gone = new FakeFirestore();
    gone.seed("tenants", "ten_A", tenantDoc({}));
    expect(await noteTenantGitDelivery("ten_A", 77, true, gone, AT)).toBe(false);
    expect(stored(gone).github).toBeUndefined();
  });

  it("reads a note this code can't read as none, never a brand it can't read", async () => {
    const db = appDb(app({ delivery: { accepted: "maybe" } }));
    const t = await getTenantById("ten_A", db);
    expect(t?.gitConnections?.github).toMatchObject({ kind: "app", installationId: 77 });
    expect(t?.gitConnections?.github?.delivery).toBeUndefined();
  });
});

describe("setTenantGitSeenRepos", () => {
  // The repositories a GitHub App connection may read (ADR-0030, addendum of 2026-11-30): replaced only
  // while the brand still holds that install, so a relink or a Disconnect meanwhile wins.
  const app = (over: Record<string, unknown> = {}) => ({
    provider: "github",
    kind: "app",
    installationId: 77,
    accountLogin: "fernhill-web",
    connectedAt: "2026-11-01T00:00:00.000Z",
    seenRepos: { repos: [{ id: 1, fullPath: "fernhill-web/shop" }], takenAt: "2026-11-01T00:00:00.000Z", takenBy: "usr_admin" },
    ...over,
  });
  const next = { repos: [{ id: 1, fullPath: "fernhill-web/shop" }, { id: 2, fullPath: "fernhill-web/site" }], takenAt: "2026-11-30T09:00:00.000Z", takenBy: "usr_nina" };
  const appDb = (conn: Record<string, unknown> = app()) => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenantDoc({ github: conn }));
    db.seed("tenants", "ten_B", tenantDoc({ github: app() }));
    return db;
  };

  it("replaces the list whole and keeps the rest of the connection", async () => {
    const db = appDb();
    expect(await setTenantGitSeenRepos("ten_A", 77, next, db)).toBe(true);
    expect(stored(db).github).toEqual(app({ seenRepos: next }));
    expect((await getTenantById("ten_A", db))?.gitConnections?.github?.seenRepos).toEqual(next);
  });

  it("gives a connection linked before lists were kept its first one", async () => {
    const { seenRepos: _none, ...legacy } = app();
    const db = appDb(legacy);
    expect(await setTenantGitSeenRepos("ten_A", 77, next, db)).toBe(true);
    expect(stored(db).github?.seenRepos).toEqual(next);
  });

  it("writes nothing once the brand holds another install, a classic token, or none", async () => {
    const relinked = appDb(app({ installationId: 88 }));
    expect(await setTenantGitSeenRepos("ten_A", 77, next, relinked)).toBe(false);
    expect(stored(relinked).github).toEqual(app({ installationId: 88 }));

    const classic = appDb(github());
    expect(await setTenantGitSeenRepos("ten_A", 77, next, classic)).toBe(false);
    expect(stored(classic).github).toEqual(github());

    const gone = new FakeFirestore();
    gone.seed("tenants", "ten_A", tenantDoc({}));
    expect(await setTenantGitSeenRepos("ten_A", 77, next, gone)).toBe(false);
    expect(stored(gone).github).toBeUndefined();
    expect(await getTenantById("ten_A", gone)).not.toBeNull();
  });

  it("never touches another brand on the same install", async () => {
    const db = appDb();
    await setTenantGitSeenRepos("ten_A", 77, next, db);
    expect(stored(db, "ten_B").github).toEqual(app());
  });

  it("refuses a list that isn't one, before anything is written", async () => {
    const db = appDb();
    await expect(setTenantGitSeenRepos("ten_A", 77, { repos: [{ id: -1, fullPath: "x" }], takenAt: "now" } as never, db)).rejects.toThrow();
    expect(stored(db).github).toEqual(app());
  });

  it("reads a list it can't make sense of as none, so the brand still loads and reads nothing new", async () => {
    const db = appDb(app({ seenRepos: { repos: "everything" } }));
    const conn = (await getTenantById("ten_A", db))?.gitConnections?.github;
    expect(conn?.installationId).toBe(77);
    expect(conn?.seenRepos).toBeUndefined();
  });
});

describe("pruneTenantGitSeenRepos", () => {
  // Repositories removed from the install drop off the brand's list, so one added back later needs a fresh
  // check (ADR-0030, addendum of 2026-11-30). Only ever removes, and never cuts a newer list.
  const TAKEN = "2026-11-01T00:00:00.000Z";
  const list = (...ids: number[]) => ({ repos: ids.map((id) => ({ id, fullPath: `fernhill-web/r${id}` })), takenAt: TAKEN, takenBy: "usr_admin" });
  const app = (over: Record<string, unknown> = {}) => ({
    provider: "github",
    kind: "app",
    installationId: 77,
    connectedAt: "2026-11-01T00:00:00.000Z",
    seenRepos: list(1, 2, 3),
    ...over,
  });
  const appDb = (conn: Record<string, unknown> = app()) => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_A", tenantDoc({ github: conn }));
    db.seed("tenants", "ten_B", tenantDoc({ github: app() }));
    return db;
  };

  it("drops the ones no longer on the install, keeping when and by whom the list was taken", async () => {
    const db = appDb();
    expect(await pruneTenantGitSeenRepos("ten_A", 77, TAKEN, [1, 3, 9], db)).toBe(true);
    expect(stored(db).github?.seenRepos).toEqual(list(1, 3));
    // Never adds: 9 is on the install but wasn't on the list.
    expect((await getTenantById("ten_A", db))?.gitConnections?.github?.seenRepos?.repos.map((r) => r.id)).toEqual([1, 3]);
  });

  it("writes nothing when nothing was removed", async () => {
    const db = appDb();
    expect(await pruneTenantGitSeenRepos("ten_A", 77, TAKEN, [1, 2, 3], db)).toBe(false);
    expect(db.raw("tenants", "ten_A")?.updatedAt).toBe("2026-11-01T00:00:00.000Z");
  });

  it("never cuts a newer list, another install's, a classic token or a gone connection", async () => {
    const newer = appDb(app({ seenRepos: { ...list(1, 2, 3), takenAt: "2026-11-30T09:00:00.000Z" } }));
    expect(await pruneTenantGitSeenRepos("ten_A", 77, TAKEN, [1], newer)).toBe(false);
    expect((stored(newer).github?.seenRepos as { repos: unknown[] }).repos).toHaveLength(3);
    expect(await pruneTenantGitSeenRepos("ten_A", 77, TAKEN, [1], appDb(app({ installationId: 88 })))).toBe(false);
    expect(await pruneTenantGitSeenRepos("ten_A", 77, TAKEN, [1], appDb(github()))).toBe(false);
    const gone = new FakeFirestore();
    gone.seed("tenants", "ten_A", tenantDoc({}));
    expect(await pruneTenantGitSeenRepos("ten_A", 77, TAKEN, [1], gone)).toBe(false);
    expect(await getTenantById("ten_A", gone)).not.toBeNull();
  });

  it("never touches another brand on the same install", async () => {
    const db = appDb();
    await pruneTenantGitSeenRepos("ten_A", 77, TAKEN, [1], db);
    expect(stored(db, "ten_B").github?.seenRepos).toEqual(list(1, 2, 3));
  });
});
