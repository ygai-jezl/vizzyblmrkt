import { afterEach, describe, expect, it, vi } from "vitest";
import { register } from "./instrumentation";
import { SWITCH_NAMES } from "./lib/switches/names";

const [a, b] = SWITCH_NAMES as [string, string];

describe("register (server start)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("turns on the switches SWITCHES_ON lists, and only real switches", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv(a, "");
    vi.stubEnv(b, "false");
    vi.stubEnv("SWITCHES_ON", `${a} ${b} NOT_A_SWITCH_ENABLED`);
    await register();
    expect(process.env[a]).toBe("true");
    expect(process.env[b], "an explicit entry wins").toBe("false");
    expect(process.env.NOT_A_SWITCH_ENABLED).toBeUndefined();
    expect(log).toHaveBeenCalledWith(`[switches] 1 on from SWITCHES_ON; held off by their own entry: ${b}; not switches, left off: NOT_A_SWITCH_ENABLED`);
  });

  it("counts a listed switch already on, as next.config.ts leaves NEXT_PUBLIC ones when next start loads it", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv(a, "");
    vi.stubEnv(b, "true");
    vi.stubEnv("SWITCHES_ON", `${a} ${b}`);
    await register();
    expect(log).toHaveBeenCalledWith("[switches] 2 on from SWITCHES_ON");
  });

  it("does nothing outside Node.js", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    vi.stubEnv(a, "");
    vi.stubEnv("SWITCHES_ON", a);
    await register();
    expect(process.env[a]).toBe("");
  });
});
