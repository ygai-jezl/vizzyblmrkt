import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { coreSections, renderEnvFile, turnOnSwitches } from "../selfhost/envfile.mjs";
import { KEPT_OFF } from "../selfhost/spec.mjs";
import { BUDGET_BYTES, checkBudget, estimatePublished, ONE_VALUE_LIMIT, STEP_OUTPUT_LIMIT, yamlScalar } from "./apphosting-budget.mjs";
import { mergeApphosting } from "./apphosting-merge.mjs";
import { listedSwitches } from "./feature-switches.mjs";

// App Hosting hands a build's config to the rollout through a Cloud Build step output, which
// keeps only 51,200 bytes; past that the rollout runs with no settings (ADR-0047).

const yaml = createRequire(import.meta.url)("js-yaml");
const REPO = process.cwd();
const BASE = yaml.load(readFileSync(join(REPO, "apphosting.yaml"), "utf8"));
const KNOWN = listedSwitches(REPO).map((s: { name: string }) => s.name);

describe("yamlScalar, as App Hosting's publisher writes a value", () => {
  it("leaves a plain string plain", () => {
    for (const s of ["acme-prod", "https://app.example.com", "us-central1", "Acme Team <hi@acme.test>", "14.0.21", "-x", "A_ENABLED B_ENABLED"]) expect(yamlScalar(s), s).toBe(s);
  });

  it("double quotes what would read back as a bool, number or null", () => {
    for (const s of ["true", "false", "5051486", "0.5", "null", "yes", "Off", "1e3"]) expect(yamlScalar(s), s).toBe(JSON.stringify(s));
    expect(yamlScalar("")).toBe('""');
  });

  it("single quotes what can't be plain", () => {
    expect(yamlScalar("*")).toBe("'*'");
    expect(yamlScalar('{"projectId":"acme"}')).toBe('\'{"projectId":"acme"}\'');
    expect(yamlScalar("a: b")).toBe("'a: b'");
    expect(yamlScalar("it's ok")).toBe("it's ok");
    expect(yamlScalar("one #two")).toBe("'one #two'");
    expect(yamlScalar("@scope/pkg")).toBe("'@scope/pkg'");
    expect(yamlScalar(" padded")).toBe("' padded'");
  });

  it("writes line breaks as a literal block", () => {
    expect(yamlScalar("a\nb")).toBe("|-\n    a\n    b");
    expect(yamlScalar("a\nb\n")).toBe("|\n    a\n    b");
  });
});

describe("estimatePublished", () => {
  it("writes the config as the publisher does: runConfig, each entry with its source, Firebase's own entries, metadata", () => {
    const resolved = mergeApphosting(
      { runConfig: { cpu: 1 }, env: [{ variable: "GOOGLE_GENAI_USE_VERTEXAI", value: "true" }] },
      {
        runConfig: { minInstances: 1 },
        env: [
          { variable: "GOOGLE_CLOUD_PROJECT", value: "acme", availability: ["RUNTIME"] },
          { variable: "API_KEY", secret: "api-key", availability: ["RUNTIME"] },
        ],
      },
    );
    const { text, bytes, entries } = estimatePublished(resolved, { envName: "live", projectNumber: "123456789012" });
    expect(text).toBe(
      [
        "runConfig:",
        "  cpu: 1",
        "  memoryMiB: null",
        "  concurrency: null",
        "  maxInstances: null",
        "  minInstances: 1",
        "  vpcAccess: null",
        "  cpuAlwaysAllocated: null",
        "env:",
        "- variable: API_KEY",
        "  secret: projects/123456789012/secrets/api-key/versions/1",
        "  availability:",
        "  - RUNTIME",
        "  source: apphosting.live.yaml",
        "- variable: GOOGLE_CLOUD_PROJECT",
        "  value: acme",
        "  availability:",
        "  - RUNTIME",
        "  source: apphosting.live.yaml",
        "- variable: GOOGLE_GENAI_USE_VERTEXAI",
        '  value: "true"',
        "  availability:",
        "  - BUILD",
        "  - RUNTIME",
        "  source: apphosting.yaml",
        "- variable: FIREBASE_CONFIG",
        `  value: '{"databaseURL":"","projectId":"acme","storageBucket":"acme.firebasestorage.app"}'`,
        "  availability:",
        "  - BUILD",
        "  - RUNTIME",
        "  source: Firebase System",
        "- variable: FIREBASE_WEBAPP_CONFIG",
        `  value: '{"apiKey":"AIza${"x".repeat(35)}","appId":"1:123456789012:web:${"0".repeat(22)}","authDomain":"acme.firebaseapp.com","databaseURL":"","messagingSenderId":"123456789012","projectId":"acme","storageBucket":"acme.firebasestorage.app"}'`,
        "  availability:",
        "  - BUILD",
        "  source: Firebase System",
        "metadata:",
        "  adapterPackageName: '@apphosting/adapter-nextjs'",
        "  adapterVersion: 14.0.21",
        "  framework: nextjs",
        "  frameworkVersion: 15.5.26",
        "",
      ].join("\n"),
    );
    expect(bytes).toBe(Buffer.byteLength(text));
    expect(entries).toBe(5);
  });
});

describe("checkBudget", () => {
  const settings = (env: Record<string, unknown>[]) => mergeApphosting(BASE, { env });
  const list = (value: string, availability = ["BUILD", "RUNTIME"]) => ({ variable: "SWITCHES_ON", value, availability });

  it("passes a deployment that lists its switches, and says how full it is", () => {
    const r = checkBudget(settings([list(KNOWN.slice(0, 5).join(" "))]), KNOWN, { envName: "live" });
    expect(r.problems).toEqual([]);
    expect(r.listNames).toBe(5);
    expect(r.limit).toBe(STEP_OUTPUT_LIMIT);
    expect(r.budget).toBe(BUDGET_BYTES);
  });

  it("fails past 80% of what a rollout can be handed, as one entry per switch got", () => {
    // A deployment's own settings, and an entry for each switch.
    const own = Array.from({ length: 60 }, (_, i) => ({ variable: `SETTING_${i}`, value: "https://app.example.com/x", availability: ["RUNTIME"] }));
    const one = KNOWN.map((name) => ({ variable: name, value: "true", availability: ["RUNTIME"] }));
    const r = checkBudget(settings([...own, ...one]), KNOWN, { envName: "live" });
    expect(r.bytes).toBeGreaterThan(BUDGET_BYTES);
    expect(r.problems.join(" ")).toContain("over the 40,960 byte budget");
  });

  it("fails on a name that isn't a switch, a piece that isn't a name, and a switch both listed and held off", () => {
    const [a, b] = KNOWN as [string, string];
    const r = checkBudget(settings([list(`${a} ${b} NOT_A_SWITCH_ENABLED x-y`), { variable: b, value: "false", availability: ["RUNTIME"] }]), KNOWN);
    expect(r.problems).toEqual([
      expect.stringContaining("something that isn't a switch (not in src/lib/switches/switches.json), which stay off: NOT_A_SWITCH_ENABLED."),
      expect.stringContaining("pieces that aren't names: x-y."),
      expect.stringContaining(`held off by an entry of their own (the entry wins): ${b}.`),
    ]);
  });

  it("notes a switch on twice, and fails a NEXT_PUBLIC switch listed without BUILD", () => {
    const [a] = KNOWN as [string];
    const pub = KNOWN.find((n) => n.startsWith("NEXT_PUBLIC_"))!;
    const r = checkBudget(settings([list(`${a} ${pub}`, ["RUNTIME"]), { variable: a, value: "true", availability: ["RUNTIME"] }]), KNOWN);
    expect(r.notes).toEqual([expect.stringContaining(`On twice, in SWITCHES_ON and by an entry of their own: ${a}.`)]);
    expect(r.problems).toEqual([expect.stringContaining(`lacks BUILD availability, so these never reach the page: ${pub}.`)]);
  });

  it("fails a list longer than Cloud Run takes for one value", () => {
    const long = Array.from({ length: 1200 }, (_, i) => `SOME_LONG_SWITCH_NAME_NUMBER_${i}_ENABLED`);
    const r = checkBudget(settings([list(long.join(" "))]), long);
    expect(r.listBytes).toBeGreaterThan(ONE_VALUE_LIMIT);
    expect(r.problems.join(" ")).toContain("over Cloud Run's 32,768 byte limit for one value");
  });
});

describe("the settings this repo ships", () => {
  it("leave the base file alone far inside the budget", () => {
    const r = checkBudget(mergeApphosting(BASE, null), KNOWN);
    expect(r.problems).toEqual([]);
    expect(r.bytes).toBeLessThan(BUDGET_BYTES / 4);
  });

  it("keep a self-hosted copy with every switch on inside the budget, as npm run selfhost writes it", () => {
    // The longest project id Google Cloud allows, every core section, and every switch turned on,
    // the kept-off ones too, as add-ons and owners turn them on.
    const project = "a-project-id-of-thirty-chars-x";
    const core = renderEnvFile(
      { project, envName: "live" },
      coreSections({ project, appUrl: `https://${project}.web.app`, adminEmail: "owner@example.com", tenantId: "ten_acme", region: "us", privacyUrl: "https://example.com/privacy", switches: KNOWN }),
    );
    const text = turnOnSwitches(core, Object.keys(KEPT_OFF)).text;
    const r = checkBudget(mergeApphosting(BASE, yaml.load(text)), KNOWN, { envName: "live" });
    expect(r.listNames).toBe(KNOWN.length);
    expect(r.problems).toEqual([]);
    // Room for the add-ons' own settings and secrets, and for many more switches.
    expect(r.bytes).toBeLessThan(BUDGET_BYTES / 2);
  });
});
