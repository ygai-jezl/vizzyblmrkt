import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sourceFiles, stripComments } from "@/lib/ontology/storeScan";
import { isLoopsEnabled, isLoopsRetroOn } from "./flags";
import { LOOP_SWITCHES } from "./switches";
import { SWITCHES_BEFORE_LOOPS } from "./testing/switchesBeforeLoops";

/**
 * LOOPS_ENABLED, the learning loops' platform switch (learning loops step 5): off unless exactly
 * "true", listed off where every switch is, and read in one place only, so nothing else can turn
 * any of step 5 on.
 */

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const yaml = require("js-yaml") as { load: (text: string) => unknown };
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

afterEach(() => vi.unstubAllEnvs());

describe("LOOPS_ENABLED", () => {
  it("is off unless it is exactly true", () => {
    vi.stubEnv("LOOPS_ENABLED", "");
    expect(isLoopsEnabled()).toBe(false);
    for (const v of ["1", "yes", "TRUE", " true", "false"]) {
      vi.stubEnv("LOOPS_ENABLED", v);
      expect(isLoopsEnabled(), v).toBe(false);
    }
    vi.stubEnv("LOOPS_ENABLED", "true");
    expect(isLoopsEnabled()).toBe(true);
  });

  it("doesn't follow the image style switch, and image learning doesn't follow it", () => {
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    expect(isLoopsEnabled()).toBe(false);
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "false");
    vi.stubEnv("LOOPS_ENABLED", "true");
    expect(LOOP_SWITCHES.IMAGE_STYLE_VERSIONS_ENABLED()).toBe(false);
  });

  it("is listed off in apphosting.yaml for the server only, and empty in .env.example", () => {
    const doc = yaml.load(read("apphosting.yaml")) as { env?: Array<{ variable: string; value?: string; availability?: string[] }> };
    const entries = (doc.env ?? []).filter((e) => e.variable === "LOOPS_ENABLED");
    expect(entries).toEqual([{ variable: "LOOPS_ENABLED", value: "false", availability: ["RUNTIME"] }]);
    expect(read(".env.example")).toMatch(/^LOOPS_ENABLED=$/m);
  });

  it("is the platform's switch, not a loop's own: no learns line can name it, and it is new since the loops", () => {
    expect(Object.keys(LOOP_SWITCHES)).not.toContain("LOOPS_ENABLED");
    expect(SWITCHES_BEFORE_LOOPS).not.toContain("LOOPS_ENABLED");
  });

  it("is read once, in src/lib/loops/flags.ts, and nowhere else", () => {
    const reads = /process\.env(?:\.LOOPS_ENABLED\b|\[\s*["'`]LOOPS_ENABLED["'`]\s*\])/g;
    const readers = sourceFiles("src", ROOT).flatMap((file) => {
      const n = [...stripComments(read(file)).matchAll(reads)].length;
      return n ? [`${file} x${n}`] : [];
    });
    expect(readers).toEqual(["src/lib/loops/flags.ts x1"]);
    expect(read("src/lib/loops/flags.ts")).toContain('process.env.LOOPS_ENABLED === "true"');
  });
});

describe("LOOPS_RETRO_ENABLED, the weekly retro (learning loops step 6)", () => {
  it("is off unless it is exactly true, and follows neither loops switch", () => {
    vi.stubEnv("LOOPS_RETRO_ENABLED", "");
    expect(isLoopsRetroOn()).toBe(false);
    for (const v of ["1", "yes", "TRUE", " true", "false"]) {
      vi.stubEnv("LOOPS_RETRO_ENABLED", v);
      expect(isLoopsRetroOn(), v).toBe(false);
    }
    vi.stubEnv("LOOPS_ENABLED", "true");
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    expect(isLoopsRetroOn()).toBe(false);
    vi.stubEnv("LOOPS_ENABLED", "false");
    vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
    expect(isLoopsRetroOn()).toBe(true);
    expect(isLoopsEnabled()).toBe(false);
  });

  it("is listed off right after LOOPS_ENABLED, for the server only, and empty in .env.example after it", () => {
    const doc = yaml.load(read("apphosting.yaml")) as { env?: Array<{ variable: string; value?: string; availability?: string[] }> };
    const env = doc.env ?? [];
    expect(env.filter((e) => e.variable === "LOOPS_RETRO_ENABLED")).toEqual([{ variable: "LOOPS_RETRO_ENABLED", value: "false", availability: ["RUNTIME"] }]);
    expect(env.findIndex((e) => e.variable === "LOOPS_RETRO_ENABLED")).toBe(env.findIndex((e) => e.variable === "LOOPS_ENABLED") + 1);
    expect(read(".env.example")).toMatch(/^LOOPS_ENABLED=\n(?:#.*\n)+LOOPS_RETRO_ENABLED=$/m);
  });

  it("is not a loop's own switch, and is new since the loops", () => {
    expect(Object.keys(LOOP_SWITCHES)).not.toContain("LOOPS_RETRO_ENABLED");
    expect(SWITCHES_BEFORE_LOOPS).not.toContain("LOOPS_RETRO_ENABLED");
  });

  it("is read once, in src/lib/loops/flags.ts, and nowhere else", () => {
    const reads = /process\.env(?:\.LOOPS_RETRO_ENABLED\b|\[\s*["'`]LOOPS_RETRO_ENABLED["'`]\s*\])/g;
    const readers = sourceFiles("src", ROOT).flatMap((file) => {
      const n = [...stripComments(read(file)).matchAll(reads)].length;
      return n ? [`${file} x${n}`] : [];
    });
    expect(readers).toEqual(["src/lib/loops/flags.ts x1"]);
    expect(read("src/lib/loops/flags.ts")).toContain('process.env.LOOPS_RETRO_ENABLED === "true"');
  });
});

describe("the operator settings (./operators.ts)", () => {
  it("are empty in .env.example and named, with no value, in the apphosting.yaml comment", () => {
    const example = read(".env.example");
    const hosting = read("apphosting.yaml");
    for (const name of ["LOOPS_OPERATOR_EMAILS", "LOOPS_SOURCE_REPO"]) {
      expect(example, name).toMatch(new RegExp(`^${name}=$`, "m"));
      expect(hosting, name).toMatch(new RegExp(`^ {2}# {5}${name} {2,}\\S`, "m"));
      expect(hosting, name).not.toMatch(new RegExp(`variable: ${name}\\b`));
    }
  });

  it("say both are for the weekly retro too: who sees it, and the repo it reads", () => {
    const comment = (text: string, name: string, lead: RegExp) => {
      const lines = text.split("\n");
      const at = lines.findIndex((l) => lead.test(l) && l.includes(name));
      const out = [lines[at]!];
      for (let i = at + 1; i < lines.length && /^\s*#\s{20,}\S/.test(lines[i]!); i++) out.push(lines[i]!.replace(/^\s*#\s*/, ""));
      return out.join(" ").replace(/\s+/g, " ");
    };
    const hosting = read("apphosting.yaml");
    expect(comment(hosting, "LOOPS_OPERATOR_EMAILS", /^ {2}# {5}/)).toContain("weekly retro");
    expect(comment(hosting, "LOOPS_SOURCE_REPO", /^ {2}# {5}/)).toContain("weekly retro");
    const example = read(".env.example");
    const above = (name: string) => {
      const lines = example.split("\n");
      const at = lines.indexOf(`${name}=`);
      let i = at - 1;
      while (i >= 0 && lines[i]!.startsWith("#")) i--;
      return lines.slice(i + 1, at).join(" ");
    };
    expect(above("LOOPS_OPERATOR_EMAILS")).toContain("weekly retro");
    expect(above("LOOPS_SOURCE_REPO")).toContain("weekly retro");
  });
});
