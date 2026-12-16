/**
 * Runs once when the server starts, before it answers anything: Next awaits register() in its
 * prepare step, which every request waits on, and routes load only when first asked for
 * (preloadEntriesOnStart is off in next.config.ts). It turns on the switches the deployment lists
 * in SWITCHES_ON (ADR-0047, src/lib/switches/expand.mjs), so every read of a switch as the exact
 * string "true", and Work's delivery line reading a switch by name, sees them. next.config.ts does
 * the same for NEXT_PUBLIC_* switches at build (and again when `next start` loads it, so those
 * are already on here). The line it logs counts every listed switch that is on, whoever turned it
 * on, and names those an entry of their own holds off.
 *
 * Node.js only: the middleware, the one Edge code, reads no switch.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ expandSwitches }, { SWITCH_NAMES }] = await Promise.all([import("./lib/switches/expand.mjs"), import("./lib/switches/names")]);
  const result = expandSwitches(process.env, SWITCH_NAMES);
  const on = result.set.length + result.kept.filter((n) => process.env[n] === "true").length;
  const held = result.kept.filter((n) => process.env[n] !== "true");
  const extra = [
    held.length ? `held off by their own entry: ${held.join(", ")}` : "",
    result.unknown.length ? `not switches, left off: ${result.unknown.join(", ")}` : "",
    result.invalid.length ? `not names: ${result.invalid.join(", ")}` : "",
  ].filter(Boolean);
  console.log(`[switches] ${on} on from SWITCHES_ON${extra.length ? `; ${extra.join("; ")}` : ""}`);
}
