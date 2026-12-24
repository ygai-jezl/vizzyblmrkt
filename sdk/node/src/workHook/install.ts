import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { forgetKey, isWorkKey, readSavedKey, saveKey, STORE_WORDS, storesFor, type Runner } from "./keychain.js";
import { WORK_TOOLS_MATCHER } from "./events.js";
import { copyOrigin, type Requester } from "./run.js";
import { ensureDir, HOOK_PACKAGE, HOOK_VERSION, pathsFor, readConfig, writeConfig, writeFileAtomic, type HookApp, type HookEnv, type HookPaths, type KeyStoreKind } from "./state.js";

/**
 * `work-hook install <copy>` and `work-hook uninstall` (K's Work slice, decisions S6 and S7, plan
 * section 6b), run by a person in their own terminal:
 *
 * 1. checks the key in `YOUGROW_WORK_KEY` with this copy of YouGrow (`GET /api/v2/work/me`), or,
 *    when it isn't set, the key an earlier install saved for the same copy, so the line that
 *    updates the hook needs no new key;
 * 2. shows the nine entries it adds to their own `~/.claude/settings.json`, and asks;
 * 3. copies the hook's modules to `~/.yougrow/hook/<version>/` and writes `~/.yougrow/work-hook.mjs`,
 *    the file Claude Code runs, so no event waits on npx or the network to start;
 * 4. saves the key in the system keychain, or `~/.yougrow/work-key` readable only by them;
 * 5. adds the entries beside every hook they have, after a dated backup of the file.
 *
 * Never a project's `.claude/settings.json`, which is often committed, and never Claude Code's own
 * `env` settings: every command an agent runs would then hold the key.
 *
 * From 0.7.0, `--for antigravity` does steps 1, 3 and 4 for an Antigravity key, with its own
 * config, key slot and session state, and adds no entries anywhere: the YouGrow plugin's own
 * hooks.json runs the launcher. Claude Code's settings and key are left alone, and each uninstall
 * keeps the launcher while the other app still uses it.
 */

/** The marker every entry's command holds, so install and uninstall find their own and no other. */
export const HOOK_COMMAND_MARK = ".yougrow/work-hook.mjs";
const LAUNCH = 'node "$HOME/.yougrow/work-hook.mjs"';

export type ClaudeEvent = "SessionStart" | "Stop" | "PreCompact" | "PostCompact" | "SessionEnd" | "UserPromptSubmit" | "Notification" | "StopFailure" | "PreToolUse";

/** The notification types whose status Work keeps: Claude Code runs the hook for these alone. */
export const NOTIFICATION_MATCHER = "permission_prompt|idle_prompt|elicitation_dialog";

export interface HookEntry {
  matcher?: string;
  hooks: Array<{ type: "command"; command: string; timeout?: number; async?: boolean }>;
}

/**
 * The nine entries, as plan section 6b lists them: SessionStart, PreCompact and SessionEnd wait a
 * few seconds; Stop and PostCompact run in the background; and from 0.6.1 UserPromptSubmit,
 * Notification and StopFailure, for what the chat is doing now, run in the background too. From
 * 0.8.0 PreToolUse, for Work's own tools alone, waits, as it hands the call back.
 */
export function hookEntries(o: { cloud?: boolean } = {}): Record<ClaudeEvent, HookEntry> {
  const command = (event: string) => (o.cloud ? `npx -y ${HOOK_PACKAGE}@${HOOK_VERSION} work-hook run ${event}` : `${LAUNCH} ${event}`);
  // A cloud session starts npx on its first event, so its start waits longer.
  return {
    SessionStart: { matcher: "startup|resume|clear|compact|fork", hooks: [{ type: "command", command: command("start"), timeout: o.cloud ? 30 : 10 }] },
    Stop: { hooks: [{ type: "command", command: command("stop"), async: true }] },
    PreCompact: { hooks: [{ type: "command", command: command("precompact"), timeout: o.cloud ? 30 : 5 }] },
    PostCompact: { hooks: [{ type: "command", command: command("compact"), async: true }] },
    SessionEnd: { hooks: [{ type: "command", command: command("end"), timeout: o.cloud ? 15 : 5 }] },
    UserPromptSubmit: { hooks: [{ type: "command", command: command("prompt"), async: true }] },
    Notification: { matcher: NOTIFICATION_MATCHER, hooks: [{ type: "command", command: command("notify"), async: true }] },
    StopFailure: { hooks: [{ type: "command", command: command("failure"), async: true }] },
    PreToolUse: { matcher: WORK_TOOLS_MATCHER, hooks: [{ type: "command", command: command("tool"), timeout: o.cloud ? 30 : 5 }] },
  };
}

/** The entries as they read in a settings file, each event's in a list: what install shows, and `work-hook entries` prints. */
export function entriesText(entries: Record<ClaudeEvent, HookEntry>): string {
  return JSON.stringify({ hooks: Object.fromEntries(Object.entries(entries).map(([event, entry]) => [event, [entry]])) }, null, 2);
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isOurs = (h: unknown) => isObject(h) && typeof h.command === "string" && (h.command.includes(HOOK_COMMAND_MARK) || /work-hook run /.test(h.command));

export type MergeResult = { ok: true; settings: Record<string, unknown>; replaced: number } | { ok: false; why: string };

/**
 * The person's settings with the hook's entries in them, beside every other hook. Entries from an
 * earlier install are taken out first, so installing again replaces them; nothing else changes.
 * `entries` null takes them out only (uninstall).
 */
export function mergeSettings(current: unknown, entries: Record<ClaudeEvent, HookEntry> | null): MergeResult {
  if (!isObject(current)) return { ok: false, why: "it holds something other than one JSON object" };
  const hooks = current.hooks === undefined ? {} : current.hooks;
  if (!isObject(hooks)) return { ok: false, why: "its hooks aren't a JSON object" };
  const next: Record<string, unknown> = { ...hooks };
  let replaced = 0;
  const events = new Set<string>([...Object.keys(hooks), ...(entries ? Object.keys(entries) : [])]);
  for (const event of events) {
    const list = hooks[event];
    if (list !== undefined && !Array.isArray(list)) return { ok: false, why: `its ${event} hooks aren't a list` };
    const kept: unknown[] = [];
    for (const group of list ?? []) {
      if (!isObject(group) || !Array.isArray(group.hooks)) {
        kept.push(group);
        continue;
      }
      const others = group.hooks.filter((h) => !isOurs(h));
      replaced += group.hooks.length - others.length;
      if (others.length) kept.push(others.length === group.hooks.length ? group : { ...group, hooks: others });
    }
    const ours = entries?.[event as ClaudeEvent];
    if (ours) kept.push(ours);
    if (kept.length) next[event] = kept;
    else delete next[event];
  }
  const settings: Record<string, unknown> = { ...current, hooks: next };
  if (!Object.keys(next).length) delete settings.hooks;
  return { ok: true, settings, replaced };
}

// --- Files -------------------------------------------------------------------------------------

/** The person's own Claude Code settings: `~/.claude/settings.json`, or in CLAUDE_CONFIG_DIR when it is set. Never a project's. */
export function userSettingsFile(home: string, env: HookEnv): string {
  const dir = env.CLAUDE_CONFIG_DIR && path.isAbsolute(env.CLAUDE_CONFIG_DIR) ? env.CLAUDE_CONFIG_DIR : path.join(home, ".claude");
  return path.join(dir, "settings.json");
}

type Read = { ok: true; exists: boolean; value: unknown; text: string; file: string; mode: number } | { ok: false; why: string; file: string };

/** The settings file as it is now, through a link to where it lives (a dotfiles folder keeps its link). */
function readSettings(file: string): Read {
  let real = file;
  try {
    real = fs.realpathSync(file);
  } catch {
    return { ok: true, exists: false, value: {}, text: "", file, mode: 0o600 };
  }
  let text: string;
  let mode: number;
  try {
    text = fs.readFileSync(real, "utf8");
    mode = fs.statSync(real).mode & 0o777;
  } catch {
    return { ok: false, why: "it can't be read", file: real };
  }
  if (!text.trim()) return { ok: true, exists: true, value: {}, text, file: real, mode };
  try {
    return { ok: true, exists: true, value: JSON.parse(text), text, file: real, mode };
  } catch {
    return { ok: false, why: "it isn't plain JSON", file: real };
  }
}

/** A file written whole, keeping its mode; its folder is made only if it isn't there, and never changed. */
function writeKeepingMode(file: string, text: string, mode: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, text, { mode });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
}

const stamp = (now: Date) => now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");

/** The JavaScript files the hook is made of, beside this one in the package. */
export function hookFilesIn(dir: string): string[] {
  return fs
    .readdirSync(dir)
    .filter((f) => /^[a-z]+\.js$/.test(f))
    .sort();
}

/**
 * Copy the hook's modules into `~/.yougrow/hook/<version>-<hash>/` and point the file Claude Code
 * runs at them. Each copy has its own folder, so a hook running while this runs keeps the files
 * it started with; older folders are removed after.
 */
export function placeHook(paths: HookPaths, sourceDir: string): string {
  const files = hookFilesIn(sourceDir);
  if (!files.includes("cli.js")) throw new Error("the hook's files aren't in this package");
  const hash = createHash("sha256");
  const contents = files.map((f) => {
    const body = fs.readFileSync(path.join(sourceDir, f));
    hash.update(`${f}\0`).update(body).update("\0");
    return [f, body] as const;
  });
  const name = `${HOOK_VERSION}-${hash.digest("hex").slice(0, 8)}`;
  ensureDir(paths.dir);
  ensureDir(paths.hookRoot);
  const target = path.join(paths.hookRoot, name);
  if (!fs.existsSync(path.join(target, "cli.js"))) {
    const tmp = path.join(paths.hookRoot, `.tmp-${process.pid}-${randomBytes(3).toString("hex")}`);
    ensureDir(tmp);
    for (const [f, body] of contents) fs.writeFileSync(path.join(tmp, f), body, { mode: 0o600 });
    fs.writeFileSync(path.join(tmp, "package.json"), `${JSON.stringify({ type: "module" })}\n`, { mode: 0o600 });
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(tmp, target);
  }
  writeFileAtomic(paths.hookFile, launcherText(name), 0o700);
  for (const other of fs.readdirSync(paths.hookRoot)) {
    if (other !== name) fs.rmSync(path.join(paths.hookRoot, other), { recursive: true, force: true });
  }
  return target;
}

/** The file Claude Code runs. Whatever fails, it ends quietly, so it never stops a chat. */
export function launcherText(folder: string): string {
  return [
    "#!/usr/bin/env node",
    `// The YouGrow Work hook, written by \`work-hook install\` (${HOOK_PACKAGE} ${HOOK_VERSION}).`,
    "// Claude Code runs it from your ~/.claude/settings.json, and the YouGrow plugin from Antigravity.",
    "// It loads its modules from the folder named below. Whatever fails, it ends quietly, so it never",
    "// stops a chat.",
    "try {",
    `  const { main } = await import("./hook/${folder}/cli.js");`,
    "  await main(process.argv.slice(2), { launcher: true });",
    "} catch {",
    "  process.exit(0);",
    "}",
    "",
  ].join("\n");
}

// --- Install and uninstall -----------------------------------------------------------------------

export interface InstallDeps {
  /** Which app's hook: Claude Code (the default), or Antigravity. `paths` are that app's. */
  app?: HookApp;
  paths: HookPaths;
  env: HookEnv;
  platform: NodeJS.Platform;
  now: () => Date;
  /** Where the hook's own files are: the package's dist/workHook. */
  hookSource: string;
  request: Requester;
  run: Runner;
  out: (text: string) => void;
  /** Ask a yes or no question in the person's terminal; null when nobody can answer. */
  ask: (question: string) => Promise<boolean | null>;
}

export interface InstallOptions {
  url: string | null;
  yes: boolean;
  keyStore: KeyStoreKind | null;
}

/**
 * The lines that install with a key typed in: one ( ... ) block that says it is waiting for the
 * key, so no pasted line is taken as the key and the key is gone from the terminal when it ends.
 * The same block Work keys shows (src/lib/work/keys/screenWords.ts).
 */
function keyLines(url: string, app: HookApp = "claude_code"): string[] {
  return [
    "(",
    "printf 'Paste your Work key, then press Enter: '",
    "read -rs YOUGROW_WORK_KEY",
    "echo",
    "export YOUGROW_WORK_KEY",
    `npx -y ${HOOK_PACKAGE}@${HOOK_VERSION} work-hook install ${url}${app === "antigravity" ? " --for antigravity" : ""}`,
    ")",
  ];
}

/**
 * After a new key is saved, forget the one an earlier install saved elsewhere: another store, or
 * another copy's account. The private file holds one key, so a key just saved there replaces the
 * old one and nothing is forgotten.
 */
async function forgetOld(before: { store: KeyStoreKind; account: string } | null, store: KeyStoreKind, account: string, d: InstallDeps): Promise<void> {
  if (!before || (before.store === store && before.account === account) || (before.store === "file" && store === "file")) return;
  await forgetKey({ store: before.store, account: before.account }, { paths: d.paths, run: d.run }).catch(() => null);
}

/** The app's name as Work's whoami says it (WORK_KEY_APP_LABEL in the app). */
const APP_LABEL: Record<HookApp, string> = { claude_code: "Claude Code", antigravity: "Antigravity" };


const USAGE = "Usage: npx -y @yougrowai/node work-hook install https://your.copy.example [--yes] [--key-store file]";

/** What Work's whoami says about recording, read loosely: the hook works whatever it says. */
function whoamiLines(body: Record<string, unknown> | null): string[] {
  if (!body) return [];
  const out: string[] = [];
  const key = isObject(body.key) ? body.key : null;
  if (key && typeof key.name === "string") out.push(`Work knows this key: ${[key.name, key.app, key.access].filter((x) => typeof x === "string").join(", ")}.`);
  const sessions = isObject(body.sessions) && typeof body.sessions.records === "string" ? body.sessions.records : null;
  if (sessions) out.push(sessions);
  if (typeof body.transcripts === "string") out.push(body.transcripts);
  return out;
}

/** The key an earlier install saved on this computer, when it was for this same copy; else null. */
async function savedKeyFor(url: string, d: InstallDeps): Promise<string | null> {
  const before = readConfig(d.paths);
  if (!before || copyOrigin(before.url) !== url) return null;
  return readSavedKey({ store: before.store, account: before.account }, { paths: d.paths, run: d.run });
}

/** `work-hook install`: answers the exit code. Nothing on this computer changes until the person says yes. */
export async function install(o: InstallOptions, d: InstallDeps): Promise<number> {
  const app: HookApp = d.app ?? "claude_code";
  const url = copyOrigin(o.url);
  if (!url) {
    d.out(o.url ? `${o.url} isn't an address the hook sends to: it takes https, or http on this computer only.` : "Name your copy of YouGrow.");
    d.out(USAGE);
    return 2;
  }
  const given = d.env.YOUGROW_WORK_KEY?.trim();
  // Updating the hook: with no key in this terminal, the one an earlier install saved for the same
  // copy, so the line Review and the hook give works as written. A key given always wins.
  const saved = given ? null : await savedKeyFor(url, d);
  const key = given || saved;
  if (!isWorkKey(key)) {
    d.out(given ? "YOUGROW_WORK_KEY isn't a whole Work key. Copy it again from Work keys, then paste these as one block:" : "Paste these into your own terminal as one block, and paste your Work key when it asks:");
    for (const l of keyLines(url, app)) d.out(`  ${l}`);
    return 2;
  }
  if (saved) d.out("Using the key the earlier install saved on this computer.");

  const me = await d.request({ method: "GET", url: `${url}/api/v2/work/me`, headers: { authorization: `Bearer ${key}` }, timeoutMs: 15_000 });
  if (me.status !== 200) {
    const message = me.body && typeof me.body.message === "string" ? me.body.message : null;
    d.out(me.status === 0 ? `${url} didn't answer, so nothing was installed. Check the address and try again.` : `Work at ${url} didn't take this key, so nothing was installed.${message ? ` ${message}` : ""}`);
    if (saved && me.status !== 0) {
      d.out("Make a new key on Work keys, then paste these as one block and paste the new key when it asks:");
      for (const l of keyLines(url, app)) d.out(`  ${l}`);
    }
    return 1;
  }
  for (const l of whoamiLines(me.body)) d.out(l);
  // A key records sessions as its own app's: an Antigravity key's chats are Antigravity's, and the other way round.
  const keyApp = isObject(me.body?.key) && typeof me.body.key.app === "string" ? me.body.key.app : null;
  if (app === "antigravity" && keyApp !== APP_LABEL.antigravity) {
    d.out("This key wasn't made for Antigravity, so nothing was installed. Make an Antigravity key on Work keys with Work ticked and Record coding sessions on, then run this again with it.");
    return 1;
  }
  if (app === "claude_code" && keyApp === APP_LABEL.antigravity) {
    d.out("This key was made for Antigravity, so nothing was installed. For Claude Code, make a Claude Code key on Work keys. For Antigravity, add --for antigravity.");
    return 1;
  }
  if (app === "antigravity") return installForAntigravity(o, d, { url, key, given: !!given });

  const settingsFile = userSettingsFile(d.paths.home, d.env);
  const read = readSettings(settingsFile);
  const entries = hookEntries();
  if (!read.ok) {
    d.out(`${read.file} wasn't changed: ${read.why}. Add these hooks to it yourself, then run install again:`);
    d.out(entriesText(entries));
    return 1;
  }
  const merged = mergeSettings(read.value, entries);
  if (!merged.ok) {
    d.out(`${read.file} wasn't changed: ${merged.why}. Add these hooks to it yourself:`);
    d.out(entriesText(entries));
    return 1;
  }

  const now = d.now();
  const backup = `${read.file}.yougrow-${stamp(now)}.bak`;
  d.out("");
  d.out(`This adds nine hooks to ${read.file}, your own Claude Code settings, beside the hooks you have${merged.replaced ? " (it replaces the ones an earlier install added)" : ""}:`);
  d.out(entriesText(entries));
  d.out(read.exists ? `It keeps a copy of the file as it is now: ${backup}` : "The file isn't there yet, so it is made.");
  d.out(`The hook goes in ${d.paths.dir}, and the key in ${STORE_WORDS[o.keyStore ?? storesFor(d.platform)[0]!]}. No project's settings change.`);
  if (!o.yes) {
    const yes = await d.ask("Add them? (y/N) ");
    if (yes === null) {
      d.out("Run this in your own terminal to answer, or add --yes.");
      return 1;
    }
    if (!yes) {
      d.out("Nothing was changed.");
      return 1;
    }
  }

  placeHook(d.paths, d.hookSource);
  const account = new URL(url).host;
  const store = await saveKey({ account, key, platform: d.platform, ...(o.keyStore ? { only: o.keyStore } : {}) }, { paths: d.paths, run: d.run });
  if (!store) {
    d.out("The key couldn't be saved on this computer, so the hooks weren't added.");
    return 1;
  }
  const before = readConfig(d.paths);
  // Another copy, or a key given in this terminal: chats already open start new sessions with it.
  const moved = !!before && (copyOrigin(before.url) !== url || !!given);
  await forgetOld(before, store, account, d);
  writeConfig(d.paths, { v: 1, url, store, account, installedAt: now.toISOString(), version: HOOK_VERSION });

  if (read.exists) writeKeepingMode(backup, read.text, read.mode);
  writeKeepingMode(read.file, `${JSON.stringify(merged.settings, null, 2)}\n`, read.exists ? read.mode : 0o600);

  d.out("");
  d.out(`Done. The key is in ${STORE_WORDS[store]}${store === "file" ? "" : `, under ${d.paths.keyService}`}.`);
  d.out("Claude Code picks the hooks up by itself, in every folder you trust. Each chat from now on is a coding session in Work.");
  if (moved) d.out(`Chats already open move to ${url} at their next turn, each as a new coding session.`);
  d.out("To stop: npx -y @yougrowai/node work-hook uninstall");
  return 0;
}

/**
 * `work-hook install --for antigravity`, after the key checked out as an Antigravity key: the hook's
 * files, the key in its own slot, and its own config. No settings file changes: the YouGrow
 * plugin's hooks.json runs `~/.yougrow/work-hook.mjs antigravity <event>` once the plugin is on.
 */
async function installForAntigravity(o: InstallOptions, d: InstallDeps, k: { url: string; key: string; given: boolean }): Promise<number> {
  d.out("");
  d.out(`This puts the Work hook in ${d.paths.dir} and the key in ${STORE_WORDS[o.keyStore ?? storesFor(d.platform)[0]!]}, for the YouGrow plugin's hooks in Antigravity.`);
  d.out("No settings file changes, and Claude Code's hook and key stay as they are.");
  if (!o.yes) {
    const yes = await d.ask("Go ahead? (y/N) ");
    if (yes === null) {
      d.out("Run this in your own terminal to answer, or add --yes.");
      return 1;
    }
    if (!yes) {
      d.out("Nothing was changed.");
      return 1;
    }
  }
  placeHook(d.paths, d.hookSource);
  // The copy's host, as for Claude Code: its own keychain service (paths.keyService) keeps the two apart.
  const account = new URL(k.url).host;
  const store = await saveKey({ account, key: k.key, platform: d.platform, ...(o.keyStore ? { only: o.keyStore } : {}) }, { paths: d.paths, run: d.run });
  if (!store) {
    d.out("The key couldn't be saved on this computer, so nothing was installed.");
    return 1;
  }
  const before = readConfig(d.paths);
  const moved = !!before && (copyOrigin(before.url) !== k.url || k.given);
  await forgetOld(before, store, account, d);
  writeConfig(d.paths, { v: 1, url: k.url, store, account, installedAt: d.now().toISOString(), version: HOOK_VERSION });
  d.out("");
  d.out(`Done. The key is in ${STORE_WORDS[store]}${store === "file" ? "" : `, under ${d.paths.keyService}`}.`);
  d.out("From the next Antigravity conversation on, each one is a coding session in Work, with no transcript. The YouGrow plugin's hooks run it, so keep the plugin installed.");
  if (moved) d.out(`Conversations already open move to ${k.url} at their next start.`);
  d.out("To stop: npx -y @yougrowai/node work-hook uninstall --for antigravity");
  return 0;
}

/** Whether the other app's hook is installed on this computer, so the shared launcher stays. */
function otherAppInstalled(d: InstallDeps): boolean {
  const other: HookApp = (d.app ?? "claude_code") === "antigravity" ? "claude_code" : "antigravity";
  return readConfig(pathsFor(d.paths.home, other)) !== null;
}

/** `work-hook uninstall --for antigravity`: forgets the Antigravity key and removes its own files. */
async function uninstallForAntigravity(o: { yes: boolean }, d: InstallDeps): Promise<number> {
  if (!o.yes) {
    const yes = await d.ask("This forgets the Antigravity key the Work hook saved and removes its files. Go ahead? (y/N) ");
    if (yes !== true) {
      d.out(yes === null ? "Run this in your own terminal to answer, or add --yes." : "Nothing was changed.");
      return 1;
    }
  }
  const config = readConfig(d.paths);
  if (config) await forgetKey({ store: config.store, account: config.account }, { paths: d.paths, run: d.run }).catch(() => null);
  for (const p of [d.paths.config, d.paths.keyFile, d.paths.notice, d.paths.flushLock]) fs.rmSync(p, { force: true });
  fs.rmSync(d.paths.sessions, { recursive: true, force: true });
  if (!otherAppInstalled(d)) {
    fs.rmSync(d.paths.hookFile, { force: true });
    fs.rmSync(d.paths.hookRoot, { recursive: true, force: true });
  }
  d.out("The Work hook no longer records Antigravity on this computer. Sessions already in Work stay there.");
  d.out("Antigravity still has YouGrow's tools and their key. To take those off too: agy mcp remove yougrow-sites, agy mcp remove yougrow-work, then agy plugin uninstall yougrow.");
  return 0;
}

/** `work-hook uninstall`: takes the hook's entries out, forgets the key and removes the hook's files. */
export async function uninstall(o: { yes: boolean }, d: InstallDeps): Promise<number> {
  if (d.app === "antigravity") return uninstallForAntigravity(o, d);
  const read = readSettings(userSettingsFile(d.paths.home, d.env));
  const merged = read.ok ? mergeSettings(read.value, null) : null;
  if (!o.yes) {
    const yes = await d.ask(`This takes the Work hook out of ${read.file}, forgets its key and removes its files in ${d.paths.dir}. Go ahead? (y/N) `);
    if (yes !== true) {
      d.out(yes === null ? "Run this in your own terminal to answer, or add --yes." : "Nothing was changed.");
      return 1;
    }
  }
  if (read.ok && merged?.ok && merged.replaced > 0) {
    writeKeepingMode(`${read.file}.yougrow-${stamp(d.now())}.bak`, read.text, read.mode);
    writeKeepingMode(read.file, `${JSON.stringify(merged.settings, null, 2)}\n`, read.mode);
    d.out(`Took ${merged.replaced} hooks out of ${read.file}.`);
  } else if (!read.ok || !merged?.ok) {
    d.out(`${read.file} wasn't changed: ${!read.ok ? read.why : merged && !merged.ok ? merged.why : "it can't be read"}. Take out the hooks whose command names ${HOOK_COMMAND_MARK} yourself.`);
  }
  const config = readConfig(d.paths);
  if (config) await forgetKey({ store: config.store, account: config.account }, { paths: d.paths, run: d.run }).catch(() => null);
  for (const p of [d.paths.config, d.paths.keyFile, d.paths.notice, d.paths.flushLock]) fs.rmSync(p, { force: true });
  fs.rmSync(d.paths.sessions, { recursive: true, force: true });
  // The launcher and modules stay while Antigravity's hook uses them.
  const keepLauncher = otherAppInstalled(d);
  if (!keepLauncher) {
    fs.rmSync(d.paths.hookFile, { force: true });
    fs.rmSync(d.paths.hookRoot, { recursive: true, force: true });
  }
  d.out(keepLauncher ? "The Work hook no longer records Claude Code on this computer; it still records Antigravity. Sessions already in Work stay there." : "The Work hook is gone from this computer. Sessions already in Work stay there.");
  return 0;
}
