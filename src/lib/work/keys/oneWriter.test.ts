import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The one writer rule for K's Work slice (plan section 11): what a person's Work key reaches, and
 * the code a coding session runs through, never imports the learning loops' writers
 * (src/lib/loops/write and src/lib/loops/actions, loops step 4). A coding agent records and
 * suggests in Work; it never writes a learned rule. When step 4's own oneWriter test lands, it takes
 * these paths over. Paths that aren't there yet are scanned once they are.
 */

const ROOT = process.cwd();
const PATHS = [
  "src/lib/work/keys",
  "src/lib/work/keyTools.ts",
  "src/lib/work/sessions",
  "src/lib/connectors/mcp/server.ts",
  "src/app/api/mcp",
  "src/app/api/v2/work",
  "src/lib/tenant/workKeys.ts",
  "src/lib/tenant/workSessions.ts",
  "src/lib/tenant/workTranscripts.ts",
];
const SOURCE = /\.[cm]?[jt]sx?$/;
const BANNED = /(?:from\s*|import\s*\(\s*|require\s*\(\s*)["'](?:@\/lib\/loops\/|(?:\.\.?\/)+(?:[\w.-]+\/)*loops\/)(?:write|actions)(?:\/[^"']*)?["']/;

function files(path: string, out: string[] = []): string[] {
  const full = join(ROOT, path);
  if (!existsSync(full)) return out;
  if (statSync(full).isFile()) {
    // Tests are left out: they may name a banned path to prove the rule catches it.
    if (SOURCE.test(full) && !/\.test\.[cm]?[jt]sx?$/.test(full)) out.push(full);
    return out;
  }
  for (const name of readdirSync(full)) files(join(path, name), out);
  return out;
}

describe("the one writer rule for Work keys", () => {
  const scanned = PATHS.flatMap((p) => files(p));

  it("finds the key code it guards", () => {
    const names = scanned.map((f) => relative(ROOT, f).split(sep).join("/"));
    expect(names).toContain("src/lib/work/keys/auth.ts");
    expect(names).toContain("src/lib/tenant/workKeys.ts");
  });

  it("catches an import of the loops' writers in any form", () => {
    for (const line of ['import { x } from "@/lib/loops/write";', 'const a = await import("@/lib/loops/actions/propose");', 'import y from "../../loops/write";']) {
      expect(BANNED.test(line), line).toBe(true);
    }
    expect(BANNED.test('import { LOOPS } from "@/lib/loops/registry";')).toBe(false);
  });

  it.each(scanned.map((f) => [relative(ROOT, f), f]))("%s imports no loops writer", (_name, file) => {
    expect(BANNED.test(readFileSync(file, "utf8"))).toBe(false);
  });
});
