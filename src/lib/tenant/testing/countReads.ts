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
