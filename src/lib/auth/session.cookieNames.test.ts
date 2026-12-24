import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { TenantContext } from "@/lib/tenant/types";

// The admin cookies' names in production (ADR-0052). Each step below is one request from a made up
// browser: it sends the cookies it holds, the code runs with Next's own cookie classes, and the
// browser takes in the Set-Cookie headers by the rules real ones follow for `__Host-` names. So a
// clear that a browser would ignore leaves the cookie here too. Firebase Admin and the brand switch
// check are stubbed. Made up people and brands.
const verifyIdToken = vi.fn();
const verifySessionCookie = vi.fn();
const createSessionCookie = vi.fn();
const resolveActiveTenant = vi.hoisted(() => vi.fn());
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/auth", () => ({
  getAuth: () => ({
    verifyIdToken: (...a: unknown[]) => verifyIdToken(...a),
    verifySessionCookie: (...a: unknown[]) => verifySessionCookie(...a),
    createSessionCookie: (...a: unknown[]) => createSessionCookie(...a),
  }),
}));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), resolveActiveTenant }));

import { cookies } from "next/headers";
import {
  adminContextForBrand,
  clearActiveTenantCookie,
  createSession,
  destroySession,
  getAdminContextWithHome,
  getHomeAdminContext,
  sessionSignedInAt,
  setActiveTenantCookie,
} from "./session";

const FIVE_DAYS = 5 * 24 * 60 * 60;
const PLAIN = { session: "__session", brand: "active_tenant", keptFor: "brand_kept_for" };
const HOST = { session: "__Host-session", brand: "__Host-active_tenant", keptFor: "__Host-brand_kept_for" };

/** A browser on the app's own address, holding `has`. */
function browser(has: Record<string, string>) {
  const holds = new Map(Object.entries(has));
  let sent: string[] = [];

  /** Take in one Set-Cookie header, as a browser does on https. */
  const take = (header: string) => {
    const [pair, ...rest] = header.split("; ");
    const name = pair!.slice(0, pair!.indexOf("="));
    const attrs = new Map(rest.map((a) => [a.split("=")[0]!.toLowerCase(), a.split("=").slice(1).join("=")]));
    if (name.startsWith("__Host-") && !(attrs.has("secure") && attrs.get("path") === "/" && !attrs.has("domain"))) return;
    const gone = attrs.has("max-age") ? Number(attrs.get("max-age")) <= 0 : attrs.has("expires") && Date.parse(attrs.get("expires")!) <= Date.now();
    if (gone) holds.delete(name);
    else holds.set(name, pair!.slice(name.length + 1));
  };

  return {
    holds: () => Object.fromEntries(holds),
    /** The Set-Cookie headers of the last request. */
    sent: () => sent,
    async request<T>(run: () => Promise<T>): Promise<T> {
      const req = new NextRequest("https://app.example.com/admin", { headers: { cookie: [...holds].map(([n, v]) => `${n}=${v}`).join("; ") } });
      const res = new NextResponse();
      vi.mocked(cookies).mockResolvedValue({
        get: (n: string) => res.cookies.get(n) ?? req.cookies.get(n),
        set: (...a: Parameters<typeof res.cookies.set>) => res.cookies.set(...a),
        delete: (...a: Parameters<typeof res.cookies.delete>) => res.cookies.delete(...a),
      } as never);
      try {
        return await run();
      } finally {
        sent = res.headers.getSetCookie();
        sent.forEach(take);
      }
    },
  };
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  for (const spy of [verifyIdToken, verifySessionCookie, createSessionCookie, resolveActiveTenant]) spy.mockReset();
  verifyIdToken.mockResolvedValue({ uid: "u1" });
  createSessionCookie.mockResolvedValue("fresh");
  // The session cookie's value names the account it belongs to.
  verifySessionCookie.mockImplementation(async (cookie: string) => ({ uid: cookie, tenant_id: "ten_home", region: "us", role: "admin", auth_time: 1_795_000_000 }));
  resolveActiveTenant.mockImplementation(async (home: TenantContext, id: string | undefined) => (id ? { ...home, tenantId: id } : home));
});
afterEach(() => vi.unstubAllEnvs());

describe("in production, what the browser is sent", () => {
  it("signs in under the __Host- name, for the whole host, with every flag the name needs", async () => {
    const b = browser({});
    await b.request(() => createSession("id-token"));
    expect(b.holds()).toEqual({ [HOST.session]: "fresh" });
    const set = b.sent().find((h) => h.startsWith(`${HOST.session}=`))!;
    expect(set).toMatch(/; Path=\/(;|$)/);
    expect(set).toMatch(/; Secure(;|$)/);
    expect(set).toMatch(/; HttpOnly(;|$)/);
    expect(set).toMatch(/; SameSite=lax(;|$)/i);
    expect(set).toContain(`; Max-Age=${FIVE_DAYS}`);
    expect(set).not.toMatch(/domain=/i);
  });

  it("every __Host- cookie it sets or clears is one a browser accepts", async () => {
    const all = { [HOST.session]: "u1", [HOST.brand]: "ten_second", [HOST.keptFor]: "u1" };
    const headers: string[] = [];
    for (const run of [
      () => createSession("id-token"),
      () => setActiveTenantCookie("ten_third"),
      () => clearActiveTenantCookie(),
      () => destroySession(),
      () => destroySession({ keepBrandFor: "u1" }),
    ]) {
      const b = browser(all);
      await b.request(run);
      headers.push(...b.sent().filter((h) => h.startsWith("__Host-")));
    }
    // One set and one clear of each name at least, so the check below isn't of nothing.
    for (const name of Object.values(HOST)) {
      const mine = headers.filter((h) => h.startsWith(`${name}=`));
      expect(mine.some((h) => h.startsWith(`${name}=;`)), `${name} cleared`).toBe(true);
      expect(mine.some((h) => !h.startsWith(`${name}=;`)), `${name} set`).toBe(true);
    }
    for (const h of headers) {
      expect(h).toMatch(/; Path=\/(;|$)/);
      expect(h).toMatch(/; Secure(;|$)/);
      expect(h).not.toMatch(/domain=/i);
    }
  });

  it("clearing one never sends a Max-Age, which would keep it", async () => {
    const b = browser({ [HOST.session]: "u1" });
    await b.request(() => destroySession());
    const cleared = b.sent().filter((h) => /^[^=]+=;/.test(h));
    expect(cleared).toHaveLength(6);
    for (const h of cleared) expect(h).not.toMatch(/max-age/i);
  });
});

describe("in production, signing out", () => {
  it("leaves none of the six names behind", async () => {
    const b = browser({
      [HOST.session]: "u1", [HOST.brand]: "ten_second", [HOST.keptFor]: "u1",
      [PLAIN.session]: "u1", [PLAIN.brand]: "ten_second", [PLAIN.keptFor]: "u1",
    });
    await b.request(() => destroySession());
    expect(b.holds()).toEqual({});
    expect(await b.request(() => getHomeAdminContext())).toBeNull();
  });

  it("going back to the home brand clears the brand under both names", async () => {
    const b = browser({ [HOST.session]: "u1", [HOST.brand]: "ten_second", [PLAIN.brand]: "ten_third" });
    await b.request(() => clearActiveTenantCookie());
    expect(b.holds()).toEqual({ [HOST.session]: "u1" });
    expect((await b.request(() => getAdminContextWithHome()))?.ctx.tenantId).toBe("ten_home");
  });

  it("Sign in again keeps the brand for the same account, then for nobody else", async () => {
    const b = browser({ [HOST.session]: "u1", [HOST.brand]: "ten_second" });
    await b.request(() => destroySession({ keepBrandFor: "u1" }));
    expect(b.holds()).toEqual({ [HOST.brand]: "ten_second", [HOST.keptFor]: "u1" });
    await b.request(() => createSession("id-token"));
    expect(b.holds()).toEqual({ [HOST.session]: "fresh", [HOST.brand]: "ten_second" });

    const other = browser({ [HOST.brand]: "ten_second", [HOST.keptFor]: "u1" });
    verifyIdToken.mockResolvedValue({ uid: "u2" });
    await other.request(() => createSession("id-token"));
    expect(other.holds()).toEqual({ [HOST.session]: "fresh" });
  });
});

describe("in production, someone signed in before the names changed", () => {
  const before = { [PLAIN.session]: "u1", [PLAIN.brand]: "ten_second" };

  it("stays signed in, in the brand they were in", async () => {
    const b = browser(before);
    const r = await b.request(() => getAdminContextWithHome());
    expect(r).toMatchObject({ homeTenantId: "ten_home", ctx: { tenantId: "ten_second", userId: "u1" } });
    expect(await b.request(() => sessionSignedInAt())).toMatchObject({ userId: "u1" });
    expect((await b.request(() => adminContextForBrand(null)))?.home.userId).toBe("u1");
    expect(b.holds()).toEqual(before);
  });

  it("moves to the new names as each is next written", async () => {
    const b = browser(before);
    await b.request(() => createSession("id-token"));
    expect(b.holds()).toEqual({ [HOST.session]: "fresh", [PLAIN.brand]: "ten_second" });
    await b.request(() => setActiveTenantCookie("ten_third"));
    expect(b.holds()).toEqual({ [HOST.session]: "fresh", [HOST.brand]: "ten_third" });
  });

  it("can sign out, and Sign in again moves the brand over", async () => {
    const out = browser(before);
    await out.request(() => destroySession());
    expect(out.holds()).toEqual({});

    const again = browser(before);
    await again.request(() => destroySession({ keepBrandFor: "u1" }));
    expect(again.holds()).toEqual({ [HOST.brand]: "ten_second", [HOST.keptFor]: "u1" });
  });

  it("a brand kept just before the change still belongs to one account", async () => {
    const kept = { [PLAIN.brand]: "ten_second", [PLAIN.keptFor]: "u1" };
    const same = browser(kept);
    await same.request(() => createSession("id-token"));
    expect(same.holds()).toEqual({ [HOST.session]: "fresh", [PLAIN.brand]: "ten_second" });

    const other = browser(kept);
    verifyIdToken.mockResolvedValue({ uid: "u2" });
    await other.request(() => createSession("id-token"));
    expect(other.holds()).toEqual({ [HOST.session]: "fresh" });
  });
});

describe("in production, a plain cookie next to a __Host- one", () => {
  // What a page on a subdomain could plant: cookies of its own under the plain names.
  const planted = { [HOST.session]: "u1", [HOST.brand]: "ten_second", [PLAIN.session]: "attacker", [PLAIN.brand]: "ten_attacker", [PLAIN.keptFor]: "attacker" };

  it("never decides who is signed in, or the brand", async () => {
    const b = browser(planted);
    expect(await b.request(() => getAdminContextWithHome())).toMatchObject({ ctx: { tenantId: "ten_second", userId: "u1" } });
    expect(await b.request(() => sessionSignedInAt())).toMatchObject({ userId: "u1" });
    expect((await b.request(() => adminContextForBrand(null)))?.home.userId).toBe("u1");
    expect(verifySessionCookie.mock.calls.every(([cookie]) => cookie === "u1")).toBe(true);
  });

  it("never decides whose brand Sign in again kept", async () => {
    const b = browser({ [HOST.brand]: "ten_second", [HOST.keptFor]: "u1", [PLAIN.keptFor]: "attacker" });
    await b.request(() => createSession("id-token"));
    expect(b.holds()).toEqual({ [HOST.session]: "fresh", [HOST.brand]: "ten_second" });
  });
});

describe("on a local run, which is http", () => {
  beforeEach(() => vi.stubEnv("NODE_ENV", "development"));

  it("uses the plain names only, without Secure", async () => {
    const b = browser({});
    await b.request(() => createSession("id-token"));
    await b.request(() => setActiveTenantCookie("ten_second"));
    expect(b.holds()).toEqual({ [PLAIN.session]: "fresh", [PLAIN.brand]: "ten_second" });
    expect(b.sent().join()).not.toMatch(/secure|__Host-/i);
    await b.request(() => destroySession());
    expect(b.holds()).toEqual({});
    expect(b.sent().join()).not.toMatch(/__Host-/);
  });
});
