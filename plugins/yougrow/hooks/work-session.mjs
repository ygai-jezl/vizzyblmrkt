// Records this Antigravity conversation as a coding session in YouGrow Work, but only on a computer
// where its person installed Work's hook for Antigravity:
//
//   npx -y @yougrowai/node work-hook install <your YouGrow address> --for antigravity
//
// Anywhere else it prints {} and ends: the Sites tools work without it. It reads and sends nothing
// itself. It runs the hook that install left in ~/.yougrow, passing Antigravity's input through,
// and prints that hook's one JSON answer, or {} when there is none, as Antigravity reads a hook's
// output strictly.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const EVENTS = ["start", "stop"];
const BUDGET_MS = 9_000;

let said = false;
function say(text) {
  if (said) return;
  said = true;
  process.stdout.write(`${text}\n`, () => process.exit(0));
}

/** One JSON object, as Antigravity takes a hook's output, or null. */
function oneObject(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : null;
  } catch {
    return null;
  }
}

const event = process.argv[2];
const dir = join(homedir(), ".yougrow");
const launcher = join(dir, "work-hook.mjs");
const installed = existsSync(launcher) && existsSync(join(dir, "work-hook.antigravity.json"));

if (!EVENTS.includes(event) || !installed) {
  say("{}");
} else {
  setTimeout(() => say("{}"), BUDGET_MS).unref();
  try {
    const child = spawn(process.execPath, [launcher, "antigravity", event], { stdio: ["inherit", "pipe", "ignore"], windowsHide: true });
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (out.length < 65_536) out += chunk;
    });
    child.on("error", () => say("{}"));
    child.on("close", () => say(oneObject(out) ?? "{}"));
  } catch {
    say("{}");
  }
}
