import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Sign in again keeps the brand chosen, so a fresh sign in to make a key comes back to the page it
// left (an idea's Page & widget tab names one of the brand's ideas). A plain sign out still starts
// the next session at home. Made up Fernhill Plants.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/admin/work/keys" }));
vi.mock("firebase/auth", () => ({ signOut: vi.fn(async () => {}) }));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: vi.fn() }));
vi.mock("@radix-ui/react-dialog", async (orig) => {
  const real = await orig<typeof import("@radix-ui/react-dialog")>();
  const Pass = ({ children }: { children?: unknown }) => children as never;
  return { ...real, Portal: Pass };
});
// The screens' hooks, watched; the real ones stay reachable for the hook tests below.
const hooks = vi.hoisted(() => ({ signInAgain: vi.fn(), signOut: vi.fn() }));
vi.mock("@/components/admin/LogoutButton", async (orig) => {
  const real = await orig<typeof import("./LogoutButton")>();
  return {
    ...real,
    useSignInAgain: (next: string) => (hooks.signInAgain(next), real.useSignInAgain(next)),
    useSignOut: (next?: string) => (hooks.signOut(next), real.useSignOut(next)),
  };
});

const mayLeave = vi.hoisted(() => vi.fn((_to: string) => true));
vi.mock("@/components/admin/saving/leaving", async (orig) => ({ ...(await orig<object>()), mayLeave }));

const { signOutUrl, useSignInAgain, useSignOut } = await import("@/components/admin/LogoutButton");
const { signOut: firebaseSignOut } = await import("firebase/auth");
const { BuildInAntigravity } = await import("./BuildInAntigravity");
const { MakeKeyDialog } = await import("./work/keys/MakeKeyDialog");
const { MAKE_KEY_AFTER_SIGN_IN, workKeyUrls } = await import("@/lib/work/keys/screenWords");

const fetchCalls: Array<{ url: string; method?: string }> = [];
beforeEach(() => {
  vi.clearAllMocks();
  fetchCalls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    fetchCalls.push({ url, method: init?.method });
    return new Response(JSON.stringify({ ok: true }));
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Runs a hook inside a render and hands back what it returned. */
function fromHook<T>(hook: () => T): T {
  let out: T | undefined;
  renderToStaticMarkup(createElement(() => ((out = hook()), null)));
  return out as T;
}

describe("the sign out address", () => {
  it("keeps the brand only for Sign in again", () => {
    expect(signOutUrl()).toBe("/api/auth/session");
    expect(signOutUrl({ keepBrand: false })).toBe("/api/auth/session");
    expect(signOutUrl({ keepBrand: true })).toBe("/api/auth/session?keep=brand");
  });
});

describe("Sign in again", () => {
  const back = "/admin/launches/fernhill-trial/widget?build=antigravity";

  it("signs out keeping the brand, then Firebase, then sends the fresh sign in back to the page", async () => {
    const order: string[] = [];
    vi.mocked(fetch).mockImplementation(async (url) => (order.push(`server ${String(url)}`), new Response("{}")));
    vi.mocked(firebaseSignOut).mockImplementation(async () => void order.push("firebase"));
    router.push.mockImplementation((path: string) => void order.push(`go ${path}`));
    router.refresh.mockImplementation(() => void order.push("refresh"));
    await fromHook(() => useSignInAgain(back))();
    expect(order).toEqual(["server /api/auth/session?keep=brand", "firebase", `go /login?next=${encodeURIComponent(back)}`, "refresh"]);
  });

  it("a plain sign out resets the brand, as before", async () => {
    await fromHook(() => useSignOut())();
    expect(fetchCalls).toEqual([{ url: "/api/auth/session", method: "DELETE" }]);
    expect(router.push).toHaveBeenCalledWith("/login");
  });

  it("signs nobody out who would rather keep what they haven't saved", async () => {
    mayLeave.mockReturnValueOnce(false);
    await fromHook(() => useSignOut())();
    expect([mayLeave.mock.calls, fetchCalls, router.push.mock.calls, vi.mocked(firebaseSignOut).mock.calls]).toEqual([[["/login"]], [], [], []]);
  });

  it("is what the Build in Antigravity sheet uses", () => {
    const door = {
      urls: { mcp: "https://app.fernhill.test/api/mcp/work", rest: "https://app.fernhill.test/api/v2/work", plugin: "https://github.com/acme/yougrow/tree/main/plugins/yougrow" },
      brandName: "Fernhill Plants",
      launch: { id: "fernhill-trial", name: "Fernhill trial" },
      afterSignIn: back,
    };
    renderToStaticMarkup(createElement(BuildInAntigravity, { open: true, onClose: () => {}, door, ideaWord: "idea" }));
    expect(hooks.signInAgain).toHaveBeenCalledWith(back);
    expect(hooks.signOut).not.toHaveBeenCalled();
  });

  it("is what the Work keys make a key dialog uses", () => {
    const facts = {
      sees: "This key sees every task in Fernhill, as you do.",
      waits: "Its suggestions and drafted decisions wait in Review when you're in Fernhill Plants.",
      writeBack: true,
      readOnly: null,
      expiryDays: [30, 90, 365] as const,
      defaultExpiryDays: 90,
      sites: false,
    };
    renderToStaticMarkup(createElement(MakeKeyDialog, { open: true, onClose: () => {}, facts, freshUntil: null, urls: workKeyUrls("https://app.fernhill.test") }));
    expect(hooks.signInAgain).toHaveBeenCalledWith(MAKE_KEY_AFTER_SIGN_IN);
    expect(hooks.signOut).not.toHaveBeenCalled();
  });
});
