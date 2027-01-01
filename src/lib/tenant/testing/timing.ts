import { vi } from "vitest";
import type { FakeFirestore } from "./fakeFirestore";

/** Runs `then` once, just before the first read of a record by its id, or by one condition, in `collection`, for tests of two things at once. */
export function beforeFirstRead(db: FakeFirestore, collection: string, then: () => Promise<unknown>): void {
  const open = db.collection.bind(db);
  let ran = false;
  const waits = <T extends { get: () => Promise<unknown> }>(read: T): T => {
    const get = read.get.bind(read);
    read.get = (async () => {
      if (!ran) {
        ran = true;
        await then();
      }
      return get();
    }) as T["get"];
    return read;
  };
  vi.spyOn(db, "collection").mockImplementation((name: string) => {
    const col = open(name);
    if (name !== collection || ran) return col;
    const [doc, where] = [col.doc.bind(col), col.where.bind(col)];
    col.doc = ((id?: string) => waits(doc(id as string))) as typeof col.doc;
    col.where = ((...by: Parameters<typeof col.where>) => waits(where(...by))) as typeof col.where;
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
