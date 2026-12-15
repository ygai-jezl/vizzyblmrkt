import { afterEach, describe, expect, it, vi } from "vitest";
import { isBase44ConnectEnabled, isBase44McpEnabled } from "./flags";

// Built with Base44 and YouGrow inside Base44's AI: each on only at exactly "true", with what it needs.

afterEach(() => vi.unstubAllEnvs());

const NOT_ON = ["", "TRUE", "True", "1", "yes", "true ", " true"];

function allOn() {
  for (const v of ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "BASE44_MCP_ENABLED"]) vi.stubEnv(v, "true");
}

describe("BASE44_MCP_ENABLED", () => {
  it("is on only at exactly true, with Built with Base44 and the Sites server on", () => {
    allOn();
    expect(isBase44McpEnabled()).toBe(true);
    for (const v of NOT_ON) {
      vi.stubEnv("BASE44_MCP_ENABLED", v);
      expect(isBase44McpEnabled(), JSON.stringify(v)).toBe(false);
    }
  });

  it("is off when anything it needs is off", () => {
    for (const need of ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED"]) {
      allOn();
      vi.stubEnv(need, "");
      expect(isBase44McpEnabled(), need).toBe(false);
      vi.unstubAllEnvs();
    }
  });

  it("leaves Built with Base44 alone", () => {
    allOn();
    vi.stubEnv("BASE44_MCP_ENABLED", "");
    expect(isBase44ConnectEnabled()).toBe(true);
  });
});
