import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Someone's own brand is stopped while they have a page open, or before they sign in: what the
// browser does with the door's answer. The browser is made up; the door's answers are the route's.
const auth = vi.hoisted(() => ({ currentUser: null as unknown, authStateReady: vi.fn(async () => {}) }));
const signOut = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("firebase/auth", () => ({ signOut }));
vi.mock("./firebaseClient", () => ({ getClientAuth: () => auth }));

const DOOR = "/api/auth/session";
const NAME = "Tidewell Bike Repairs";
const user = { getIdToken: async () => "id-token" } as unknown as User;
const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const STOPPED = () => answer(403, { error: "brand_stopped", brand: NAME });

function storage() {
  const kept = new Map<string, string>();
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
}

/** The door's next answer. Every other address is an admin API whose session Stop ended. */
let door: () => Response;
let calls: string[];
let win: { assign: ReturnType<typeof vi.fn>; events: string[]; fetch: typeof fetch; sessionStorage: ReturnType<typeof storage> };

function openPage() {
  const page = {
    location: { origin: "https://app.example.com", assign: vi.fn() },
    localStorage: storage(),
    sessionStorage: storage(),
    events: [] as string[],
    dispatchEvent: (e: Event) => page.events.push(e.type) > 0,
    fetch: (async (url: string) => {
      calls.push(url);
      return url === DOOR ? door() : answer(401, { error: "unauthorized" });
    }) as unknown as typeof fetch,
  };
  vi.stubGlobal("window", page);
  vi.stubGlobal("fetch", (...a: Parameters<typeof fetch>) => page.fetch(...a));
  win = { assign: page.location.assign, events: page.events, get fetch() { return page.fetch; }, sessionStorage: page.sessionStorage };
}

const load = () => import("./clientSession");
const doorCalls = () => calls.filter((u) => u === DOOR).length;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ now: Date.parse("2026-12-28T10:00:00Z") });
  calls = [];
  door = STOPPED;
  auth.currentUser = user;
  openPage();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the door's answer", () => {
  it("keeps the stopped brand's name for the next /login, once", async () => {
    const { mintSession, takeStoppedBrand } = await load();
    await expect(mintSession(user)).resolves.toBe("brand_stopped");
    expect(takeStoppedBrand()).toBe(NAME);
    expect(takeStoppedBrand()).toBeNull();
  });

  it("hands the name to the next page in this tab", async () => {
    await (await load()).mintSession(user);
    vi.resetModules();
    const next = await load();
    expect(next.takeStoppedBrand()).toBe(NAME);
    expect(next.takeStoppedBrand()).toBeNull();
  });

  it("still knows the name on this page when the browser keeps no storage", async () => {
    const blocked = () => {
      throw new Error("SecurityError");
    };
    Object.assign(win.sessionStorage, { getItem: blocked, setItem: blocked, removeItem: blocked });
    const { mintSession, takeStoppedBrand } = await load();
    await expect(mintSession(user)).resolves.toBe("brand_stopped");
    expect(takeStoppedBrand()).toBe(NAME);
    expect(takeStoppedBrand()).toBeNull();
  });

  it("is still the stopped page when the answer carries no name", async () => {
    door = () => answer(403, { error: "brand_stopped" });
    const { mintSession, takeStoppedBrand } = await load();
    await expect(mintSession(user)).resolves.toBe("brand_stopped");
    expect(takeStoppedBrand()).toBe("");
  });

  it("tells a brand it couldn't check apart from a refusal, and keeps no name", async () => {
    const { mintSession, takeStoppedBrand } = await load();
    door = () => answer(503, { error: "brand_unreadable" });
    await expect(mintSession(user)).resolves.toBe("brand_unreadable");
    door = () => answer(503);
    await expect(mintSession(user)).resolves.toBe("error");
    door = () => answer(403, { error: "access_denied", brand: NAME });
    await expect(mintSession(user)).resolves.toBe("forbidden");
    expect(takeStoppedBrand()).toBeNull();
  });
});

describe("a page left open", () => {
  it("goes to the stopped page on its next call: one ask, one move, no sign back in prompt", async () => {
    const { installSessionFetchInterceptor, takeStoppedBrand } = await load();
    installSessionFetchInterceptor();
    const res = await Promise.all([win.fetch("/api/admin/signups"), win.fetch("/api/admin/usage")]);
    expect(res.map((r) => r.status)).toEqual([401, 401]);
    expect(win.assign.mock.calls).toEqual([["/login"]]);
    expect(doorCalls()).toBe(1);
    expect(win.events).toEqual([]);
    // What the page still calls on its way out asks nothing more.
    await win.fetch("/api/admin/signups");
    expect(doorCalls()).toBe(1);
    expect(win.assign).toHaveBeenCalledTimes(1);
    expect(win.events).toEqual([]);
    expect(takeStoppedBrand()).toBe(NAME);
  });

  it("in a brand they had switched to goes there too, though they are still signed in: one ask, and nothing is tried again", async () => {
    door = () => answer(200, { ok: true, brandClosed: true });
    const { installSessionFetchInterceptor, mintSession, refreshSession, takeStoppedBrand } = await load();
    installSessionFetchInterceptor();
    const res = await Promise.all([win.fetch("/api/admin/signups"), win.fetch("/api/admin/usage")]);
    expect(res.map((r) => r.status)).toEqual([401, 401]);
    expect(calls).toEqual(["/api/admin/signups", "/api/admin/usage", DOOR]);
    expect(win.assign.mock.calls).toEqual([["/login"]]);
    expect(win.events).toEqual([]);
    // The server names it there: nothing is kept here.
    expect(takeStoppedBrand()).toBeNull();
    vi.advanceTimersByTime(5_000);
    await expect(refreshSession()).resolves.toBe(false);
    expect(win.assign).toHaveBeenCalledTimes(2);
    // Someone signing in is in: the page after that says it.
    await expect(mintSession(user)).resolves.toBe("ok");
  });

  it("goes there from its own regular check too", async () => {
    const { refreshSession } = await load();
    await expect(refreshSession()).resolves.toBe(false);
    expect(win.assign.mock.calls).toEqual([["/login"]]);
  });

  it("is told again when they stayed for their unsaved words", async () => {
    const { installSessionFetchInterceptor } = await load();
    installSessionFetchInterceptor();
    await win.fetch("/api/admin/signups");
    vi.advanceTimersByTime(5_000);
    await win.fetch("/api/admin/signups");
    expect(doorCalls()).toBe(2);
    expect(win.assign).toHaveBeenCalledTimes(2);
    expect(win.events).toEqual([]);
  });

  it("asks people to sign back in for every other refusal, as before", async () => {
    const { installSessionFetchInterceptor, SESSION_EXPIRED_EVENT } = await load();
    installSessionFetchInterceptor();
    for (const refusal of [answer(401, { error: "invalid_id_token" }), answer(503, { error: "brand_unreadable" }), answer(403, { error: "access_denied" })]) {
      door = () => refusal;
      win.events.length = 0;
      expect((await win.fetch("/api/admin/signups")).status).toBe(401);
      expect(win.events).toEqual([SESSION_EXPIRED_EVENT]);
    }
    expect(win.assign).not.toHaveBeenCalled();
  });
});
