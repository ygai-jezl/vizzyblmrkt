import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

export const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);

/** Does some work, and says how long it took, the longest it held everyone else up, and the memory the whole server used. */
export async function measured<T>(work: () => Promise<T>) {
  const tick = 5;
  const hold = monitorEventLoopDelay({ resolution: tick }); // times its own ticks, so a server with nothing to do says 5
  const before = process.memoryUsage().rss;
  let peak = before;
  const watch = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 10);
  hold.enable();
  // It sees only what falls between two of its ticks, so it needs one on each side of the work.
  await sleep(3 * tick);
  try {
    const start = performance.now();
    const value = await work();
    const ms = Math.round(performance.now() - start);
    await sleep(3 * tick);
    return {
      value,
      facts: { ms, longestHoldMs: Math.max(0, Math.round(hold.max / 1e6) - tick), memoryMb: { before: mb(before), peak: mb(peak), after: mb(process.memoryUsage().rss) } },
    };
  } finally {
    hold.disable();
    clearInterval(watch);
  }
}
