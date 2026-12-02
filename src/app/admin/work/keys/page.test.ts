import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { LUMEN_US, NINA, SAM } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";

// Work keys (WORK_KEYS_ENABLED, K's Work slice), as the page draws on the server. Made up Lumen:
// Nina owns it, Sam is a member of Lumen Notes (United States, a repo selected), Leo an admin of
// Lumen Europe. One fake database per Firestore database, with (default) both the control plane
// and the United States data, as in production.
const { requireAdminContext, sessionSignedInAt, notFound } = vi.hoisted(() => ({
  requireAdminContext: vi.fn(),
  sessionSignedInAt: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext, sessionSignedInAt }));
// Firebase Auth knows each made up person by their user id, named after it ("uid_sam" is "sam").
vi.mock("@/lib/auth/adminAuth", () => ({
  adminAuth: () => ({ getUsers: async (ids: Array<{ uid: string }>) => ({ users: ids.map(({ uid }) => ({ uid, displayName: uid.replace("uid_", ""), customClaims: {} })) }) }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "app.lumen.example", "x-forwarded-proto": "https" }) }));
vi.mock("next/navigation", () => ({ notFound, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work/keys" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
vi.mock("firebase/auth", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: vi.fn() }));
// Who is on each brand's team now, for the keys' rows: everyone asked about, named after their user
// id ("uid_sam" is "sam"). The names logic has its own tests (src/lib/work/keys/screen.test.ts).
vi.mock("@/lib/team/names", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/team/names")>()),
  teamMembersNow: async (_ctx: unknown, ids: ReadonlyArray<string | null | undefined>) => {
    const on = ids.filter((id): id is string => typeof id === "string" && id !== "");
    return { names: Object.fromEntries(on.map((id) => [id, id.replace("uid_", "")])), onTeam: new Set(on) };
  },
}));
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const { default: KeysRoute } = await import("./page");

let w: World;
const as = (ctx: unknown) => requireAdminContext.mockResolvedValue(ctx);
const keys = async () => renderToStaticMarkup((await KeysRoute({ searchParams: Promise.resolve({}) })) as ReactElement);

beforeEach(() => {
  vi.clearAllMocks();
  __resetWorkKeyCaches();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld(new Date().toISOString());
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  as(PEOPLE.nina);
  sessionSignedInAt.mockResolvedValue({ userId: NINA, at: new Date() });
});
afterEach(() => vi.unstubAllEnvs());

describe("with the switch off", () => {
  it.each([
    ["WORK_KEYS_ENABLED off", { WORK_KEYS_ENABLED: "" }],
    ["WORK_ENABLED off", { WORK_ENABLED: "" }],
  ])("the page is not found, before the session is read (%s)", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    await expect(keys()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(requireAdminContext).not.toHaveBeenCalled();
  });
});

describe("Work keys", () => {
  it("shows an owner their keys and everyone's in Lumen", async () => {
    await storedKey(w.control, NINA, LUMEN_US, { name: "Laptop" });
    await storedKey(w.control, SAM, LUMEN_US, { name: "Desk", app: "cursor", access: "read" });
    const page = await keys();
    expect(page).toContain("Work keys");
    expect(page).toContain("Make a key");
    expect(page).toContain("“Laptop”");
    expect(page).toContain("Everyone&#x27;s keys in Lumen");
    expect(page).toContain("sam&#x27;s “Desk”");
    expect(page).toContain("When someone leaves, revoke their keys here.");
  });

  it("shows a member only their own keys", async () => {
    await storedKey(w.control, NINA, LUMEN_US, { name: "Laptop" });
    as(PEOPLE.sam);
    const page = await keys();
    expect(page).toContain("You have no keys here yet.");
    expect(page).not.toContain("Laptop");
    expect(page).not.toContain("Everyone&#x27;s keys");
    expect(page).toContain("Your keys see Lumen Notes tasks only, as you do.");
  });
});
