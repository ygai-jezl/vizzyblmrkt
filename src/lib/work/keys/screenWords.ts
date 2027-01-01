import { dayWords } from "@/lib/connectors/period";
import { FORMER_TEAM_MEMBER } from "@/lib/team/former";
import { possessive } from "../screenWords";
import { antigravityHookLine, hookUpdateLine } from "../sessions/transcriptWords";
import { WORK_KEY_LIMITS, workKeyAppLabel, type WorkKeyApp, type WorkKeyPermission } from "./types";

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
  opensProductsLovable: "Products: this brand's product connections, their checks and catalog proposals, for Lovable's AI",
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

/** The two lines those lists gain while a brand keeps rules for its coding agents (WORK_RULES_ENABLED). */
export const KEY_CAN_RULES_WORDS = {
  write: "Suggest a rule for your coding agents, which waits on Work's Log for an admin or an owner.",
  never: "Keep, edit or drop a rule for your coding agents.",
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
      // With the year: a key can last a year, so on the day it is made it ends on today's date.
      return { text: `expires ${dayWords(k.expiresDay, true)}`, tone: "neutral" };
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

// --- Connected apps (website builder 9, MCP_SIGN_IN_ENABLED) ------------------------------------

/** The Connected apps sections' fixed words. */
export const CONNECTED_APPS_COPY = {
  title: "Connected apps",
  intro: "Apps you connected by signing in, with no key. Each one acts as you in the brand you picked. Disconnect one and it stops within a minute.",
  none: "No apps connected here yet.",
  /** The empty box while apps may sign in, over this copy's server addresses. */
  noneAdd: "No apps connected here yet. Add one of these addresses in your app, and it asks you to sign in:",
  howTo: "How to connect Claude, ChatGPT or another AI app",
  howToPath: "/help/connect-an-ai-app",
  noOthers: "No one else has connected an app here yet.",
  adminsOnly: "Admins only, like everyone's keys.",
  unverified: "Unverified",
  local: "Runs on your computer",
  readWrite: "Read and make changes",
  readOnly: "Read only",
  disconnect: "Disconnect",
  disconnecting: "Disconnecting…",
} as const;

/** The heading over other people's connected apps: "Everyone's connected apps in Lumen". */
export function everyoneAppsTitle(name: string): string {
  return `Everyone's connected apps in ${name}`;
}

/**
 * A connected app by name, always in quotes, since an app names itself (YouGrow checks only its
 * address), with whose it is when it isn't the reader's: "“Claude Code”", "Jo Park's “Claude”".
 */
export function appTitle(a: { name: string; mine: boolean; person: string }): string {
  const name = `“${a.name}”`;
  if (a.mine) return name;
  return `${a.person === FORMER_TEAM_MEMBER ? "A former team member's" : possessive(a.person)} ${name}`;
}

/** When a connected app was connected and last used: "Connected 22 Dec · last used 2 minutes ago". */
export function appUsedWords(a: { createdAt: string; lastUsedAt: string | null }, now: Date, timeZone = "UTC"): string {
  const today = dayKey(now.toISOString(), timeZone);
  const day = dayKey(a.createdAt, timeZone);
  return `Connected ${day === today ? "today" : dayWords(day)} · ${keyUsedWords(a.lastUsedAt, now, timeZone)}`;
}

/** The Disconnect dialog's words for an app (`title` as its row says it), in the brand it acts in. */
export function disconnectWords(a: { title: string; name: string; brandName: string }): { title: string; about: string; again: string } {
  return {
    title: `Disconnect ${a.title}?`,
    about: `It stops working in ${a.brandName} within a minute. What it already wrote in Work stays, marked with its name.`,
    again: `To use it again, sign in from ${a.name}.`,
  };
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

/**
 * What Lovable's settings say about the key (Work task 85): who can use the connection there, what Read
 * only stops, and where the key never goes.
 */
export const LOVABLE_KEY_NOTE =
  "In Lovable, only you can use this connection, with your role in this brand. Keep Sharing on Only me. With Read only, Lovable's AI can look and check, and can't propose anything. Paste the key only into that form, never into the chat or your app's code.";

/** What the Antigravity lines say to do once they have run. */
export const ANTIGRAVITY_READY = "Then open Antigravity, or restart it if it's open: the YouGrow tools are there, with nothing to fill in.";

/** The environment variable every app's lines read the key from, so it never sits in shell history. */
export const KEY_VARIABLE = "YOUGROW_WORK_KEY";
/** Where a person pastes their key in a file the lines show: never the key itself. */
export const KEY_PLACEHOLDER = "<your key>";

/**
 * Where Claude Code, VS Code and Grok Build take the YouGrow plugin from (website builder 8): a
 * GitHub repo whose root holds the marketplace files, and the plugin's folder in it.
 * src/lib/sites/mcp/plugin.ts works it out on the server.
 */
export interface PluginRepo {
  /** GitHub's owner/repo, as `claude plugin marketplace add` and VS Code's install link take it. */
  slug: string;
  /** The repo's https address. */
  url: string;
  /** The plugin's folder in the repo, such as plugins/yougrow; empty when the repo is the plugin. */
  folder: string;
}

/** This copy's addresses for the lines, and where its YouGrow plugin installs from. */
export interface ConnectUrls {
  mcp: string;
  rest: string;
  /** Where `agy plugin install` takes the YouGrow plugin from; missing while the Sites tools are off. */
  plugin?: string;
  /**
   * Where the other editors take the plugin from: there only while SITES_MORE_EDITORS_ENABLED is on,
   * which also gives Cursor its new name and VS Code its lines. Missing, every app's lines are as
   * they were before.
   */
  pluginRepo?: PluginRepo;
}

/**
 * How the YouGrow plugin goes into an editor whose servers go in a file (Grok Build and VS Code,
 * website builder 8), shown before the file.
 */
export interface PluginPart {
  intro: string;
  /** Lines to run in a terminal, as one block; empty when a link or a command puts it in. */
  lines: string[];
  /** A link that installs it, such as VS Code's. */
  link: { href: string; label: string } | null;
  note: string;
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
  /** How the YouGrow plugin goes in first, for Grok Build and VS Code with a key that opens Sites. */
  plugin?: PluginPart;
  /** An app's own form to fill in, one field a row, in place of `lines`, which say the same in text. `copy` marks a value to paste. */
  settings?: readonly { label: string; value: string; copy?: true }[];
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

// --- The other editors (website builder 8, SITES_MORE_EDITORS_ENABLED) ------------------------------

/** What the Claude Code lines say when they also install the plugin and add the Sites server. */
export const CLAUDE_EDITOR_NOTE =
  "User scope keeps the key in your own Claude Code settings, which the terminal, the desktop app and the VS Code extension share. Never use --scope project: a project's .mcp.json is often committed. The claude mcp remove lines take off YouGrow servers added earlier, for an older key or another copy, so this key replaces them. Chats already open keep the old ones: start a new chat to use this key.";

/** What the Claude Code lines' first two lines do. */
export const CLAUDE_PLUGIN_NOTE =
  "The first two lines add YouGrow's marketplace and install the YouGrow plugin, with its skills to build an idea's page, add its waitlist and read how it is doing. For a newer version later, run claude plugin marketplace update yougrow, then claude plugin update yougrow@yougrow.";

/** How the plugin goes into Grok Build: its Marketplace once YouGrow is listed, these lines until then. */
export const GROK_PLUGIN_INTRO =
  "First the plugin. Once YouGrow is in Grok Build's Marketplace, open Customize, then Marketplace, and install YouGrow. Until then, run these in a terminal: they copy the plugin into Grok Build's own plugins folder, replacing an older copy.";

export const GROK_PLUGIN_NOTE =
  "Then restart Grok Build, or run Developer: Reload Window. If your organisation turns off local plugins, the servers below still work on their own.";

/** Where the Grok Build lines put the plugin. */
export const GROK_PLUGIN_FOLDER = "~/.cursor/plugins/local/yougrow";

export const VSCODE_PLUGIN_LINK = "Open in VS Code";

/** What takes YouGrow out of Claude Code on a computer: both servers, then the plugin and its marketplace. */
export const CLAUDE_REMOVE_LINES: readonly string[] = [
  ...ANTIGRAVITY_SERVERS.map((s) => `claude mcp remove --scope user ${s.name}`),
  "claude plugin uninstall yougrow@yougrow",
  "claude plugin marketplace remove yougrow",
];

/** How the plugin goes into GitHub Copilot in VS Code. `{repo}` is the repo's address. */
export const VSCODE_PLUGIN_INTRO =
  "First the plugin, for GitHub Copilot in VS Code. Press Open in VS Code and confirm, or run Chat: Install Plugin from Source from the Command Palette with {repo}. Plugins need the chat.plugins.enabled setting on.";

export const VSCODE_PLUGIN_NOTE = "If you use Claude Code inside VS Code, use the Claude Code lines instead: they set up the extension too.";

/** Where VS Code's GitHub Copilot keeps a person's own servers (code.visualstudio.com, MCP configuration). */
export const VSCODE_MCP_FILE = "~/.copilot/mcp-config.json";

const FILE_NOTE = "The key stays in that one file, outside every repo. Never put it in your shell profile: every command an agent runs would then hold it.";

/** The servers a key's lines add, in Antigravity's order: Sites when it opens Sites, Work when it opens Work. */
function editorServers(origin: string, opens: readonly WorkKeyPermission[]): Array<{ name: string; url: string }> {
  const base = antigravityOrigin(origin);
  return ANTIGRAVITY_SERVERS.filter((s) => opens.includes(s.name === "yougrow-sites" ? "sites" : "work")).map((s) => ({ name: s.name, url: `${base}${s.path}` }));
}

/** A JSON file of servers, one line a row, with the placeholder where the person pastes the key; with no key, only each address. */
function serversFile(servers: Array<{ name: string; url: string }>, type?: "http", key = true): string[] {
  const mcpServers = Object.fromEntries(servers.map((s) => [s.name, { ...(type ? { type } : {}), url: s.url, ...(key ? { headers: { Authorization: `Bearer ${KEY_PLACEHOLDER}` } } : {}) }]));
  return JSON.stringify({ mcpServers }, null, 2).split("\n");
}

/** The Grok Build block: a sparse clone of the plugin's folder, copied into Grok Build's local plugins folder. */
export function grokPluginLines(repo: PluginRepo): string[] {
  const clone = repo.folder
    ? [`git clone --quiet --depth 1 --filter=blob:none --sparse ${repo.url}.git "$d"`, `git -C "$d" sparse-checkout set ${repo.folder}`]
    : [`git clone --quiet --depth 1 ${repo.url}.git "$d"`];
  const copy = repo.folder ? [`cp -R "$d/${repo.folder}" ${GROK_PLUGIN_FOLDER}`] : [`cp -R "$d/." ${GROK_PLUGIN_FOLDER}`, `rm -rf ${GROK_PLUGIN_FOLDER}/.git`];
  return ["(", "set -e", 'd="$(mktemp -d)"', ...clone, "mkdir -p ~/.cursor/plugins/local", `rm -rf ${GROK_PLUGIN_FOLDER}`, ...copy, 'rm -rf "$d"', ")"];
}

/** VS Code's install link for the plugin, from the repo's marketplace (code.visualstudio.com, agent plugins). */
export function vscodePluginLink(repo: PluginRepo): string {
  return `vscode://chat-plugin/install?source=${encodeURIComponent(repo.slug)}&plugin=yougrow`;
}

/** Claude Code's two lines: add the repo's marketplace, checking out only what the plugin needs, then install it. */
export function claudePluginLines(repo: PluginRepo): string[] {
  const sparse = repo.folder ? ` --sparse .claude-plugin ${repo.folder}` : "";
  return [`claude plugin marketplace add ${repo.slug}${sparse}`, "claude plugin install yougrow@yougrow"];
}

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
export function connectLines(app: WorkKeyApp, urls: ConnectUrls, o: { records?: boolean; opens?: readonly WorkKeyPermission[] } = {}): ConnectLines {
  // Website builder 8: while SITES_MORE_EDITORS_ENABLED is on (urls.pluginRepo), a key that opens
  // Sites also gets the YouGrow plugin and the Sites server in Claude Code, Grok Build and VS Code.
  const repo = urls.pluginRepo;
  const label = workKeyAppLabel(app, Boolean(repo));
  const opens = o.opens ?? ["work"];
  const withSites = repo && opens.includes("sites") ? repo : null;
  const origin = urls.mcp.replace(/\/api\/mcp\/work$/, "");
  switch (app) {
    case "claude_code": {
      if (withSites) {
        const servers = editorServers(origin, opens).flatMap((s) => [
          `claude mcp remove --scope user ${s.name} 2>/dev/null`,
          `claude mcp add --transport http --scope user ${s.name} ${s.url} --header "Authorization: Bearer $${KEY_VARIABLE}"`,
        ]);
        const intro = `Run these in your own terminal. ${PASTE}`;
        const note = `${CLAUDE_PLUGIN_NOTE} ${CLAUDE_EDITOR_NOTE}`;
        const install = claudePluginLines(withSites);
        if (o.records === false || !opens.includes("work")) return { app, label, intro, lines: [...install, ...keyBlock(servers)], hookLine: null, file: null, note };
        // The hook checks the key with this copy, so it goes over https too, but to this computer.
        const hookLine = hookUpdateLine(antigravityOrigin(origin));
        return { app, label, intro, lines: [...install, ...keyBlock([`export ${KEY_VARIABLE}`, ...servers, hookLine])], hookLine, file: null, note: `${note} ${HOOK_LINE_NOTE}` };
      }
      // `claude mcp add` refuses a name that is already there and the block runs on, so a new key or
      // another copy's lines moved the hook but left Work's tools on the old key. Take the old one off
      // first; when there is none, its "not found" line is hidden.
      const mcpRemove = "claude mcp remove --scope user yougrow-work 2>/dev/null";
      const mcpAdd = `claude mcp add --transport http --scope user yougrow-work ${urls.mcp} --header "Authorization: Bearer $${KEY_VARIABLE}"`;
      const userScope = `User scope keeps the key in your own Claude Code settings. Never use --scope project: a project's .mcp.json is often committed. ${MCP_REPLACE_NOTE}`;
      const intro = `Run these in your own terminal. ${PASTE}`;
      if (o.records === false) return { app, label, intro, lines: keyBlock([mcpRemove, mcpAdd]), hookLine: null, file: null, note: userScope };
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
      if (withSites) {
        return {
          app,
          label,
          intro: `Then add the servers to the Grok Build file in your home folder, never to a project's .cursor/mcp.json, and paste the key in place of ${KEY_PLACEHOLDER} in each.`,
          lines: serversFile(editorServers(origin, opens)),
          hookLine: null,
          file: "~/.cursor/mcp.json",
          note: FILE_NOTE,
          plugin: { intro: GROK_PLUGIN_INTRO, lines: grokPluginLines(withSites), link: null, note: GROK_PLUGIN_NOTE },
        };
      }
      return {
        app,
        label,
        intro: `Add this to the ${repo ? "Grok Build" : "Cursor"} file in your home folder, never to a project's .cursor/mcp.json, and paste the key in place of ${KEY_PLACEHOLDER}.`,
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
        note: FILE_NOTE,
      };
    // GitHub Copilot in VS Code (website builder 8): the plugin from the repo's marketplace, by its
    // install link or a command, and the servers in Copilot's own file in the home folder.
    case "vscode": {
      const servers = editorServers(origin, withSites ? opens : ["work"]);
      return {
        app,
        label,
        intro: `${withSites ? "Then add the servers" : "Add this"} to Copilot's file in your home folder, never to a project's .vscode/mcp.json, and paste the key in place of ${KEY_PLACEHOLDER}${servers.length > 1 ? " in each" : ""}.`,
        lines: serversFile(servers, "http"),
        hookLine: null,
        file: VSCODE_MCP_FILE,
        note: FILE_NOTE,
        ...(withSites ? { plugin: { intro: VSCODE_PLUGIN_INTRO.replace("{repo}", withSites.url), lines: [], link: { href: vscodePluginLink(withSites), label: VSCODE_PLUGIN_LINK }, note: VSCODE_PLUGIN_NOTE } } : {}),
      };
    }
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
      const sites = `${antigravityOrigin(origin)}/api/mcp/sites`;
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
    // Lovable's AI calls from Lovable's own servers too (Work task 85): the fields of Add MCP server, in
    // its order and by its names, with the key where it asks for a bearer token.
    case "lovable": {
      const settings = [
        { label: "Server name", value: "YouGrow", copy: true },
        { label: "Server URL", value: `${antigravityOrigin(origin)}/api/mcp/sites`, copy: true },
        { label: "Authentication", value: "Bearer token or API key" },
        { label: "Token", value: "Your new key" },
        { label: "Sharing", value: "Only me" },
      ] as const;
      return {
        app,
        label,
        intro: "In Lovable, open Connectors, press Add custom, then MCP server. Fill in these, then press Add server.",
        lines: settings.map((s) => `${s.label}: ${s.value}`),
        hookLine: null,
        file: null,
        note: LOVABLE_KEY_NOTE,
        settings,
      };
    }
    // One block, one paste (website builder 4): the plugin (skills, rules and the hooks, no servers
    // of its own, so it installs switched on), then both servers with the key, as Claude Code's lines
    // do, then the hook for a key that records. Nothing to fill in inside Antigravity.
    case "antigravity": {
      const base = antigravityOrigin(origin);
      const install = urls.plugin ? [pluginInstallLine(urls.plugin)] : [];
      const intro = `Run these in a terminal on the computer where Antigravity is installed. ${PASTE} ${ANTIGRAVITY_READY}`;
      const mcp = antigravityMcpLines(base);
      if (o.records === false) return { app, label, intro, lines: [...install, ...keyBlock(mcp)], hookLine: null, file: null, note: ANTIGRAVITY_NOTE };
      const hookLine = antigravityHookLine(base);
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

// --- Sign in with YouGrow (website builder 9, MCP_SIGN_IN_ENABLED) ----------------------------------

/** The editors whose lines can connect by signing in, with no key. */
export const SIGN_IN_EDITORS = ["antigravity", "claude_code", "cursor", "vscode"] as const;
export type SignInEditor = (typeof SIGN_IN_EDITORS)[number];

export function isSignInEditor(app: WorkKeyApp): app is SignInEditor {
  return (SIGN_IN_EDITORS as readonly string[]).includes(app);
}

/** What the lines with no key say, in each editor. */
export const SIGN_IN_LINE_WORDS = {
  intro: "Run these in your own terminal. There's no key in them: you sign in to YouGrow in the next step.",
  fileIntro: (editor: string, where: string) => `Then add the servers to the ${editor} file in your home folder, never to a project's ${where}. There's no key in them: you sign in to YouGrow in the next step.`,
  claude: "If you connected Claude Code with a key before, these lines replace it: a key left in its settings would stop it signing in. The plugin and the servers work in Claude Code's terminal, its desktop app and its VS Code extension.",
  antigravity: "If you connected Antigravity with a key before, these lines replace its YouGrow servers. They need a macOS or Linux terminal, or Git Bash on Windows.",
  file: "If the file already has yougrow-sites or yougrow-work with a key, replace them with these: a key left there would stop it signing in.",
} as const;

/**
 * The lines that connect an editor by signing in (website builder 9): the YouGrow plugin where the
 * key's lines install it, then each server by its address alone, with no key, header or variable.
 * Each server added with a key before is taken off first, so these replace it; a key left in an
 * editor's settings turns its sign in off. Addresses are https except a copy on this computer.
 */
export function signInConnectLines(app: SignInEditor, urls: ConnectUrls, opens: readonly WorkKeyPermission[] = ["sites"]): ConnectLines {
  const repo = urls.pluginRepo;
  const label = workKeyAppLabel(app, Boolean(repo));
  const origin = urls.mcp.replace(/\/api\/mcp\/work$/, "");
  const servers = editorServers(origin, opens);
  switch (app) {
    case "claude_code": {
      const lines = [
        ...(repo ? claudePluginLines(repo) : []),
        ...servers.flatMap((s) => [`claude mcp remove --scope user ${s.name} 2>/dev/null`, `claude mcp add --transport http --scope user ${s.name} ${s.url}`]),
      ];
      return { app, label, intro: SIGN_IN_LINE_WORDS.intro, lines, hookLine: null, file: null, note: `${repo ? `${CLAUDE_PLUGIN_NOTE} ` : ""}${SIGN_IN_LINE_WORDS.claude}` };
    }
    case "antigravity": {
      const lines = [...(urls.plugin ? [pluginInstallLine(urls.plugin)] : []), ...servers.flatMap((s) => [`agy mcp remove ${s.name} 2>/dev/null`, `agy mcp add ${s.name} ${s.url}`])];
      return { app, label, intro: SIGN_IN_LINE_WORDS.intro, lines, hookLine: null, file: null, note: SIGN_IN_LINE_WORDS.antigravity };
    }
    case "cursor":
      return {
        app,
        label,
        intro: SIGN_IN_LINE_WORDS.fileIntro(label, ".cursor/mcp.json"),
        lines: serversFile(servers, undefined, false),
        hookLine: null,
        file: "~/.cursor/mcp.json",
        note: SIGN_IN_LINE_WORDS.file,
        ...(repo ? { plugin: { intro: GROK_PLUGIN_INTRO, lines: grokPluginLines(repo), link: null, note: GROK_PLUGIN_NOTE } } : {}),
      };
    case "vscode":
      return {
        app,
        label,
        intro: SIGN_IN_LINE_WORDS.fileIntro("Copilot", ".vscode/mcp.json"),
        lines: serversFile(servers, "http", false),
        hookLine: null,
        file: VSCODE_MCP_FILE,
        note: SIGN_IN_LINE_WORDS.file,
        ...(repo ? { plugin: { intro: VSCODE_PLUGIN_INTRO.replace("{repo}", repo.url), lines: [], link: { href: vscodePluginLink(repo), label: VSCODE_PLUGIN_LINK }, note: VSCODE_PLUGIN_NOTE } } : {}),
      };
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
