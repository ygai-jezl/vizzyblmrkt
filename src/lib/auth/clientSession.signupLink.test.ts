import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The sign-up link a browser came with (Work task 81): kept until its owner is signed in, wherever
// they sign in from. The browser is made up; the door's answers are the route's.
vi.mock("firebase/auth", () => ({ signOut: vi.fn(async () => {}) }));
vi.mock("./firebaseClient", () => ({ getClientAuth: () => ({ currentUser: null }) }));

const TOKEN = "abcdefghijklmnopqrst234567abcdefghijklmn";
const user = { getIdToken: async () => "id-token" } as unknown as User;
const answer = (status: number, body: unknown = {}) => () => new Response(JSON.stringify(body), { status });

let kept: Map<string, string>;
let door: () => Response;
const bodies: unknown[] = [];
const assign = vi.fn();

function openPage(storage: "works" | "throws" = "works") {
  const refuse = () => {
    throw new Error("The operation is insecure.");
  };
  const works = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  const local = storage === "works" ? works : { getItem: refuse, setItem: refuse, removeItem: refuse };
  vi.stubGlobal("window", { location: { origin: "https://app.example.com", assign }, localStorage: local, sessionStorage: local });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return door();
  });
}
const load = () => {
  vi.resetModules();
  return import("./clientSession");
};

beforeEach(() => {
  kept = new Map();
  bodies.length = 0;
  door = answer(200, { nameYourBrand: true });
  openPage();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the sign-up link a browser came with", () => {
  it("goes to the door with every sign-in, on any page opened after, until they are in", async () => {
    (await load()).rememberSignupLink(TOKEN);
    const later = await load();
    await expect(later.mintSession(user)).resolves.toBe("name_your_brand");
    door = answer(200, { ok: true });
    await expect(later.mintSession(user)).resolves.toBe("ok");
    await later.mintSession(user);
    expect(bodies).toEqual([{ idToken: "id-token", signupLink: TOKEN }, { idToken: "id-token", signupLink: TOKEN }, { idToken: "id-token" }]);
    expect((await load()).rememberedSignupLink()).toBeNull();
  });

  it.each([
    ["link_closed", 403],
    ["link_unreadable", 503],
    ["access_denied", 403],
  ])("is kept after %s, since a person can come back to it", async (error, status) => {
    const { mintSession, rememberSignupLink, rememberedSignupLink } = await load();
    rememberSignupLink(TOKEN);
    door = answer(status, { error });
    await expect(mintSession(user)).resolves.toBe(error === "access_denied" ? "forbidden" : error);
    expect(rememberedSignupLink()).toBe(TOKEN);
  });

  it("goes with a code, and with a link in its place, asked for and checked: without it a newcomer is sent neither", async () => {
    (await load()).rememberSignupLink(TOKEN);
    const { checkEmailCode, checkEmailLink, requestEmailCode, requestEmailLink } = await import("./passwordClient");
    await requestEmailCode("id-token");
    await requestEmailLink("id-token");
    await checkEmailCode("id-token", "123456");
    await checkEmailLink("id-token", "opened");
    expect(bodies).toEqual([{}, { via: "link" }, { code: "123456" }, { link: "opened" }].map((own) => ({ idToken: "id-token", signupLink: TOKEN, ...own })));
  });

  it("is the newest one they opened", async () => {
    const { rememberSignupLink, rememberedSignupLink } = await load();
    rememberSignupLink("one");
    rememberSignupLink(TOKEN);
    expect(rememberedSignupLink()).toBe(TOKEN);
  });

  it("is this page's own, though another tab opened a different one since", async () => {
    const { mintSession, rememberSignupLink } = await load();
    rememberSignupLink(TOKEN);
    (await load()).rememberSignupLink("another");
    await mintSession(user);
    expect(bodies).toEqual([{ idToken: "id-token", signupLink: TOKEN }]);
    // A page that came with none has the last one opened.
    expect((await load()).rememberedSignupLink()).toBe("another");
  });

  it("isn't forgotten by an answer that comes once nobody is waiting for it", async () => {
    const { mintSession, rememberSignupLink, rememberedSignupLink } = await load();
    rememberSignupLink(TOKEN);
    const late = new AbortController();
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      late.abort();
      init.signal!.throwIfAborted();
      return answer(200, { ok: true })();
    });
    await expect(mintSession(user, late.signal)).rejects.toThrow();
    expect(rememberedSignupLink()).toBe(TOKEN);
  });

  it("goes nowhere more once nobody waits: every step of making a brand and opening it can be called off", async () => {
    const { startBrand } = await load();
    const late = new AbortController().signal;
    const asked: [string, boolean][] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      asked.push([url, init.signal === late]);
      return answer(200, asked.length === 2 ? { needsRefresh: true } : { ok: true })();
    });
    await expect(startBrand(user, TOKEN, { name: "Harbour Kiln", website: "", region: "eu" }, late)).resolves.toBe("ok");
    expect(asked).toEqual([["/api/start/brand", true], ["/api/auth/session", true], ["/api/auth/session", true]]);
  });

  it("lasts as long as the page in a browser that keeps nothing", async () => {
    openPage("throws");
    const { mintSession, rememberSignupLink, rememberedSignupLink } = await load();
    rememberSignupLink(TOKEN);
    await mintSession(user);
    expect(bodies).toEqual([{ idToken: "id-token", signupLink: TOKEN }]);
    door = answer(200, { ok: true });
    await expect(mintSession(user)).resolves.toBe("ok");
    expect(rememberedSignupLink()).toBeNull();
  });
});

describe("going back to its page", () => {
  it("is a whole page load of the link's own address", async () => {
    const { goToStartPage, rememberSignupLink } = await load();
    rememberSignupLink(TOKEN);
    goToStartPage();
    expect(assign.mock.calls).toEqual([[`/start/${TOKEN}`]]);
  });

  it("never leaves this site, whatever was kept", async () => {
    const { goToStartPage, rememberSignupLink } = await load();
    rememberSignupLink("../../evil.example/?x=1#y");
    goToStartPage();
    const to = String(assign.mock.calls[0]![0]);
    expect(new URL(to, "https://app.example.com").href).toBe("https://app.example.com/start/..%2F..%2Fevil.example%2F%3Fx%3D1%23y");
  });

  it("is signing in when the link is gone", async () => {
    (await load()).goToStartPage();
    expect(assign.mock.calls).toEqual([["/login"]]);
  });
});
