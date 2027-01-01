import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecodedIdToken, UserRecord } from "firebase-admin/auth";

/**
 * The door for founders (Work task 81): the brand they made with a sign-up link and no other, or Name
 * your brand for a newcomer whose link is open. ./session.test.ts has everything the door did before.
 */
const auth = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
  getUser: vi.fn(),
  setCustomUserClaims: vi.fn(),
  deleteUser: vi.fn(),
  updateUser: vi.fn(),
}));
vi.mock("./adminAuth", () => ({ adminAuth: () => auth }));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

import { signupLinkToken, type SignupLink } from "@/lib/signupLinks/types";
import { endSignupLink, makeSignupBrand, makeSignupLink } from "@/lib/tenant";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { beforeFirstRead } from "@/lib/tenant/testing/timing";
import { ensureAdminAccess } from "./session";

const CREATED = Date.parse("2027-01-04T10:00:00Z");
const NOW = CREATED + 60_000;
const DAY = 86_400_000;
const EMAIL = "ada@example.com";
const GOOGLE = "100000000000000000001";
const FERN = "ten_fern-lane-suppers";
const utc = (ms: number) => new Date(ms).toUTCString();

let db: FakeFirestore;
let link: SignupLink;
let token: string;
let warn: ReturnType<typeof vi.spyOn>;

type Over = { email?: string; claims?: Record<string, unknown>; tokenClaims?: Record<string, unknown>; signedInAt?: number; provider?: "google.com" | "password"; user?: Record<string, unknown>; googleId?: string };
/** Ada, who Google made an account for in this sign-in, unless told otherwise. */
function signIn({ email = EMAIL, claims, tokenClaims, signedInAt = CREATED, provider = "google.com", user = {}, googleId = GOOGLE }: Over = {}) {
  auth.verifyIdToken.mockResolvedValue({
    uid: "uid_ada",
    email,
    email_verified: true,
    auth_time: signedInAt / 1000,
    firebase: { sign_in_provider: provider, identities: provider === "google.com" ? { "google.com": [googleId] } : {} },
    ...tokenClaims,
  } as unknown as DecodedIdToken);
  auth.getUser.mockResolvedValue({
    uid: "uid_ada",
    email,
    emailVerified: true,
    providerData: [{ providerId: provider, email, ...(provider === "google.com" ? { uid: googleId } : {}) }],
    metadata: { creationTime: utc(CREATED) },
    tokensValidAfterTime: utc(CREATED),
    customClaims: claims,
    ...user,
  } as unknown as UserRecord);
}
const knock = (signupLink?: unknown, now = NOW) => ensureAdminAccess("t", now, signupLink);
const makeBrand = () => makeSignupBrand({ token, accountId: "uid_ada", name: "Fern Lane Suppers", rootDomain: "", region: "eu", terms: null, privacy: null, making: "" }, db, NOW);
const logged = () => JSON.stringify(warn.mock.calls);

beforeEach(async () => {
  for (const spy of Object.values(auth)) spy.mockReset();
  db = new FakeFirestore();
  store.db = db;
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
  vi.stubEnv("ADMIN_ALLOWED_EMAILS", "team@example.org");
  vi.stubEnv("ADMIN_ALLOWED_DOMAINS", "team.example");
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  seedBrand(db, "ten_main");
  link = await makeSignupLink({ name: "First five founders", places: 5, days: 30 }, "uid_operator", db, NOW);
  token = signupLinkToken(link);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  warn.mockRestore();
});

describe("1. someone on the admin list", () => {
  it("gets in as before, whatever link they opened, and nothing of it is read", async () => {
    signIn({ email: "team@example.org" });
    expect(await knock(token)).toBe("needs_refresh");
    expect(auth.setCustomUserClaims).toHaveBeenCalledWith("uid_ada", { tenant_id: "ten_main", region: "us", role: "admin", google_id: GOOGLE });
    signIn({ email: "team@example.org", claims: { tenant_id: "ten_main", region: "us", role: "admin" }, tokenClaims: { tenant_id: "ten_main", region: "us" } });
    expect(await knock(token)).toBe("ready");
    expect([db.collectionCalls("signup_places"), db.raw("signup_links", link.id)?.used]).toEqual([0, 0]);
  });

  it("keeps the brand on their account when only their token is behind: nothing is written over it", async () => {
    await makeBrand();
    signIn({ email: "team@example.org", claims: { tenant_id: FERN, region: "eu", role: "admin" } });
    expect(await knock()).toBe("needs_refresh");
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
  });

  it("with a password and only the team's domain on the list, is told to use Google, link or not", async () => {
    signIn({ email: "ada@team.example", provider: "password", claims: { email_code: true } });
    expect(await knock(token)).toBe("google_only");
  });
});

describe("2. someone who made a brand with a link", () => {
  it.each([["on", "true"], ["off", ""]])("gets into it, and it is put on their account once, with the switch %s", async (_what, on) => {
    await makeBrand();
    vi.stubEnv("SIGNUP_LINKS_ENABLED", on);
    signIn({ claims: { email_code: true } });
    expect(await knock()).toBe("needs_refresh");
    const claims = { email_code: true, tenant_id: FERN, region: "eu", role: "admin", google_id: GOOGLE };
    expect(auth.setCustomUserClaims.mock.calls).toEqual([["uid_ada", claims]]);
    // The next token is still the old one, then it isn't.
    signIn({ claims });
    expect(await knock()).toBe("needs_refresh");
    signIn({ claims, tokenClaims: claims });
    expect(await knock()).toBe("ready");
    expect(auth.setCustomUserClaims).toHaveBeenCalledTimes(1);
  });

  it("gets into that one and no other, whatever their account says", async () => {
    await makeBrand();
    seedBrand(db, "ten_harbour");
    for (const other of ["ten_main", "ten_harbour"]) {
      auth.setCustomUserClaims.mockReset();
      signIn({ claims: { tenant_id: other, region: "us", role: "admin" }, tokenClaims: { tenant_id: other, region: "us" } });
      expect(await knock(token), other).toBe("needs_refresh");
      expect(auth.setCustomUserClaims).toHaveBeenCalledWith("uid_ada", expect.objectContaining({ tenant_id: FERN, region: "eu" }));
    }
  });

  it("uses no place when they open a link again", async () => {
    await makeBrand();
    const claims = { tenant_id: FERN, region: "eu", role: "admin" };
    signIn({ claims, tokenClaims: claims });
    const another = await makeSignupLink({ name: "More", places: 1, days: 1 }, "uid_operator", db, NOW);
    expect(await knock(signupLinkToken(another))).toBe("ready");
    expect(db.raw("signup_links", another.id)?.used).toBe(0);
  });

  it.each([
    ["their team is read", "tenant_users", 5],
    ["the link is, and it used the last place", "signup_links", 1],
  ])("gets into it when an earlier press makes it while this one looks, before %s", async (_what, collection, places) => {
    link = await makeSignupLink({ name: "Friends", places, days: 1 }, "uid_operator", db, NOW);
    token = signupLinkToken(link);
    signIn();
    const earlier = vi.fn(makeBrand);
    beforeFirstRead(db, collection, earlier);
    expect(await knock(token)).toBe("needs_refresh");
    expect(earlier).toHaveBeenCalledTimes(1);
    expect(auth.setCustomUserClaims).toHaveBeenLastCalledWith("uid_ada", expect.objectContaining({ tenant_id: FERN }));
    expect(db.raw("signup_links", link.id)?.used).toBe(1);
  });

  it("is told when it is stopped, and gets back in once it is started again", async () => {
    await makeBrand();
    const claims = { tenant_id: FERN, region: "eu", role: "admin" };
    signIn({ claims, tokenClaims: claims });
    setStopped(db, FERN, true);
    expect(await knock(token)).toEqual({ stoppedBrand: "Fern Lane Suppers" });
    setStopped(db, FERN, false);
    expect(await knock()).toBe("ready");
  });

  it("gets into it with a password after the copy lists their whole domain, and still into nothing else", async () => {
    await makeBrand();
    const claims = { email_code: true, tenant_id: FERN, region: "eu", role: "admin" };
    signIn({ email: "ada@team.example", provider: "password", claims, tokenClaims: claims });
    expect(await knock()).toBe("ready");
    setStopped(db, FERN, true);
    expect(await knock()).toEqual({ stoppedBrand: "Fern Lane Suppers" });
    // Their brand is what does it: with none, it is Google or nothing.
    db.cols.get("signup_places")!.delete("uid_ada");
    expect(await knock(token)).toBe("google_only");
  });

  it("doesn't get in, or a new one, once theirs is gone from here", async () => {
    await makeBrand();
    for (const [collection, id] of [["tenants", FERN], ["signup_places", "uid_ada"], ["tenant_users", `${FERN}_uid_ada`]]) db.cols.get(collection!)!.delete(id!);
    signIn({ claims: { tenant_id: FERN, region: "eu", role: "admin" }, tokenClaims: { tenant_id: FERN, region: "eu" } });
    expect(await knock()).toBe("forbidden");
    expect(await knock(token)).toBe("forbidden");
  });

  it("keeps their account when Google changes its address, and only then", async () => {
    await makeBrand();
    const claims = { tenant_id: FERN, region: "eu", role: "admin", google_id: GOOGLE };
    const renamed = { claims, tokenClaims: claims, user: { providerData: [{ providerId: "google.com", email: "ada@example.net", uid: GOOGLE }] } };
    signIn(renamed);
    expect(await knock()).toBe("address_updated");
    expect(auth.updateUser).toHaveBeenCalledWith("uid_ada", { email: "ada@example.net", emailVerified: true });
    // Someone taken off the list, whose address changed too, made no brand with a link.
    db.cols.get("signup_places")!.delete("uid_ada");
    auth.updateUser.mockReset();
    signIn(renamed);
    expect(await knock(token)).toBe("forbidden");
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("who began with a password has Google's id kept from their first sign-in with it, so a new address there loses them nothing", async () => {
    await makeBrand();
    const claims = { email_code: true, tenant_id: FERN, region: "eu", role: "admin" };
    signIn({ provider: "password", claims, tokenClaims: claims });
    expect(await knock()).toBe("ready");
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
    signIn({ claims, tokenClaims: claims });
    expect(await knock()).toBe("ready");
    const kept = { ...claims, google_id: GOOGLE };
    expect(auth.setCustomUserClaims.mock.calls).toEqual([["uid_ada", kept]]);
    // Without it, the same Google account at its new address is somebody else's.
    const providerData = [{ providerId: "google.com", email: "ada@example.net", uid: GOOGLE }];
    signIn({ claims, tokenClaims: claims, user: { providerData } });
    expect(await knock()).toBe("forbidden");
    signIn({ claims: kept, tokenClaims: claims, user: { providerData } });
    expect(await knock()).toBe("address_updated");
  });

  it("doesn't get in with a sign-in, or an account, that doesn't say where the brand's data lives: both are put right", async () => {
    await makeBrand();
    const whole = { tenant_id: FERN, region: "eu", role: "admin", google_id: GOOGLE };
    const { region: _nowhere, ...without } = whole;
    signIn({ claims: whole, tokenClaims: without });
    expect(await knock()).toBe("needs_refresh");
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
    signIn({ claims: without, tokenClaims: without });
    expect(await knock()).toBe("needs_refresh");
    expect(auth.setCustomUserClaims.mock.calls).toEqual([["uid_ada", whole]]);
  });

  it("is never removed, though their account doesn't say it is theirs yet and they come back another day", async () => {
    await makeBrand();
    signIn({ signedInAt: CREATED + DAY });
    expect(await knock(undefined, NOW + DAY)).toBe("needs_refresh");
    expect(auth.deleteUser).not.toHaveBeenCalled();
    // A sign-in for somebody else's address on it still gets nothing.
    signIn({ user: { providerData: [{ providerId: "google.com", email: EMAIL, uid: GOOGLE }, { providerId: "password", email: "eve@example.net" }] } });
    expect(await knock()).toBe("forbidden");
    expect(auth.deleteUser).not.toHaveBeenCalled();
  });
});

describe("3. a newcomer with a link that is open", () => {
  it("names their brand: no brand on their account, and Google's id is kept for when they come back", async () => {
    signIn();
    expect(await knock(token)).toBe("name_your_brand");
    expect(auth.setCustomUserClaims.mock.calls).toEqual([["uid_ada", { google_id: GOOGLE }]]);
    expect(db.raw("signup_links", link.id)?.used).toBe(0);
    // A password account confirmed by its code has nothing to keep.
    auth.setCustomUserClaims.mockReset();
    signIn({ provider: "password", claims: { email_code: true } });
    expect(await knock(token)).toBe("name_your_brand");
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
  });

  it("who stopped there can come back another day, with the same Google account only", async () => {
    signIn({ claims: { google_id: GOOGLE }, signedInAt: CREATED + 3 * DAY });
    expect(await knock(token, NOW + 3 * DAY)).toBe("name_your_brand");
    signIn({ claims: { google_id: GOOGLE }, signedInAt: CREATED + 3 * DAY, googleId: "100000000000000000002" });
    expect(await knock(token, NOW + 3 * DAY)).toBe("sign_in_again");
    expect(auth.deleteUser).toHaveBeenCalledTimes(1);
  });

  it("whose account can't be explained signs in again, but only when a link would let them start", async () => {
    signIn({ signedInAt: CREATED + DAY });
    expect(await knock(undefined, NOW + DAY)).toBe("forbidden");
    expect(await knock("x".repeat(40), NOW + DAY)).toBe("link_closed");
    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(await knock(token, NOW + DAY)).toBe("sign_in_again");
    expect(auth.deleteUser).toHaveBeenCalledWith("uid_ada");
  });

  it("isn't asked anything until their address is confirmed", async () => {
    signIn({ provider: "password", user: { emailVerified: false } });
    expect(await knock(token)).toBe("email_not_verified");
  });

  it("is told the link isn't open when it is mistyped, ended, full, past its day or switched off", async () => {
    signIn();
    expect(await knock("nothing-like-one")).toBe("link_closed");
    expect(await knock(`${token.slice(0, 39)}${token.endsWith("a") ? "b" : "a"}`)).toBe("link_closed");
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    expect(await knock(token)).toBe("link_closed");
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
    db.seed("signup_links", link.id, { ...db.raw("signup_links", link.id), used: 5 });
    expect(await knock(token)).toBe("link_closed");
    db.seed("signup_links", link.id, { ...db.raw("signup_links", link.id), used: 0 });
    vi.setSystemTime(NOW + 31 * DAY);
    expect(await knock(token)).toBe("link_closed");
    vi.setSystemTime(NOW);
    expect(await knock(token)).toBe("name_your_brand");
    await endSignupLink(link.id, "uid_operator", db, NOW);
    expect(await knock(token)).toBe("link_closed");
  });
});

describe("4. nobody else", () => {
  it("gets in, or starts a brand, once taken off the admin list, though they hold a link", async () => {
    // Their old brand is still on their account.
    signIn({ claims: { tenant_id: "ten_main", region: "us", role: "admin" }, tokenClaims: { tenant_id: "ten_main", region: "us" } });
    expect(await knock()).toBe("forbidden");
    expect(await knock(token)).toBe("forbidden");
    // Or only on a team here.
    db.seed("tenant_users", "ten_main_uid_ada", { userId: "uid_ada", tenantId: "ten_main", role: "member", joinedAt: utc(CREATED) });
    signIn();
    expect(await knock(token)).toBe("forbidden");
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
    expect(auth.deleteUser).not.toHaveBeenCalled();
  });

  it("gets in without a link", async () => {
    signIn();
    for (const none of [undefined, null, ""]) expect(await knock(none)).toBe("forbidden");
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
    // One look for a brand of theirs each time. Only a link can have made one since, and is worth a second.
    expect(db.collectionCalls("signup_places")).toBe(3);
  });

  it("is ever put in the main brand", async () => {
    signIn();
    await knock(token);
    await makeBrand();
    signIn();
    await knock(token);
    expect(JSON.stringify(auth.setCustomUserClaims.mock.calls)).not.toContain("ten_main");
  });
});

describe("when a question can't be answered", () => {
  it("nobody gets in, nothing is made and nobody is removed", async () => {
    await makeBrand();
    signIn({ claims: { tenant_id: FERN, region: "eu", role: "admin" }, tokenClaims: { tenant_id: FERN, region: "eu" } });
    for (const down of ["signup_places", "tenants"]) {
      db.getFails = (collection) => collection === down;
      expect(await knock(token), down).toBe("brand_unreadable");
    }
    // The same for an account that would have been removed.
    signIn({ signedInAt: CREATED + DAY });
    db.getFails = (collection) => collection === "signup_places";
    expect(await knock(token, NOW + DAY)).toBe("brand_unreadable");
    db.getFails = undefined;
    db.cols.get("signup_places")!.delete("uid_ada");
    db.cols.get("tenant_users")!.clear();
    for (const at of [CREATED, CREATED + DAY]) {
      signIn({ signedInAt: at });
      db.getFails = (collection) => collection === "signup_links";
      expect(await knock(token)).toBe("link_unreadable");
      db.getFails = undefined;
      store.db = failingFirestore(db, { collections: ["tenant_users"] });
      expect(await knock(token)).toBe("link_unreadable");
      store.db = db;
    }
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(warn.mock.calls.length).toBeGreaterThan(0);
  });

  it("the log names neither the person nor the link's key", async () => {
    db.getFails = (collection) => collection === "signup_links";
    signIn();
    await knock(token);
    expect(logged()).toContain("auth_link_unreadable");
    expect(logged()).not.toContain(EMAIL);
    expect(logged()).not.toContain(link.key);
  });

  it("their brand not reaching their account is a failure they can put right by asking again", async () => {
    await makeBrand();
    signIn();
    auth.setCustomUserClaims.mockRejectedValueOnce(new Error("auth down"));
    await expect(knock()).rejects.toThrow("auth down");
    expect(await knock()).toBe("needs_refresh");
  });
});
