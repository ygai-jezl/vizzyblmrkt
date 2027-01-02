import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";

/** What the answers start at: each source fills only its own, and one that fails fills nothing. */

const decks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/lib/raise/docs/store", () => ({ listRaiseDocs: decks.list }));
const map = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/brandMap/store", () => ({ decidedBrandMap: map.read }));

const { briefStart } = await import("./prefill");

const ctx: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "u_admin", role: "admin" };
const deck = (stage: string, over: Record<string, unknown> = {}) => ({ audience: "investor", stage, ...over });
const profile = (stage?: string) => ({ businessProfile: { status: "done", answers: { ...(stage ? { stage } : {}) }, rev: 1, startedAt: "2026-12-01T00:00:00.000Z" } }) as unknown as Pick<Tenant, "businessProfile">;
const start = (tenant: Partial<Tenant> | null = {}) => briefStart(ctx, tenant as Tenant | null);
const NOTHING = { round: null, sectors: [], country: null, stage: null, currency: "USD" };

beforeEach(() => {
  decks.list.mockReset().mockResolvedValue([]);
  map.read.mockReset().mockResolvedValue(null);
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("ONBOARDING_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("where the answers start", () => {
  it("starts empty when YouGrow knows nothing", async () => {
    expect(await start()).toEqual(NOTHING);
    expect(await start(null)).toEqual(NOTHING);
  });

  it("fills each answer from its own source alone", async () => {
    decks.list.mockResolvedValue([deck("pre_seed")]);
    expect(await start()).toEqual({ ...NOTHING, round: "pre_seed" });
    decks.list.mockResolvedValue([]);
    map.read.mockResolvedValue({ identity: { category: "Home refill delivery" } });
    expect(await start()).toEqual({ ...NOTHING, sectors: ["home"] });
    map.read.mockResolvedValue(null);
    expect(await start({ timeZone: "Europe/London" })).toEqual({ ...NOTHING, country: "GB", currency: "GBP" });
    expect(await start(profile("idea"))).toEqual({ ...NOTHING, stage: "idea" });
  });

  it("takes a round only when every investor deck is for it", async () => {
    // A fund's copy follows its main deck, and a lender's pack is no round.
    decks.list.mockResolvedValue([deck("seed"), deck("pre_seed", { fund: "Larch Capital" }), { audience: "lender", stage: "loan" }]);
    expect((await start()).round).toBe("seed");
    decks.list.mockResolvedValue([deck("seed"), deck("pre_seed")]);
    expect((await start()).round).toBeNull();
    decks.list.mockResolvedValue([deck("loan")]);
    expect((await start()).round).toBeNull();
  });

  it("knows an idea from a business that is running", async () => {
    expect((await start(profile("launched"))).stage).toBe("running");
    expect((await start(profile("established"))).stage).toBe("running");
    expect((await start(profile())).stage).toBeNull();
  });

  it("leaves out a source that is off, and one that fails, and keeps the rest", async () => {
    decks.list.mockResolvedValue([deck("seed")]);
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    vi.stubEnv("ONBOARDING_ENABLED", "false");
    expect(await start({ ...profile("idea"), timeZone: "Europe/London" })).toEqual({ ...NOTHING, country: "GB", currency: "GBP" });
    expect(decks.list).not.toHaveBeenCalled();

    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    decks.list.mockRejectedValue(new Error("down"));
    map.read.mockRejectedValue(new Error("down"));
    expect(await start({ timeZone: "America/New_York" })).toEqual({ ...NOTHING, country: "US" });
  });
});
