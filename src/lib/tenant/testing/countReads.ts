import type { FakeFirestore } from "./fakeFirestore";

/**
 * For tests only: count every single document read (doc(id).get()) on a FakeFirestore from now on,
 * by collection name. Queries are not counted. Lives here because only src/lib/tenant may touch the
 * database's raw calls.
 */
export function countDocReads(db: FakeFirestore): { reads: string[]; reset: () => void } {
  const out = { reads: [] as string[], reset: () => void (out.reads.length = 0) };
  const collection = db.collection.bind(db);
  (db as unknown as { collection: (name: string) => unknown }).collection = (name: string) => {
    const c = collection(name);
    const doc = c.doc.bind(c);
    return Object.assign(Object.create(c), {
      doc: (id?: string) => {
        const d = doc(id);
        const get = d.get.bind(d);
        return Object.assign(Object.create(d), {
          get: async () => {
            out.reads.push(name);
            return get();
          },
        });
      },
    });
  };
  return out;
}

/**
 * For tests only: the fake database, watching how many queries on one collection are under way at
 * once. `most()` is the highest so far. Each takes a moment, so ones started together overlap.
 */
export function watchQueriesAtOnce(db: FakeFirestore, collection: string): { db: FakeFirestore; most: () => number } {
  let [now, most] = [0, 0];
  const watched = <T extends object>(q: T): T =>
    new Proxy(q, {
      get(target, prop) {
        const value = Reflect.get(target, prop) as unknown;
        if (typeof value !== "function") return value;
        const call = (args: unknown[]) => (value as (...a: unknown[]) => unknown).apply(target, args);
        if (prop === "get") {
          return async (...args: unknown[]) => {
            most = Math.max(most, ++now);
            await new Promise((done) => setTimeout(done));
            now -= 1;
            return call(args);
          };
        }
        // A query built on a query is watched the same way.
        return (...args: unknown[]) => {
          const next = call(args);
          return next && typeof next === "object" && "where" in next ? watched(next) : next;
        };
      },
    });
  const out = new Proxy(db, {
    get(target, prop) {
      if (prop === "collection") return (name: string) => (name === collection ? watched(target.collection(name)) : target.collection(name));
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { db: out, most: () => most };
}
