import { describe, expect, it } from "vitest";
import { expandSwitches, isBuiltInSwitch, parseSwitchList, switchOnIn, SWITCH_LIST_VARIABLE } from "./expand.mjs";

const KNOWN = ["A_ENABLED", "B_ENABLED", "C_ENABLED", "NEXT_PUBLIC_D_ENABLED"];

describe("parseSwitchList", () => {
  it("reads names separated by spaces, commas or new lines, each once, in order", () => {
    expect(parseSwitchList(" A_ENABLED,B_ENABLED\n  C_ENABLED  A_ENABLED ,, ")).toEqual({ names: ["A_ENABLED", "B_ENABLED", "C_ENABLED"], invalid: [] });
  });

  it("reads the space separated value a YAML folded block gives", () => {
    // `value: >-` with one name per line arrives as one line joined by spaces.
    expect(parseSwitchList("A_ENABLED B_ENABLED").names).toEqual(["A_ENABLED", "B_ENABLED"]);
  });

  it("reports pieces that are no variable name", () => {
    expect(parseSwitchList("A_ENABLED a_enabled B-ENABLED X=1")).toEqual({ names: ["A_ENABLED"], invalid: ["a_enabled", "B-ENABLED", "X=1"] });
  });

  it("gives nothing for an unset, empty or non string value", () => {
    for (const value of [undefined, "", "   ", null, 3]) expect(parseSwitchList(value)).toEqual({ names: [], invalid: [] });
  });
});

describe("expandSwitches", () => {
  it('turns each known listed switch on as the exact string "true"', () => {
    const env: Record<string, string | undefined> = { [SWITCH_LIST_VARIABLE]: "A_ENABLED NEXT_PUBLIC_D_ENABLED" };
    const result = expandSwitches(env, KNOWN);
    expect(result).toEqual({ set: ["A_ENABLED", "NEXT_PUBLIC_D_ENABLED"], kept: [], unknown: [], invalid: [] });
    expect(env.A_ENABLED).toBe("true");
    expect(env.NEXT_PUBLIC_D_ENABLED).toBe("true");
    expect(env.B_ENABLED).toBeUndefined();
  });

  it("never overwrites a variable that has a value, so an explicit entry wins", () => {
    const env: Record<string, string | undefined> = { [SWITCH_LIST_VARIABLE]: "A_ENABLED B_ENABLED", A_ENABLED: "false", B_ENABLED: "true" };
    expect(expandSwitches(env, KNOWN)).toEqual({ set: [], kept: ["A_ENABLED", "B_ENABLED"], unknown: [], invalid: [] });
    expect(env.A_ENABLED).toBe("false");
  });

  it("treats an empty variable as unset", () => {
    const env: Record<string, string | undefined> = { [SWITCH_LIST_VARIABLE]: "A_ENABLED", A_ENABLED: "" };
    expect(expandSwitches(env, KNOWN).set).toEqual(["A_ENABLED"]);
    expect(env.A_ENABLED).toBe("true");
  });

  it("leaves names that are no switch alone, so the list can't set other settings", () => {
    const env: Record<string, string | undefined> = { [SWITCH_LIST_VARIABLE]: "A_ENABLED NODE_OPTIONS A_ENABLD lower" };
    expect(expandSwitches(env, KNOWN)).toEqual({ set: ["A_ENABLED"], kept: [], unknown: ["NODE_OPTIONS", "A_ENABLD"], invalid: ["lower"] });
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.A_ENABLD).toBeUndefined();
  });

  it("changes nothing without a list", () => {
    const env: Record<string, string | undefined> = { A_ENABLED: "true" };
    expect(expandSwitches(env, KNOWN)).toEqual({ set: [], kept: [], unknown: [], invalid: [] });
    expect(env).toEqual({ A_ENABLED: "true" });
  });

  it("gives the same result when run twice (build, then server start)", () => {
    const env: Record<string, string | undefined> = { [SWITCH_LIST_VARIABLE]: "A_ENABLED" };
    expandSwitches(env, KNOWN);
    expect(expandSwitches(env, KNOWN)).toEqual({ set: [], kept: ["A_ENABLED"], unknown: [], invalid: [] });
    expect(env.A_ENABLED).toBe("true");
  });
});

describe("switchOnIn", () => {
  const entries = (pairs: Record<string, string>) => new Map(Object.entries(pairs).map(([k, value]) => [k, { value }]));

  it("is on when the list names it and there is no entry of its own", () => {
    expect(switchOnIn(entries({ SWITCHES_ON: "A_ENABLED B_ENABLED" }), "B_ENABLED")).toBe(true);
    expect(switchOnIn(entries({ SWITCHES_ON: "A_ENABLED" }), "C_ENABLED")).toBe(false);
  });

  it("lets an entry of its own decide", () => {
    expect(switchOnIn(entries({ SWITCHES_ON: "A_ENABLED", A_ENABLED: "false" }), "A_ENABLED")).toBe(false);
    expect(switchOnIn(entries({ A_ENABLED: "true" }), "A_ENABLED")).toBe(true);
    expect(switchOnIn(entries({ SWITCHES_ON: "A_ENABLED", A_ENABLED: "" }), "A_ENABLED")).toBe(true);
  });

  it("is off with no entries at all", () => {
    expect(switchOnIn(new Map(), "A_ENABLED")).toBe(false);
  });
});

describe("isBuiltInSwitch", () => {
  it("is true only for NEXT_PUBLIC_* switches, the ones turned on at build as well", () => {
    expect(isBuiltInSwitch("NEXT_PUBLIC_D_ENABLED")).toBe(true);
    expect(isBuiltInSwitch("A_ENABLED")).toBe(false);
    expect(KNOWN.filter(isBuiltInSwitch)).toEqual(["NEXT_PUBLIC_D_ENABLED"]);
  });
});
