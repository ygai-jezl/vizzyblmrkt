/**
 * Slides take turns. One needs about a second of the server's only processor and up to 60 MB, while
 * the server is answering everyone else, so it draws one at a time whoever asked for it.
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

let waiting = 0;
let last: Promise<unknown> = Promise.resolve();

/** Runs `draw` once every slide asked for before it is done. */
export async function inTurn<T>(draw: () => Promise<T>): Promise<T> {
  if (waiting >= MOST_WAITING) throw new DrawingBusyError();
  waiting++;
  const before = last;
  let done = () => {};
  last = new Promise<void>((resolve) => (done = resolve));
  await before;
  const late = setTimeout(done, LONGEST_TURN_MS);
  try {
    return await draw();
  } finally {
    clearTimeout(late);
    waiting--;
    done();
  }
}
