import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FakeFirestore } from "./fakeFirestore";

/**
 * Whether Firestore could answer every query a piece of code runs. It refuses one that needs a
 * composite index it doesn't have, and only once deployed: the emulator and the fake database serve
 * anything. So this notes each query as it is run, works out the index it needs, and looks for that
 * in firestore.indexes.json.
 *
 *   const runs: QueryRun[] = [];
 *   await theWork(indexCheckingFirestore(db, runs));
 *   expect(withNoIndex(runs)).toEqual([]);
 */
export interface QueryRun {
  collection: string;
  kind: "get" | "count" | "aggregate";
  where: Array<[field: string, op: string]>;
  orderBy: Array<[field: string, dir: "ASCENDING" | "DESCENDING"]>;
}

export function indexCheckingFirestore(db: FakeFirestore, runs: QueryRun[]): FakeFirestore {
  const query = (q: object, so: Omit<QueryRun, "kind">): object =>
    new Proxy(q, {
      get(target, prop) {
        const value = Reflect.get(target, prop) as unknown;
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const next = { ...so, where: [...so.where], orderBy: [...so.orderBy] };
          if (prop === "where") next.where.push([String(args[0]), String(args[1])]);
          if (prop === "orderBy") next.orderBy.push([String(args[0]), args[1] === "desc" ? "DESCENDING" : "ASCENDING"]);
          if (prop === "get" || prop === "count" || prop === "aggregate") runs.push({ ...next, kind: prop });
          const out = (value as (...a: unknown[]) => unknown).apply(target, args);
          return out && typeof out === "object" && "where" in out ? query(out, next) : out;
        };
      },
    });
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "collection") return (name: string) => query(target.collection(name), { collection: name, where: [], orderBy: [] });
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

const EQUALITY = new Set(["==", "in", "array-contains", "array-contains-any"]);
const FILE = JSON.parse(readFileSync(join(process.cwd(), "firestore.indexes.json"), "utf8")) as {
  indexes: Array<{ collectionGroup: string; queryScope: string; fields: Array<{ fieldPath: string; order?: string; arrayConfig?: string }> }>;
};

/**
 * The fields of the composite index a query needs: those it matches exactly, in any order, then
 * those it goes through in order. A range with no order goes up. Null when none is needed, for one
 * field alone, or for equality alone, however many fields.
 */
function indexFor(run: QueryRun): { exactly: string[]; then: string[] } | null {
  const exactly = [...new Set(run.where.filter(([, op]) => EQUALITY.has(op)).map(([field]) => field))];
  const ranges = [...new Set(run.where.filter(([, op]) => !EQUALITY.has(op)).map(([field]) => field))];
  const ordered = run.orderBy.filter(([field]) => field !== "__name__");
  const then = (ordered.length ? ordered : ranges.map((field) => [field, "ASCENDING"] as const)).map(([field, dir]) => `${field} ${dir}`);
  return !then.length || (!exactly.length && then.length === 1) ? null : { exactly, then };
}

function isIndexed(run: QueryRun): boolean {
  const needs = indexFor(run);
  if (!needs) return true;
  return FILE.indexes.some((index) => {
    if (index.queryScope !== "COLLECTION" || index.collectionGroup !== run.collection.split("/").at(-1)) return false;
    const first = index.fields.slice(0, needs.exactly.length).map((f) => f.fieldPath);
    const rest = index.fields.slice(needs.exactly.length).map((f) => `${f.fieldPath} ${f.order ?? f.arrayConfig}`);
    return needs.exactly.every((field) => first.includes(field)) && rest.join() === needs.then.join();
  });
}

/** Each query that Firestore would refuse, once, as "count of signups: tenantId ==, status ==, createdAt >=". */
export const withNoIndex = (runs: readonly QueryRun[]): string[] => [
  ...new Set(runs.filter((run) => !isIndexed(run)).map((run) => `${run.kind} of ${run.collection}: ${[...run.where, ...run.orderBy].map((part) => part.join(" ")).join(", ")}`)),
];
