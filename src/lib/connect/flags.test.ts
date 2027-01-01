import { afterEach, describe, expect, it, vi } from "vitest";
import { isBase44ConnectEnabled, isBase44McpEnabled, isLovableConnectEnabled, isLovableMcpEnabled } from "./flags";

// Built with Base44 or Lovable, and YouGrow inside each one's AI: each on only at exactly "true", with what it needs.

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

describe("LOVABLE_MCP_ENABLED", () => {
  const NEEDS = ["API_V2_ENABLED", "LOVABLE_CONNECT_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED"];
  const on = () => [...NEEDS, "LOVABLE_MCP_ENABLED"].forEach((v) => vi.stubEnv(v, "true"));

  it("is on only at exactly true, with Built with Lovable and the Sites server on, and asks nothing of apps signing in", () => {
    on();
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "");
    expect(isLovableMcpEnabled()).toBe(true);
    for (const v of NOT_ON) {
      vi.stubEnv("LOVABLE_MCP_ENABLED", v);
      expect(isLovableMcpEnabled(), JSON.stringify(v)).toBe(false);
    }
  });

  it("is off when anything it needs is off, and is no part of Base44's", () => {
    for (const need of NEEDS) {
      on();
      vi.stubEnv(need, "");
      expect(isLovableMcpEnabled(), need).toBe(false);
      vi.unstubAllEnvs();
    }
    on();
    expect(isBase44McpEnabled()).toBe(false);
    vi.unstubAllEnvs();
    allOn();
    expect(isLovableMcpEnabled()).toBe(false);
  });

  it("leaves Built with Lovable alone", () => {
    on();
    vi.stubEnv("LOVABLE_MCP_ENABLED", "");
    expect(isLovableConnectEnabled()).toBe(true);
  });
});
