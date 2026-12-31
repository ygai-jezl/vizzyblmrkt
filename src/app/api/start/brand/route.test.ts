import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecodedIdToken, UserRecord } from "firebase-admin/auth";

/**
 * Name your brand, from what the page sends to the brand it makes (Work task 81). The door is the real
 * one (src/lib/auth/session.ts), on a made-up database with made-up accounts.
 */
const auth = vi.hoisted(() => ({ verifyIdToken: vi.fn(), getUser: vi.fn(), setCustomUserClaims: vi.fn(), deleteUser: vi.fn(), updateUser: vi.fn() }));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => auth }));
const jar = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => jar) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
const store = vi.hoisted(() => ({ of: (_id?: string): unknown => null }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id?: string) => store.of(id),
}));
const legal = vi.hoisted(() => ({ legalVersion: vi.fn((slug: string): string | null => `${slug} text`) }));
vi.mock("@/lib/legal/pages", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/legal/pages")>()), ...legal }));

import { signupLinkToken, type SignupLink } from "@/lib/signupLinks/types";
import { endSignupLink, makeSignupLink } from "@/lib/tenant";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";
import { failingFirestore, missingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { POST } from "./route";

const NOW = Date.parse("2027-01-04T10:01:00Z");
const FERN = "ten_fern-lane-suppers";
let db: FakeFirestore;
let link: SignupLink;
let token: string;
let from = 0;

/** Ada, whose account Google made a minute ago, unless told otherwise. */
function signedIn(over: { uid?: string; email?: string; claims?: Record<string, unknown> } = {}) {
  const { uid = "uid_ada", email = "ada@example.com", claims } = over;
  auth.verifyIdToken.mockResolvedValue({ uid, email, email_verified: true, auth_time: (NOW - 60_000) / 1000, firebase: { sign_in_provider: "google.com", identities: { "google.com": ["1001"] } }, ...claims } as unknown as DecodedIdToken);
  auth.getUser.mockResolvedValue({ uid, email, emailVerified: true, providerData: [{ providerId: "google.com", email, uid: "1001" }], metadata: { creationTime: new Date(NOW - 60_000).toUTCString() }, customClaims: claims } as unknown as UserRecord);
}
async function press(over: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const body = { idToken: "t", signupLink: token, name: "Fern Lane Suppers", website: "", region: "eu", ...over };
  const res = await POST(new Request("https://app.example.com/api/start/brand", { method: "POST", headers: { host: "app.example.com", origin: "https://app.example.com", "x-forwarded-for": `203.0.113.${from}`, ...headers }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}
const brands = () => [...(db.cols.get("tenants")?.keys() ?? [])].filter((id) => id !== "ten_main");

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  // Its own visitor each time: the limit is counted in this process too.
  from += 1;
  db = new FakeFirestore();
  store.of = () => db;
  vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
  vi.stubEnv("PLANS_ENABLED", "true");
  vi.stubEnv("ADMIN_ALLOWED_EMAILS", "team@example.org");
  vi.stubEnv("ADMIN_ALLOWED_DOMAINS", "");
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
  seedBrand(db, "ten_main");
  link = await makeSignupLink({ name: "First five founders", places: 2, days: 30 }, "uid_operator", db, NOW);
  token = signupLinkToken(link);
  signedIn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const spy of [...Object.values(auth), ...Object.values(jar)]) spy.mockReset();
});

describe("POST /api/start/brand", () => {
  it("makes the brand they named, with what they agreed to, and signs nobody in", async () => {
    expect(await press()).toEqual({ status: 200, body: { ok: true } });
    expect(db.raw("tenants", FERN)).toMatchObject({ tenantName: "Fern Lane Suppers", rootDomain: "", region: "eu", ownerId: "uid_ada", signupLink: { id: link.id, agreed: { terms: "terms text", privacy: "privacy text" } } });
    expect(db.raw("signup_links", link.id)?.used).toBe(1);
    // The door does that next, when the browser asks for its session.
    expect(jar.set).not.toHaveBeenCalled();
    for (const [, claims] of auth.setCustomUserClaims.mock.calls) expect(claims).not.toHaveProperty("tenant_id");
  });

  it("makes one brand however often it is pressed", async () => {
    await press();
    expect(await press({ name: "Fern Lane Suppers Two" })).toEqual({ status: 200, body: { ok: true } });
    expect(brands()).toEqual([FERN]);
    expect(db.raw("signup_links", link.id)?.used).toBe(1);
  });

  it("keeps no agreement where this copy publishes no Terms", async () => {
    legal.legalVersion.mockReturnValue(null);
    await press();
    expect(db.raw("tenants", FERN)?.signupLink).toEqual({ id: link.id });
  });

  it("keeps a website by its host alone, and none when there is none", async () => {
    expect((await press({ website: "https://www.Fern.example/menu?x=1" })).status).toBe(200);
    expect(db.raw("tenants", FERN)?.rootDomain).toBe("www.fern.example");
    signedIn({ uid: "uid_bo", email: "bo@example.com" });
    expect((await press({ name: "Harbour Kiln Pottery", website: "   " })).status).toBe(200);
    expect(db.raw("tenants", "ten_harbour-kiln-pottery")?.rootDomain).toBe("");
  });

  it.each([
    ["what isn't a website", "fern lane", "invalid_website"],
    ["a page on somebody else's site", "https://www.instagram.com/fernlane", "shared_website"],
  ])("makes nothing with %s", async (_what, website, error) => {
    expect(await press({ website })).toEqual({ status: 400, body: { error } });
    expect(brands()).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["no name", { name: "  " }],
    ["a name nobody can see", { name: "\u200b \u2060" }],
    ["a name too long", { name: "f".repeat(121) }],
    ["a region that isn't one", { region: "mars" }],
    ["no sign-in", { idToken: "" }],
    ["no link", { signupLink: undefined }],
    ["something nobody asked for", { plan: "ultra" }],
  ])("makes nothing with %s", async (_what, over) => {
    expect(await press(over)).toEqual({ status: 400, body: { error: "invalid_input" } });
    expect(brands()).toEqual([]);
    expect(auth.verifyIdToken).not.toHaveBeenCalled();
  });

  it("makes no brand in a region this copy keeps no data in, or can't reach", async () => {
    store.of = (id) => (id === "signups-eu" ? missingFirestore() : db);
    expect(await press()).toEqual({ status: 400, body: { error: "invalid_region" } });
    expect((await press({ region: "asia" })).status).toBe(200);
    signedIn({ uid: "uid_bo", email: "bo@example.com" });
    store.of = (id) => (id === "signups-eu" ? failingFirestore(db, { collections: ["signups"] }) : db);
    expect(await press({ name: "Harbour Kiln Pottery" })).toEqual({ status: 503, body: { error: "brand_not_made" } });
    expect(brands()).toEqual([FERN]);
  });

  it("asks the door first: a link that has closed since makes nothing", async () => {
    await endSignupLink(link.id, "uid_operator", db, NOW);
    expect(await press()).toEqual({ status: 403, body: { error: "link_closed" } });
    expect(await press({ signupLink: "a".repeat(40) })).toEqual({ status: 403, body: { error: "link_closed" } });
    expect(brands()).toEqual([]);
  });

  it("makes nothing for somebody on the admin list, who has a brand to go to", async () => {
    signedIn({ uid: "uid_team", email: "team@example.org", claims: { tenant_id: "ten_main", region: "us", role: "admin" } });
    expect(await press()).toEqual({ status: 200, body: { ok: true } });
    expect(brands()).toEqual([]);
    expect(db.raw("signup_links", link.id)?.used).toBe(0);
  });

  it("makes no second brand for a founder whose own is stopped", async () => {
    await press();
    setStopped(db, FERN, true);
    expect(jar.delete).not.toHaveBeenCalled();
    expect(await press({ name: "Fern Lane Again" })).toEqual({ status: 403, body: { error: "brand_stopped", brand: "Fern Lane Suppers" } });
    expect(brands()).toEqual([FERN]);
    // Whoever this browser was signed in as goes with it, as when the door says the same.
    expect(jar.delete.mock.calls.map(([cookie]) => cookie.name)).toContain("__session");
  });

  it("turns down a sign-in Google doesn't vouch for, and any other site", async () => {
    auth.verifyIdToken.mockRejectedValue(Object.assign(new Error("bad"), { code: "auth/argument-error" }));
    expect(await press()).toEqual({ status: 401, body: { error: "invalid_id_token" } });
    signedIn();
    expect((await press({}, { origin: "https://elsewhere.example" })).status).toBe(403);
    expect(brands()).toEqual([]);
  });

  it("says when the brand couldn't be made, leaves nothing behind, and logs nobody", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const transactions = vi.spyOn(db, "runTransaction").mockRejectedValue(Object.assign(new Error("ada@example.com couldn't be written"), { code: 14 }));
    expect(await press()).toEqual({ status: 503, body: { error: "brand_not_made" } });
    expect(brands()).toEqual([]);
    expect(error.mock.calls.filter(([line]) => String(line).startsWith("[start]"))).toEqual([["[start] brand_not_made", { code: "14" }]]);
    transactions.mockRestore();
    expect((await press()).status).toBe(200);
  });

  describe("with the sentence they typed", () => {
    const making = "Home cooked suppers from local cooks, delivered every Friday.";
    /** The brand's own region, apart from the registry. */
    let eu: FakeFirestore;
    beforeEach(() => {
      for (const name of ["IDEA_START_ENABLED", "SITES_EDITOR_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED"]) vi.stubEnv(name, "true");
      eu = new FakeFirestore();
      store.of = (id) => (id === "signups-eu" ? eu : db);
    });
    const kept = () => (db.raw("tenants", FERN)?.signupLink as { making?: string }).making;

    it("makes their first idea too, in their own region, with a page that isn't published", async () => {
      expect(await press({ making: `  ${making} ` })).toEqual({ status: 200, body: { ok: true } });
      expect(eu.raw("campaigns", "fern-lane-suppers")).toMatchObject({ tenantId: FERN, waitlistName: "Fern Lane Suppers", fromSignup: true });
      expect(eu.raw("site_pages", "fern-lane-suppers")).toMatchObject({ tenantId: FERN, liveVersion: null, draft: { blocks: expect.arrayContaining([expect.objectContaining({ kind: "hero", lede: making })]) } });
      expect(db.dump("campaigns")).toEqual([]);
      expect(kept()).toBeUndefined();
    });

    it("makes one idea however often it is pressed, also from two tabs at once", async () => {
      expect((await Promise.all([press({ making }), press({ making })])).map((a) => a.status)).toEqual([200, 200]);
      await press({ making: "Something else" });
      expect(eu.dump("campaigns")).toHaveLength(1);
      expect(eu.dump("site_pages")).toHaveLength(1);
    });

    it("makes the brand alone when they typed nothing, and says no to more than a page's line holds", async () => {
      expect(await press({ making: "x".repeat(241) })).toEqual({ status: 400, body: { error: "invalid_input" } });
      expect(brands()).toEqual([]);
      for (const nothing of [undefined, "", "  "]) expect((await press({ making: nothing })).status).toBe(200);
      expect(brands()).toEqual([FERN]);
      expect(eu.dump("campaigns")).toEqual([]);
    });

    it("gives them their brand when the idea can't be made, and keeps the sentence for Home to try again", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      eu.createFails = () => true;
      expect(await press({ making })).toEqual({ status: 200, body: { ok: true } });
      expect(brands()).toEqual([FERN]);
      expect(kept()).toBe(making);
      expect(JSON.stringify(error.mock.calls)).not.toContain("suppers from");
    });

    it("gives them their brand when its record can't be read straight after, and leaves the idea to Home", async () => {
      db.getFails = (collection, id) => collection === "tenants" && id === FERN && brands().includes(FERN);
      expect(await press({ making })).toEqual({ status: 200, body: { ok: true } });
      expect(brands()).toEqual([FERN]);
      expect(kept()).toBe(making);
      expect(eu.dump("campaigns")).toEqual([]);
    });

    it("answers while their region doesn't, before the page gives up waiting", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const waiting = new Promise<void>((yes) => {
        eu.createWaits = () => (yes(), new Promise(() => {}));
      });
      vi.useRealTimers();
      vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
      const answer = press({ making });
      await waiting;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await answer).toEqual({ status: 200, body: { ok: true } });
      expect(brands()).toEqual([FERN]);
      expect(kept()).toBe(making);
    });

    it("takes no notice of it with the switch off", async () => {
      vi.stubEnv("IDEA_START_ENABLED", "");
      expect(await press({ making })).toEqual({ status: 200, body: { ok: true } });
      expect(kept()).toBeUndefined();
      expect(eu.dump("campaigns")).toEqual([]);
    });
  });

  it("has room for a link's worth of founders behind one address, and stops a visitor who keeps pressing", async () => {
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    const answers: number[] = [];
    for (let i = 0; i < 62; i++) answers.push((await press()).status);
    expect(answers.slice(0, 60).every((s) => s === 403)).toBe(true);
    expect(answers.slice(60)).toEqual([429, 429]);
  });
});
