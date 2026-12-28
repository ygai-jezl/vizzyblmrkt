import { vi } from "vitest";

/** Every switch one number, one week needs (BRAND_RESULT_ENABLED, and the Insights page it is picked on), for tests. */
export const ONE_NUMBER_SWITCHES = [
  "NEXT_PUBLIC_NAV_V2_ENABLED",
  "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED",
  "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED",
  "NEXT_PUBLIC_NAV_V2_PHASE4_ENABLED",
  "NEXT_PUBLIC_INSIGHTS_HUB_ENABLED",
  "BRAND_RESULT_ENABLED",
] as const;

export function oneNumberOn(): void {
  for (const k of ONE_NUMBER_SWITCHES) vi.stubEnv(k, "true");
}
