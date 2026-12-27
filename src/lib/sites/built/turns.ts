/**
 * Long work on the app's one thread, done in short turns (Work task 28). Everyone's requests share
 * that thread, and what a person sent can be made slow to read in ways nobody thought of, so work on
 * it is a generator that stops between any two small steps: others run in between, and once it has
 * had its whole time it ends there. Pure.
 */

/** How long one turn runs before others do. */
const TURN_MS = 20;

export type InTurns<T> = { done: true; value: T } | { done: false };

/** Run `work` to its end, or until its own turns add up to `limitMs`. Time others take isn't counted. */
export async function inTurns<T>(work: Generator<unknown, T>, limitMs: number): Promise<InTurns<T>> {
  let used = 0;
  for (;;) {
    const started = performance.now();
    let took = 0;
    while (took < TURN_MS) {
      const step = work.next();
      if (step.done) return { done: true, value: step.value };
      took = performance.now() - started;
    }
    used += took;
    if (used >= limitMs) return { done: false };
    await breath();
  }
}

/** Lets everything that waits for the thread run first. */
export const breath = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
