// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// A page left open while its session ends, with the real door, brand switch and /login behind it. Firebase
// and the browser's cookies are made up, and so are the people and brands. The window's own answers, one
// at a time, are in ./SessionKeeper.test.ts.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<object>()), getDb: () => store.db }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

/** The browser's cookies, which go when their time is up. */
const jar = vi.hoisted(() => new Map<string, { value: string; until: number }>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const c = jar.get(name);
      return c && c.until > Date.now() ? { name, value: c.value } : undefined;
    },
    set: (name: string, value: string, o: { maxAge: number }) => void jar.set(name, { value, until: Date.now() + o.maxAge * 1000 }),
    delete: ({ name }: { name: string }) => void jar.delete(name),
  }),
}));

/** Google accounts that have signed in here before, and Firebase's answers about them. A token is its own claims. */
type Account = { email: string; validAfter: number };
const accounts = vi.hoisted(() => new Map<string, { email: string; validAfter: number }>());
const firebase = vi.hoisted(() => {
  type Token = { uid: string; at: number; until?: number };
  const read = (token: string) => JSON.parse(token) as Token;
  const fail = (code: string) => Object.assign(new Error(code), { code });
  const claims = (uid: string) => ({ tenant_id: "ten_main", region: "us", role: "admin", google_id: `g_${uid}` });
  const checked = (token: string, revoked: string) => {
    const { uid, at } = read(token);
    const { email, validAfter } = accounts.get(uid)!;
    if (at < validAfter) throw fail(revoked);
    return { uid, email, email_verified: true, auth_time: at / 1000, firebase: { sign_in_provider: "google.com", identities: { "google.com": [`g_${uid}`] } }, ...claims(uid) };
  };
  return {
    verifyIdToken: async (token: string) => checked(token, "auth/id-token-revoked"),
    verifySessionCookie: async (token: string) => {
      if (read(token).until! < Date.now()) throw fail("auth/session-cookie-expired");
      return checked(token, "auth/session-cookie-revoked");
    },
    createSessionCookie: async (token: string, o: { expiresIn: number }) => JSON.stringify({ ...read(token), until: Date.now() + o.expiresIn }),
    getUser: async (uid: string) => {
      const { email, validAfter } = accounts.get(uid)!;
      const before = new Date(validAfter).toUTCString();
      return { uid, email, emailVerified: true, customClaims: claims(uid), providerData: [{ providerId: "google.com", email, uid: `g_${uid}` }], metadata: { creationTime: before }, tokensValidAfterTime: before };
    },
    setCustomUserClaims: async () => {},
  };
});
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => firebase }));

/** Who this browser is signed in to Google as, and the account its owner picks next. */
const browser = vi.hoisted(() => ({ user: null as { uid: string; getIdToken: () => Promise<string> } | null, picks: "uid_sam" }));
const signedInAs = (uid: string) => ({ uid, getIdToken: async () => JSON.stringify({ uid, at: Date.now() }) });
vi.mock("firebase/auth", () => ({
  signInWithPopup: async () => ({ user: (browser.user = signedInAs(browser.picks)) }),
  signOut: async () => void (browser.user = null),
}));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: () => ({ get currentUser() { return browser.user; }, authStateReady: async () => {} }), googleProvider: () => ({}) }));

const { SessionKeeper } = await import("./SessionKeeper");
const { SESSION_EXPIRED_EVENT, takeStoppedBrand } = await import("@/lib/auth/clientSession");
const { AUTH_MESSAGES } = await import("@/lib/auth/messages");
const { closedBrandHere, getAdminContext } = await import("@/lib/auth/session");
const door = await import("@/app/api/auth/session/route");
const { POST: switchTo } = await import("@/app/api/admin/tenants/switch/route");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const START = Date.parse("2027-03-01T09:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const TIDEWELL = "ten_tidewell";
const MAINSTAY = { id: "ten_main", name: "Mainstay Tools" };
let db: FakeFirestore;
let root: Root | null = null;
const assign = vi.fn();

/** The app's routes. Any other address is an admin API, which says the brand it answers from. */
async function net(to: string, init: RequestInit = {}): Promise<Response> {
  const req = new Request(`http://localhost${to}`, { ...init, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" } });
  if (to === "/api/auth/session") return init.method === "DELETE" ? door.DELETE(req) : door.POST(req);
  if (to === "/api/admin/tenants/switch") return switchTo(req);
  const brand = await openHere();
  return new Response(JSON.stringify({ brand }), { status: brand ? 200 : 401 });
}
/** The brand this browser is answered from, or null for none. */
const openHere = async () => (await getAdminContext())?.tenantId ?? null;
/** What /login says is closed: what the server finds, else the name this tab came with. */
const saidOnLogin = async () => {
  const kept = takeStoppedBrand();
  return (await closedBrandHere()) ?? (kept === null ? null : { brand: kept, own: null });
};

const text = () => document.body.textContent ?? "";
const button = () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Sign in with Google");
const covered = () => text().includes("Your session has expired");
const signBackIn = () => act(async () => button()!.click());
const post = (path: string, body: unknown) => net(path, { method: "POST", body: JSON.stringify(body) });
/** Sam signs in, and works in Tidewell, which isn't Sam's own brand. */
async function atWorkInTidewell() {
  browser.user = signedInAs("uid_sam");
  await post("/api/auth/session", { idToken: await browser.user.getIdToken() });
  expect((await post("/api/admin/tenants/switch", { tenantId: TIDEWELL })).status).toBe(200);
  await open(TIDEWELL);
}
async function open(brandId: string) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(SessionKeeper, { brandId, founder: false })));
}
/** The session ends for good, and the page is covered. */
async function expired() {
  browser.user = null;
  await act(async () => void window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT)));
  expect(covered()).toBe(true);
}
const signOutInAnotherTab = () => net("/api/auth/session", { method: "DELETE" });
const leaveTeam = () => db.cols.get("tenant_users")!.delete(`${TIDEWELL}_uid_sam`);
const deleteTidewell = () => leaveTeam() && db.cols.get("tenants")!.delete(TIDEWELL);

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", MAINSTAY.id);
  vi.stubEnv("ADMIN_ALLOWED_EMAILS", "sam@mainstay.test,kim@mainstay.test");
  store.db = db = new FakeFirestore();
  jar.clear();
  accounts.clear();
  for (const name of ["sam", "kim"]) accounts.set(`uid_${name}`, { email: `${name}@mainstay.test`, validAfter: START - 30 * DAY } satisfies Account);
  seedBrand(db, MAINSTAY.id, { tenantName: MAINSTAY.name });
  seedBrand(db, TIDEWELL, { tenantName: "Tidewell Bikes" });
  db.seed("tenant_users", `${TIDEWELL}_uid_sam`, { userId: "uid_sam", tenantId: TIDEWELL, role: "admin", joinedAt: "2026-06-01T09:00:00.000Z" });
  browser.picks = "uid_sam";
  vi.stubGlobal("fetch", net);
  window.__vzbSessionFetchInstalled = false;
  vi.stubGlobal("location", { ...window.location, assign });
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("signing back in over a page", () => {
  it("opens the brand the page is in, their own or another", async () => {
    await atWorkInTidewell();
    await signOutInAnotherTab();
    await expired();
    await signBackIn();
    expect([covered(), await openHere()]).toEqual([false, TIDEWELL]);
    await act(async () => root!.unmount());
    // The same with a page of their own brand, which the switch above is still on.
    await open(MAINSTAY.id);
    await expired();
    await signBackIn();
    expect([covered(), await openHere()]).toEqual([false, MAINSTAY.id]);
  });

  it("lets nobody in who can't open that brand", async () => {
    await atWorkInTidewell();
    await expired();
    browser.picks = "uid_kim";
    await signBackIn();
    expect(text()).toContain(AUTH_MESSAGES.otherBrand);
    expect([covered(), await openHere(), browser.user]).toEqual([true, null, null]);
    browser.picks = "uid_sam";
    await signBackIn();
    expect([covered(), await openHere()]).toEqual([false, TIDEWELL]);
  });

  it("goes by the page's own brand, whatever became of the one another tab switched to", async () => {
    await atWorkInTidewell();
    await act(async () => root!.unmount());
    await open(MAINSTAY.id);
    setStopped(db, TIDEWELL, true);
    await expired();
    await signBackIn();
    expect(assign).not.toHaveBeenCalled();
    expect([covered(), await openHere()]).toEqual([false, MAINSTAY.id]);
  });
});

describe("when the page's brand was stopped or deleted meanwhile", () => {
  it.each([
    ["stopped", () => setStopped(db, TIDEWELL, true), "Tidewell Bikes"],
    ["deleted", deleteTidewell, null],
  ])("says it was %s, on /login, with their own to go to while this browser still has the switch", async (_, close, brand) => {
    await atWorkInTidewell();
    close();
    await expired();
    await signBackIn();
    expect(assign.mock.calls).toEqual([["/login"]]);
    expect(await saidOnLogin()).toEqual({ brand, own: MAINSTAY });
  });

  it.each([
    ["they signed out in another tab", () => signOutInAnotherTab()],
    ["both ran out while they were away", () => vi.setSystemTime(START + 7 * DAY)],
  ])("names a stopped one there when the switch has gone too: %s", async (_, gone) => {
    await atWorkInTidewell();
    await gone();
    setStopped(db, TIDEWELL, true);
    await expired();
    await signBackIn();
    expect(assign.mock.calls).toEqual([["/login"]]);
    expect(await saidOnLogin()).toEqual({ brand: "Tidewell Bikes", own: null });
    // Not signed in to their own either: the page is still there, and would save into that.
    expect([await openHere(), browser.user]).toEqual([null, null]);
  });

  it.each([
    ["the brand was deleted", deleteTidewell],
    ["they were taken off its team", leaveTeam],
  ])("never tells the account they used that it is the wrong one, once the switch has gone: %s", async (_, change) => {
    await atWorkInTidewell();
    await signOutInAnotherTab();
    change();
    await expired();
    await signBackIn();
    expect(text()).toContain("If that is the one you used, the brand was deleted or you're no longer on its team.");
    expect([covered(), await openHere(), browser.user]).toEqual([true, null, null]);
  });

  it("gives whoever stays for their unsaved words the page back, and a window they can press next time", async () => {
    for (const gone of [async () => {}, signOutInAnotherTab]) {
      await atWorkInTidewell();
      await gone();
      setStopped(db, TIDEWELL, true);
      await expired();
      await signBackIn();
      // location.assign goes nowhere here, as when they answer Stay.
      expect(assign.mock.lastCall).toEqual(["/login"]);
      expect(covered()).toBe(false);
      await expired();
      expect(button()?.disabled).toBe(false);
      await act(async () => root!.unmount());
      setStopped(db, TIDEWELL, false);
      jar.clear();
    }
  });
});
