// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessDeniedMessage } from "@/lib/auth/accessDenied";

// The window over a page left open, once its session has ended for good. Made up people and brands.
// What a stopped brand does here is in src/components/auth/stoppedBrand.test.ts.
const fb = vi.hoisted(() => ({ signInWithPopup: vi.fn(), signOut: vi.fn(async () => {}) }));
vi.mock("firebase/auth", () => fb);
const googleProvider = vi.hoisted(() => vi.fn((_: { anyone: boolean }) => ({})));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: () => ({ currentUser: null, authStateReady: async () => {} }), googleProvider }));
const { SessionKeeper } = await import("./SessionKeeper");
const { SESSION_EXPIRED_EVENT } = await import("@/lib/auth/clientSession");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
let door: () => Response;
let root: Root | null = null;
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());

/** A page left open, with its session over. */
async function expired(over: Partial<Parameters<typeof SessionKeeper>[0]> = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(SessionKeeper, { founder: false, ...over })));
  await act(async () => void window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT)));
  expect(text()).toContain("Your session has expired");
}

beforeEach(() => {
  door = () => answer(200, { ok: true });
  fb.signInWithPopup.mockImplementation(async () => ({ user: { getIdToken: async () => "id-token" } }));
  vi.stubGlobal("fetch", vi.fn(async () => door()));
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
    expect(layout.match(/<SessionKeeper [^>]*>/g)).toEqual(["<SessionKeeper founder={tenant?.signupLink !== undefined} />"]);
    expect(layout.match(/\{keeper\}/g)).toHaveLength(2);
  });
});
