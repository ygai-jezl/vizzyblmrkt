import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";

// closedBrandHere: what /login says to a browser whose session Stop a brand revoked, or whose brand
// they had switched to closed. Firebase Admin and the cookie jar are stubbed; the brands are made up.
const verifySessionCookie = vi.fn();
const jar = vi.hoisted(() => ({ value: undefined as string | undefined, active: undefined as string | undefined }));
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ verifySessionCookie: (...a: unknown[]) => verifySessionCookie(...a) }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "__session" && jar.value ? { value: jar.value } : name === "active_tenant" && jar.active ? { value: jar.active } : undefined) }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const { closedBrandHere, getAdminContext, switchedBrandClosed } = await import("./session");

const cookie = (claims: unknown) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
const refuse = (code: string) => verifySessionCookie.mockRejectedValue(Object.assign(new Error(code), { code }));
let db: FakeFirestore;

beforeEach(() => {
  db = new FakeFirestore();
  store.db = db;
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
  seedBrand(db, "ten_main", { tenantName: "Mainstay Tools" });
  seedBrand(db, "ten_tidewell", { tenantName: "Tidewell Bike Repairs" });
  jar.value = cookie({ tenant_id: "ten_tidewell" });
  jar.active = undefined;
  verifySessionCookie.mockReset();
  refuse("auth/session-cookie-revoked");
});

describe("closedBrandHere", () => {
  it("names the stopped brand whose session this browser had", async () => {
    setStopped(db, "ten_tidewell", true);
    expect(await closedBrandHere()).toEqual({ brand: "Tidewell Bike Repairs", own: null });
    expect(verifySessionCookie).toHaveBeenCalledWith(jar.value, true);
    setStopped(db, "ten_tidewell", false);
    expect(await closedBrandHere()).toBeNull();
  });

  it("asks nobody anything with no session, and reads no brand while the session works", async () => {
    setStopped(db, "ten_tidewell", true);
    jar.value = undefined;
    expect(await closedBrandHere()).toBeNull();
    expect(verifySessionCookie).not.toHaveBeenCalled();
    jar.value = cookie({ tenant_id: "ten_tidewell" });
    verifySessionCookie.mockResolvedValue({ uid: "u1", tenant_id: "ten_tidewell" });
    expect(await closedBrandHere()).toBeNull();
    expect(db.collectionCalls("tenants")).toBe(0);
  });

  it("believes only a session Firebase says it made: one that ran out, was made up or can't be checked names nothing", async () => {
    setStopped(db, "ten_tidewell", true);
    for (const code of ["auth/session-cookie-expired", "auth/argument-error", "auth/user-not-found", "auth/user-disabled", "auth/internal-error"]) {
      refuse(code);
      expect(await closedBrandHere(), code).toBeNull();
    }
    expect(db.collectionCalls("tenants")).toBe(0);
  });

  it("is the sign-in page for a deleted brand, the main one, one that can't be read, and a session that names none", async () => {
    setStopped(db, "ten_main", true);
    setStopped(db, "ten_tidewell", true);
    for (const claims of [{ tenant_id: "ten_gone" }, { tenant_id: "ten_main" }, {}, { tenant_id: 7 }, null]) {
      jar.value = cookie(claims);
      expect(await closedBrandHere(), JSON.stringify(claims)).toBeNull();
    }
    jar.value = "not a cookie";
    expect(await closedBrandHere()).toBeNull();
    jar.value = cookie({ tenant_id: "ten_tidewell" });
    db.getFails = (collection, id) => collection === "tenants" && id === "ten_tidewell";
    expect(await closedBrandHere()).toBeNull();
  });
});

describe("a brand they had switched to", () => {
  // Sam's own brand is Mainstay Tools. Sam works in Tidewell too, and has it open.
  const TIDEWELL = "ten_tidewell";
  beforeEach(() => {
    jar.value = "cookie";
    jar.active = TIDEWELL;
    verifySessionCookie.mockReset();
    verifySessionCookie.mockResolvedValue({ uid: "uid_sam", tenant_id: "ten_main", region: "us", role: "admin" });
    db.seed("tenant_users", `${TIDEWELL}_uid_sam`, { userId: "uid_sam", tenantId: TIDEWELL, role: "admin", joinedAt: "2026-06-01T09:00:00.000Z" });
  });
  const remove = () => {
    db.cols.get("tenants")!.delete(TIDEWELL);
    db.cols.get("tenant_users")!.delete(`${TIDEWELL}_uid_sam`);
  };
  const MAINSTAY = { id: "ten_main", name: "Mainstay Tools" };

  it("is theirs while it is open", async () => {
    expect(await closedBrandHere()).toBeNull();
    expect(await switchedBrandClosed()).toBe(false);
    expect(await getAdminContext()).toMatchObject({ tenantId: TIDEWELL, userId: "uid_sam" });
  });

  it("answers nothing once it is stopped, and never from their own: /login names it, and theirs to go to", async () => {
    setStopped(db, TIDEWELL, true);
    expect(await getAdminContext()).toBeNull();
    expect(await closedBrandHere()).toEqual({ brand: "Tidewell Bike Repairs", own: MAINSTAY });
    expect(await switchedBrandClosed()).toBe(true);
    // They went to their own, which drops the switch.
    jar.active = undefined;
    expect(await getAdminContext()).toMatchObject({ tenantId: "ten_main" });
    expect(await switchedBrandClosed()).toBe(false);
    // Or it was started again first.
    jar.active = TIDEWELL;
    setStopped(db, TIDEWELL, false);
    expect(await getAdminContext()).toMatchObject({ tenantId: TIDEWELL });
  });

  it("nor once it is deleted, which took them off its team", async () => {
    remove();
    expect(await getAdminContext()).toBeNull();
    expect(await closedBrandHere()).toEqual({ brand: null, own: MAINSTAY });
    db.getFails = (collection, id) => collection === "tenants" && id === "ten_main";
    expect(await closedBrandHere()).toEqual({ brand: null, own: { id: "ten_main", name: null } });
  });

  it("left in the browser by somebody else is only ignored", async () => {
    db.cols.get("tenant_users")!.clear();
    expect(await getAdminContext()).toMatchObject({ tenantId: "ten_main" });
    expect(await closedBrandHere()).toBeNull();
  });

  it("that can't be read answers nothing either, and is no reason to say it is closed", async () => {
    db.getFails = (collection, id) => collection === "tenants" && id === TIDEWELL;
    expect(await getAdminContext()).toBeNull();
    expect(await closedBrandHere()).toBeNull();
    expect(await switchedBrandClosed()).toBe(false);
  });

  it("with none switched to, renewing a session asks nothing", async () => {
    jar.active = undefined;
    expect(await switchedBrandClosed()).toBe(false);
    expect(verifySessionCookie).not.toHaveBeenCalled();
  });
});
