import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHART_TOKEN_TTL_MS, openChartToken, sealChartToken, type ChartRef } from "./chartToken";

// The chart link Google fetches: sealed, bound to its purpose, good for 15 minutes, and null for
// anything changed, old or sealed with another key. Every id is made up.

const REF: ChartRef = { tenantId: "ten_acme", region: "us", docId: "rd_abcdefabcdef", version: 3, slideId: "sl_00000001", blockId: "mb_aaaaaaaa", width: 760, height: 328 };
const NOW = new Date("2026-12-14T10:00:00.000Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);

beforeEach(() => vi.stubEnv("CONNECTORS_VAULT_KEY", "chart-token-test-root-0123456789abcdef"));
afterEach(() => vi.unstubAllEnvs());

describe("the chart token", () => {
  it("opens to the chart it names, and says nothing readable about the brand or the deck", () => {
    const token = sealChartToken(REF, NOW);
    expect(openChartToken(token, NOW)).toEqual(REF);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(token).not.toMatch(/acme|rd_|sl_|mb_/);
    expect(token.length).toBeLessThan(600);
  });

  it("stops working 15 minutes on", () => {
    const token = sealChartToken(REF, NOW);
    expect(openChartToken(token, later(CHART_TOKEN_TTL_MS - 1))).toEqual(REF);
    expect(openChartToken(token, later(CHART_TOKEN_TTL_MS))).toBeNull();
    // A token from the future (a clock moved back) is refused too.
    expect(openChartToken(sealChartToken(REF, later(60 * 60_000)), NOW)).toBeNull();
  });

  it("refuses a token with any part changed, cut or swapped", () => {
    const token = sealChartToken(REF, NOW);
    const parts = token.split(".");
    const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
    for (let i = 0; i < 3; i += 1) {
      const changed = parts.map((p, j) => (j === i ? flip(p) : p)).join(".");
      expect(openChartToken(changed, NOW), `part ${i}`).toBeNull();
    }
    const other = sealChartToken({ ...REF, tenantId: "ten_fernhill" }, NOW).split(".");
    expect(openChartToken([parts[0], other[1], parts[2]].join("."), NOW)).toBeNull();
    for (const bad of ["", "a.b", "a.b.c.d", `${token}.`, "x".repeat(2000), "a+b.c/d.e=f"]) expect(openChartToken(bad, NOW), bad).toBeNull();
  });

  it("refuses a token sealed with another root key, and opens none with no key set", () => {
    const token = sealChartToken(REF, NOW);
    vi.stubEnv("CONNECTORS_VAULT_KEY", "another-root-key-for-this-test-0123456789");
    expect(openChartToken(token, NOW)).toBeNull();
    vi.stubEnv("CONNECTORS_VAULT_KEY", "");
    expect(openChartToken(token, NOW)).toBeNull();
    expect(() => sealChartToken(REF, NOW)).toThrow();
  });

  it("never names anything but a deck's chart: wrong ids or sizes don't seal", () => {
    expect(() => sealChartToken({ ...REF, docId: "../../etc" }, NOW)).toThrow();
    expect(() => sealChartToken({ ...REF, width: 5000 }, NOW)).toThrow();
    expect(() => sealChartToken({ ...REF, region: "mars" as never }, NOW)).toThrow();
  });
});
