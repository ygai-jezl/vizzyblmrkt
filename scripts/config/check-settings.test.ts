import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// npm run check:settings (ADR-0047): Node built-ins only, so a deployment's sync can run it.

const dir = mkdtempSync(join(tmpdir(), "check-settings-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const SCRIPT = join(process.cwd(), "scripts/config/check-settings.mjs");

function run(args: string[]) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (err) {
    const e = err as { status: number; stdout: string; stderr: string };
    return { code: e.status, out: `${e.stdout}${e.stderr}` };
  }
}

function overlay(name: string, text: string) {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

const entry = (name: string, value: string) => `  - variable: ${name}\n    value: "${value}"\n    availability:\n      - RUNTIME\n`;

describe("npm run check:settings", () => {
  it("passes the base file alone, and says how full it is", () => {
    const r = run(["--env", "live", "--overlay", "none"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("--env live: apphosting.yaml alone");
    expect(r.out).toMatch(/Published config: about [\d,]+ bytes in \d+ entries, \d+% of the 51,200 App Hosting can hand to a rollout \(budget 40,960\)\./);
    expect(r.out).toContain("OK.");
  });

  it("fails a name that isn't a switch, and with --hard only notes it", () => {
    const file = overlay("apphosting.live.yaml", "env:\n  - variable: SWITCHES_ON\n    value: >-\n      NOT_A_SWITCH_ENABLED\n    availability:\n      - BUILD\n      - RUNTIME\n");
    const strict = run(["--env", "live", "--overlay", file]);
    expect(strict.code).toBe(1);
    expect(strict.out).toContain("Problem: SWITCHES_ON names something that isn't a switch (not in src/lib/switches/switches.json), which stay off: NOT_A_SWITCH_ENABLED.");
    const hard = run(["--env", "live", "--overlay", file, "--hard"]);
    expect(hard.code).toBe(0);
    expect(hard.out).toContain("Note: SWITCHES_ON names something that isn't a switch");
  });

  it("fails past the budget, and with --hard only past 99% of the limit", () => {
    const big = (n: number) => overlay(`apphosting.big${n}.yaml`, `env:\n${Array.from({ length: n }, (_, i) => entry(`SETTING_${i}_ENABLED`, "true")).join("")}`);
    const over = run(["--env", "big", "--overlay", big(400)]);
    expect(over.code).toBe(1);
    expect(over.out).toContain("over the 40,960 byte budget");
    expect(run(["--env", "big", "--overlay", big(400), "--hard"]).code).toBe(0);
    const past = run(["--env", "big", "--overlay", big(480), "--hard"]);
    expect(past.code).toBe(1);
    expect(past.out).toContain("over 99% of the 51,200 App Hosting can hand to a rollout: past 51,200, the rollout runs with no settings at all.");
  });

  it("refuses a missing --env or overlay", () => {
    expect(run([]).code).toBe(2);
    expect(run(["--env", "live", "--overlay", join(dir, "nope.yaml")]).out).toContain("not found");
  });
});
