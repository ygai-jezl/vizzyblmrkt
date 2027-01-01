/**
 * Slides take turns. One needs about a second of the server's only processor, and 60 MB, or up to
 * 200 with a large photo or very ornate letters. The server is answering everyone else meanwhile, so
 * it draws one at a time, whoever asked for it.
 */

/** Two of the longest carousels. */
const MOST_WAITING = 40;
/** A slide takes a second or two. One that hangs loses its turn, so it can't hold up the rest. */
const LONGEST_TURN_MS = 60_000;

/** Too many slides are waiting already. Whoever asked should hear it, and try again in a minute. */
export class DrawingBusyError extends Error {
  constructor() {
    super("too many slides are waiting to be drawn");
  }
}

/** A line of its own: whatever joins it runs once everything that joined before it is done. */
function line() {
  let waiting = 0;
  let last: Promise<unknown> = Promise.resolve();
  return async function inTurn<T>(run: () => Promise<T>): Promise<T> {
    if (waiting >= MOST_WAITING) throw new DrawingBusyError();
    waiting++;
    const before = last;
    let done = () => {};
    last = new Promise<void>((resolve) => (done = resolve));
    await before;
    const late = setTimeout(done, LONGEST_TURN_MS);
    try {
      return await run();
    } finally {
      clearTimeout(late);
      waiting--;
      done();
    }
  };
}

/** Painting a slide, or opening a picture or a logo. */
export const inTurn = line();
/** Laying out a carousel's slides, to look at them. It paints nothing, so it never waits for files being made. */
export const lookInTurn = line();

/** Runs at most `most` of one brand's at a time, so that one brand can't take every place in the line. */
export function perBrand(most: number) {
  const running = new Map<string, number>();
  return async function ofBrand<T>(tenantId: string, run: () => Promise<T>): Promise<T> {
    const now = running.get(tenantId) ?? 0;
    if (now >= most) throw new DrawingBusyError();
    running.set(tenantId, now + 1);
    try {
      return await run();
    } finally {
      const left = running.get(tenantId)! - 1;
      if (left) running.set(tenantId, left);
      else running.delete(tenantId);
    }
  };
}
