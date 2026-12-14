import { execFile } from "node:child_process";
import * as fs from "node:fs";
import { writeFileAtomic, type HookEnv, type HookPaths, type KeyStoreKind } from "./state.js";

/**
 * Where the hook keeps a person's Work key (K's Work slice, decision S7):
 *
 * - `install` saves it in the system keychain: macOS Keychain through the `security` tool, or the
 *   Secret Service on Linux through `secret-tool`; else in `~/.yougrow/work-key`, readable only by
 *   its person. The installed hook reads it only from there (readSavedKey), never from the
 *   environment: a terminal's `YOUGROW_WORK_KEY` may be another app's key, and every chat started
 *   from that terminal would send it.
 * - `YOUGROW_WORK_KEY` in the environment is for `install` itself, and for `work-hook run` in a
 *   cloud environment or a script (readKey).
 *
 * Never Claude Code's own `env` settings (every command an agent runs would hold it), a repo file
 * or a chat. The key never goes on a command line, where other programs could read it: `security`
 * takes it on its interactive input and `secret-tool` on its standard input.
 */

export const KEY_SERVICE = "yougrow-work";
/** The keychain service for this app's key: its paths say which (Antigravity's is its own, from 0.7.0). */
const serviceOf = (d: { paths: HookPaths }): string => (/^[a-z-]{1,64}$/.test(d.paths.keyService) ? d.paths.keyService : KEY_SERVICE);
const KEY_LABEL = "YouGrow Work key";
/** The account a key is saved under: this copy's host, with its port when it has one. */
export const ACCOUNT = /^[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/;

/** A program run with its input on stdin: its exit code and what it printed. Tests pass a fake. */
export type Runner = (file: string, args: readonly string[], o: { input?: string; timeoutMs: number; cwd?: string; env?: NodeJS.ProcessEnv }) => Promise<{ code: number; stdout: string }>;

/** Runs a program with no shell, and a child environment without the key. */
export const runProgram: Runner = (file, args, o) =>
  new Promise((resolve) => {
    const env = { ...(o.env ?? process.env) };
    delete env.YOUGROW_WORK_KEY;
    let child: ReturnType<typeof execFile>;
    try {
      child = execFile(file, [...args], { timeout: o.timeoutMs, cwd: o.cwd, env, maxBuffer: 1024 * 1024, windowsHide: true, encoding: "utf8" }, (err, stdout) => {
        const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 1) : 0;
        resolve({ code, stdout: typeof stdout === "string" ? stdout : "" });
      });
    } catch {
      resolve({ code: 127, stdout: "" });
      return;
    }
    child.on("error", () => resolve({ code: 127, stdout: "" }));
    if (child.stdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(o.input ?? "");
    }
  });

// --- The key's shape -----------------------------------------------------------------------------

/** `ygw_`, the key id (20 base32), the secret (43 base64url) and a 6 character checksum: as the app's src/lib/work/keys/token.ts. */
const KEY_SHAPE = /^ygw_[a-z2-7]{20}_[A-Za-z0-9_-]{43}[A-Za-z0-9]{6}$/;
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

let crcTable: Uint32Array | null = null;
/** CRC32, as zlib computes it; written out because zlib.crc32 needs Node 22 and the SDK runs on 18. */
export function crc32(text: string): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of Buffer.from(text, "utf8")) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A key's last 6 characters: the CRC32 of everything before, in base62. */
export function workKeyChecksum(body: string): string {
  let n = crc32(body);
  let out = "";
  for (let i = 0; i < 6; i += 1) {
    out = BASE62[n % 62] + out;
    n = Math.floor(n / 62);
  }
  return out;
}

/** Whether a string is a whole Work key with a good checksum. Reads nothing. */
export function isWorkKey(key: unknown): key is string {
  if (typeof key !== "string" || !KEY_SHAPE.test(key)) return false;
  return workKeyChecksum(key.slice(0, 68)) === key.slice(68);
}

// --- The stores ----------------------------------------------------------------------------------

/** The stores to try on this platform, best first. */
export function storesFor(platform: NodeJS.Platform): KeyStoreKind[] {
  if (platform === "darwin") return ["keychain", "file"];
  if (platform === "linux") return ["secret_service", "file"];
  return ["file"];
}

/** What each store is called in what install prints. */
export const STORE_WORDS: Record<KeyStoreKind, string> = {
  keychain: "your macOS Keychain",
  secret_service: "your system keyring (Secret Service)",
  file: "~/.yougrow/work-key, readable only by you",
};

export interface KeyStoreDeps {
  paths: HookPaths;
  run: Runner;
}

async function saveIn(kind: KeyStoreKind, account: string, key: string, d: KeyStoreDeps): Promise<boolean> {
  if (!isWorkKey(key) || !ACCOUNT.test(account)) return false;
  if (kind === "keychain") {
    // On security's own input, never its command line. A key and an account are letters, digits
    // and . _ : -, so neither needs quoting.
    const line = `add-generic-password -U -s ${serviceOf(d)} -a ${account} -w ${key}\n`;
    const r = await d.run("/usr/bin/security", ["-i"], { input: line, timeoutMs: 5_000 });
    return r.code === 0 && (await readFrom(kind, account, d)) === key;
  }
  if (kind === "secret_service") {
    const r = await d.run("secret-tool", ["store", `--label=${KEY_LABEL}`, "service", serviceOf(d), "account", account], { input: key, timeoutMs: 5_000 });
    return r.code === 0 && (await readFrom(kind, account, d)) === key;
  }
  writeFileAtomic(d.paths.keyFile, `${key}\n`, 0o600);
  return true;
}

async function readFrom(kind: KeyStoreKind, account: string, d: KeyStoreDeps): Promise<string | null> {
  if (kind === "keychain") {
    const r = await d.run("/usr/bin/security", ["find-generic-password", "-s", serviceOf(d), "-a", account, "-w"], { timeoutMs: 3_000 });
    const key = r.stdout.trim();
    return r.code === 0 && isWorkKey(key) ? key : null;
  }
  if (kind === "secret_service") {
    const r = await d.run("secret-tool", ["lookup", "service", serviceOf(d), "account", account], { timeoutMs: 3_000 });
    const key = r.stdout.trim();
    return r.code === 0 && isWorkKey(key) ? key : null;
  }
  try {
    const key = fs.readFileSync(d.paths.keyFile, "utf8").trim();
    return isWorkKey(key) ? key : null;
  } catch {
    return null;
  }
}

/**
 * Save the key in the best store this computer has, and answer which. A store is used only when
 * the key reads back from it; the private file is the last place.
 */
export async function saveKey(o: { account: string; key: string; platform: NodeJS.Platform; only?: KeyStoreKind }, d: KeyStoreDeps): Promise<KeyStoreKind | null> {
  const kinds = o.only ? [o.only] : storesFor(o.platform);
  for (const kind of kinds) {
    if (await saveIn(kind, o.account, o.key, d).catch(() => false)) {
      // A key saved in a keychain leaves no copy in the file.
      if (kind !== "file") forgetFile(d.paths);
      return kind;
    }
  }
  return null;
}

/** The key `install` saved, from its store only: what the installed hook sends. */
export async function readSavedKey(o: { store: KeyStoreKind; account: string }, d: KeyStoreDeps): Promise<string | null> {
  return readFrom(o.store, o.account, d).catch(() => null);
}

/** The key `work-hook run` uses: the environment's when it is a Work key, else the saved one. */
export async function readKey(o: { store: KeyStoreKind; account: string; env: HookEnv }, d: KeyStoreDeps): Promise<string | null> {
  if (isWorkKey(o.env.YOUGROW_WORK_KEY)) return o.env.YOUGROW_WORK_KEY;
  return readSavedKey(o, d);
}

function forgetFile(paths: HookPaths): void {
  try {
    fs.unlinkSync(paths.keyFile);
  } catch {
    // None there.
  }
}

/** Remove the saved key from its store. */
export async function forgetKey(o: { store: KeyStoreKind; account: string }, d: KeyStoreDeps): Promise<void> {
  if (o.store === "keychain") await d.run("/usr/bin/security", ["delete-generic-password", "-s", serviceOf(d), "-a", o.account], { timeoutMs: 3_000 }).catch(() => null);
  if (o.store === "secret_service") await d.run("secret-tool", ["clear", "service", serviceOf(d), "account", o.account], { timeoutMs: 3_000 }).catch(() => null);
  // The private file only when that is where the key was: a key just saved there for another copy stays.
  if (o.store === "file") forgetFile(d.paths);
}
