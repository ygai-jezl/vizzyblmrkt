import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";

// stoppedBrandHere: what /login says to a browser whose session Stop a brand revoked. Firebase Admin
// and the cookie jar are stubbed; the brand is made up.
const verifySessionCookie = vi.fn();
const jar = vi.hoisted(() => ({ value: undefined as string | undefined }));
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ verifySessionCookie: (...a: unknown[]) => verifySessionCookie(...a) }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "__session" && jar.value ? { value: jar.value } : undefined) }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const { stoppedBrandHere } = await import("./session");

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
  verifySessionCookie.mockReset();
  refuse("auth/session-cookie-revoked");
});

describe("stoppedBrandHere", () => {
  it("names the stopped brand whose session this browser had", async () => {
    setStopped(db, "ten_tidewell", true);
    expect(await stoppedBrandHere()).toBe("Tidewell Bike Repairs");
    expect(verifySessionCookie).toHaveBeenCalledWith(jar.value, true);
    setStopped(db, "ten_tidewell", false);
    expect(await stoppedBrandHere()).toBeNull();
  });

  it("asks nobody anything with no session, and reads no brand while the session works", async () => {
    setStopped(db, "ten_tidewell", true);
    jar.value = undefined;
    expect(await stoppedBrandHere()).toBeNull();
    expect(verifySessionCookie).not.toHaveBeenCalled();
    jar.value = cookie({ tenant_id: "ten_tidewell" });
    verifySessionCookie.mockResolvedValue({ uid: "u1", tenant_id: "ten_tidewell" });
    expect(await stoppedBrandHere()).toBeNull();
    expect(db.collectionCalls("tenants")).toBe(0);
  });

  it("believes only a session Firebase says it made: one that ran out, was made up or can't be checked names nothing", async () => {
    setStopped(db, "ten_tidewell", true);
    for (const code of ["auth/session-cookie-expired", "auth/argument-error", "auth/user-not-found", "auth/user-disabled", "auth/internal-error"]) {
      refuse(code);
      expect(await stoppedBrandHere(), code).toBeNull();
    }
    expect(db.collectionCalls("tenants")).toBe(0);
  });

  it("is the sign-in page for a deleted brand, the main one, one that can't be read, and a session that names none", async () => {
    setStopped(db, "ten_main", true);
    setStopped(db, "ten_tidewell", true);
    for (const claims of [{ tenant_id: "ten_gone" }, { tenant_id: "ten_main" }, {}, { tenant_id: 7 }, null]) {
      jar.value = cookie(claims);
      expect(await stoppedBrandHere(), JSON.stringify(claims)).toBeNull();
    }
    jar.value = "not a cookie";
    expect(await stoppedBrandHere()).toBeNull();
    jar.value = cookie({ tenant_id: "ten_tidewell" });
    db.getFails = (collection, id) => collection === "tenants" && id === "ten_tidewell";
    expect(await stoppedBrandHere()).toBeNull();
  });
});
