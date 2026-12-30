// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessDeniedMessage } from "@/lib/auth/accessDenied";
import { AUTH_MESSAGES } from "@/lib/auth/messages";
import { dashesIn } from "@/lib/content/writingRules";

// The window over a page left open, once its session has ended for good. Made up people and brands.
// What a stopped brand does here is in src/components/auth/stoppedBrand.test.ts, and the window with the
// real routes behind it in ./signBackIn.test.ts.
const fb = vi.hoisted(() => ({ signInWithPopup: vi.fn(), signOut: vi.fn(async () => {}) }));
vi.mock("firebase/auth", () => fb);
const googleProvider = vi.hoisted(() => vi.fn((_: { anyone: boolean }) => ({})));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: () => ({ currentUser: null, authStateReady: async () => {} }), googleProvider }));
const { SessionKeeper } = await import("./SessionKeeper");
const { SESSION_EXPIRED_EVENT, takeStoppedBrand } = await import("@/lib/auth/clientSession");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const DOOR = "/api/auth/session";
const OPEN = "/api/admin/tenants/switch";
/** What the door answers, and the brand switch that opens the page's brand again. */
let door: () => Response;
let opens: () => Response | Promise<Response>;
const assign = vi.fn();
/** The network under the page's own fetch, which the window wraps, and every call it was sent. */
const net = vi.fn(async (to: string, init: RequestInit) => (to === OPEN ? opens() : init.method === "DELETE" ? answer(200) : door()));
const asked = () => net.mock.calls.map(([to, init]) => [init.method, to]);
let root: Root | null = null;
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());

/** A page left open, with its session over. */
async function expired(over: Partial<Parameters<typeof SessionKeeper>[0]> = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(SessionKeeper, { brandId: "ten_kiln", founder: false, ...over })));
  await act(async () => void window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT)));
  expect(text()).toContain("Your session has expired");
  expect(dashesIn(text())).toEqual([]);
}

beforeEach(() => {
  door = () => answer(200, { ok: true });
  opens = () => answer(200, { ok: true });
  fb.signInWithPopup.mockImplementation(async () => ({ user: { getIdToken: async () => "id-token" } }));
  vi.stubGlobal("fetch", net);
  window.__vzbSessionFetchInstalled = false;
  vi.stubGlobal("location", { ...window.location, assign });
  window.localStorage.setItem("vzb.sessionMintedAt", String(Date.now()));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("signing back in over a page left open", () => {
  it("opens the page's own brand again, then leaves the page to them", async () => {
    await expired();
    await click("Sign in with Google");
    expect(asked()).toEqual([["POST", DOOR], ["POST", OPEN]]);
    expect(JSON.parse(String(net.mock.lastCall![1].body))).toEqual({ tenantId: "ten_kiln" });
    expect(text()).not.toContain("Your session has expired");
    expect(fb.signOut).not.toHaveBeenCalled();
  });

  it("keeps the page covered for an account that opens another brand, signs it out, and lets the right one in", async () => {
    opens = () => answer(403, { error: "forbidden" });
    await expired();
    await click("Sign in with Google");
    // Nobody is left signed in, or what the page saves by itself would go to that other brand.
    expect(asked()).toEqual([["POST", DOOR], ["POST", OPEN], ["DELETE", DOOR]]);
    expect(fb.signOut).toHaveBeenCalledTimes(1);
    expect(text()).toContain(AUTH_MESSAGES.otherBrand);
    expect(assign).not.toHaveBeenCalled();
    opens = () => answer(200, { ok: true });
    await click("Sign in with Google");
    expect(text()).not.toContain("Your session has expired");
  });

  it("does the same when nobody could say, with a plain try again", async () => {
    for (const none of [() => answer(500), () => Promise.reject(new TypeError("offline"))]) {
      opens = none;
      await expired();
      await click("Sign in with Google");
      expect(asked().at(-1)).toEqual(["DELETE", DOOR]);
      expect(text()).toContain("Sign-in failed. Please try again.");
      expect(button("Sign in with Google")?.disabled).toBe(false);
      await act(async () => root!.unmount());
      document.body.innerHTML = "";
    }
  });

  it("leaves for the page that says a brand is closed when the page's own is, and lets go of this one first", async () => {
    // Stopped or deleted, with the switch to it still in this browser: they stay signed in, and /login
    // takes them to their own. Without the switch nothing holds them back from that one, so they are out.
    for (const [say, open, kept, out] of [[{ ok: true, brandClosed: true }, 409, null, 0], [{ ok: true, brandClosed: true }, 403, null, 0], [{ ok: true }, 409, "Kiln & Co", 1]] as const) {
      fb.signOut.mockClear();
      door = () => answer(200, say);
      opens = () => answer(open, open === 409 ? { error: "tenant_unavailable", brand: "Kiln & Co" } : { error: "forbidden" });
      await expired();
      await click("Sign in with Google");
      expect(assign.mock.lastCall).toEqual(["/login"]);
      expect(takeStoppedBrand()).toBe(kept);
      expect(fb.signOut).toHaveBeenCalledTimes(out);
      expect(text()).not.toContain("Your session has expired");
      await act(async () => root!.unmount());
      document.body.innerHTML = "";
    }
    expect(assign).toHaveBeenCalledTimes(3);
  });

  it("does the same when it is their own brand that was stopped, which the door says", async () => {
    door = () => answer(403, { error: "brand_stopped", brand: "Kiln & Co" });
    await expired();
    await click("Sign in with Google");
    expect(asked()).toEqual([["POST", DOOR]]);
    expect(assign.mock.calls).toEqual([["/login"]]);
    expect(takeStoppedBrand()).toBe("Kiln & Co");
    expect(text()).not.toContain("Your session has expired");
  });

  it("offers a founder any Google account of theirs, and the team the ones of its domain", async () => {
    door = () => answer(403, { error: "access_denied" });
    for (const founder of [true, false]) {
      await expired({ founder });
      await click("Sign in with Google");
      expect(googleProvider.mock.lastCall).toEqual([{ anyone: founder }]);
      expect(text()).toContain(accessDeniedMessage(founder ? "some" : "none"));
      await act(async () => root!.unmount());
      document.body.innerHTML = "";
    }
  });

  it("knows whose page it is from its brand, links on or off, in both shells", () => {
    const layout = readFileSync(join(process.cwd(), "src/app/admin/layout.tsx"), "utf8");
    expect(layout.match(/<SessionKeeper [^>]*>/g)).toEqual(["<SessionKeeper brandId={ctx.tenantId} founder={tenant?.signupLink !== undefined} />"]);
    expect(layout.match(/\{keeper\}/g)).toHaveLength(2);
  });
});
