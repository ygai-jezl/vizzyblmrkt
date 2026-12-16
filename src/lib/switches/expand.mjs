// The feature switches a deployment turns on, given as one setting. SWITCHES_ON lists their
// names, separated by spaces, commas or new lines, and each one listed becomes the exact string
// "true" before any code reads it, so every read of a switch as the exact string "true" works as
// before.
//
// Why one setting (ADR-0047): App Hosting hands a build's final config (every env entry) to the
// rollout through Cloud Build's step output, which keeps only the first 50 KB. On 16 Dec 2026 the
// production config passed it with 418 entries, and the rollout went out with no settings at all.
// One entry per switch costs about 122 bytes there; a name in this list costs about 25.
//
// Rules:
//   - A listed name is turned on only when its variable is unset (or empty): an explicit entry
//     always wins, so a deployment can still hold a switch off with its own "false" entry.
//   - Only names in the switch list (src/lib/switches/switches.json) are turned on. Anything
//     else, a typo or a setting such as NODE_OPTIONS, is left alone and reported.
//   - At build, only NEXT_PUBLIC_* switches are turned on (Next builds them into the page); the
//     rest are turned on when the server starts. That is what one entry per switch gave: server
//     switches were RUNTIME only, so a page made at build time saw them off then too.
//
// Plain JavaScript with no imports, so next.config.ts (at build), src/instrumentation.ts (when the
// server starts) and the scripts share it.

/** The variable that lists the switches a deployment turns on. */
export const SWITCH_LIST_VARIABLE = "SWITCHES_ON";

const NAME = /^[A-Z][A-Z0-9_]*$/;

/**
 * Whether a switch is built into the page, so it is turned on at build as well as when the server
 * starts. Next inlines NEXT_PUBLIC_* values at build; every other switch is read at run time.
 * @param {string} name
 */
export const isBuiltInSwitch = (name) => name.startsWith("NEXT_PUBLIC_");

/**
 * The names a SWITCHES_ON value lists, in order, each once, and the pieces that aren't names.
 * @param {unknown} value
 * @returns {{ names: string[], invalid: string[] }}
 */
export function parseSwitchList(value) {
  /** @type {string[]} */
  const names = [];
  /** @type {string[]} */
  const invalid = [];
  if (typeof value !== "string") return { names, invalid };
  for (const piece of value.split(/[\s,]+/)) {
    if (!piece) continue;
    if (!NAME.test(piece)) {
      if (!invalid.includes(piece)) invalid.push(piece);
    } else if (!names.includes(piece)) {
      names.push(piece);
    }
  }
  return { names, invalid };
}

/**
 * Turns on, in `env`, each known switch SWITCHES_ON lists whose variable is unset or empty.
 * Returns what it did: `set` the names it turned on, `kept` the names it left because the
 * variable already has a value, `unknown` the names that are no switch, `invalid` the pieces
 * that are no name.
 * @param {Record<string, string | undefined>} env
 * @param {Iterable<string>} known
 * @returns {{ set: string[], kept: string[], unknown: string[], invalid: string[] }}
 */
export function expandSwitches(env, known) {
  const knownNames = new Set(known);
  const { names, invalid } = parseSwitchList(env[SWITCH_LIST_VARIABLE]);
  /** @type {string[]} */
  const set = [];
  /** @type {string[]} */
  const kept = [];
  /** @type {string[]} */
  const unknown = [];
  for (const name of names) {
    if (!knownNames.has(name)) unknown.push(name);
    else if (env[name] !== undefined && env[name] !== "") kept.push(name);
    else {
      env[name] = "true";
      set.push(name);
    }
  }
  return { set, kept, unknown, invalid };
}

/** Set once the build has printed its switch line, so build workers and child processes don't print it again. */
export const SWITCH_LINE_PRINTED = "YOUGROW_SWITCH_LINE_PRINTED";

/**
 * The one line a production build prints about the list (next.config.ts), or null when there is
 * nothing to say. It counts every NEXT_PUBLIC_ switch the list names that is on, including those an
 * earlier process already set: App Hosting's adapter loads next.config in its own process before
 * `next build`, so by the build they read as set by their own entry.
 * @param {Record<string, string | undefined>} env the environment after expandSwitches ran
 * @param {{ set: string[], kept: string[], unknown: string[], invalid: string[] }} result expandSwitches over the NEXT_PUBLIC_ switches
 * @param {ReadonlySet<string>} listed every name in the switch list
 * @returns {string | null}
 */
export function buildSwitchLine(env, result, listed) {
  const on = result.set.length + result.kept.filter((n) => env[n] === "true").length;
  const held = result.kept.filter((n) => env[n] !== "true");
  const atStart = result.unknown.filter((n) => listed.has(n)).length;
  const notSwitches = result.unknown.filter((n) => !listed.has(n));
  if (!on && !held.length && !notSwitches.length && !result.invalid.length) return null;
  const extra = [
    atStart ? `${atStart} more when the server starts` : "",
    held.length ? `held off by their own entry: ${held.join(", ")}` : "",
    notSwitches.length ? `not switches, left off: ${notSwitches.join(", ")}` : "",
    result.invalid.length ? `not names: ${result.invalid.join(", ")}` : "",
  ].filter(Boolean);
  return `[build] ${on} NEXT_PUBLIC switches on from ${SWITCH_LIST_VARIABLE}${extra.length ? `; ${extra.join("; ")}` : ""}`;
}

/**
 * Whether a switch is on in a deployment's settings, given its entries by name (a parsed
 * apphosting.<env>.yaml, or App Hosting's merge of it over apphosting.yaml): an entry of its own
 * with a value decides; otherwise it is on when SWITCHES_ON lists it.
 * @param {ReadonlyMap<string, { value?: unknown }>} entries
 * @param {string} name
 * @returns {boolean}
 */
export function switchOnIn(entries, name) {
  const own = entries.get(name);
  if (own && own.value !== undefined && own.value !== "") return own.value === "true";
  return parseSwitchList(entries.get(SWITCH_LIST_VARIABLE)?.value).names.includes(name);
}
