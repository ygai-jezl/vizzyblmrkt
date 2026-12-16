// A deployment's apphosting.<env>.yaml: read it, write it, and add to it without touching
// what its owner changed. Only the shape App Hosting env files use is understood:
//
//   env:
//     - variable: NAME
//       value: "..."            (or: secret: secret-name)
//       availability:
//         - BUILD
//         - RUNTIME
//
// A value can also be a folded or literal block (`value: >-` with the lines under it), which is
// how SWITCHES_ON lists the feature switches a deployment turns on, one name per line (ADR-0047).
//
// Node built-ins only.

import { parseSwitchList, SWITCH_LIST_VARIABLE, switchOnIn } from "../../src/lib/switches/expand.mjs";
import { CORE_SECRETS, KEPT_OFF, WEB_API_KEY_SECRET } from "./spec.mjs";

export const RUNTIME = ["RUNTIME"];
export const BUILD_RUNTIME = ["BUILD", "RUNTIME"];

/**
 * @typedef {{ name: string, value?: string, secret?: string, availability: string[] }} Entry
 */

/** A value entry. */
export const valueEntry = (name, value, availability = RUNTIME) => ({ name, value: String(value), availability });
/** A secret entry (the secret's name in Secret Manager, never its value). */
export const secretEntry = (name, secret, availability = RUNTIME) => ({ name, secret, availability });

/** A YAML scalar's value: quoted or plain, with a trailing comment dropped. */
function unquote(raw) {
  const s = raw.trim();
  const double = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(s);
  if (double) {
    try {
      return JSON.parse(`"${double[1]}"`);
    } catch {
      return double[1];
    }
  }
  const single = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(s);
  if (single) return single[1].replace(/''/g, "'");
  return s.replace(/(^|\s+)#.*$/, "");
}

/**
 * The env entries of an apphosting*.yaml text, in file order, with the line range each
 * occupies (so one can be replaced in place).
 * @param {string} text
 * @returns {Array<Entry & { start: number, end: number }>}
 */
export function parseEntries(text) {
  const lines = String(text).split("\n");
  /** @type {Array<Entry & { start: number, end: number }>} */
  const out = [];
  let current = null;
  let inAvailability = false;
  /**
   * A block value being read (`value: >-`, `value: |` and the like): its key's indent, its
   * content's indent, how it folds and chomps, and its lines. Read as YAML does: `|` keeps the line
   * breaks, `>` folds them into spaces (a blank line stays a line break), and the trailing line
   * break is kept once (no marker), dropped (`-`) or kept (`+`).
   */
  let block = null;
  const endBlock = () => {
    if (block && current) {
      const parts = block.parts;
      while (parts.length && parts[parts.length - 1] === "") parts.pop();
      let body = "";
      if (block.folded) {
        parts.forEach((p, j) => {
          if (j === 0) body = p;
          else if (p === "") body += "\n";
          else body += parts[j - 1] === "" ? p : ` ${p}`;
        });
      } else body = parts.join("\n");
      current.value = body && block.chomp !== "-" ? `${body}\n` : body;
    }
    block = null;
  };
  const close = (i) => {
    endBlock();
    if (current) {
      current.end = i;
      out.push(current);
    }
    current = null;
    inAvailability = false;
  };
  const indentOf = (line) => /** @type {RegExpMatchArray} */ (line.match(/^\s*/))[0].length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (block) {
      if (/^\s*$/.test(line)) {
        // A blank line inside a block belongs to it only when the block goes on after it.
        const next = lines.slice(i + 1).find((l) => !/^\s*$/.test(l));
        if (next !== undefined && indentOf(next) > block.keyIndent) {
          block.parts.push("");
          continue;
        }
      } else if (indentOf(line) > block.keyIndent) {
        if (block.contentIndent === null) block.contentIndent = indentOf(line);
        block.parts.push(line.slice(Math.min(indentOf(line), block.contentIndent)).trimEnd());
        continue;
      }
      endBlock();
    }
    const start = line.match(/^(\s*)-\s+variable:\s*(\S+)\s*(?:#.*)?$/);
    if (start) {
      close(i);
      current = { name: unquote(start[2]), availability: [], start: i, end: i + 1 };
      continue;
    }
    if (!current) continue;
    if (/^\s*$/.test(line) || /^\s*#/.test(line) || /^\S/.test(line)) {
      close(i);
      continue;
    }
    const kv = line.match(/^(\s+)(value|secret|availability):\s*(.*)$/);
    if (kv) {
      inAvailability = kv[2] === "availability";
      const blockStart = kv[2] === "value" ? /^([>|])([+-]?)\s*(#.*)?$/.exec(kv[3]) : null;
      if (blockStart) {
        current.value = "";
        block = { keyIndent: kv[1].length, contentIndent: null, folded: blockStart[1] === ">", chomp: blockStart[2], parts: [] };
      } else if (kv[2] === "value") current.value = unquote(kv[3]);
      if (kv[2] === "secret") current.secret = unquote(kv[3]);
      continue;
    }
    const item = line.match(/^\s+-\s+([A-Z]+)\s*(?:#.*)?$/);
    if (item && inAvailability) {
      current.availability.push(item[1]);
      continue;
    }
    // Any other key belonging to this entry: keep it inside the entry's range.
  }
  close(lines.length);
  return out;
}

/**
 * A settings file's text as the parsed document App Hosting merges (`{ runConfig, env }`, as
 * scripts/config/apphosting-merge.mjs takes it): runConfig's plain values and every env entry.
 * Node built-ins only, for checks that run before npm install (the doctor, a deployment's sync).
 * @param {string} text
 * @returns {{ runConfig: Record<string, unknown>, env: Array<Record<string, unknown>> }}
 */
export function apphostingDoc(text) {
  /** @type {Record<string, unknown>} */
  const runConfig = {};
  let inRunConfig = false;
  for (const line of String(text).split("\n")) {
    if (/^runConfig:\s*(#.*)?$/.test(line)) {
      inRunConfig = true;
      continue;
    }
    if (/^\S/.test(line)) inRunConfig = false;
    const kv = inRunConfig ? /^ {2}([A-Za-z]+):\s*(.*)$/.exec(line) : null;
    if (!kv) continue;
    const raw = unquote(kv[2]);
    if (raw === "") continue;
    runConfig[kv[1]] = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw === "true" ? true : raw === "false" ? false : raw === "null" ? null : raw;
  }
  const env = parseEntries(text).map((e) => ({
    variable: e.name,
    ...(e.secret !== undefined ? { secret: e.secret } : { value: e.value ?? "" }),
    ...(e.availability.length ? { availability: e.availability } : {}),
  }));
  return { runConfig, env };
}

/** The entries as a Map by name (the last one wins, as in App Hosting). */
export function entryMap(text) {
  return new Map(parseEntries(text).map((e) => [e.name, e]));
}

function yamlScalar(value) {
  return JSON.stringify(String(value));
}

/**
 * One entry as YAML lines (two-space list indent, as in apphosting.yaml). SWITCHES_ON is written
 * as a folded block, one switch per line, so turning one on is a one line change.
 */
export function formatEntry(entry) {
  const lines = [`  - variable: ${entry.name}`];
  const switchNames = entry.name === SWITCH_LIST_VARIABLE && entry.secret === undefined ? parseSwitchList(entry.value).names : [];
  if (entry.secret !== undefined) lines.push(`    secret: ${entry.secret}`);
  else if (switchNames.length) lines.push("    value: >-", ...switchNames.map((n) => `      ${n}`));
  else lines.push(`    value: ${yamlScalar(entry.value ?? "")}`);
  lines.push("    availability:");
  for (const a of entry.availability.length ? entry.availability : RUNTIME) lines.push(`      - ${a}`);
  return lines.join("\n");
}

/** True when two entries give the backend the same thing. */
export function sameEntry(a, b) {
  return (a.value ?? null) === (b.value ?? null) && (a.secret ?? null) === (b.secret ?? null) && [...a.availability].sort().join() === [...b.availability].sort().join();
}

/**
 * Every switch name in the switch list (the text of src/lib/switches/switches.json), in its order.
 * @param {string} listText
 * @returns {string[]}
 */
export function switchNames(listText) {
  return JSON.parse(listText).switches.map((/** @type {{ name: string }} */ s) => s.name);
}

/**
 * The SWITCHES_ON entry turning these switches on (BUILD and RUNTIME: NEXT_PUBLIC_* switches are
 * built into the page).
 * @param {string[]} names
 * @returns {Entry}
 */
export const switchesEntry = (names) => ({ name: SWITCH_LIST_VARIABLE, value: names.join(" "), availability: BUILD_RUNTIME });

/**
 * Whether an env file turns a switch on: an entry of its own decides, else SWITCHES_ON.
 * @param {string} text
 * @param {string} name
 */
export function switchOn(text, name) {
  return switchOnIn(entryMap(text), name);
}

/**
 * What a new deployment's env file holds, as titled sections. A value that isn't known yet
 * (undefined) is left out; a later run adds it.
 * @param {{ project: string, appUrl?: string, authDomain?: string, adminEmail?: string,
 *           tenantId?: string, region?: string, privacyUrl?: string, assetBucket?: string,
 *           signingKey?: string, switches: string[] }} v
 */
export function coreSections(v) {
  const maybe = (cond, entry) => (cond ? [entry] : []);
  return [
    {
      title: "Project and sign-in",
      entries: [
        valueEntry("GOOGLE_CLOUD_PROJECT", v.project),
        valueEntry("NEXT_PUBLIC_FIREBASE_PROJECT_ID", v.project, BUILD_RUNTIME),
        valueEntry("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", v.authDomain || `${v.project}.firebaseapp.com`, BUILD_RUNTIME),
        secretEntry(WEB_API_KEY_SECRET.env, WEB_API_KEY_SECRET.name, BUILD_RUNTIME),
        ...maybe(v.adminEmail, valueEntry("ADMIN_ALLOWED_EMAILS", v.adminEmail)),
        ...maybe(v.tenantId, valueEntry("ADMIN_BOOTSTRAP_TENANT_ID", v.tenantId)),
        ...maybe(v.tenantId, valueEntry("ADMIN_BOOTSTRAP_REGION", v.region || "us")),
      ],
    },
    {
      title: "Addresses (your backend's URL; change all three if you add a custom domain)",
      entries: [
        ...maybe(v.appUrl, valueEntry("NEXT_PUBLIC_PLATFORM_ORIGIN", v.appUrl, BUILD_RUNTIME)),
        ...maybe(v.appUrl, valueEntry("EMAIL_LINK_ORIGIN", v.appUrl)),
        ...maybe(v.appUrl, valueEntry("CONNECT_ISSUER", v.appUrl)),
      ],
    },
    {
      title: "Email (no provider yet, so emails are written to the log: npm run selfhost -- --apply addon:email)",
      entries: [...maybe(v.privacyUrl, valueEntry("EMAIL_DEFAULT_PRIVACY_URL", v.privacyUrl))],
    },
    {
      title: "Storage, keys and scheduled work (secrets are names in Secret Manager, never values)",
      entries: [
        ...maybe(v.assetBucket, valueEntry("EMAIL_ASSET_BUCKET", v.assetBucket)),
        ...maybe(v.signingKey, valueEntry("CONNECT_SIGNING_KMS_KEY", v.signingKey)),
        ...CORE_SECRETS.map((s) => secretEntry(s.env, s.name)),
      ],
    },
    {
      title: "Feature switches: on, except the ones listed at the top of this file",
      entries: maybe(v.switches.some((name) => !(name in KEPT_OFF)), switchesEntry(v.switches.filter((name) => !(name in KEPT_OFF)))),
    },
  ];
}

/** The header of a new env file. */
export function header({ project, envName }) {
  const kept = Object.entries(KEPT_OFF).map(([name, k]) => `#   ${name}: ${k.why}${k.addon ? ` (addon:${k.addon})` : ""}`);
  return [
    `# App Hosting settings for this deployment of YouGrow: project ${project}, environment "${envName}".`,
    "#",
    `# Written by npm run selfhost. App Hosting merges this file over apphosting.yaml at build time`,
    `# when the backend's environment name is "${envName}" (App Hosting, your backend, Settings,`,
    "# Environment). An entry here replaces the entry in apphosting.yaml with the same variable.",
    "# https://firebase.google.com/docs/app-hosting/multiple-environments",
    "#",
    "# Edit it freely. npm run selfhost only adds entries that are missing and never changes one",
    "# you set; an add-on changes only the entries it is about. Secrets are referenced by name;",
    "# their values live in Secret Manager.",
    "#",
    "# Feature switches are on when SWITCHES_ON lists them, one per line; a switch with an entry of",
    "# its own keeps that value. New switches from upstream arrive off; running the core steps of",
    "# npm run selfhost again adds them to SWITCHES_ON.",
    "#",
    "# Left off (turn on with the add-on named, or by hand by adding it to SWITCHES_ON here):",
    ...kept,
    "",
    "env:",
  ].join("\n");
}

/**
 * A whole new env file.
 * @param {{ project: string, envName: string }} meta
 * @param {{ title: string, entries: Entry[] }[]} sections
 */
export function renderEnvFile(meta, sections) {
  const parts = [header(meta)];
  for (const section of sections) {
    if (!section.entries.length) continue;
    parts.push(`\n  # ===== ${section.title} =====`);
    for (const e of section.entries) parts.push(formatEntry(e));
  }
  return `${parts.join("\n")}\n`;
}

/**
 * Add the entries `text` doesn't have yet, appended at the end of its env list. Existing
 * entries are never changed; ones that differ from what was wanted are reported.
 * @param {string} text
 * @param {Entry[]} wanted
 * @param {string} [note] a comment line for the appended block
 * @returns {{ text: string, added: string[], differs: { name: string, have: Entry, want: Entry }[] }}
 */
export function addMissing(text, wanted, note = "") {
  const have = entryMap(text);
  // SWITCHES_ON is a list, so it merges: a switch it lacks is missing unless it has an entry of its
  // own. A new list leaves out switches that have one.
  const wantedList = wanted.find((e) => e.name === SWITCH_LIST_VARIABLE);
  const haveList = have.get(SWITCH_LIST_VARIABLE);
  const listNames = haveList ? parseSwitchList(haveList.value).names : [];
  const newNames = wantedList ? parseSwitchList(wantedList.value).names.filter((n) => !listNames.includes(n) && !have.has(n)) : [];
  let start = String(text);
  if (haveList && newNames.length) {
    const availability = haveList.availability.length ? haveList.availability : BUILD_RUNTIME;
    start = setEntries(start, [{ name: SWITCH_LIST_VARIABLE, value: [...listNames, ...newNames].join(" "), availability }]).text;
  }
  const rest = wanted
    .filter((e) => !(e.name === SWITCH_LIST_VARIABLE && haveList))
    .map((e) => (e.name === SWITCH_LIST_VARIABLE ? { ...e, value: newNames.join(" ") } : e))
    .filter((e) => !(e.name === SWITCH_LIST_VARIABLE && !newNames.length));
  const missing = rest.filter((e) => !have.has(e.name));
  const differs = rest.filter((e) => have.has(e.name) && !sameEntry(/** @type {Entry} */ (have.get(e.name)), e)).map((e) => ({ name: e.name, have: /** @type {Entry} */ (have.get(e.name)), want: e }));
  const added = [...(haveList ? newNames : []), ...missing.flatMap((e) => (e.name === SWITCH_LIST_VARIABLE ? newNames : [e.name]))];
  if (!missing.length) return { text: start, added, differs };
  let body = start;
  if (!/^env:\s*$/m.test(body)) body = `${body.replace(/\n*$/, "\n")}\nenv:\n`;
  const block = [note ? `\n  # ${note}` : "", ...missing.map(formatEntry)].filter(Boolean).join("\n");
  return { text: `${body.replace(/\n*$/, "\n")}${block}\n`, added, differs };
}

/**
 * Set entries: replace each existing one in place, append the rest. For an add-on, which owns
 * the entries it is about.
 * @param {string} text
 * @param {Entry[]} entries
 * @param {string} [note]
 * @returns {{ text: string, changed: string[] }}
 */
export function setEntries(text, entries, note = "") {
  let lines = String(text).split("\n");
  const changed = [];
  const toAppend = [];
  for (const entry of entries) {
    const found = parseEntries(lines.join("\n")).filter((e) => e.name === entry.name);
    if (!found.length) {
      toAppend.push(entry);
      changed.push(entry.name);
      continue;
    }
    const last = found[found.length - 1];
    if (sameEntry(last, entry)) continue;
    lines = [...lines.slice(0, last.start), ...formatEntry(entry).split("\n"), ...lines.slice(last.end)];
    changed.push(entry.name);
  }
  let out = lines.join("\n");
  if (toAppend.length) out = addMissing(out, toAppend, note).text;
  return { text: out, changed };
}

/**
 * Turn switches on, for an add-on that owns them: a switch with an entry of its own has that entry
 * set to "true" in place; any other is added to SWITCHES_ON (written at the end when the file has
 * no list yet).
 * @param {string} text
 * @param {string[]} names
 * @param {string} [note]
 * @returns {{ text: string, changed: string[] }}
 */
export function turnOnSwitches(text, names, note = "") {
  const have = entryMap(text);
  const own = names.filter((n) => have.get(n)?.value !== undefined);
  const first = setEntries(
    text,
    own.map((n) => {
      const e = /** @type {Entry} */ (have.get(n));
      return valueEntry(n, "true", e.availability.length ? e.availability : BUILD_RUNTIME);
    }),
    note,
  );
  const list = entryMap(first.text).get(SWITCH_LIST_VARIABLE);
  const listed = parseSwitchList(list?.value).names;
  const extra = names.filter((n) => !own.includes(n) && !listed.includes(n));
  if (!extra.length) return first;
  const second = setEntries(first.text, [switchesEntry([...listed, ...extra])], note);
  return { text: second.text, changed: [...first.changed, ...extra] };
}
