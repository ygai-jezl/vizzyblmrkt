import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { entryMap } from "../selfhost/envfile.mjs";
import { packDifferences, packSwitches } from "./pack-switches.mjs";

// npm run switches:pack moves a deployment's "true" switch entries into SWITCHES_ON (ADR-0047).

const yaml = createRequire(import.meta.url)("js-yaml");
const KNOWN = ["A_ENABLED", "B_ENABLED", "C_ENABLED", "NEXT_PUBLIC_D_ENABLED", "E_ENABLED", "F_ENABLED"];
const BASE = { env: [{ variable: "GOOGLE_GENAI_USE_VERTEXAI", value: "true" }] };

const FILE = `# A deployment's settings.

runConfig:
  minInstances: 1

env:
  - variable: GOOGLE_CLOUD_PROJECT
    value: acme-live
    availability:
      - RUNTIME

  # == Group one ==
  # Both on since the launch.
  - variable: E_ENABLED
    value: "true"
    availability:
      - RUNTIME
  - variable: NEXT_PUBLIC_D_ENABLED
    value: "true"
    availability:
      - BUILD
      - RUNTIME

  # Held off until the vendor signs (a note to keep).
  - variable: B_ENABLED
    value: "false"
    availability:
      - RUNTIME
  - variable: A_ENABLED
    value: "true"
    availability:
      - RUNTIME

  # Read at build as well, so it keeps its own entry.
  - variable: C_ENABLED
    value: "true"
    availability:
      - BUILD
      - RUNTIME
  - variable: OLD_THING_ENABLED
    value: "true"
    availability:
      - RUNTIME
`;

describe("packSwitches", () => {
  const r = packSwitches(FILE, KNOWN);

  it('moves each "true" switch entry into one list, in the switch list\'s order', () => {
    expect(r.moved).toEqual(["E_ENABLED", "NEXT_PUBLIC_D_ENABLED", "A_ENABLED"]);
    const env = entryMap(r.text);
    expect(env.get("SWITCHES_ON")).toMatchObject({ value: "A_ENABLED NEXT_PUBLIC_D_ENABLED E_ENABLED", availability: ["BUILD", "RUNTIME"] });
    for (const name of r.moved) expect(env.has(name), name).toBe(false);
    expect(r.text).toContain("  - variable: SWITCHES_ON\n    value: >-\n      A_ENABLED\n      NEXT_PUBLIC_D_ENABLED\n      E_ENABLED\n");
  });

  it("keeps holds, other settings, and switches it can't move as they are, and says why", () => {
    const env = entryMap(r.text);
    expect(env.get("B_ENABLED")?.value).toBe("false");
    expect(env.get("GOOGLE_CLOUD_PROJECT")?.value).toBe("acme-live");
    expect(env.get("C_ENABLED")).toMatchObject({ value: "true", availability: ["BUILD", "RUNTIME"] });
    expect(r.stayed).toEqual([
      { name: "C_ENABLED", why: "available at BUILD, RUNTIME, where SWITCHES_ON gives RUNTIME" },
      { name: "OLD_THING_ENABLED", why: "not in the switch list: nothing reads it, so it can go by hand" },
    ]);
  });

  it("drops a comment only when every entry it sits above has gone", () => {
    expect(r.text).not.toContain("Both on since the launch.");
    expect(r.text).not.toContain("== Group one ==");
    expect(r.text).toContain("# Held off until the vendor signs (a note to keep).");
    expect(r.text).toContain("# Read at build as well, so it keeps its own entry.");
    expect(r.text).toContain("# A deployment's settings.");
    expect(r.commentLines).toBe(2);
    expect(r.text).not.toMatch(/\n[ \t]*\n[ \t]*\n/);
  });

  it("changes nothing the backend gets, and a second run changes nothing", () => {
    expect(packDifferences(BASE, yaml.load(FILE), yaml.load(r.text), KNOWN)).toEqual([]);
    const again = packSwitches(r.text, KNOWN);
    expect(again.moved).toEqual([]);
    expect(again.text).toBe(r.text);
  });

  it("adds to a list the file already has, in place, keeping its order", () => {
    const withList = FILE.replace(
      "env:\n",
      "env:\n  - variable: SWITCHES_ON\n    value: >-\n      F_ENABLED\n      E_ENABLED\n    availability:\n      - BUILD\n      - RUNTIME\n\n",
    );
    const p = packSwitches(withList, KNOWN);
    const env = entryMap(p.text);
    expect(env.get("SWITCHES_ON")?.value).toBe("F_ENABLED E_ENABLED NEXT_PUBLIC_D_ENABLED A_ENABLED");
    expect(p.text.indexOf("variable: SWITCHES_ON")).toBeLessThan(p.text.indexOf("variable: GOOGLE_CLOUD_PROJECT"));
    expect(packDifferences(BASE, yaml.load(withList), yaml.load(p.text), KNOWN)).toEqual([]);
  });

  it('with dropOff, drops "false" switch entries too, which changes nothing real', () => {
    const p = packSwitches(FILE, KNOWN, { dropOff: true });
    expect(p.dropped).toEqual(["B_ENABLED"]);
    expect(entryMap(p.text).has("B_ENABLED")).toBe(false);
    expect(packDifferences(BASE, yaml.load(FILE), yaml.load(p.text), KNOWN)).toEqual([]);
  });

  it("refuses a file that defines a variable twice", () => {
    expect(() => packSwitches(`${FILE}  - variable: A_ENABLED\n    value: "false"\n`, KNOWN)).toThrow("Defined more than once (App Hosting takes the last): A_ENABLED.");
  });
});

describe("packDifferences", () => {
  it("reports a switch the packed file would turn off", () => {
    const packed = packSwitches(FILE, KNOWN).text.replace("      A_ENABLED\n", "");
    expect(packDifferences(BASE, yaml.load(FILE), yaml.load(packed), KNOWN).map((c) => [c.kind, c.key])).toEqual([["removed", "A_ENABLED"]]);
  });
});
