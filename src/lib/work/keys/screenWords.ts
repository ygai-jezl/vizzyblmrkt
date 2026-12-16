import { dayWords } from "@/lib/connectors/period";
import { FORMER_TEAM_MEMBER } from "@/lib/team/former";
import { possessive } from "../screenWords";
import { antigravityHookLine, hookUpdateLine } from "../sessions/transcriptWords";
import { WORK_KEY_APP_LABEL, WORK_KEY_LIMITS, type WorkKeyApp } from "./types";

/**
 * The words the Work keys page says (K's Work slice, plan section 9, screen 1): its headings, what
 * a key can and never does, each key's row, and the lines a person runs in their own terminal to
 * connect an app. Fixed sentences are literals here, so the help page can quote them. House style:
 * src/lib/content/writingRules.ts.
 *
 * Pure: plain data and pure helpers, so the keys page can use it in the browser.
 */

export const KEYS_PAGE_COPY = {
  title: "Work keys",
  make: "Make a key",
  yours: "Your keys",
  noKeys: "You have no keys here yet.",
  noOthers: "No one else has a key here yet.",
  canTitle: "What a key can do",
  neverTitle: "What it never does",
  notUsed: "not used yet",
  revoke: "Revoke",
  // The make dialog.
  makeAbout: "For one app on one computer. You see the key once.",
  name: "Name",
  namePlaceholder: "Laptop",
  app: "App",
  access: "Access",
  expires: "Expires in",
  scriptApp: "A script (reads only)",
  scriptReadOnly: "A script reads only: Work's API for scripts takes reads.",
  // What a key opens, shown while YouGrow's tools for your editor are on.
  opens: "What the key opens",
  opensWork: "Work: tasks, plans, the Log and coding sessions",
  opensSites: "Sites: this brand's ideas, look and waitlist, connecting pages and their results, for building a page in your own AI editor",
  opensProducts: "Products: this brand's product connections, their checks and catalog proposals, for Base44's AI",
  opensNone: "Tick at least one.",
  makeIt: "Make the key",
  making: "Making…",
  signInTitle: "Sign in again",
  signIn: "Sign in again",
  signInThen: "You'll come back here to make your key.",
  cancel: "Cancel",
  // Shown once.
  shownTitle: "Your new key",
  shownAbout: "Copy it now and connect your app. Work never shows it again.",
  copyKey: "Copy key",
  showKey: "Show the key",
  hideKey: "Hide the key",
  copied: "Copied",
  copy: "Copy",
  done: "Done",
  // Revoke.
  revokeWhy: "Why",
  revoking: "Revoking…",
} as const;

/** What a key can do, for a person: the reads, then the writes when keys here may write back. */
export const KEY_CAN_WORDS = {
  read: "Read the tasks you see, one task in full with its plans and coding sessions, the Log and the decisions.",
  write: [
    "Log what it did, and link its pull request.",
    "Suggest a task, which waits in Review for a person.",
    "Keep a plan on a task and ask for your OK.",
    "Draft a decision with its pick and why, for a person to choose.",
    "From Claude Code, keep each chat on its task as a coding session, with its summaries and closing note.",
  ],
  never: [
    "Set Must have, change a task's fields or close it.",
    "Approve a plan, choose a decision or mark a check.",
    "Tick Agent can build, delete or import tasks.",
    "Merge, deploy or turn a switch on.",
  ],
} as const;

/** The day a moment falls on in a zone, as YYYY-MM-DD. */
function dayKey(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

/** A moment near now in words: "just now", "2 minutes ago", "3 hours ago", "yesterday", "3 days ago", else its day. */
export function agoWords(iso: string, now: Date, timeZone = "UTC"): string {
  const ms = now.getTime() - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return min === 1 ? "1 minute ago" : `${min} minutes ago`;
  const hours = Math.floor(min / 60);
  const today = dayKey(now.toISOString(), timeZone);
  const day = dayKey(iso, timeZone);
  if (day === today) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return `on ${dayWords(day)}`;
}

/**
 * What a key's row says about its coding sessions: "12 coding sessions", "Records coding sessions"
 * before its first, or null for a key that never records them.
 */
/** The keys page, and where a fresh sign in for a key comes back to: the page with the make dialog open. */
export const KEYS_PAGE_PATH = "/admin/work/keys";
export const MAKE_KEY_PARAM = "make";
export const MAKE_KEY_AFTER_SIGN_IN = `${KEYS_PAGE_PATH}?${MAKE_KEY_PARAM}=1`;

/** The keys page's address asks for the make dialog: ?make=1, where a fresh sign in comes back to. */
export function opensMakeDialog(params: Record<string, string | string[] | undefined> | undefined): boolean {
  return params?.[MAKE_KEY_PARAM] === "1";
}

/**
 * Whether a key that records sessions keeps full transcripts, for its row: a key keeps them only
 * if it was made while its organisation kept them, so one made before says how to get them.
 */
export function keyTranscriptsWords(keeps: boolean, organisationKeeps: boolean): string {
  if (keeps) return "Keeps transcripts";
  return organisationKeeps ? "No transcripts: make a new key to keep them" : "No transcripts";
}

export function keySessionsWords(records: boolean, count: number | null): string | null {
  if (count === null) return null;
  if (count === 0) return records ? "Records coding sessions" : null;
  return count === 1 ? "1 coding session" : `${count.toLocaleString("en-GB")} coding sessions`;
}

/** What a key's row says about its use: "last used 2 minutes ago", with the tool it called last. */
export function keyUsedWords(lastUsedAt: string | null, now: Date, timeZone = "UTC"): string {
  return lastUsedAt ? `last used ${agoWords(lastUsedAt, now, timeZone)}` : KEYS_PAGE_COPY.notUsed;
}

export type KeyTone = "neutral" | "amber" | "red";

/** A key's state for its row: what it says about its expiry or why it stopped, and its tone. */
export function keyExpiryWords(
  k: { state: "live" | "expiring" | "expired" | "revoked" | "stopped"; expiresAt: string; expiresDay: string; revokedAt: string | null; revokedBy: string | null; revokedWhyLabel: string | null; stopped: string | null },
  now: Date,
  timeZone = "UTC",
): { text: string; tone: KeyTone } {
  switch (k.state) {
    case "revoked": {
      const day = k.revokedAt ? dayWords(dayKey(k.revokedAt, timeZone)) : "";
      const by = k.revokedBy ? ` by ${k.revokedBy === "You" ? "you" : k.revokedBy}` : "";
      return { text: `revoked ${day}${by}${k.revokedWhyLabel ? `, ${k.revokedWhyLabel}` : ""}`.replace(/ +/g, " ").trim(), tone: "neutral" };
    }
    case "stopped":
      return { text: k.stopped ?? "Stopped.", tone: "red" };
    case "expired":
      return { text: `expired on ${dayWords(k.expiresDay)}`, tone: "red" };
    case "expiring": {
      const days = Math.max(0, Math.ceil((Date.parse(k.expiresAt) - now.getTime()) / 86_400_000));
      return { text: days <= 1 ? "expires within a day" : `expires in ${days} days`, tone: "amber" };
    }
    case "live":
      return { text: `expires ${dayWords(k.expiresDay)}`, tone: "neutral" };
  }
}

/** A key by name, with whose it is when it isn't the reader's: "“Laptop”", "Sam's “Desk”". */
export function keyTitle(k: { name: string; mine: boolean; person: string }): string {
  if (k.mine) return `“${k.name}”`;
  const whose = k.person === FORMER_TEAM_MEMBER ? "A former team member's" : possessive(k.person);
  return `${whose} “${k.name}”`;
}

/** The revoke dialog's title: "Revoke “Laptop”?" for your own, "Revoke Sam's “Desk”?" for someone else's. */
export function revokeTitle(k: { name: string; mine: boolean; person: string }): string {
  const t = keyTitle(k);
  return `Revoke ${t.startsWith("A former") ? `a${t.slice(1)}` : t}?`;
}

/** The heading over other people's keys: "Everyone's keys in Lumen". */
export function everyoneKeysTitle(name: string): string {
  return `Everyone's keys in ${name}`;
}

/** The key as the page shows it once it is copied away: its prefix and its last 4 characters. */
export function maskedKey(token: string): string {
  return token.length > 8 ? `${token.slice(0, 4)}…${token.slice(-4)}` : "…";
}

// --- Connecting an app ---------------------------------------------------------------------------

/**
 * This copy's own address for the lines a person runs, from the address the keys page was opened
 * on. Only a plain http(s) host with an optional port is used, since the lines go into a shell; any
 * other value gives a placeholder the person fills in.
 */
export const ADDRESS_PLACEHOLDER = "https://your-yougrow-address";

export function copyOrigin(raw: string): string {
  const m = /^(https?):\/\/([a-z0-9.-]+(?::\d{1,5})?)$/i.exec((raw ?? "").trim().replace(/\/+$/, ""));
  if (!m || !m[2] || m[2].startsWith(".") || m[2].includes("..")) return ADDRESS_PLACEHOLDER;
  return `${m[1]!.toLowerCase()}://${m[2].toLowerCase()}`;
}

/** Hosts that are this computer: the only ones Antigravity's lines reach over plain http. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * This copy's address in Antigravity's lines: https always, except a copy on this computer
 * (`npm run local`), so a key never goes over plain http to another machine (website builder 4).
 */
export function antigravityOrigin(raw: string): string {
  const base = copyOrigin(raw);
  const host = base.replace(/^https?:\/\//, "").replace(/:\d+$/, "");
  return LOOPBACK_HOSTS.has(host) ? base : base.replace(/^http:\/\//, "https://");
}

/** The servers Antigravity's lines add, by the names the YouGrow plugin's skills use. */
export const ANTIGRAVITY_SERVERS = [
  { name: "yougrow-sites", path: "/api/mcp/sites" },
  { name: "yougrow-work", path: "/api/mcp/work" },
] as const;

/**
 * The `agy mcp add` lines: both YouGrow servers in Antigravity's own settings
 * (~/.gemini/config/mcp_config.json, which the Antigravity app, IDE and CLI share), each with the
 * key from the block's shell variable. `agy mcp add` adds or replaces, so a new key or another copy
 * takes over both, and a key without Work leaves Work's server listing no tools.
 */
export function antigravityMcpLines(origin: string): string[] {
  const base = antigravityOrigin(origin);
  return ANTIGRAVITY_SERVERS.map((s) => `agy mcp add --header "Authorization: Bearer $${KEY_VARIABLE}" ${s.name} ${base}${s.path}`);
}

/**
 * What takes YouGrow out of Antigravity on a computer: both servers, with the key they hold, then the
 * plugin. Stopping the recording hook alone leaves these (website builder 4).
 */
export const ANTIGRAVITY_REMOVE_LINES: readonly string[] = [...ANTIGRAVITY_SERVERS.map((s) => `agy mcp remove ${s.name}`), "agy plugin uninstall yougrow"];

/** Work's MCP server and its REST reads on this copy. */
export function workKeyUrls(origin: string): { mcp: string; rest: string; sites: string } {
  const base = copyOrigin(origin);
  return { mcp: `${base}/api/mcp/work`, rest: `${base}/api/v2/work`, sites: `${base}/api/mcp/sites` };
}

/**
 * The line that installs the YouGrow plugin in Antigravity, from where this copy's plugin lives
 * (src/lib/sites/mcp/plugin.ts reads it on the server and hands it to the page).
 */
export function pluginInstallLine(source: string): string {
  return `agy plugin install ${source}`;
}

/** What the Antigravity lines say about where the key goes. */
export const ANTIGRAVITY_NOTE =
  "The agy mcp add lines keep the key in Antigravity's own settings on this computer, and Antigravity sends it only to your YouGrow. Run them again with a new key and the YouGrow tools use it; the recording hook changes only when the new key records too. They need a macOS or Linux terminal, or Git Bash on Windows. Never paste the key into a chat or a file in a project.";

/**
 * What Base44's settings say about the key (Work task 34): where Base44 keeps it, what Read only
 * stops, and never the chat.
 */
export const BASE44_KEY_NOTE =
  "Base44 keeps the key in your workspace's settings and sends it only to your YouGrow. Everyone in that workspace, and every app in it, can use the key with your role in this brand, so add it only to a workspace your own team uses. With Read only, Base44's AI can read but can't make a page key or propose your catalog. Never paste the key into the AI chat or into your app's code.";

/** What the Antigravity lines say to do once they have run. */
export const ANTIGRAVITY_READY = "Then open Antigravity, or restart it if it's open: the YouGrow tools are there, with nothing to fill in.";

/** The environment variable every app's lines read the key from, so it never sits in shell history. */
export const KEY_VARIABLE = "YOUGROW_WORK_KEY";
/** Where a person pastes their key in a file the lines show: never the key itself. */
export const KEY_PLACEHOLDER = "<your key>";

/** This copy's addresses for the lines, and where its YouGrow plugin installs from (Antigravity's lines). */
export interface ConnectUrls {
  mcp: string;
  rest: string;
  /** Where `agy plugin install` takes the YouGrow plugin from; missing while the Sites tools are off. */
  plugin?: string;
}

/** The one way to connect an app with a key: a line to read, what to run or paste, and a note. */
export interface ConnectLines {
  app: WorkKeyApp;
  label: string;
  intro: string;
  /** What to run in a terminal, one command a line; or the file's text for an app with a file. */
  lines: string[];
  /** The line among them that installs the hook, for a Claude Code or Antigravity key that records coding sessions. */
  hookLine: string | null;
  /** The file the lines go in, for an app connected by a file. */
  file: string | null;
  note: string;
}

const PASTE =
  "Paste them all at once. When it asks for your Work key, paste the key and press Enter: nothing shows as you paste. They run as one block, so the key stays inside it and is gone from this terminal when the block ends.";

/**
 * What the Claude Code lines' first claude line does: a key made later, or another copy's key,
 * replaces the one Claude Code has. An open chat keeps the tools it started with.
 */
export const MCP_REPLACE_NOTE =
  "The claude mcp remove line takes off a yougrow-work connection made earlier, for an older key or another copy, so this key replaces it. Chats already open keep the old one: start a new chat to use this key.";

/** What the Antigravity lines' npx line does, for a key that records coding sessions. */
export const ANTIGRAVITY_HOOK_NOTE =
  "The npx line saves the key for the YouGrow plugin's hooks, which record each Antigravity conversation on this computer as a coding session, with no transcript. It checks the key with Work, asks first, changes no settings file, and keeps the key in your system keychain, or a private file where there is none, apart from any Claude Code key.";

/** What the Claude Code lines' npx line does. */
export const HOOK_LINE_NOTE =
  "The npx line installs the hook that records each Claude Code chat on this computer as a coding session: it shows what it adds to your own ~/.claude/settings.json and asks first, and keeps the key in your system keychain.";

/**
 * Asks for the key where the person can see it, then reads it without showing it: `read -s` alone
 * waits with no sign that it is waiting, so the lines looked as if they did nothing.
 */
export const KEY_PROMPT_LINES = ["printf 'Paste your Work key, then press Enter: '", `read -rs ${KEY_VARIABLE}`, "echo"];

/**
 * Lines run as one ( ... ) block after the key prompt. A shell reads the whole block before it runs
 * any of it, so no pasted line can be taken as the key, and the key leaves the terminal with the
 * block: a Claude Code started from that terminal later never holds it (decision S7).
 */
export function keyBlock(inner: string[]): string[] {
  return ["(", ...KEY_PROMPT_LINES, ...inner, ")"];
}

/**
 * The lines that connect each app (plan decision 7). The key is read into a shell variable, so
 * history keeps only its name; Claude Code keeps it in your own user settings, Cursor in your
 * global file, and never a project's file, which is often committed.
 *
 * A Claude Code key that records coding sessions (decision S6, v3) also installs the hook, which
 * reads the key from the environment once, so the block exports it for that line. An Antigravity
 * key that records them (website builder slice 4) saves the key for the plugin's hooks the same way.
 * `records` is on unless the key records none.
 */
export function connectLines(app: WorkKeyApp, urls: ConnectUrls, o: { records?: boolean } = {}): ConnectLines {
  const label = WORK_KEY_APP_LABEL[app];
  switch (app) {
    case "claude_code": {
      // `claude mcp add` refuses a name that is already there and the block runs on, so a new key or
      // another copy's lines moved the hook but left Work's tools on the old key. Take the old one off
      // first; when there is none, its "not found" line is hidden.
      const mcpRemove = "claude mcp remove --scope user yougrow-work 2>/dev/null";
      const mcpAdd = `claude mcp add --transport http --scope user yougrow-work ${urls.mcp} --header "Authorization: Bearer $${KEY_VARIABLE}"`;
      const userScope = `User scope keeps the key in your own Claude Code settings. Never use --scope project: a project's .mcp.json is often committed. ${MCP_REPLACE_NOTE}`;
      const intro = `Run these in your own terminal. ${PASTE}`;
      if (o.records === false) return { app, label, intro, lines: keyBlock([mcpRemove, mcpAdd]), hookLine: null, file: null, note: userScope };
      const origin = urls.mcp.replace(/\/api\/mcp\/work$/, "");
      const hookLine = hookUpdateLine(origin);
      return {
        app,
        label,
        intro,
        lines: keyBlock([`export ${KEY_VARIABLE}`, mcpRemove, mcpAdd, hookLine]),
        hookLine,
        file: null,
        note: `${userScope} ${HOOK_LINE_NOTE}`,
      };
    }
    // The key goes in Cursor's own file in your home folder, outside every repo (plan decision 7's
    // fallback), never in a shell profile: every command an agent runs would then hold it, and a
    // Claude Code started from that shell would inherit another app's key.
    case "cursor":
      return {
        app,
        label,
        intro: `Add this to the Cursor file in your home folder, never to a project's .cursor/mcp.json, and paste the key in place of ${KEY_PLACEHOLDER}.`,
        lines: [
          "{",
          '  "mcpServers": {',
          '    "yougrow-work": {',
          `      "url": "${urls.mcp}",`,
          `      "headers": { "Authorization": "Bearer ${KEY_PLACEHOLDER}" }`,
          "    }",
          "  }",
          "}",
        ],
        hookLine: null,
        file: "~/.cursor/mcp.json",
        note: "The key stays in that one file, outside every repo. Never put it in your shell profile: every command an agent runs would then hold it.",
      };
    case "mcp_other":
      return {
        app,
        label,
        intro: "In the app's own settings for you, add a server that it reaches over HTTP:",
        lines: [`Address: ${urls.mcp}`, `Header: Authorization: Bearer ${KEY_PLACEHOLDER}`],
        hookLine: null,
        file: null,
        note: "Keep the key in the app's settings for you, never in a file inside a repo.",
      };
    case "script":
      return {
        app,
        label,
        intro: `Run these in your own terminal. ${PASTE}`,
        lines: keyBlock([`curl -s -H "Authorization: Bearer $${KEY_VARIABLE}" ${urls.rest}/tasks`]),
        hookLine: null,
        file: null,
        note: "A script reads only. Keep the key in your computer's keychain or an environment variable, never in a file inside a repo.",
      };
    // Base44's AI reaches the Sites server from Base44's own servers (Work task 34): the fields of a
    // custom MCP server in the workspace's settings, with the key in its header, never a terminal.
    case "base44": {
      const sites = `${antigravityOrigin(urls.mcp.replace(/\/api\/mcp\/work$/, ""))}/api/mcp/sites`;
      return {
        app,
        label,
        intro: `In Base44, add a custom MCP server to your workspace with these settings, and paste the key in place of ${KEY_PLACEHOLDER}.`,
        lines: ["Name: YouGrow", `Address: ${sites}`, "Sign in: Not required", `Header: Authorization: Bearer ${KEY_PLACEHOLDER}`, "Access: Read & write"],
        hookLine: null,
        file: null,
        note: BASE44_KEY_NOTE,
      };
    }
    // One block, one paste (website builder 4): the plugin (skills, rules and the hooks, no servers
    // of its own, so it installs switched on), then both servers with the key, as Claude Code's lines
    // do, then the hook for a key that records. Nothing to fill in inside Antigravity.
    case "antigravity": {
      const origin = antigravityOrigin(urls.mcp.replace(/\/api\/mcp\/work$/, ""));
      const install = urls.plugin ? [pluginInstallLine(urls.plugin)] : [];
      const intro = `Run these in a terminal on the computer where Antigravity is installed. ${PASTE} ${ANTIGRAVITY_READY}`;
      const mcp = antigravityMcpLines(origin);
      if (o.records === false) return { app, label, intro, lines: [...install, ...keyBlock(mcp)], hookLine: null, file: null, note: ANTIGRAVITY_NOTE };
      const hookLine = antigravityHookLine(origin);
      return {
        app,
        label,
        intro,
        lines: [...install, ...keyBlock([...mcp, `export ${KEY_VARIABLE}`, hookLine])],
        hookLine,
        file: null,
        note: `${ANTIGRAVITY_NOTE} ${ANTIGRAVITY_HOOK_NOTE}`,
      };
    }
  }
}

/** Whether a sign in is still fresh enough to make a key, from when its window ends. */
export function signInFresh(freshUntil: string | null, now: Date): boolean {
  return freshUntil !== null && Date.parse(freshUntil) > now.getTime();
}

/** When a sign in at `at` stops being fresh enough to make a key (plan decision 6). */
export function freshUntilOf(at: Date): string {
  return new Date(at.getTime() + WORK_KEY_LIMITS.freshSignInMs).toISOString();
}
