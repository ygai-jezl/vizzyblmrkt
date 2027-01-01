import { beforeEach, describe, expect, it, vi } from "vitest";

// Taking an account away from a brand that is being deleted (Work task 81). Listing a brand's
// accounts and signing them out are covered with Stop, in src/lib/brands/stop.test.ts.
const auth = vi.hoisted(() => ({
  users: new Map<string, Record<string, unknown> | undefined>(),
  calls: [] as string[],
  fails: null as string | null,
}));
const authError = (code: string) => Object.assign(new Error(code), { code });
vi.mock("./adminAuth", () => ({
  adminAuth: () => ({
    listUsers: async () => ({ users: [...auth.users].map(([uid, customClaims]) => ({ uid, customClaims })) }),
    getUser: async (uid: string) => {
      if (auth.fails) throw authError(auth.fails);
      if (!auth.users.has(uid)) throw authError("auth/user-not-found");
      return { uid, customClaims: auth.users.get(uid) };
    },
    setCustomUserClaims: async (uid: string, claims: Record<string, unknown>) => {
      auth.calls.push(`claims ${uid}`);
      auth.users.set(uid, claims);
    },
    deleteUser: async (uid: string) => {
      auth.calls.push(`delete ${uid}`);
      if (!auth.users.delete(uid)) throw authError("auth/user-not-found");
    },
  }),
}));

const { accountsOfBrand, rehomeAccount } = await import("./brandAccounts");

const harbour = { tenantId: "ten_harbour", region: "eu", role: "member" } as const;
const tidewell = { id: "ten_tidewell" };
/** A brand whose founder made it with a sign-up link and left before their sign-in was done. */
const fernLane = { id: "ten_fern-lane", ownerId: "u_new", signupLink: { id: "sul_1" } };

beforeEach(() => {
  Object.assign(auth, { calls: [], fails: null });
  auth.users = new Map<string, Record<string, unknown> | undefined>([
    ["u_sam", { tenant_id: "ten_tidewell", region: "us", role: "admin", password_ok: true }],
    ["u_ana", { tenant_id: "ten_harbour", region: "eu", role: "admin" }],
    ["u_new", undefined],
  ]);
});

it("a brand's accounts are never those of one whose id starts the same", async () => {
  auth.users.set("u_too", { tenant_id: "ten_tidewell-2" });
  expect(await accountsOfBrand(tidewell)).toEqual(["u_sam"]);
  expect(await accountsOfBrand({ id: "ten_tide" })).toEqual([]);
});

describe("a founder whose claims name no brand yet", () => {
  it("is their brand's, going by its record", async () => {
    expect(await accountsOfBrand(fernLane)).toEqual(["u_new"]);
    expect(await rehomeAccount("u_new", fernLane, harbour)).toBe("moved");
    expect(auth.users.get("u_new")).toEqual({ tenant_id: "ten_harbour", region: "eu", role: "member" });
    // By now their own brand is that one.
    expect(await accountsOfBrand(fernLane)).toEqual([]);
    expect(await rehomeAccount("u_new", fernLane, null)).toBe("left");
  });

  it("is nobody's once the record is gone, nor the owner's of a brand made another way", async () => {
    expect(await accountsOfBrand({ id: fernLane.id })).toEqual([]);
    expect(await accountsOfBrand({ ...fernLane, signupLink: undefined })).toEqual([]);
    expect(await rehomeAccount("u_new", { ...fernLane, signupLink: undefined }, null)).toBe("left");
  });

  it("is another brand's when their claims say so, whoever made this one", async () => {
    expect(await accountsOfBrand({ ...fernLane, ownerId: "u_ana" })).toEqual([]);
    expect(await rehomeAccount("u_ana", { ...fernLane, ownerId: "u_ana" }, null)).toBe("left");
    expect(auth.calls).toEqual([]);
  });
});

describe("an account whose own brand is being deleted", () => {
  it("goes to the next brand it is in, and keeps how it signs in", async () => {
    expect(await rehomeAccount("u_sam", tidewell, harbour)).toBe("moved");
    expect(auth.users.get("u_sam")).toEqual({ tenant_id: "ten_harbour", region: "eu", role: "member", password_ok: true });
    expect(auth.calls).toEqual(["claims u_sam"]);
  });

  it("is deleted when it is in no other", async () => {
    expect(await rehomeAccount("u_sam", tidewell, null)).toBe("deleted");
    expect([...auth.users.keys()]).toEqual(["u_ana", "u_new"]);
  });

  it("is left alone when its own brand is another by now, when it has none, or when it is gone", async () => {
    for (const uid of ["u_ana", "u_new", "u_gone"]) {
      expect(await rehomeAccount(uid, tidewell, null), uid).toBe("left");
      expect(await rehomeAccount(uid, tidewell, harbour), uid).toBe("left");
    }
    expect(auth.calls).toEqual([]);
  });

  it("stops everything when Firebase can't say whose it is", async () => {
    auth.fails = "auth/internal-error";
    await expect(rehomeAccount("u_sam", tidewell, null)).rejects.toThrow("auth/internal-error");
    expect(auth.calls).toEqual([]);
  });
});
