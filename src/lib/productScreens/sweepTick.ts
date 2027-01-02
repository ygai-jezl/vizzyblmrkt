/**
 * When the scheduler's tick (every 2 minutes) looks for pictures of public pages that nobody kept:
 * every 30th, at offset 17, so about hourly and not beside another lane of its own tick. On its own, so
 * the tick loads no storage code on the others.
 */
export const isScreensTick = (nowMs: number): boolean => Math.floor(nowMs / 120_000) % 30 === 17;
