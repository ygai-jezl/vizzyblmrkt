import { vi } from "vitest";
import type { FakeFirestore } from "./fakeFirestore";

/** Runs `then` once, just before the first read of a record by its id in `collection`, for tests of two things at once. */
export function beforeFirstRead(db: FakeFirestore, collection: string, then: () => Promise<unknown>): void {
  const open = db.collection.bind(db);
  let ran = false;
  vi.spyOn(db, "collection").mockImplementation((name: string) => {
    const col = open(name);
    if (name !== collection || ran) return col;
    const doc = col.doc.bind(col);
    col.doc = ((id?: string) => {
      const ref = doc(id as string);
      const get = ref.get.bind(ref);
      ref.get = (async () => {
        if (!ran) {
          ran = true;
          await then();
        }
        return get();
      }) as typeof ref.get;
      return ref;
    }) as typeof col.doc;
    return col;
  });
}

/** The next transaction is kept, then `then` runs, and its answer is lost: what a caller sees when the network drops just after a write. */
export function loseNextAnswer(db: FakeFirestore, then: () => Promise<unknown>): void {
  const run = db.runTransaction.bind(db);
  vi.spyOn(db, "runTransaction").mockImplementationOnce((async (fn: never) => {
    await run(fn);
    await then();
    throw new Error("timed out");
  }) as never);
}
