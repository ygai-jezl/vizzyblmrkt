import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Next inlines next.config.ts's `env` values (BUILD_COMMIT, BUILD_REPO, BUILD_BRANCH, BUILD_FROM and
 * BUILD_SWITCHES) into every bundle that reads them, so the one file that reads them,
 * src/lib/work/delivery/copy.ts, must never reach the browser. This walks the imports of every
 * "use client" module under src, directly and through other modules, and fails when copy.ts is
 * among them. Type-only imports bundle nothing, so they are left out; dynamic imports count.
 */

const ROOT = resolve(__dirname, "..", "..", "..", "..");
const SRC = join(ROOT, "src");
const COPY = join(SRC, "lib", "work", "delivery", "copy.ts");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : filesUnder(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

/** "use client" as the module's first statement, after any comments. */
export function isClient(source: string): boolean {
  const code = source.replace(/^(\s*(\/\*[\s\S]*?\*\/|\/\/[^\n]*\n))*/, "");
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

/** The specifiers a module imports code from: imports and re-exports that aren't type only, and import(). */
export function codeImports(fileName: string, source: string): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const specs: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const typeOnly =
        clause?.isTypeOnly === true ||
        (clause !== undefined &&
          !clause.name &&
          clause.namedBindings !== undefined &&
          ts.isNamedImports(clause.namedBindings) &&
          clause.namedBindings.elements.length > 0 &&
          clause.namedBindings.elements.every((e) => e.isTypeOnly));
      if (!typeOnly) specs.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.isTypeOnly) specs.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      specs.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specs;
}

const edgeCache = new Map<string, string[]>();

/** The files a file imports code from, resolved, read once. */
function edges(file: string, read: (path: string) => string): string[] {
  if (!edgeCache.has(file)) edgeCache.set(file, codeImports(file, read(file)).flatMap((spec) => resolveImport(file, spec) ?? []));
  return edgeCache.get(file)!;
}

/** Every file reachable from `start` through code imports, with the path that first reached each. */
function reach(start: string, read: (path: string) => string): Map<string, string[]> {
  const seen = new Map<string, string[]>([[start, [start]]]);
  const queue = [start];
  while (queue.length) {
    const file = queue.shift()!;
    for (const target of edges(file, read)) {
      if (seen.has(target)) continue;
      seen.set(target, [...seen.get(file)!, target]);
      queue.push(target);
    }
  }
  return seen;
}

describe("this copy's build values stay on the server", () => {
  const cache = new Map<string, string>();
  const read = (path: string) => {
    if (!cache.has(path)) cache.set(path, readFileSync(path, "utf8"));
    return cache.get(path)!;
  };
  const clients = filesUnder(SRC).filter((f) => isClient(read(f)));

  it("no \"use client\" module reaches delivery/copy.ts, directly or through others", () => {
    expect(existsSync(COPY)).toBe(true);
    expect(clients.length).toBeGreaterThan(100);
    const problems: string[] = [];
    const all = new Set<string>();
    for (const client of clients) {
      const reached = reach(client, read);
      for (const f of reached.keys()) all.add(f);
      const path = reached.get(COPY);
      if (path) problems.push(path.map((p) => relative(ROOT, p)).join(" -> "));
    }
    expect(problems).toEqual([]);
    // The walk follows @/ and relative imports into the libraries: a client module reaches Work's types.
    expect(all.has(join(SRC, "lib", "work", "types.ts"))).toBe(true);
  });

  it("follows imports through other modules, and leaves type-only imports out", () => {
    expect(codeImports("a.ts", 'import { x } from "./b";\nexport * from "./c";\nconst d = () => import("./d");')).toEqual(["./b", "./c", "./d"]);
    expect(codeImports("a.ts", 'import type { X } from "./b";\nimport { type Y } from "./c";\nexport type { Z } from "./d";')).toEqual([]);
    expect(codeImports("a.tsx", 'import { type Y, z } from "./c";\nimport "./side";')).toEqual(["./c", "./side"]);
    expect(isClient('/** a note */\n"use client";\nexport const x = 1;')).toBe(true);
    expect(isClient('export const x = "use client";')).toBe(false);
  });
});
