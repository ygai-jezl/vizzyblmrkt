import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import { isStoppedBrand, listOpenTenants } from "@/lib/tenant";

/**
 * Scheduled work runs for the brands that are running (Work task 81). A job that lists every brand
 * itself is how a stopped one would go on sending, posting and spending, so a job asks
 * listOpenTenants, and this scan fails on any other file in src that reaches for the whole
 * registry. The few that need to are named here, with what they do for a stopped brand.
 *
 * The TypeScript parser reads each file, so names in comments and strings never count. The tenant
 * layer is where the lists are made, and tests bring their own brands.
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const LISTS = new Set(["listAllTenants", "listTenantPage"]);

const NAMED: Readonly<Record<string, string>> = {
  "src/lib/email/delivery.ts": "a stopped brand's queue still does people's erase requests, and nothing else (OWED_JOB_TYPES)",
  "src/lib/lifecycle/runner.ts": "a stopped brand still tells its app who unsubscribed, brings records in line after an erase and clears typed details on time (settleStoppedBrand)",
  "src/lib/settings/eraseArchived.ts": "an owner's erase of a field's values is finished, whatever happened to the brand since",
  "src/lib/connectors/collect/tick.ts": "a stopped brand's shared connections end when their organisation ends them, and its unfinished erases go on; nothing is collected",
  "src/lib/publishers/tick.ts": "days past their 120 are still cleaned for every brand; only running ones are checked and read",
  "src/lib/loops/tick.ts": "reads the registry a page at a time, and passes over a stopped brand as it reaches it",
  "src/lib/sites/built/daily.ts": "a stopped brand's pages leave its own address here, when they couldn't as it was stopped",
  "src/lib/sites/pageCheckLane.ts": "reads the brands once for that pass and its own two checks, which take the running ones only",
  "src/lib/work/counted.ts": "counts what was used over past months, which a brand stopped since did use; it does nothing for any brand",
};

const isTest = (file: string) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.[cm]?[jt]sx?$/.test(name) && !/\.d\.[cm]?ts$/.test(name) && !isTest(name)) out.push(full);
  }
  return out;
}

/** The lists of every brand a file names in code, by any route: an import, a call or a type. */
function listsNamed(text: string, file = "file.ts"): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && LISTS.has(node.text)) found.add(node.text);
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && LISTS.has(node.argumentExpression.text)) found.add(node.argumentExpression.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found];
}

describe("jobs run for open brands only", () => {
  it("no file lists every brand but the ones named here, and each of those still does", () => {
    const users = sourceFiles(join(ROOT, "src"))
      .map((full) => ({ full, path: relative(ROOT, full).split(sep).join("/") }))
      .filter(({ path }) => !path.startsWith("src/lib/tenant/"))
      .filter(({ full, path }) => {
        const text = readFileSync(full, "utf8");
        return [...LISTS].some((l) => text.includes(l)) && listsNamed(text, path).length > 0;
      })
      .map(({ path }) => path)
      .sort();
    expect(users, "Take a job's brands from listOpenTenants, or name it above with what it still does for a stopped brand").toEqual(Object.keys(NAMED).sort());
  });

  it("sees a list however it is reached, and not in a comment", () => {
    expect(listsNamed('import { listAllTenants } from "@/lib/tenant";')).toEqual(["listAllTenants"]);
    expect(listsNamed('import { listAllTenants as all } from "@/lib/tenant"; await all();')).toEqual(["listAllTenants"]);
    expect(listsNamed('const m = await import("@/lib/tenant"); await m.listAllTenants();')).toEqual(["listAllTenants"]);
    expect(listsNamed('const { listTenantPage } = await import("@/lib/tenant/registry");')).toEqual(["listTenantPage"]);
    expect(listsNamed('tenants["listAllTenants"]()')).toEqual(["listAllTenants"]);
    expect(listsNamed('// listAllTenants\nconst s = "listAllTenants"; listOpenTenants();')).toEqual([]);
  });
});

describe("listOpenTenants", () => {
  const brand = (id: string, status?: string) => ({ id, region: "us", status }) as unknown as Tenant;

  it("leaves out stopped brands, and only those, from a list handed to it too", async () => {
    const open = await listOpenTenants(async () => [brand("ten_a", "active"), brand("ten_b", "suspended"), brand("ten_c", "trial")]);
    expect(open.map((t) => t.id)).toEqual(["ten_a", "ten_c"]);
  });

  it("says a brand is stopped by its status alone", () => {
    expect(isStoppedBrand({ status: "suspended" })).toBe(true);
    for (const status of ["active", "trial", null, undefined]) expect(isStoppedBrand({ status })).toBe(false);
  });
});
