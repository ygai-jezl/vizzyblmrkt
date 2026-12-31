import { vi } from "vitest";
import type { FakeFirestore } from "./fakeFirestore";

/** What a test with slowFirestore gives vi.useFakeTimers: time passes only as the databases answer. */
export const SLOW_CLOCK = { toFake: ["Date", "setTimeout", "clearTimeout"] } satisfies Parameters<typeof vi.useFakeTimers>[0];

/**
 * The fake database as one over a network: every read and every transaction takes `ms`, and those that are
 * under way at once overlap. On a faked clock (SLOW_CLOCK) a test can say how far a run gets in its time.
 */
export function slowFirestore(db: FakeFirestore, ms: number): FakeFirestore {
  const wait = () => new Promise<void>((done) => setTimeout(done, ms));
  const slow = <T extends object>(q: T): T =>
    new Proxy(q, {
      get(target, prop) {
        const value = Reflect.get(target, prop) as unknown;
        if (typeof value !== "function") return value;
        const call = (args: unknown[]) => (value as (...a: unknown[]) => unknown).apply(target, args);
        if (prop === "get") return async (...args: unknown[]) => wait().then(() => call(args));
        // A query built on a query takes as long.
        return (...args: unknown[]) => {
          const next = call(args);
          return next && typeof next === "object" && ("where" in next || prop === "count") ? slow(next) : next;
        };
      },
    });
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "collection") return (name: string) => slow(target.collection(name));
      if (prop === "runTransaction") return async (fn: Parameters<FakeFirestore["runTransaction"]>[0]) => wait().then(() => target.runTransaction(fn));
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** Run something to its end on the faked clock, and say how long it took there. */
export async function timed<T>(work: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const from = Date.now();
  let going = true;
  const done = work().then((value) => ({ value, ms: Date.now() - from })).finally(() => (going = false));
  done.catch(() => {});
  while (going) await vi.advanceTimersToNextTimerAsync();
  return done;
}
