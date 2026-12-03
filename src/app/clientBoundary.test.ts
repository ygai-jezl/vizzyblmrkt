import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A server file under src/app (a page, layout or route without "use client") may render a client
 * component, but must never call a function or read a value from a "use client" module: on the
 * server it gets a client reference, not the value, and the page fails at runtime with "Attempted
 * to call X() from the server but X is on the client". Unit tests and the build don't catch it,
 * so this reads the imports. Components (PascalCase) and types are fine; anything else imported
 * from a client module belongs in a plain module both sides import.
 */

const ROOT = resolve(__dirname, "..", "..");
const SRC = join(ROOT, "src");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : filesUnder(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** "use client" as the module's first statement, after any comments. */
function isClient(source: string): boolean {
  const code = source.replace(/^\s*(\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)\s*/g, "").replace(/^(\s*(\/\*[\s\S]*?\*\/|\/\/[^\n]*\n))*/, "");
  return /^\s*["']use client["']/.test(code);
}

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Value names a module imports by name from each specifier (types and `import type` left out). */
function namedValueImports(source: string): Array<{ spec: string; names: string[] }> {
  const out: Array<{ spec: string; names: string[] }> = [];
  const re = /import\s+(type\s+)?(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*["']([^"']+)["']/g;
  for (const m of source.matchAll(re)) {
    if (m[1]) continue;
    const names = (m[3] ?? "")
      .split(",")
      .map((n) => n.trim())
      .filter((n) => n && !n.startsWith("type "))
      .map((n) => n.split(/\s+as\s+/)[0]!.trim());
    if (m[2]) names.push(m[2]);
    out.push({ spec: m[4]!, names });
  }
  return out;
}

const isComponentName = (name: string) => /^[A-Z][a-z0-9]/.test(name) && !/^[A-Z0-9_]+$/.test(name);

describe("server files under src/app take only components from client modules", () => {
  it("never imports a function or value from a \"use client\" module", () => {
    const clientCache = new Map<string, boolean>();
    const client = (path: string) => {
      if (!clientCache.has(path)) clientCache.set(path, isClient(readFileSync(path, "utf8")));
      return clientCache.get(path)!;
    };
    const problems: string[] = [];
    for (const file of filesUnder(join(SRC, "app"))) {
      const source = readFileSync(file, "utf8");
      if (isClient(source)) continue;
      for (const { spec, names } of namedValueImports(source)) {
        const target = resolveImport(file, spec);
        if (!target || !client(target)) continue;
        for (const name of names.filter((n) => !isComponentName(n))) {
          problems.push(`${relative(ROOT, file)} imports ${name} from ${relative(ROOT, target)}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("catches the shape that broke Who we watch", () => {
    const imports = namedValueImports('import { WhoWeWatchTabs, watchTabOf } from "@/components/admin/brand-kit/WhoWeWatchTabs";');
    expect(imports[0]!.names.filter((n) => !isComponentName(n))).toEqual(["watchTabOf"]);
    expect(isComponentName("WhoWeWatchTabs")).toBe(true);
    expect(isComponentName("WATCH_TABS")).toBe(false);
    expect(isClient('/** a note */\n"use client";\nexport const x = 1;')).toBe(true);
    expect(isClient('export const x = "use client";')).toBe(false);
  });
});
