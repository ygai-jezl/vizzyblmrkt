import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import { brandHasWhatsNew, brandHasWhatsNewBlock } from "./access";

const ctx = { tenantId: "ten_A" };
const brand = (grantedFeatures: string[]) => vi.fn(async () => ({ grantedFeatures }) as unknown as Tenant);

beforeEach(() => {
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
  vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("brandHasWhatsNew", () => {
  it("is no with the switch off, without reading the brand", async () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    const load = brand(["whats_new"]);
    expect(await brandHasWhatsNew(ctx, load)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it("is the switch alone when nothing holds the feature back (a self-hosted copy)", async () => {
    const load = brand([]);
    expect(await brandHasWhatsNew(ctx, load)).toBe(true);
    expect(load).not.toHaveBeenCalled();
  });

  it("is yes only for a granted brand while whats_new is granted only", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitors,whats_new");
    expect(await brandHasWhatsNew(ctx, brand(["whats_new"]))).toBe(true);
    expect(await brandHasWhatsNew(ctx, brand(["competitors"]))).toBe(false);
    expect(await brandHasWhatsNew(ctx, vi.fn(async () => null))).toBe(false);
  });

  it("answers no when the brand can't be read", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "whats_new");
    expect(await brandHasWhatsNew(ctx, vi.fn(async () => Promise.reject(new Error("down"))))).toBe(false);
  });
});

describe("brandHasWhatsNewBlock", () => {
  it("needs both switches and the brand's access", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "whats_new");
    expect(await brandHasWhatsNewBlock(ctx, brand(["whats_new"]))).toBe(true);
    expect(await brandHasWhatsNewBlock(ctx, brand([]))).toBe(false);
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    expect(await brandHasWhatsNewBlock(ctx, brand(["whats_new"]))).toBe(false);
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "false");
    expect(await brandHasWhatsNewBlock(ctx, brand(["whats_new"]))).toBe(false);
  });
});
