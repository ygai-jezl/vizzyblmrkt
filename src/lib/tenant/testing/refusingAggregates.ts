import type { FakeFirestore } from "./fakeFirestore";

/** Firestore's answer to a query whose composite index is still building, as it arrives just after a deploy. */
export function indexBuildingError(): Error {
  return Object.assign(new Error("9 FAILED_PRECONDITION: The query requires an index. That index is currently building and cannot be used yet."), { code: 9 });
}

/**
 * The fake database with every aggregation (`aggregate()`) refused with `err`, by default as
 * Firestore refuses one while its index builds. Every other read answers as usual, so a caller's
 * fallback can be proven.
 */
export function refusingAggregates(db: FakeFirestore, err: () => Error = indexBuildingError): FakeFirestore {
  const query = (q: object): object =>
    new Proxy(q, {
      get(target, prop) {
        if (prop === "aggregate") return () => ({ get: () => Promise.reject(err()) });
        const value = Reflect.get(target, prop) as unknown;
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const out = (value as (...a: unknown[]) => unknown).apply(target, args);
          return out && typeof out === "object" && "where" in out ? query(out) : out;
        };
      },
    });
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "collection") return (name: string) => query(target.collection(name));
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}
