import { Script } from "node:vm";

/**
 * A limit on how long one piece of straight-line work may hold the server. A page from another site
 * is read with patterns, and some badly formed pages make a pattern go over the same text again and
 * again: 2 MB of them can take minutes, while nobody else on the copy gets an answer. Node can't
 * stop its own code from inside, but it can stop code it runs through `vm`, a stuck pattern
 * included, so the work is started from there. It runs here, with everything it had.
 *
 * Only for work that waits for nothing (what a promise does later isn't timed) and changes nothing
 * outside itself: it can be stopped at any point, and then not even its `finally` runs. A "g" pattern
 * it steps through with exec is its own, and HTML is parsed through parseHtml, which knows about this.
 */

/** Far more than any real page takes (nearly all are read in under 0.3 s), and little enough to wait. */
export const HOLD_LIMIT_MS = 3_000;

/** The work was stopped because it took longer than its limit. */
export class TooSlowError extends Error {
  constructor(ms: number) {
    super(`stopped after ${ms} ms`);
    this.name = "TooSlowError";
  }
}

const RUN = new Script("answer = work()");

/** What `work` answers, or TooSlowError once it has taken `ms`. Its own errors come through as they are. */
export function withinTime<T>(work: () => T, ms: number = HOLD_LIMIT_MS): T {
  const box: { work: () => T; answer?: T } = { work };
  try {
    RUN.runInNewContext(box, { timeout: ms });
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw new TooSlowError(ms);
    throw err;
  }
  return box.answer as T;
}

/** What `work` answers, or `otherwise` when it runs out of time. `what` names the work in the log. */
export function withinTimeOr<T, F>(work: () => T, otherwise: F, what: string, ms: number = HOLD_LIMIT_MS): T | F {
  try {
    return withinTime(work, ms);
  } catch (err) {
    if (!(err instanceof TooSlowError)) throw err;
    console.warn(`[time limit] ${what} ${err.message}`);
    return otherwise;
  }
}
