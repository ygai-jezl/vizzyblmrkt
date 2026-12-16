/**
 * Runs once when the server starts, before it answers anything: Next awaits register() in its
 * prepare step, which every request waits on, and routes load only when first asked for
 * (preloadEntriesOnStart is off in next.config.ts). It turns on the switches the deployment lists
 * in SWITCHES_ON (ADR-0047, src/lib/switches/expand.mjs), so every read of a switch as the exact
 * string "true", and Work's delivery line reading a switch by name, sees them. next.config.ts does
 * the same at build time for NEXT_PUBLIC_* switches and prerendered pages.
 *
 * Node.js only: the middleware, the one Edge code, reads no switch.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ expandSwitches }, { SWITCH_NAMES }] = await Promise.all([import("./lib/switches/expand.mjs"), import("./lib/switches/names")]);
  const result = expandSwitches(process.env, SWITCH_NAMES);
  const extra = [
    result.kept.length ? `${result.kept.length} set by their own entry` : "",
    result.unknown.length ? `not switches, left off: ${result.unknown.join(", ")}` : "",
    result.invalid.length ? `not names: ${result.invalid.join(", ")}` : "",
  ].filter(Boolean);
  console.log(`[switches] ${result.set.length} turned on from SWITCHES_ON${extra.length ? `; ${extra.join("; ")}` : ""}`);
}
