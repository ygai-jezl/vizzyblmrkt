// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_LABELS, AUTH_MESSAGES, brandStoppedTitle, goToBrandLabel, type ClosedBrand } from "@/lib/auth/messages";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

// The stopped page, on every screen someone can sign in from. Made up people and brands; the
// door's answers are the route's (src/app/api/auth/session/route.ts).
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const fb = vi.hoisted(() => ({ signInWithPopup: vi.fn(), signInWithEmailAndPassword: vi.fn(), signOut: vi.fn(async () => {}), onAuthStateChanged: vi.fn() }));
const goToStoppedPage = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("firebase/auth", () => ({ ...fb, createUserWithEmailAndPassword: vi.fn(), sendPasswordResetEmail: vi.fn(), updateProfile: vi.fn(), validatePassword: vi.fn(), initializeRecaptchaConfig: vi.fn(async () => {}) }));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: () => ({ currentUser: null }), googleProvider: () => ({}) }));
vi.mock("@/lib/auth/clientSession", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth/clientSession")>()), goToStoppedPage }));

const { LoginClient } = await import("./LoginClient");
const { ConfirmEmail } = await import("./ConfirmEmail");
const { SessionKeeper } = await import("@/components/admin/SessionKeeper");
const { SESSION_EXPIRED_EVENT } = await import("@/lib/auth/clientSession");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NAME = "Tidewell Bike Repairs";
const person = { uid: "u1", email: "sam@example.com", emailVerified: true, providerData: [{ providerId: "password" }], getIdToken: async () => "id-token" };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const STOPPED = () => answer(403, { error: "brand_stopped", brand: NAME });
const UNREADABLE = () => answer(503, { error: "brand_unreadable" });

let door: () => Response;
let root: Root | null = null;
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const heading = () => document.querySelector("h1")?.textContent;

async function open(page: ReactElement) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(page));
}
async function close() {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
}
const click = (label: string) => act(async () => button(label)!.click());
async function type(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  door = STOPPED;
  fb.signInWithPopup.mockResolvedValue({ user: person });
  fb.signInWithEmailAndPassword.mockResolvedValue({ user: person });
  vi.stubGlobal("fetch", vi.fn(async () => door()));
  window.sessionStorage.clear();
});
afterEach(async () => {
  await close();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function expectStoppedPage() {
  expect(heading()).toBe(`${NAME} is stopped`);
  expect(text()).toContain(AUTH_MESSAGES.brandStopped);
  expect(nav.push).not.toHaveBeenCalled();
  // Nothing here signs in or asks the door again: one button, and it signs out.
  expect([...document.querySelectorAll("button, a, input")].map((el) => el.textContent)).toEqual([AUTH_LABELS.signOut]);
}

for (const [page, passwordSignin] of [["the Google only page", false], ["the page with passwords", true]] as const) {
  describe(`signing in on ${page}`, () => {
    const login = () => open(createElement(LoginClient, { passwordSignin, selfServeSignup: false, founders: "none" }));

    it("shows the stopped page with the brand's name, and Sign out goes back to signing in", async () => {
      await login();
      await click(AUTH_LABELS.google);
      expectStoppedPage();
      // The screen before it is gone, so the button says what happened to a screen reader.
      const out = button(AUTH_LABELS.signOut)!;
      expect(document.activeElement).toBe(out);
      const said = document.getElementById(out.getAttribute("aria-describedby")!)!.textContent;
      expect(said).toContain(`${NAME} is stopped`);
      expect(said).toContain(AUTH_MESSAGES.brandStopped);
      expect(fb.signOut).not.toHaveBeenCalled();
      await click(AUTH_LABELS.signOut);
      expect(fb.signOut).toHaveBeenCalledTimes(1);
      expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
      expect(text()).not.toContain(NAME);
    });

    it("signs out even when the browser's own sign-in can't be dropped", async () => {
      fb.signOut.mockRejectedValueOnce(new Error("offline"));
      await login();
      await click(AUTH_LABELS.google);
      await click(AUTH_LABELS.signOut);
      expect(button(AUTH_LABELS.google)).toBeTruthy();
    });

    it("shows it to a page left open that came here with the name, and never a second time", async () => {
      window.sessionStorage.setItem("vzb.stoppedBrand", NAME);
      await login();
      expectStoppedPage();
      expect(fetch).not.toHaveBeenCalled();
      await close();
      await login();
      expect(button(AUTH_LABELS.google)).toBeTruthy();
      expect(text()).not.toContain(NAME);
    });

    it("shows it when the server finds the session ended with the brand, and Sign out ends that session too", async () => {
      await open(createElement(LoginClient, { passwordSignin, selfServeSignup: false, founders: "none", closed: { brand: NAME, own: null } }));
      expectStoppedPage();
      expect(fetch).not.toHaveBeenCalled();
      await click(AUTH_LABELS.signOut);
      // Or a reload would find it again.
      expect(vi.mocked(fetch).mock.calls).toEqual([["/api/auth/session", { method: "DELETE" }]]);
      expect(fb.signOut).toHaveBeenCalledTimes(1);
      expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
      expect(text()).not.toContain(NAME);
    });

    it("goes back to signing in though neither half could be signed out", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
      fb.signOut.mockRejectedValueOnce(new Error("offline"));
      await open(createElement(LoginClient, { passwordSignin, selfServeSignup: false, founders: "none", closed: { brand: NAME, own: null } }));
      await click(AUTH_LABELS.signOut);
      expect(button(AUTH_LABELS.google)).toBeTruthy();
    });

    it("says to try again when the brand can't be checked, and lets them", async () => {
      door = UNREADABLE;
      await login();
      await click(AUTH_LABELS.google);
      expect(text()).toContain(AUTH_MESSAGES.brandUnreadable);
      expect(nav.push).not.toHaveBeenCalled();
      expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
      door = () => answer(200, { ok: true });
      await click(AUTH_LABELS.google);
      expect(nav.push).toHaveBeenCalledTimes(1);
    });
  });
}

describe("a brand they had switched to", () => {
  // Sam is signed in still. Mainstay Tools is Sam's own brand.
  const OWN = { id: "ten_main", name: "Mainstay Tools" };
  const assign = vi.fn();
  const show = (closed: ClosedBrand) => open(createElement(LoginClient, { passwordSignin: true, selfServeSignup: false, founders: "none", closed }));
  beforeEach(() => {
    assign.mockReset();
    vi.stubGlobal("location", { ...window.location, assign });
    door = () => answer(200, { ok: true });
  });

  it("names it, and its one button drops the switch and goes to their own", async () => {
    await show({ brand: NAME, own: OWN });
    expect(heading()).toBe(`${NAME} is stopped`);
    expect(text()).toContain(AUTH_MESSAGES.brandStopped);
    expect([...document.querySelectorAll("button, a, input")].map((el) => el.textContent)).toEqual(["Go to Mainstay Tools"]);
    expect(document.activeElement).toBe(button("Go to Mainstay Tools"));
    await click("Go to Mainstay Tools");
    expect(vi.mocked(fetch).mock.calls).toEqual([
      ["/api/admin/tenants/switch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenantId: "ten_main" }) }],
    ]);
    expect(assign.mock.calls).toEqual([["/admin"]]);
    expect(fb.signOut).not.toHaveBeenCalled();
  });

  it("says a deleted one is gone, also when their own can't be named", async () => {
    await show({ brand: null, own: { id: "ten_main", name: null } });
    expect(heading()).toBe(AUTH_MESSAGES.brandGoneTitle);
    expect(text()).toContain(AUTH_MESSAGES.brandGone);
    await click("Go to your own brand");
    expect(assign).toHaveBeenCalledWith("/admin");
  });

  it("stays, and says so, when it couldn't go; and is the sign-in page once their session ran out", async () => {
    await show({ brand: NAME, own: OWN });
    door = () => answer(500, {});
    await click("Go to Mainstay Tools");
    expect(text()).toContain(AUTH_MESSAGES.somethingWentWrong);
    expect(document.querySelector("[aria-live]")?.textContent).toBe(AUTH_MESSAGES.somethingWentWrong);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    await click("Go to Mainstay Tools");
    expect(heading()).toBe(`${NAME} is stopped`);
    vi.stubGlobal("fetch", vi.fn(async () => answer(401, { error: "unauthorized" })));
    await click("Go to Mainstay Tools");
    expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("every other way in", () => {
  it("a password sign-in gets the stopped page too", async () => {
    await open(createElement(LoginClient, { passwordSignin: true, selfServeSignup: false, founders: "none" }));
    await type('input[type="email"]', person.email);
    await type('input[type="password"]', "correct horse battery");
    await click(AUTH_LABELS.signIn);
    expect(fb.signInWithEmailAndPassword).toHaveBeenCalledTimes(1);
    expectStoppedPage();
  });

  it("an emailed link that confirms an address goes to /login, which says it", async () => {
    window.history.replaceState(null, "", "/login/confirm#t=Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5");
    fb.onAuthStateChanged.mockImplementation((_: unknown, next: (u: unknown) => void) => {
      next(person);
      return () => {};
    });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url === "/api/auth/session" ? door() : answer(200, { ok: true }))));
    await open(createElement(ConfirmEmail, { enabled: true, founders: "none" }));
    expect(nav.push.mock.calls).toEqual([["/login"]]);
    await close();
    nav.push.mockClear();
    await open(createElement(LoginClient, { passwordSignin: true, selfServeSignup: false, founders: "none" }));
    expectStoppedPage();
  });

  it("signing back in over a page left open goes there too, and a brand that can't be checked says so", async () => {
    const back = async () => {
      window.localStorage.setItem("vzb.sessionMintedAt", String(Date.now()));
      await open(createElement(SessionKeeper, { brandId: "ten_tidewell", founder: false }));
      await act(async () => void window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT)));
      await click(AUTH_LABELS.google);
    };
    await back();
    expect(goToStoppedPage).toHaveBeenCalledTimes(1);
    await close();
    door = UNREADABLE;
    await back();
    expect(goToStoppedPage).toHaveBeenCalledTimes(1);
    expect(text()).toContain(AUTH_MESSAGES.brandUnreadable);
    expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
  });
});

describe("the words", () => {
  it("name the brand, and keep the house rules", () => {
    expect(brandStoppedTitle(` ${NAME} `)).toBe(`${NAME} is stopped`);
    for (const blank of ["", "  "]) expect(brandStoppedTitle(blank)).toBe("Your brand is stopped");
    for (const words of [AUTH_MESSAGES.brandStopped, AUTH_MESSAGES.brandUnreadable, AUTH_MESSAGES.brandGoneTitle, AUTH_MESSAGES.brandGone, brandStoppedTitle(""), goToBrandLabel(null)]) {
      expect(dashesIn(words)).toEqual([]);
      expect(aiTellsIn(words)).toEqual([]);
    }
  });
});
