import { afterEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ requireAdminContext: vi.fn(async () => ({ tenantId: "ten_acme", region: "us", source: "admin", userId: "usr_admin", role: "admin" })) }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ readRaiseDoc: vi.fn(async () => ({ id: "rd_abcdefghijkl" })) }));
vi.mock("@/lib/raise/docs/store", () => store);
const api = vi.hoisted(() => ({ deckView: vi.fn(async () => ({ id: "rd_abcdefghijkl" })) }));
vi.mock("@/lib/raise/docs/adminApi", () => api);
vi.mock("@/components/admin/raise-deck/DeckStudio", () => ({ DeckStudio: () => null }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); } }));

const { default: RaiseDeckPage } = await import("./page");

afterEach(() => vi.unstubAllEnvs());

describe("the deck page", () => {
  it("opens the studio with the menu, so Insert a number and a slide's Needs know what the brand holds", async () => {
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    await RaiseDeckPage({ params: Promise.resolve({ docId: "rd_abcdefghijkl" }), searchParams: Promise.resolve({}) });
    expect(api.deckView).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "ten_acme" }), { id: "rd_abcdefghijkl" }, {}, undefined, { withMenu: true, withResults: true });
  });

  it("is not found while the Raise kit is off", async () => {
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    await expect(RaiseDeckPage({ params: Promise.resolve({ docId: "rd_abcdefghijkl" }), searchParams: Promise.resolve({}) })).rejects.toThrow("not found");
  });
});
