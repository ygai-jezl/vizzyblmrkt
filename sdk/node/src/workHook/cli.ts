#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";
import { HOOK_EVENTS, type HookEventName } from "./events.js";
import { runProgram } from "./keychain.js";
import { antigravityOutput, httpRequest, realRunDeps, runHookEvent } from "./run.js";
import { HOOK_VERSION, pathsFor, type HookApp, type KeyStoreKind } from "./state.js";

/**
 * The `work-hook` command (K's Work slice, decision S6), in `@yougrowai/node` from 0.6.0:
 *
 *   work-hook install <copy> [--yes] [--key-store file] [--for antigravity]
 *                                                         on your own computer, once
 *   work-hook uninstall [--yes] [--for antigravity]
 *   work-hook entries [--cloud]                           prints the hooks, changes nothing
 *   work-hook <start|stop|precompact|compact|end|prompt|notify|failure|tool>
 *                                                         what Claude Code runs, through ~/.yougrow/work-hook.mjs
 *   work-hook run <event>                                 a repo's committed hooks, for cloud sessions
 *   work-hook antigravity <start|stop>                    what the YouGrow plugin's hooks run in
 *                                                         Antigravity, from 0.7.0
 *
 * A hook event never gets in the way: it ends within its time, exits 0 whatever fails, and prints
 * only the lines SessionStart and PreCompact are for, and the call PreToolUse hands back. `flush` and `status` run in processes of
 * their own, which the events start.
 */

/** How long each event may take, inside the timeout its entry gives Claude Code. */
const BUDGET_MS: Record<HookEventName, number> = {
  start: 9_000,
  precompact: 4_000,
  end: 4_500,
  stop: 330_000,
  compact: 330_000,
  // Keep the status and start its sender: they read no key and send nothing themselves.
  prompt: 3_000,
  notify: 3_000,
  failure: 3_000,
  // Claude Code waits for it before a Work call: it reads one file and sends nothing.
  tool: 3_000,
  flush: 600_000,
  status: 60_000,
};

/** How long an Antigravity event may take: its Stop isn't run in the background, so it stays short. */
const ANTIGRAVITY_BUDGET_MS = 8_000;

const USAGE = [
  `work-hook ${HOOK_VERSION}: records your Claude Code chats and Antigravity conversations as coding sessions in YouGrow Work.`,
  "",
  "  work-hook install https://your.copy.example [--yes] [--key-store file] [--for antigravity]",
  "      Reads the key from YOUGROW_WORK_KEY; without one, it prints the lines that ask for it.",
  "      Run again to update the hook: without YOUGROW_WORK_KEY it uses the key it saved for that copy.",
  "      --for antigravity saves an Antigravity key for the YouGrow plugin's hooks, and leaves Claude Code alone.",
  "  work-hook uninstall [--yes] [--for antigravity]",
  "  work-hook entries [--cloud]   the hooks install adds, or a repo's hooks for cloud sessions",
  "",
  "Claude Code and Antigravity run the rest themselves.",
].join("\n");

const isEvent = (v: string | undefined): v is HookEventName => !!v && (HOOK_EVENTS as readonly string[]).includes(v);

function flag(args: string[], name: string): boolean {
  return args.includes(name);
}

function option(args: string[], name: string): string | null {
  const i = args.indexOf(name);
  if (i >= 0) return args[i + 1] ?? null;
  const joined = args.find((a) => a.startsWith(`${name}=`));
  return joined ? joined.slice(name.length + 1) : null;
}

/** A yes or no from the person's terminal, or null when there is no terminal to ask in. */
function askInTerminal(question: string): Promise<boolean | null> {
  if (!process.stdin.isTTY) return Promise.resolve(null);
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^\s*y(es)?\s*$/i.test(answer));
    });
  });
}

/** Write and wait until it has gone: a pipe on macOS takes writes later, and the process ends after. */
function writeOut(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (!process.stdout.write(`${text}\n`, () => resolve())) process.stdout.once("drain", () => resolve());
  });
}

/** One hook event, ended by its budget whatever happens. Prints only what the event is for. */
async function event(name: HookEventName, mode: "installed" | "run"): Promise<void> {
  const watchdog = setTimeout(() => process.exit(0), BUDGET_MS[name]);
  watchdog.unref();
  const printed: Promise<void>[] = [];
  try {
    await runHookEvent(name, mode, realRunDeps(mode, (text) => printed.push(writeOut(text))));
    await Promise.all(printed);
  } catch {
    // Never in the way.
  }
  process.exit(0);
}

/**
 * One Antigravity event. Antigravity parses a hook's stdout strictly, so it prints exactly one
 * JSON object whatever happens: the event's own, or `{}`, also when its budget runs out.
 */
async function antigravityEvent(name: string | undefined): Promise<void> {
  let said = false;
  const say = (text: string) => {
    if (said) return Promise.resolve();
    said = true;
    return writeOut(text);
  };
  const watchdog = setTimeout(() => void say(antigravityOutput(null)).then(() => process.exit(0)), ANTIGRAVITY_BUDGET_MS);
  watchdog.unref();
  try {
    if (isEvent(name)) {
      const printed: Promise<void>[] = [];
      await runHookEvent(name, "installed", realRunDeps("installed", (text) => printed.push(say(text)), "antigravity"));
      await Promise.all(printed);
    }
  } catch {
    // Never in the way.
  }
  await say(antigravityOutput(null));
  process.exit(0);
}

/**
 * The command line. The launcher in ~/.yougrow passes `launcher`, and runs events only.
 *
 * `npx -y @yougrowai/node@0.6.1 work-hook install ...` runs the package's one bin with every word
 * after the package, `work-hook` included, so a leading `work-hook` is dropped: the documented
 * lines and `work-hook install ...` from an installed bin both work.
 */
export async function main(given: string[], o: { launcher?: boolean } = {}): Promise<void> {
  const argv = given[0] === "work-hook" ? given.slice(1) : given;
  const [first, second] = argv;
  if (isEvent(first)) return event(first, "installed");
  if (first === "run") return isEvent(second) ? event(second, "run") : process.exit(0);
  if (first === "antigravity") return antigravityEvent(second);
  if (o.launcher) return process.exit(0);

  const args = argv.slice(1);
  const out = (text: string) => process.stdout.write(`${text}\n`);
  if (first === "install" || first === "uninstall") {
    const { install, uninstall } = await import("./install.js");
    const store = option(args, "--key-store");
    if (store !== null && store !== "file" && store !== "keychain" && store !== "secret_service") {
      out("--key-store takes file, keychain or secret_service.");
      process.exit(2);
    }
    const forApp = option(args, "--for");
    if (forApp !== null && forApp !== "antigravity" && forApp !== "claude_code") {
      out("--for takes antigravity, or claude_code (the default).");
      process.exit(2);
    }
    const app: HookApp = forApp === "antigravity" ? "antigravity" : "claude_code";
    const deps = {
      app,
      paths: pathsFor(undefined, app),
      env: process.env,
      platform: process.platform,
      now: () => new Date(),
      hookSource: path.dirname(fileURLToPath(import.meta.url)),
      request: httpRequest,
      run: runProgram,
      out,
      ask: askInTerminal,
    };
    const url = args.find((a) => !a.startsWith("--") && a !== store && a !== forApp) ?? null;
    const code = first === "install" ? await install({ url, yes: flag(args, "--yes"), keyStore: store as KeyStoreKind | null }, deps) : await uninstall({ yes: flag(args, "--yes") }, deps);
    process.exit(code);
  }
  if (first === "entries") {
    const { entriesText, hookEntries } = await import("./install.js");
    out(entriesText(hookEntries({ cloud: flag(args, "--cloud") })));
    return;
  }
  if (first === "--version" || first === "version") {
    out(HOOK_VERSION);
    return;
  }
  out(USAGE);
  if (first && first !== "help" && first !== "--help" && first !== "-h") process.exit(2);
}

/** Whether this file is the program node started, not a module another one loaded. */
function isEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) void main(process.argv.slice(2));
