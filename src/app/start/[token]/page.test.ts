import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What opening a sign-up link's address answers (Work task 81), from a made-up database: the
 * invitation for a link that is open, and one page for every link that isn't, whatever is wrong.
 */
const getAdminContext = vi.hoisted(() => vi.fn(async (): Promise<{ tenantId: string } | null> => null));
vi.mock("@/lib/auth/session", () => ({ getAdminContext }));
const store = vi.hoisted(() => ({ of: (_id?: string): unknown => null }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id?: string) => store.of(id),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
const legal = vi.hoisted(() => ({ links: [] as Array<{ href: string; label: string }> }));
vi.mock("@/lib/legal/pages", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/legal/pages")>()), legalLinks: () => legal.links }));

import { HereAlreadyView, LinkClosedView, LinkUnreadView, StartBrand } from "@/components/auth/StartBrand";
import { signupLinkToken, type SignupLink } from "@/lib/signupLinks/types";
import { START_WORDS } from "@/lib/signupLinks/words";
import { endSignupLink, makeSignupLink } from "@/lib/tenant";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { failingFirestore, failingDocReads, missingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import StartPage, { dynamic, metadata } from "./page";

const NOW = Date.parse("2027-01-04T10:00:00Z");
let db: FakeFirestore;
let link: SignupLink;
let token: string;
const open = async (at: string = token): Promise<ReactElement<Record<string, unknown>>> => {
  const page = await StartPage({ params: Promise.resolve({ token: at }) });
  if (!isValidElement<Record<string, unknown>>(page)) throw new Error("no page");
  return page;
};

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
  db = new FakeFirestore();
  store.of = () => db;
  seedBrand(db, "ten_main", { tenantName: "Harbour Kiln" });
  link = await makeSignupLink({ name: "First five founders", places: 1, days: 30 }, "uid_operator", db, NOW);
  token = signupLinkToken(link);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  getAdminContext.mockReset().mockResolvedValue(null);
  legal.links = [];
});

describe("/start/<token>", () => {
  it("is the invitation while the link is open, with this copy's own regions, and uses nothing", async () => {
    store.of = (id) => (id === "signups-asia" ? missingFirestore() : db);
    const before = JSON.stringify(db.raw("signup_links", link.id));
    const page = await open();
    expect(page.type).toBe(StartBrand);
    expect(page.props).toEqual({ token, passwordSignin: false, legal: { terms: null, privacy: null }, regions: ["us", "eu"], asksMaking: false });
    expect(JSON.stringify(db.raw("signup_links", link.id))).toBe(before);
    // Its words are in the page itself, so they are there before any script runs.
    const html = renderToStaticMarkup(page);
    expect(html).toContain("You&#x27;re invited to YouGrow");
    expect(html).toContain("Sign in with Google");
  });

  it("offers a password where this copy does", async () => {
    vi.stubEnv("PASSWORD_SIGNIN_ENABLED", "true");
    vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
    expect((await open()).props).toMatchObject({ passwordSignin: true });
  });

  it("hands over the pages a founder agrees to, where this copy publishes them", async () => {
    // Their brand keeps which text it was, so the page has to say that they agree to it.
    legal.links = [{ href: "/privacy", label: "Privacy" }, { href: "/terms", label: "Terms" }];
    expect((await open()).props).toMatchObject({ legal: { terms: "/terms", privacy: "/privacy" } });
  });

  it("asks what they are making only where a page can be made of it", async () => {
    vi.stubEnv("IDEA_START_ENABLED", "true");
    expect((await open()).props).toMatchObject({ asksMaking: false });
    for (const name of ["SITES_EDITOR_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED"]) vi.stubEnv(name, "true");
    expect((await open()).props).toMatchObject({ asksMaking: true });
  });

  it("is one page for every link that can't be used, whatever is wrong with it", async () => {
    const closed = async (at?: string) => {
      const page = await open(at);
      expect(page.type).toBe(LinkClosedView);
      expect(page.props).toEqual({});
    };
    for (const wrong of ["", "nothing", `${token}x`, token.toUpperCase(), "../admin", `${token.slice(0, 20)}${"a".repeat(20)}`]) await closed(wrong);
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    await closed();
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
    vi.setSystemTime(NOW + 31 * 24 * 60 * 60 * 1000);
    await closed();
    vi.setSystemTime(NOW);
    await endSignupLink(link.id, "uid_operator", db, NOW);
    await closed();
  });

  it("shows somebody signed in already the way to their brand, whatever the link is", async () => {
    getAdminContext.mockResolvedValue({ tenantId: "ten_main" });
    for (const at of [token, "nothing"]) {
      const page = await open(at);
      expect(page.type).toBe(HereAlreadyView);
      expect(page.props).toEqual({ name: "Harbour Kiln" });
    }
    // Its name is a nicety.
    store.of = () => failingDocReads(db, "tenants", ["ten_main"]);
    expect((await open()).props).toEqual({ name: null });
  });

  it("says it couldn't check, never that the link is closed, and logs nothing of the link", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    store.of = () => failingDocReads(db, "signup_links", [link.id]);
    const page = await open();
    expect(page.type).toBe(LinkUnreadView);
    expect(page.props).toEqual({ href: `/start/${token}` });
    // A region that doesn't answer is no answer either: a brand must not be offered where none can live.
    store.of = (id) => (id === "signups-eu" ? failingFirestore(new FakeFirestore(), { collections: ["signups"] }) : db);
    expect((await open()).type).toBe(LinkUnreadView);
    const logged = JSON.stringify(error.mock.calls);
    expect(error).toHaveBeenCalledTimes(2);
    for (const secret of [token, link.id, link.key]) expect(logged).not.toContain(secret);
  });

  it("is read on every request, kept out of search, and never sends its address on", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata).toEqual({ title: START_WORDS.title, robots: { index: false, follow: false }, referrer: "strict-origin" });
  });
});
