import { describe, expect, it } from "vitest";
import { buildSwitchLine, expandSwitches, isBuiltInSwitch, parseSwitchList, switchOnIn, SWITCH_LIST_VARIABLE } from "./expand.mjs";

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

describe("buildSwitchLine", () => {
  const LISTED = new Set(["A_ENABLED", "NEXT_PUBLIC_D_ENABLED", "NEXT_PUBLIC_E_ENABLED", "NEXT_PUBLIC_F_ENABLED"]);
  const PUBLIC = [...LISTED].filter(isBuiltInSwitch);

  it("counts the NEXT_PUBLIC switches it turned on, and says the server turns on the rest", () => {
    const env: Record<string, string | undefined> = { SWITCHES_ON: "A_ENABLED NEXT_PUBLIC_D_ENABLED NEXT_PUBLIC_E_ENABLED" };
    expect(buildSwitchLine(env, expandSwitches(env, PUBLIC), LISTED)).toBe("[build] 2 NEXT_PUBLIC switches on from SWITCHES_ON; 1 more when the server starts");
  });

  it("counts those an earlier process already turned on, as App Hosting's adapter does before next build", () => {
    const env: Record<string, string | undefined> = { SWITCHES_ON: "NEXT_PUBLIC_D_ENABLED NEXT_PUBLIC_E_ENABLED" };
    expandSwitches(env, PUBLIC);
    // The build loads next.config again with both already "true".
    const again = expandSwitches(env, PUBLIC);
    expect(again.set).toEqual([]);
    expect(buildSwitchLine(env, again, LISTED)).toBe("[build] 2 NEXT_PUBLIC switches on from SWITCHES_ON");
  });

  it("names a listed switch held off by its own entry, and names that aren't switches", () => {
    const env: Record<string, string | undefined> = { SWITCHES_ON: "NEXT_PUBLIC_D_ENABLED NEXT_PUBLIC_F_ENABLED TYPO_ENABLED", NEXT_PUBLIC_F_ENABLED: "false" };
    expect(buildSwitchLine(env, expandSwitches(env, PUBLIC), LISTED)).toBe(
      "[build] 1 NEXT_PUBLIC switches on from SWITCHES_ON; held off by their own entry: NEXT_PUBLIC_F_ENABLED; not switches, left off: TYPO_ENABLED",
    );
  });

  it("says nothing when the list turns on no NEXT_PUBLIC switch and holds nothing odd", () => {
    const env: Record<string, string | undefined> = { SWITCHES_ON: "A_ENABLED" };
    expect(buildSwitchLine(env, expandSwitches(env, PUBLIC), LISTED)).toBe(null);
  });
});
