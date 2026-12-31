import type { FakeFirestore } from "./fakeFirestore";

/**
 * The fake database with some reads failing, for testing what a reader does when Firestore
 * says no (an index not READY yet, a passing error): any use of the named collections
 * throws; with `counts`, every count rejects; with `countsNeedIndex`, a count on one of those
 * collections is refused as Firestore refuses one whose composite index is missing or still
 * building; and with `ordered`, a query on one of those collections that sets an order is refused
 * the same way when it runs. With `tenants`, the named collections fail only for those brands: a
 * query filtered to one of them throws, and every other brand reads as usual. Everything else is the
 * fake's own.
 */
export function failingFirestore(
  db: FakeFirestore,
  fail: { collections?: string[]; counts?: boolean; countsNeedIndex?: string[]; ordered?: string[]; tenants?: string[] },
): FakeFirestore {
  const refused: object = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "get") return async () => Promise.reject(new Error("FAILED_PRECONDITION: The query requires an index."));
        if (prop === "count") return () => ({ get: async () => Promise.reject(new Error("FAILED_PRECONDITION: The query requires an index.")) });
        if (prop === "then") return undefined;
        return () => refused;
      },
    },
  );
  const query = (q: object, name: string): object =>
    new Proxy(q, {
      get(target, prop) {
        if (prop === "count" && fail.counts) return () => ({ get: async () => Promise.reject(new Error("count failed")) });
        if (prop === "count" && fail.countsNeedIndex?.includes(name)) return () => ({ get: async () => Promise.reject(new Error("FAILED_PRECONDITION: The query requires an index.")) });
        if (prop === "orderBy" && fail.ordered?.includes(name)) return () => refused;
        const value = Reflect.get(target, prop) as unknown;
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const out = (value as (...a: unknown[]) => unknown).apply(target, args);
          // A query built on a query fails the same way.
          return out && typeof out === "object" && "where" in out ? query(out, name) : out;
        };
      },
    });
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "collection") {
        return (name: string) => {
          if (fail.collections?.includes(name) && !fail.tenants) throw new Error(`reading ${name} failed`);
          const col = query(target.collection(name), name);
          if (!fail.collections?.includes(name)) return col;
          // Only those brands fail: their tenant filter throws.
          return new Proxy(col, {
            get(c, p) {
              const value = Reflect.get(c, p) as unknown;
              if (p !== "where" || typeof value !== "function") return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(c) : value;
              return (field: string, op: string, v: unknown) => {
                if (field === "tenantId" && op === "==" && fail.tenants!.includes(v as string)) throw new Error(`reading ${name} failed`);
                return (value as (...a: unknown[]) => unknown).call(c, field, op, v);
              };
            },
          });
        };
      }
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** A database this copy never made, as another region's is without the regions add-on: Firestore answers NOT_FOUND to every query of it. */
export function missingFirestore(): FakeFirestore {
  const query: object = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "get") return async () => Promise.reject(Object.assign(new Error("5 NOT_FOUND: "), { code: 5 }));
        return () => query;
      },
    },
  );
  return { collection: () => query } as unknown as FakeFirestore;
}

/**
 * The fake database with reads by id of some documents failing, as a region that doesn't answer
 * them would: a `get` on one of those documents in `collection` rejects, and every other read and
 * every write is the fake's own.
 */
export function failingDocReads(db: FakeFirestore, collection: string, ids: readonly string[]): FakeFirestore {
  const pass = (target: object, prop: string | symbol): unknown => {
    const value = Reflect.get(target, prop) as unknown;
    return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
  };
  return new Proxy(db, {
    get(target, prop) {
      if (prop !== "collection") return pass(target, prop);
      return (name: string) => {
        const col = target.collection(name);
        if (name !== collection) return col;
        return new Proxy(col, {
          get(c, p) {
            if (p !== "doc") return pass(c, p);
            return (id?: string) => {
              const ref = c.doc(id);
              if (!id || !ids.includes(id)) return ref;
              return new Proxy(ref, { get: (r, q) => (q === "get" ? () => Promise.reject(new Error(`reading ${name}/${id} failed`)) : pass(r, q)) });
            };
          },
        });
      };
    },
  });
}
