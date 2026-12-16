#!/usr/bin/env node
// Move a deployment's "true" switch entries into its one SWITCHES_ON list (ADR-0047), keeping
// every other entry and comment, then prove the backend ends up with exactly the same switches.
//
//   npm run switches:pack -- apphosting.<env>.yaml               what it would do, changes nothing
//   npm run switches:pack -- apphosting.<env>.yaml --write       write the file
//   npm run switches:pack -- apphosting.<env>.yaml --drop-off    also drop "false" switch entries
//
// Options:
//   --write        write the packed file in place (only when nothing real differs).
//   --drop-off     drop "false" switch entries too. Only where nothing turns new switches on by
//                  itself: an explicit "false" is how a deployment holds a switch off.
//   --base <file>  the base file it merges over (default apphosting.yaml).
//   --env <name>   the environment name, for the size estimate (default: from the file name).
//
// What moves: an entry for a switch in src/lib/switches/switches.json, with the value "true", no
// secret, and the availability SWITCHES_ON gives it (BUILD and RUNTIME for NEXT_PUBLIC_*, RUNTIME
// for the rest). Anything else stays as it is and is listed. A comment goes only when every entry
// it sits directly above has gone. Exits 1 when the packed file would differ in anything real.

import { readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isBuiltInSwitch, parseSwitchList, SWITCH_LIST_VARIABLE } from "../../src/lib/switches/expand.mjs";
import { entryMap, formatEntry, parseEntries, setEntries, switchesEntry } from "../selfhost/envfile.mjs";
import { checkBudget, estimatePublished } from "./apphosting-budget.mjs";
import { classifyChanges, diffResolved, expandResolved, formatDiff, mergeApphosting } from "./apphosting-merge.mjs";
import { listedSwitches } from "./feature-switches.mjs";

/** The availability SWITCHES_ON gives a switch it turns on. */
const availabilityFor = (name) => (isBuiltInSwitch(name) ? ["BUILD", "RUNTIME"] : ["RUNTIME"]);
const sameList = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

/**
 * Packs one deployment file's text. Pure.
 * @param {string} text the apphosting.<env>.yaml text
 * @param {string[]} known the switch list's names, in its order
 * @param {{ dropOff?: boolean }} [opts]
 * @returns {{ text: string, moved: string[], dropped: string[], stayed: { name: string, why: string }[], commentLines: number }}
 */
export function packSwitches(text, known, opts = {}) {
  const knownSet = new Set(known);
  const entries = parseEntries(text);
  const counts = new Map();
  for (const e of entries) counts.set(e.name, (counts.get(e.name) ?? 0) + 1);
  const twice = [...counts].filter(([, n]) => n > 1).map(([name]) => name);
  if (twice.length) throw new Error(`Defined more than once (App Hosting takes the last): ${twice.join(", ")}. Keep one of each first.`);

  const moved = [];
  const dropped = [];
  /** @type {{ name: string, why: string }[]} */
  const stayed = [];
  const remove = new Set();
  for (const e of entries) {
    if (!knownSet.has(e.name)) {
      if (/_ENABLED$/.test(e.name) && (e.value === "true" || e.value === "false")) stayed.push({ name: e.name, why: "not in the switch list: nothing reads it, so it can go by hand" });
      continue;
    }
    if (e.secret !== undefined) {
      stayed.push({ name: e.name, why: "a secret" });
      continue;
    }
    const availability = e.availability.length ? e.availability : ["BUILD", "RUNTIME"];
    if (e.value === "true") {
      if (sameList(availability, availabilityFor(e.name))) {
        moved.push(e.name);
        remove.add(e);
      } else stayed.push({ name: e.name, why: `available at ${availability.join(", ")}, where SWITCHES_ON gives ${availabilityFor(e.name).join(", ")}` });
    } else if (e.value === "false") {
      if (opts.dropOff) {
        dropped.push(e.name);
        remove.add(e);
      }
    } else stayed.push({ name: e.name, why: `value ${JSON.stringify(e.value ?? "")}` });
  }

  const lines = String(text).split("\n");
  const gone = new Set();
  for (const e of remove) for (let i = e.start; i < e.end; i++) gone.add(i);
  // Runs of entries with nothing between them share the comment directly above the first.
  let commentLines = 0;
  for (let i = 0; i < entries.length; ) {
    let j = i;
    while (j + 1 < entries.length && entries[j + 1].start === entries[j].end) j++;
    const run = entries.slice(i, j + 1);
    if (run.every((e) => remove.has(e))) {
      for (let k = run[0].start - 1; k >= 0 && /^\s*#/.test(lines[k]); k--) {
        gone.add(k);
        commentLines++;
      }
    }
    i = j + 1;
  }
  /** @type {string[]} */
  const out = [];
  let removedHere = false;
  for (let i = 0; i < lines.length; i++) {
    if (gone.has(i)) {
      removedHere = true;
      continue;
    }
    // Where lines went, don't leave two blank lines in a row.
    if (removedHere && /^\s*$/.test(lines[i]) && out.length && /^\s*$/.test(out[out.length - 1])) continue;
    removedHere = false;
    out.push(lines[i]);
  }
  let packed = out.join("\n");

  const have = entryMap(packed).get(SWITCH_LIST_VARIABLE);
  if (have) {
    const names = parseSwitchList(have.value).names;
    const add = moved.filter((n) => !names.includes(n));
    if (add.length) packed = setEntries(packed, [{ name: SWITCH_LIST_VARIABLE, value: [...names, ...add].join(" "), availability: have.availability.length ? have.availability : ["BUILD", "RUNTIME"] }]).text;
  } else if (moved.length) {
    const order = new Map(known.map((n, i) => [n, i]));
    const names = [...moved].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    const block = [
      "",
      "  # Every switch that is on, one name a line (ADR-0047). A switch held off keeps an entry of its",
      '  # own with "false". npm run switches:pack moves "true" entries here.',
      formatEntry(switchesEntry(names)),
    ].join("\n");
    const after = parseEntries(packed);
    if (after.length) {
      const at = after[after.length - 1].end;
      const ls = packed.split("\n");
      packed = [...ls.slice(0, at), ...block.split("\n"), ...ls.slice(at)].join("\n");
    } else {
      packed = `${packed.replace(/\n*$/, "\n")}${/^env:\s*$/m.test(packed) ? "" : "env:\n"}${block.replace(/^\n/, "")}\n`;
    }
  }
  return { text: packed, moved, dropped, stayed, commentLines };
}

/**
 * Whether two deployment files give a backend the same switches and settings once SWITCHES_ON is
 * expanded: the real differences (a "false" switch dropped counts as none).
 * @param {object} base parsed apphosting.yaml
 * @param {object} before parsed overlay before
 * @param {object} after parsed overlay after
 * @param {string[]} known
 */
export function packDifferences(base, before, after, known) {
  const then = expandResolved(mergeApphosting(base, before), known).resolved;
  const now = expandResolved(mergeApphosting(base, after), known).resolved;
  return classifyChanges(diffResolved(then, now), now, known, then).real;
}

function main(argv) {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]+$/, "");
  const opts = { file: null, write: false, dropOff: false, base: join(repoRoot, "apphosting.yaml"), env: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--write") opts.write = true;
    else if (a === "--drop-off") opts.dropOff = true;
    else if (a === "--base") opts.base = argv[++i];
    else if (a === "--env") opts.env = argv[++i];
    else if (a.startsWith("--") || opts.file) throw new Error(`Usage: npm run switches:pack -- <apphosting.<env>.yaml> [--write] [--drop-off] [--base apphosting.yaml] [--env <name>] (unexpected ${a})`);
    else opts.file = a;
  }
  if (!opts.file) throw new Error("Usage: npm run switches:pack -- <apphosting.<env>.yaml> [--write] [--drop-off] [--base apphosting.yaml] [--env <name>]");
  const file = isAbsolute(opts.file) ? opts.file : resolve(process.cwd(), opts.file);
  const env = opts.env ?? /^apphosting\.([A-Za-z0-9_-]+)\.yaml$/.exec(basename(file))?.[1] ?? null;
  const yaml = createRequire(import.meta.url)("js-yaml");
  const known = listedSwitches(repoRoot).map((s) => s.name);
  const text = readFileSync(file, "utf8");
  const result = packSwitches(text, known, { dropOff: opts.dropOff });
  const base = yaml.load(readFileSync(opts.base, "utf8"));
  const before = yaml.load(text);
  const after = yaml.load(result.text);
  const real = packDifferences(base, before, after, known);
  const n = (x) => x.toLocaleString("en-GB");
  const size = (doc) => estimatePublished(mergeApphosting(base, doc), { envName: env }).bytes;
  const check = checkBudget(mergeApphosting(base, after), known, { envName: env });
  const lines = [
    `${basename(file)}: ${result.moved.length} switch(es) move into ${SWITCH_LIST_VARIABLE}` +
      (opts.dropOff ? `, ${result.dropped.length} "false" switch entr${result.dropped.length === 1 ? "y" : "ies"} dropped` : "") +
      `, ${result.commentLines} comment line(s) that only described them go.`,
    `Published config: about ${n(size(before))} bytes before, ${n(size(after))} after.`,
  ];
  if (result.stayed.length) lines.push(`Left as they are (${result.stayed.length}):`, ...result.stayed.map((s) => `  ${s.name}: ${s.why}`));
  lines.push(...check.problems.map((p) => `Problem after packing: ${p}`));
  lines.push(`Real differences once ${SWITCH_LIST_VARIABLE} is expanded: ${real.length}`);
  if (real.length) lines.push(formatDiff(real));
  if (real.length) {
    lines.push("Nothing written: the packed file would change what the backend gets.");
    process.stdout.write(`${lines.join("\n")}\n`);
    process.exit(1);
  }
  if (opts.write && result.text !== text) {
    writeFileSync(file, result.text);
    lines.push(`Wrote ${opts.file}.`);
  } else if (!opts.write) lines.push("Nothing written (add --write).");
  process.stdout.write(`${lines.join("\n")}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(2);
  }
}
