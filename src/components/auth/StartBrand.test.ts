// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessDeniedMessage, type FoundersHere } from "@/lib/auth/accessDenied";
import { AUTH_LABELS, AUTH_MESSAGES, codeSentMessage, forAddressMessage } from "@/lib/auth/messages";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { MAKING_MAX } from "@/lib/signupLinks/types";
import { signedInAs, START_WORDS } from "@/lib/signupLinks/words";

// A sign-up link's page in the browser, from the invitation to the new brand (Work task 81). Made up
// people and brands; the door's answers are the routes' (/api/auth/session, /api/start/brand).
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const fb = vi.hoisted(() => ({
  signInWithPopup: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(async () => {}),
  onAuthStateChanged: vi.fn(),
  updateProfile: vi.fn(async () => {}),
}));
const auth = vi.hoisted(() => ({ currentUser: null as unknown, authStateReady: vi.fn(async () => {}) }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("firebase/auth", () => ({ ...fb, sendPasswordResetEmail: vi.fn(), validatePassword: vi.fn(async () => ({ isValid: true })), initializeRecaptchaConfig: vi.fn(async () => {}) }));
const googleProvider = vi.hoisted(() => vi.fn((_: { anyone: boolean }) => ({})));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: () => auth, googleProvider }));

const { StartBrand, HereAlreadyView, LinkClosedView, LinkUnreadView } = await import("./StartBrand");
const { LoginClient } = await import("./LoginClient");
const { ConfirmEmail } = await import("./ConfirmEmail");
const { rememberedSignupLink, rememberSignupLink, takeStoppedBrand } = await import("@/lib/auth/clientSession");
const { afterSignInPath } = await import("@/lib/auth/passwordClient");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = "abcdefghijklmnopqrst234567abcdefghijklmn";
const ADA = { uid: "u1", email: "ada@example.com", emailVerified: true, providerData: [{ providerId: "google.com" }], getIdToken: async () => "id-token" };
const LEGAL = { terms: "/terms", privacy: "/privacy" };
const HOME = afterSignInPath("");
const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const NAME_IT = () => answer(200, { nameYourBrand: true });
const IN = () => answer(200, { ok: true });

/** What the door and Make my brand answer next; the last answer of a list is every one after it. */
let door: Array<() => Response>;
let make: Array<() => Response>;
let code: (init: RequestInit) => Response;
const next = (answers: Array<() => Response>) => (answers.length > 1 ? answers.shift()! : answers[0]!)();
const assign = vi.fn();
const reload = vi.fn();
let root: Root | null = null;

const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const link = (label: string) => [...document.querySelectorAll("a")].find((a) => a.textContent === label);
const heading = () => document.querySelector("h1")?.textContent;
const field = (label: string) => {
  const named = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label));
  return document.getElementById(named?.htmlFor ?? "") as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
};
/** What is on the screen, without what only a screen reader is given. */
function seen(): string {
  const page = document.body.cloneNode(true) as HTMLElement;
  page.querySelectorAll(".sr-only").forEach((el) => el.remove());
  return page.textContent ?? "";
}
const said = () => [...document.querySelectorAll("[aria-live]")].map((el) => el.textContent).filter(Boolean);
/** From here on, what a screen reader hears: words that change in a live region that was there already. */
function listening() {
  const were = [...document.querySelectorAll("[aria-live]")].map((el) => [el, el.textContent] as const);
  return () => were.filter(([el, was]) => el.isConnected && el.textContent !== was).map(([el]) => el.textContent);
}
/** The bodies sent to an address, in order. */
const sent = (url: string) => vi.mocked(fetch).mock.calls.filter(([to]) => to === url).map(([, init]) => JSON.parse(String((init as RequestInit).body)));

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
async function type(label: string, value: string) {
  const el = field(label)!;
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
const start = (over: Partial<Parameters<typeof StartBrand>[0]> = {}) => open(createElement(StartBrand, { token: TOKEN, passwordSignin: true, legal: LEGAL, regions: ["us", "eu", "asia"], asksMaking: false, ...over }));
/** From the invitation to Name your brand, with Google. */
async function toNaming(over: Parameters<typeof start>[0] = {}) {
  await start(over);
  await click(AUTH_LABELS.google);
  expect(heading()).toBe(START_WORDS.nameTitle);
}

beforeEach(() => {
  door = [NAME_IT];
  make = [IN];
  code = () => answer(200, { ok: true, resendAfter: 30 });
  auth.currentUser = null;
  const signedIn = (user: unknown) => async () => ({ user: (auth.currentUser = user) });
  fb.signInWithPopup.mockImplementation(signedIn(ADA));
  fb.signInWithEmailAndPassword.mockImplementation(signedIn({ ...ADA, providerData: [{ providerId: "password" }] }));
  fb.createUserWithEmailAndPassword.mockImplementation(signedIn({ ...ADA, emailVerified: false, providerData: [{ providerId: "password" }] }));
  fb.signOut.mockImplementation(async () => void (auth.currentUser = null));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => (url === "/api/auth/session" ? next(door) : url === "/api/start/brand" ? next(make) : code(init))));
  vi.stubGlobal("location", { ...window.location, search: "", hash: "", assign, reload });
  // Nothing left from the last page, in its memory or the browser's.
  rememberSignupLink("");
  takeStoppedBrand();
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(async () => {
  await close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

/** Nothing answers for this long. */
const waitFor = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("the invitation", () => {
  it("lets nobody press anything until it knows whether this browser is signed in", async () => {
    let ready: () => void = () => {};
    auth.authStateReady.mockImplementationOnce(() => new Promise<void>((done) => (ready = done)));
    await start();
    expect(heading()).toBe(START_WORDS.title);
    expect(text()).toContain(START_WORDS.lead);
    for (const label of [AUTH_LABELS.google, AUTH_LABELS.createAccount, AUTH_LABELS.signIn]) expect(button(label)?.disabled, label).toBe(true);
    await act(async () => ready());
    for (const label of [AUTH_LABELS.google, AUTH_LABELS.createAccount, AUTH_LABELS.signIn]) expect(button(label)?.disabled, label).toBe(false);
    // Nobody is, so the door wasn't asked.
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is Google alone where this copy offers no passwords", async () => {
    await start({ passwordSignin: false });
    expect([...document.querySelectorAll("button, a, input")].map((el) => el.textContent)).toEqual([AUTH_LABELS.google]);
    await click(AUTH_LABELS.google);
    expect(heading()).toBe(START_WORDS.nameTitle);
    // Whoever is invited has an account of their own, on no domain of this copy's.
    expect(googleProvider.mock.calls).toEqual([[{ anyone: true }]]);
  });

  it.each([
    ["sign_in_again", AUTH_MESSAGES.signInAgainTitle],
    ["address_updated", START_WORDS.title],
  ])("never shows a form for a password where this copy offers none, after %s", async (error, title) => {
    door = [() => answer(409, { error }), NAME_IT];
    await start({ passwordSignin: false });
    await click(AUTH_LABELS.google);
    expect(fb.signOut).toHaveBeenCalledTimes(1);
    expect(heading()).toBe(title);
    if (error === "sign_in_again") await click(AUTH_LABELS.signIn);
    else expect(text()).toContain(AUTH_MESSAGES.googleAddressChanged);
    expect(heading()).toBe(START_WORDS.title);
    expect(document.querySelector("input")).toBeNull();
    await click(AUTH_LABELS.google);
    expect(heading()).toBe(START_WORDS.nameTitle);
  });

  it("says whom to ask when the door says no to the account, without a word about this copy's settings", async () => {
    door = [() => answer(403, { error: "access_denied" })];
    await start();
    await click(AUTH_LABELS.google);
    expect(text()).toContain(START_WORDS.refused);
    expect(text()).not.toContain("ADMIN_ALLOWED_EMAILS");
    expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
  });

  it("takes an account with a password through its code, asking for no name", async () => {
    await start();
    expect(field(AUTH_LABELS.name)).toBeNull();
    await type(AUTH_LABELS.email, "ada@example.com");
    await type(AUTH_LABELS.password, "correct horse battery");
    await click(AUTH_LABELS.createAccount);
    expect(heading()).toBe(AUTH_LABELS.codeTitle);
    expect(fb.updateProfile).not.toHaveBeenCalled();
    // The server sends a newcomer a code only when they came with a link.
    expect(sent("/api/auth/email-code")).toEqual([{ idToken: "id-token", signupLink: TOKEN }]);
    expect(fetch).toHaveBeenCalledTimes(1);
    // They came with one, so there is no admin to ask and no link to open again.
    expect(text()).toContain(AUTH_MESSAGES.codeHelpOpen);
    await type(AUTH_LABELS.code, "123456");
    await click(AUTH_LABELS.confirmEmail);
    expect(sent("/api/auth/email-code")[1]).toEqual({ idToken: "id-token", code: "123456", signupLink: TOKEN });
    expect(heading()).toBe(START_WORDS.nameTitle);
    expect(sent("/api/auth/session")).toEqual([{ idToken: "id-token", signupLink: TOKEN }]);
  });

  it("doesn't say a code was sent when the link couldn't be checked, and does once one is", async () => {
    code = () => answer(503, { error: "signup_link_unreadable" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    await start();
    await type(AUTH_LABELS.email, "ada@example.com");
    await type(AUTH_LABELS.password, "correct horse battery");
    await click(AUTH_LABELS.createAccount);
    expect(heading()).toBe(AUTH_LABELS.codeTitle);
    expect(text()).toContain(START_WORDS.linkUnreadable);
    expect(text()).toContain(forAddressMessage("ada@example.com"));
    expect(text()).not.toContain(codeSentMessage("ada@example.com"));
    expect(text()).not.toContain(AUTH_MESSAGES.passwordUnavailable);
    await waitFor(31_000);
    code = () => answer(200, { ok: true, resendAfter: 30 });
    await click(AUTH_LABELS.resendCode);
    expect(text()).toContain(codeSentMessage("ada@example.com"));
    expect(text()).not.toContain(START_WORDS.linkUnreadable);
  });

  it("goes back to itself from the code screen, and from signing in", async () => {
    await start();
    await type(AUTH_LABELS.email, "ada@example.com");
    await type(AUTH_LABELS.password, "correct horse battery");
    await click(AUTH_LABELS.createAccount);
    await click(AUTH_LABELS.startAgain);
    expect(heading()).toBe(START_WORDS.title);
    await click(AUTH_LABELS.signIn);
    expect(heading()).toBe(AUTH_LABELS.signInTitle);
    await click(AUTH_LABELS.createLink);
    expect(heading()).toBe(START_WORDS.title);
  });

  it("finds somebody who made their account and left, with nothing to sign in to again", async () => {
    auth.currentUser = ADA;
    await start();
    expect(heading()).toBe(START_WORDS.nameTitle);
    expect(said()).toEqual([START_WORDS.nameTitle]);
    expect(fb.signInWithPopup).not.toHaveBeenCalled();
  });

  it("tells somebody with a brand here that no place was used, and shows the way to it", async () => {
    door = [IN];
    await start();
    await click(AUTH_LABELS.google);
    expect(heading()).toBe(START_WORDS.hereTitle);
    expect(text()).toContain(START_WORDS.hereLead);
    expect(link("Go to your own brand")?.getAttribute("href")).toBe("/admin");
    expect(sent("/api/start/brand")).toEqual([]);
    // They are in: this browser has no more use for the link.
    expect(rememberedSignupLink()).toBeNull();
    await close();
    auth.currentUser = ADA;
    await start();
    expect(heading()).toBe(START_WORDS.hereTitle);
  });

  it("says so when the link closed while they read it", async () => {
    door = [() => answer(403, { error: "link_closed" })];
    await start();
    await click(AUTH_LABELS.google);
    expect(heading()).toBe(START_WORDS.closedTitle);
    expect(said()).toEqual([`${START_WORDS.closedTitle}. ${START_WORDS.closedLead}`]);
    expect(link(START_WORDS.haveBrand)?.getAttribute("href")).toBe("/login");
    await close();
    auth.currentUser = ADA;
    await start();
    expect(heading()).toBe(START_WORDS.closedTitle);
  });

  it("says to try again when the link can't be checked, and lets them", async () => {
    door = [() => answer(503, { error: "link_unreadable" }), NAME_IT];
    await start();
    await click(AUTH_LABELS.google);
    expect(text()).toContain(START_WORDS.linkUnreadable);
    await click(AUTH_LABELS.google);
    expect(heading()).toBe(START_WORDS.nameTitle);
  });

  it("sends somebody whose own brand is stopped to the page that says so", async () => {
    door = [() => answer(403, { error: "brand_stopped", brand: "Tidewell Bike Repairs" })];
    await start();
    await click(AUTH_LABELS.google);
    expect(assign.mock.calls).toEqual([["/login"]]);
    expect(window.sessionStorage.getItem("vzb.stoppedBrand")).toBe("Tidewell Bike Repairs");
    // The same when this browser was still signed in to it.
    await close();
    assign.mockClear();
    auth.currentUser = ADA;
    await start();
    expect(assign.mock.calls).toEqual([["/login"]]);
  });

  it.each(["sign_in_again", "address_updated"])("drops a sign-in this browser still had when the door can't use it (%s), so they can start afresh", async (error) => {
    auth.currentUser = ADA;
    door = [() => answer(409, { error }), NAME_IT];
    await start();
    expect(fb.signOut).toHaveBeenCalledTimes(1);
    expect(heading()).toBe(START_WORDS.title);
    await click(AUTH_LABELS.google);
    expect(heading()).toBe(START_WORDS.nameTitle);
  });

  it("opens after a while when no answer comes, and an answer that comes later changes nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    auth.currentUser = ADA;
    let late: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn((_: string, init: RequestInit) => new Promise<Response>((done, no) => {
      late = done;
      init.signal?.addEventListener("abort", () => no(new DOMException("Aborted", "AbortError")));
    })));
    await start();
    await waitFor(9_900);
    expect(button(AUTH_LABELS.google)?.disabled).toBe(true);
    await waitFor(200);
    expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
    await act(async () => late(IN()));
    expect(heading()).toBe(START_WORDS.title);
    // The next account to sign in here still comes with the link.
    expect(rememberedSignupLink()).toBe(TOKEN);
  });

  it("asks the door nothing more once it has stopped waiting", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let ready: () => void = () => {};
    auth.authStateReady.mockImplementationOnce(() => new Promise<void>((done) => (ready = done)));
    auth.currentUser = ADA;
    vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit) => (init.signal?.throwIfAborted(), IN())));
    await start();
    await waitFor(10_100);
    await act(async () => ready());
    expect(heading()).toBe(START_WORDS.title);
    expect(rememberedSignupLink()).toBe(TOKEN);
  });

  it("opens when this browser can't say who is signed in, or the door doesn't answer", async () => {
    auth.authStateReady.mockRejectedValueOnce(new Error("no storage"));
    await start();
    expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
    await close();
    auth.currentUser = ADA;
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    await start();
    expect(heading()).toBe(START_WORDS.title);
    expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
  });
});

describe("Name your brand", () => {
  it("makes the brand they typed, signs them in and opens it", async () => {
    await toNaming();
    expect(text()).toContain(signedInAs("ada@example.com"));
    expect(text()).toContain("By making a brand you agree to the Terms");
    await type(START_WORDS.brandName, "  Fern Lane Suppers ");
    await type(START_WORDS.website, " fernlane.example ");
    await type(START_WORDS.region, "eu");
    door = [() => answer(200, { needsRefresh: true }), IN];
    await click(START_WORDS.make);
    expect(sent("/api/start/brand")).toEqual([{ idToken: "id-token", signupLink: TOKEN, name: "Fern Lane Suppers", website: "fernlane.example", region: "eu" }]);
    // A whole page load, and the button never comes back on the way.
    expect(assign.mock.calls).toEqual([[HOME]]);
    expect(nav.push).not.toHaveBeenCalled();
    expect(button(START_WORDS.making)?.disabled).toBe(true);
    expect(rememberedSignupLink()).toBeNull();
  });

  it("makes it with this page's own link, whichever one another tab opened since", async () => {
    await toNaming();
    // What a tab opened later leaves in the browser. The place, and who sees the brand listed, go by the link.
    window.localStorage.setItem("vzb.signupLink", "z".repeat(40));
    await type(START_WORDS.brandName, "Fern Lane Suppers");
    door = [IN];
    await click(START_WORDS.make);
    expect(sent("/api/start/brand")).toMatchObject([{ signupLink: TOKEN }]);
    for (const body of sent("/api/auth/session")) expect(body.signupLink).toBe(TOKEN);
  });

  it("asks what they are making between the name and the website, where their sentence can become an idea", async () => {
    await toNaming({ asksMaking: true });
    const labels = [...document.querySelectorAll("label")].map((l) => l.textContent);
    expect(labels).toEqual([START_WORDS.brandName, `${START_WORDS.idea} ${START_WORDS.optional}`, `${START_WORDS.website} ${START_WORDS.optional}`, START_WORDS.region]);
    const box = field(START_WORDS.idea) as HTMLTextAreaElement;
    expect(box.maxLength).toBe(MAKING_MAX);
    expect(document.getElementById(box.getAttribute("aria-describedby")!)?.textContent).toBe(START_WORDS.ideaHint);
    await type(START_WORDS.brandName, "Fern Lane Suppers");
    await type(START_WORDS.idea, " Home cooked suppers. ");
    make = [() => answer(503, { error: "brand_not_made" }), IN];
    await click(START_WORDS.make);
    // Still there to press again with.
    expect(field(START_WORDS.idea)?.value).toBe(" Home cooked suppers. ");
    await click(START_WORDS.make);
    expect(sent("/api/start/brand").map((b) => b.making)).toEqual(["Home cooked suppers.", "Home cooked suppers."]);
  });

  it("needs no sentence, and asks for none where it could become nothing", async () => {
    await toNaming({ asksMaking: true });
    await type(START_WORDS.brandName, "Harbour Kiln");
    door = [IN];
    await click(START_WORDS.make);
    expect(assign.mock.calls).toEqual([[HOME]]);
    await close();
    auth.currentUser = null;
    door = [NAME_IT];
    await toNaming();
    expect(field(START_WORDS.idea)).toBeNull();
    expect(text()).not.toContain(START_WORDS.ideaHint);
  });

  it("needs only a name, and picks the region from this browser's time zone until they change it", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Asia/Kolkata" } as Intl.ResolvedDateTimeFormatOptions);
    await toNaming();
    expect(field(START_WORDS.region)?.value).toBe("asia");
    expect(text()).toContain(START_WORDS.regionPicked);
    await type(START_WORDS.region, "us");
    expect(text()).not.toContain(START_WORDS.regionPicked);
    expect(text()).toContain(START_WORDS.regionFixed);
    await click(START_WORDS.make);
    expect(text()).toContain(START_WORDS.nameMissing);
    expect(sent("/api/start/brand")).toEqual([]);
    await type(START_WORDS.brandName, "Harbour Kiln");
    await click(START_WORDS.make);
    expect(sent("/api/start/brand")).toMatchObject([{ name: "Harbour Kiln", website: "", region: "us" }]);
  });

  it.each(["UTC", ""])("says it picked nothing when the time zone is %j, and still has them choose", async (timeZone) => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
    await toNaming({ regions: ["eu", "asia"] });
    expect(field(START_WORDS.region)?.value).toBe("eu");
    expect(text()).toContain(START_WORDS.regionFixed);
    expect(text()).not.toContain(START_WORDS.regionPicked);
  });

  it("asks for a name somebody can see", async () => {
    await toNaming();
    for (const nothing of ["   ", "\u200b", " \u2060 \u00ad"]) {
      await type(START_WORDS.brandName, nothing);
      await click(START_WORDS.make);
      expect(text(), JSON.stringify(nothing)).toContain(START_WORDS.nameMissing);
    }
    expect(sent("/api/start/brand")).toEqual([]);
  });

  it("asks nothing where there is only one region, and only names it", async () => {
    await toNaming({ regions: ["eu"] });
    expect(document.querySelector("select")).toBeNull();
    expect(text()).toContain(START_WORDS.region);
    expect(text()).toContain(START_WORDS.regionFixed);
    expect(text()).not.toContain(START_WORDS.regionPicked);
    await type(START_WORDS.brandName, "Harbour Kiln");
    await click(START_WORDS.make);
    expect(sent("/api/start/brand")).toMatchObject([{ region: "eu" }]);
  });

  it("asks nobody to agree to pages this copy doesn't have", async () => {
    await toNaming({ legal: { terms: null, privacy: null } });
    expect(text()).not.toContain(START_WORDS.agreePrefix);
  });

  it.each<[string, () => Response, string]>([
    ["a website it can't use", () => answer(400, { error: "invalid_website" }), START_WORDS.websiteWrong],
    ["a page on somebody else's site", () => answer(400, { error: "shared_website" }), START_WORDS.websiteShared],
    ["too many tries", () => answer(429, { error: "rate_limited" }), AUTH_MESSAGES.tooManyTriesWait],
    ["a brand that couldn't be saved", () => answer(503, { error: "brand_not_made" }), START_WORDS.notMade],
    ["a link it couldn't check", () => answer(503, { error: "link_unreadable" }), START_WORDS.linkUnreadable],
    ["a brand of theirs it couldn't check", () => answer(503, { error: "brand_unreadable" }), AUTH_MESSAGES.brandUnreadable],
    ["anything else", () => answer(500), AUTH_MESSAGES.somethingWentWrong],
    ["no connection", () => { throw new TypeError("offline"); }, AUTH_MESSAGES.somethingWentWrong],
    ["an account the door says no to", () => answer(403, { error: "access_denied" }), START_WORDS.refused],
  ])("says what to do about %s, keeps what they typed, and can be pressed again", async (_, refusal, words) => {
    await toNaming();
    await type(START_WORDS.brandName, "Harbour Kiln");
    await type(START_WORDS.website, "harbourkiln.example");
    make = [refusal, IN];
    await click(START_WORDS.make);
    expect(text()).toContain(words);
    expect(said()).toContain(words);
    expect(field(START_WORDS.brandName)?.value).toBe("Harbour Kiln");
    expect(field(START_WORDS.website)?.value).toBe("harbourkiln.example");
    door = [IN];
    await click(START_WORDS.make);
    expect(assign.mock.calls).toEqual([[HOME]]);
  });

  it("says so when no answer comes for long enough, and can be pressed again", async () => {
    await toNaming();
    await type(START_WORDS.brandName, "Harbour Kiln");
    const answered = vi.mocked(fetch).getMockImplementation()!;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>(() => {}));
    await click(START_WORDS.make);
    await waitFor(44_900);
    expect(button(START_WORDS.making)?.disabled).toBe(true);
    await waitFor(200);
    expect(text()).toContain(START_WORDS.tooSlow);
    expect(field(START_WORDS.brandName)?.value).toBe("Harbour Kiln");
    vi.mocked(fetch).mockImplementation(answered);
    door = [IN];
    await click(START_WORDS.make);
    expect(assign.mock.calls).toEqual([[HOME]]);
  });

  it("starts afresh when they come back to the page the browser kept, which would say it is still being made", async () => {
    await toNaming();
    const back = (persisted: boolean) => act(async () => void window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted })));
    await back(false);
    expect(reload).not.toHaveBeenCalled();
    await back(true);
    expect(reload).toHaveBeenCalledTimes(1);
    await close();
    await back(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("can be pressed again when the brand was made and signing in to it failed", async () => {
    await toNaming();
    await type(START_WORDS.brandName, "Harbour Kiln");
    door = [() => answer(500), IN];
    await click(START_WORDS.make);
    expect(text()).toContain(AUTH_MESSAGES.somethingWentWrong);
    await click(START_WORDS.make);
    expect(assign.mock.calls).toEqual([[HOME]]);
  });

  it("says the link closed when the last place went while they typed", async () => {
    await toNaming();
    await type(START_WORDS.brandName, "Harbour Kiln");
    make = [() => answer(403, { error: "link_closed" })];
    await click(START_WORDS.make);
    expect(heading()).toBe(START_WORDS.closedTitle);
  });

  it("goes to the page that says so when their brand is stopped", async () => {
    await toNaming();
    await type(START_WORDS.brandName, "Harbour Kiln");
    make = [() => answer(403, { error: "brand_stopped", brand: "Harbour Kiln" })];
    await click(START_WORDS.make);
    expect(assign.mock.calls).toEqual([["/login"]]);
  });

  it("starts again, saying why, when their sign-in can't be used any more", async () => {
    await toNaming();
    await type(START_WORDS.brandName, "Harbour Kiln");
    make = [() => answer(409, { error: "sign_in_again" })];
    const hear = listening();
    await click(START_WORDS.make);
    expect(fb.signOut).toHaveBeenCalledTimes(1);
    expect(heading()).toBe(START_WORDS.title);
    expect(text()).toContain(AUTH_MESSAGES.signInAgainBody);
    // Read out, and the focus goes on from the first button: what had it is gone.
    expect(hear()).toEqual([AUTH_MESSAGES.signInAgainBody]);
    expect(document.activeElement).toBe(button(AUTH_LABELS.google));
    expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
  });

  it("starts again with another account, or, saying so, when they signed out in another tab", async () => {
    await toNaming();
    let hear = listening();
    await click(START_WORDS.otherAccount);
    expect(fb.signOut).toHaveBeenCalledTimes(1);
    expect(heading()).toBe(START_WORDS.title);
    expect(hear()).toEqual([START_WORDS.title]);
    expect(document.activeElement).toBe(button(AUTH_LABELS.google));
    await click(AUTH_LABELS.google);
    await type(START_WORDS.brandName, "Harbour Kiln");
    auth.currentUser = null;
    hear = listening();
    await click(START_WORDS.make);
    expect(heading()).toBe(START_WORDS.title);
    expect(seen()).toContain(START_WORDS.signedOut);
    expect(hear()).toEqual([START_WORDS.signedOut]);
    expect(document.activeElement).toBe(button(AUTH_LABELS.google));
    expect(sent("/api/start/brand")).toEqual([]);
  });

  it("makes no brand for an account that isn't the one on the page, until they have seen it", async () => {
    await toNaming();
    await type(START_WORDS.brandName, "Harbour Kiln");
    // A browser has one signed in account for all its tabs, and Ben signed in on another.
    auth.currentUser = { ...ADA, uid: "u2", email: "ben@example.org", getIdToken: async () => "bens-token" };
    await click(START_WORDS.make);
    expect(sent("/api/start/brand")).toEqual([]);
    expect(text()).toContain(signedInAs("ben@example.org"));
    expect(text()).not.toContain(signedInAs("ada@example.com"));
    expect(text()).toContain(START_WORDS.otherNow);
    expect(said()).toContain(START_WORDS.otherNow);
    expect(field(START_WORDS.brandName)?.value).toBe("Harbour Kiln");
    door = [IN];
    await click(START_WORDS.make);
    expect(sent("/api/start/brand")).toEqual([{ idToken: "bens-token", signupLink: TOKEN, name: "Harbour Kiln", website: "", region: expect.any(String) }]);
    expect(assign.mock.calls).toEqual([[HOME]]);
  });
});

describe("coming back by signing in, half way", () => {
  const back = (over: { passwordSignin: boolean; founders?: FoundersHere }) => open(createElement(LoginClient, { selfServeSignup: false, founders: "links", legal: LEGAL, ...over }));

  for (const passwordSignin of [false, true]) {
    describe(passwordSignin ? "on the page with passwords" : "on the Google only page", () => {
      it("goes to the link's page with a whole page load, so nothing that counts pages hears its address", async () => {
        window.localStorage.setItem("vzb.signupLink", TOKEN);
        await back({ passwordSignin });
        await click(AUTH_LABELS.google);
        expect(sent("/api/auth/session")).toEqual([{ idToken: "id-token", signupLink: TOKEN }]);
        expect(assign.mock.calls).toEqual([[`/start/${TOKEN}`]]);
        expect(nav.push).not.toHaveBeenCalled();
      });

      it("says the link isn't open any more, or to try again when it can't be checked", async () => {
        window.localStorage.setItem("vzb.signupLink", TOKEN);
        door = [() => answer(503, { error: "link_unreadable" }), () => answer(403, { error: "link_closed" })];
        await back({ passwordSignin });
        await click(AUTH_LABELS.google);
        expect(text()).toContain(START_WORDS.linkUnreadable);
        expect(button(AUTH_LABELS.google)?.disabled).toBe(false);
        await click(AUTH_LABELS.google);
        expect(text()).toContain(START_WORDS.closedSince);
        expect(assign).not.toHaveBeenCalled();
      });

      it("tells whoever began in another browser to open their link again", async () => {
        door = [() => answer(403, { error: "access_denied" })];
        await back({ passwordSignin });
        await click(AUTH_LABELS.google);
        expect(text()).toContain(accessDeniedMessage("links"));
        expect(text()).toContain("If you were sent a sign-up link, open it again.");
        expect(googleProvider.mock.calls).toEqual([[{ anyone: true }]]);
      });

      it("lets a founder pick their own Google account once the links are out, and keeps the team's chooser where there is none", async () => {
        door = [() => answer(403, { error: "access_denied" })];
        for (const founders of ["some", "none"] as const) {
          await back({ passwordSignin, founders });
          await click(AUTH_LABELS.google);
          expect(googleProvider.mock.lastCall).toEqual([{ anyone: founders === "some" }]);
          expect(text()).toContain(accessDeniedMessage(founders));
          expect(text()).not.toContain("sign-up link");
          await close();
        }
      });

      it("sends no link for somebody who never opened one", async () => {
        door = [IN];
        await back({ passwordSignin });
        await click(AUTH_LABELS.google);
        expect(sent("/api/auth/session")).toEqual([{ idToken: "id-token" }]);
        expect(nav.push.mock.calls).toEqual([[HOME]]);
      });
    });
  }

  it.each(["links", "some", "none"] as const)("names the address and claims no code when the very first ask is one too many, and says who can help, with founders: %s", async (founders) => {
    // The sixth in a minute from one office, or a server that can't count.
    code = () => answer(429, { error: "rate_limited" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    await back({ passwordSignin: true, founders });
    await click(AUTH_LABELS.createLink);
    // Only somebody with a link is told to open it, and only while there are links.
    expect(text()).toContain(AUTH_MESSAGES.createListedOnly);
    expect(text().includes(AUTH_MESSAGES.createListedOrLink)).toBe(founders === "links");
    await type(AUTH_LABELS.name, "Ada");
    await type(AUTH_LABELS.email, "ada@example.com");
    await type(AUTH_LABELS.password, "correct horse battery");
    await click(AUTH_LABELS.createAccount);
    expect(heading()).toBe(AUTH_LABELS.codeTitle);
    expect(text()).toContain(forAddressMessage("ada@example.com"));
    expect(text()).not.toContain(codeSentMessage("ada@example.com"));
    expect(seen()).toContain(AUTH_MESSAGES.codeRateLimited);
    expect(text().includes(AUTH_MESSAGES.codeHelpLinks)).toBe(founders === "links");
    expect(text().includes(AUTH_MESSAGES.codeHelp)).toBe(founders !== "links");
    // Once one has gone out it says so, and goes on saying so when the next ask is too soon.
    await waitFor(31_000);
    code = () => answer(200, { ok: true, resendAfter: 30 });
    await click(AUTH_LABELS.resendCode);
    await waitFor(31_000);
    code = () => answer(429, { error: "rate_limited" });
    await click(AUTH_LABELS.resendCode);
    expect(text()).toContain(codeSentMessage("ada@example.com"));
    expect(seen()).toContain(AUTH_MESSAGES.codeRateLimited);
  });

  /** The link that confirms an address, opened in a browser that is signed in with a password. */
  async function confirm(says: () => Response, founders: FoundersHere) {
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/login/confirm#t=Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url === "/api/auth/session" ? says() : answer(200, { ok: true }))));
    vi.stubGlobal("location", { ...window.location, hash: window.location.hash, assign });
    fb.onAuthStateChanged.mockImplementation((_: unknown, heard: (u: unknown) => void) => {
      heard({ ...ADA, providerData: [{ providerId: "password" }] });
      return () => {};
    });
    await open(createElement(ConfirmEmail, { enabled: true, founders }));
  }

  it("goes there from the link that confirms an address too", async () => {
    window.localStorage.setItem("vzb.signupLink", TOKEN);
    await confirm(NAME_IT, "links");
    expect(assign.mock.calls).toEqual([[`/start/${TOKEN}`]]);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it.each(["links", "some", "none"] as const)("tells somebody that link lets in nowhere what /login would, with founders: %s", async (founders) => {
    await confirm(() => answer(403, { error: "access_denied" }), founders);
    expect(seen()).toContain(accessDeniedMessage(founders));
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("the pages the server shows on its own", () => {
  it("say one thing about every link that can't be used, and where to go", async () => {
    await open(createElement(LinkClosedView));
    expect(heading()).toBe(START_WORDS.closedTitle);
    expect(link(START_WORDS.haveBrand)?.getAttribute("href")).toBe("/login");
  });

  it("name the brand of somebody signed in already", async () => {
    await open(createElement(HereAlreadyView, { name: "Harbour Kiln" }));
    expect(link("Go to Harbour Kiln")?.getAttribute("href")).toBe("/admin");
  });

  it("offer another try when the link couldn't be read", async () => {
    await open(createElement(LinkUnreadView, { href: `/start/${TOKEN}` }));
    expect(text()).toContain(START_WORDS.linkUnreadable);
    expect(link(AUTH_LABELS.tryAgain)?.getAttribute("href")).toBe(`/start/${TOKEN}`);
  });
});

describe("the words", () => {
  it("keep the house rules", () => {
    for (const words of [...Object.values(START_WORDS), signedInAs("ada@example.com")]) {
      expect(dashesIn(words), words).toEqual([]);
      expect(aiTellsIn(words), words).toEqual([]);
    }
  });
});
