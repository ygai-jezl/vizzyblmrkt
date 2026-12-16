import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { codeFeatureSwitches, listedSwitches, NOT_FEATURE_SWITCHES, switchReads } from "./feature-switches.mjs";
import { SWITCH_KINDS, SWITCH_REVIEW_DAYS, type SwitchKind } from "../../src/lib/switches/names";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml") as { load: (text: string) => unknown };

const ROOT = process.cwd();

/** A day as YYYY-MM-DD, in UTC. */
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/** What is wrong with a release switch's review date, seen from today; a past date is fine (the weekly retro lists it). */
function reviewProblem(review: unknown, today: Date): string | null {
  if (typeof review !== "string") return "a release switch needs a review date, YYYY-MM-DD";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(review) || dayOf(new Date(`${review}T00:00:00Z`)) !== review) return `${review} is not a real YYYY-MM-DD date`;
  const latest = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + SWITCH_REVIEW_DAYS));
  if (review > dayOf(latest)) return `${review} is more than ${SWITCH_REVIEW_DAYS} days after ${dayOf(today)}`;
  return null;
}

type Entry = { variable: string; value?: string; secret?: string; availability?: string[] };

/** The env entries of the public apphosting.yaml. */
function baseEntries(): Entry[] {
  const doc = yaml.load(readFileSync(join(ROOT, "apphosting.yaml"), "utf8")) as { env?: Entry[] };
  return doc.env ?? [];
}

/**
 * Settings the public apphosting.yaml may hold: the same for every deployment. Anything that
 * names one deployment belongs in apphosting.<environment>.yaml, and switches are turned on there
 * through SWITCHES_ON.
 */
const SHARED_SETTINGS = [
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GOOGLE_CLOUD_LOCATION",
  "NODE_OPTIONS",
  "SKIP_BUILD_CHECKS",
  "BRAND_BEST_OF_N_COUNT",
  "WAITLIST_ENGINE_PILOT_TENANTS",
  "BQ_DATASET_US",
  "BQ_DATASET_EU",
  "BQ_DATASET_ASIA",
];

describe("switchReads", () => {
  it("finds variables compared with the exact string true, either way round", () => {
    const text = [
      'return process.env.A_ENABLED === "true";',
      'if (process.env.B_ENABLED !== "true") return;',
      'const c = process.env.C_ENABLED == "true" && process.env.A_ENABLED === "true";',
      'const n = Number(process.env.D_COUNT); const e = process.env.E_MODE === "live";',
    ].join("\n");
    expect(switchReads(text)).toEqual(["A_ENABLED", "B_ENABLED", "C_ENABLED"]);
  });
});

describe("the switch list (src/lib/switches/switches.json)", () => {
  const listed = listedSwitches(ROOT);
  const names = listed.map((s) => s.name);
  const switches = codeFeatureSwitches(ROOT);

  it("finds the switches in the code (a sanity check on the scan)", () => {
    expect(switches.length).toBeGreaterThan(50);
    expect(switches).toContain("LIFECYCLE_ENABLED");
    expect(switches).toContain("LIFECYCLE_CONSENT_AT_SEND");
    for (const name of Object.keys(NOT_FEATURE_SWITCHES)) expect(switches).not.toContain(name);
  });

  it("lists every switch the code reads (add a new switch here, in its group)", () => {
    expect(switches.filter((name) => !names.includes(name)), "switches the code reads that the list leaves out").toEqual([]);
  });

  it("lists no switch the code no longer reads", () => {
    expect(names.filter((name) => !switches.includes(name)), "switches nothing reads any more: take them out").toEqual([]);
  });

  it("lists each switch once", () => {
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });

  it("says, for each switch, its group, what it turns on and the day it was added", () => {
    const today = new Date().toISOString().slice(0, 10);
    const bad = listed.filter(
      (s) =>
        !/^[A-Z][A-Z0-9_]*$/.test(s.name) ||
        typeof s.group !== "string" ||
        !s.group.trim() ||
        typeof s.what !== "string" ||
        s.what.trim().length < 10 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(s.added) ||
        s.added > today,
    );
    expect(bad.map((s) => s.name)).toEqual([]);
  });

  it("keeps each group's switches together", () => {
    const seen: string[] = [];
    const split: string[] = [];
    for (const s of listed) {
      if (seen.at(-1) === s.group) continue;
      if (seen.includes(s.group)) split.push(`${s.name} (${s.group})`);
      seen.push(s.group);
    }
    expect(split, "put these with the rest of their group").toEqual([]);
  });

  it("gives each switch a kind, and only a release switch a review date, within 90 days of today (ADR-0048)", () => {
    const today = new Date();
    const problems = listed.flatMap((s) => {
      if (!SWITCH_KINDS.includes(s.kind as SwitchKind)) return [`${s.name}: its kind must be one of ${SWITCH_KINDS.join(", ")}`];
      if (s.kind !== "release") return s.review === undefined ? [] : [`${s.name}: only a release switch has a review date`];
      const problem = reviewProblem(s.review, today);
      return problem ? [`${s.name}: ${problem}`] : [];
    });
    expect(problems).toEqual([]);
  });

  it("reads a review date the same way every time, and never fails on one that has passed", () => {
    const on = new Date("2026-12-16T12:00:00Z");
    expect(reviewProblem("2026-01-01", on)).toBeNull();
    expect(reviewProblem("2027-03-16", on)).toBeNull();
    expect(reviewProblem("2027-03-17", on)).toMatch(/more than 90 days/);
    expect(reviewProblem("2027-02-30", on)).toMatch(/not a real/);
    expect(reviewProblem(undefined, on)).toMatch(/needs a review date/);
  });
});

describe("the public apphosting.yaml", () => {
  const entries = baseEntries();
  const byName = new Map(entries.map((e) => [e.variable, e]));
  const listed = new Set(listedSwitches(ROOT).map((s) => s.name));

  it("gives no switch an entry and turns none on: each deployment lists its own in SWITCHES_ON", () => {
    expect(entries.filter((e) => listed.has(e.variable)).map((e) => e.variable)).toEqual([]);
    expect(byName.has("SWITCHES_ON")).toBe(false);
  });

  it("refers to no secret, so a fork's first build never waits on one", () => {
    expect(entries.filter((e) => "secret" in e).map((e) => e.variable)).toEqual([]);
    expect(readFileSync(join(ROOT, "apphosting.yaml"), "utf8")).not.toMatch(/^\s*secret:/m);
  });

  it("holds no other settings than the ones every deployment shares", () => {
    const other = entries.filter((e) => !SHARED_SETTINGS.includes(e.variable)).map((e) => e.variable);
    expect(other, "these name one deployment: put them in apphosting.<environment>.yaml").toEqual([]);
  });

  it("gives the build its larger Node heap, for the build only", () => {
    const node = byName.get("NODE_OPTIONS");
    expect(node?.value).toMatch(/--max-old-space-size=\d+/);
    expect(node?.availability, "the running app keeps Node's own memory limits").toEqual(["BUILD"]);
  });

  it("skips next build's own type check and lint on App Hosting builds only", () => {
    const skip = byName.get("SKIP_BUILD_CHECKS");
    expect(skip?.value).toBe("true");
    expect(skip?.availability, "CI and local builds keep both checks; the running app never reads it").toEqual(["BUILD"]);
    const config = readFileSync(join(ROOT, "next.config.ts"), "utf8");
    expect(config).toMatch(/ignoreBuildErrors: process\.env\.SKIP_BUILD_CHECKS === "true"/);
    expect(config).toMatch(/ignoreDuringBuilds: process\.env\.SKIP_BUILD_CHECKS === "true"/);
  });

  it("defines each variable once", () => {
    const names = entries.map((e) => e.variable);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });
});
