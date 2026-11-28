import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { crc32 } from "node:zlib";

/**
 * The Work key's format (plan decision 2), pure:
 *
 *   ygw_<20 base32>_<43 base64url><6 base62>   74 characters, parsed by fixed lengths
 *
 * - The 20 base32 characters are the key id: the record is `wk_` and the same 20.
 * - The 43 are a 256 bit secret.
 * - The last 6 are a CRC32 checksum of everything before, in base62, as GitHub's tokens carry: a
 *   key with a wrong length or checksum is refused before any read, and a scanner can check one
 *   offline (src/lib/work/sessions/scan.ts will).
 *
 * Work keeps only sha256(keyId + ":" + secret), so the hash binds the key id, and the secret's last
 * 4 characters to tell keys apart. Nothing reads a key back, so nothing is sealed. Checks are in
 * constant time, as secretMatches is in src/lib/connect/connectionAuth.ts.
 */

export const WORK_KEY_PREFIX = "ygw_";
export const WORK_KEY_LENGTH = 74;
/** For repo hosts that take a custom secret scanning pattern (the help page quotes it). */
export const WORK_KEY_SCAN_PATTERN = "ygw_[a-z2-7]{20}_[A-Za-z0-9_-]{43}[A-Za-z0-9]{6}";

const ID_CHARS = 20;
const SECRET_CHARS = 43;
const CHECK_CHARS = 6;
const SHAPE = new RegExp(`^${WORK_KEY_SCAN_PATTERN}$`);
/** The lower case base32 of randomToken in src/lib/connect/keys.ts: 5 random bits a character. */
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** `wk_` and 20 base32: the record's id for the key id the key carries. */
export const workKeyIdOf = (keyChars: string): string => `wk_${keyChars}`;

function base32(chars: number): string {
  const bytes = randomBytes(chars);
  let out = "";
  for (let i = 0; i < chars; i += 1) out += BASE32[bytes[i]! & 31];
  return out;
}

/** CRC32 of `body` as 6 base62 characters (62^6 is past 2^32, so every value fits). */
export function workKeyChecksum(body: string): string {
  let n = crc32(body) >>> 0;
  let out = "";
  for (let i = 0; i < CHECK_CHARS; i += 1) {
    out = BASE62[n % 62] + out;
    n = Math.floor(n / 62);
  }
  return out;
}

export interface NewWorkKey {
  /** The record's id, `wk_` and 20 base32. */
  keyId: string;
  secret: string;
  /** The whole key, shown to its person once. */
  token: string;
}

/** A new key: its id, its secret and the whole key. The caller keeps only the hash and the hint. */
export function newWorkKey(): NewWorkKey {
  const keyChars = base32(ID_CHARS);
  const secret = randomBytes(32).toString("base64url");
  const body = `${WORK_KEY_PREFIX}${keyChars}_${secret}`;
  return { keyId: workKeyIdOf(keyChars), secret, token: `${body}${workKeyChecksum(body)}` };
}

/**
 * A key's id and secret, or null when its length, its characters or its checksum is wrong. Reads
 * nothing: a made up key costs no read.
 */
export function parseWorkKey(token: string | null | undefined): { keyId: string; secret: string } | null {
  if (typeof token !== "string" || token.length !== WORK_KEY_LENGTH || !SHAPE.test(token)) return null;
  const bodyLength = WORK_KEY_LENGTH - CHECK_CHARS;
  const body = token.slice(0, bodyLength);
  if (workKeyChecksum(body) !== token.slice(bodyLength)) return null;
  const keyChars = token.slice(WORK_KEY_PREFIX.length, WORK_KEY_PREFIX.length + ID_CHARS);
  const secret = token.slice(WORK_KEY_PREFIX.length + ID_CHARS + 1, bodyLength);
  return secret.length === SECRET_CHARS ? { keyId: workKeyIdOf(keyChars), secret } : null;
}

/** Whether a string is a whole Work key with a good checksum (what a scanner checks). */
export function isWorkKey(token: string): boolean {
  return parseWorkKey(token) !== null;
}

/** `Authorization: Bearer <key>` to the key, or null. */
export function bearerOf(header: string | null | undefined): string | null {
  const m = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header ?? "");
  return m ? m[1]! : null;
}

const sha256 = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex");

/** What Work keeps: hex of sha256(keyId + ":" + secret), so the same secret under another id never matches. */
export function workKeyHash(keyId: string, secret: string): string {
  return sha256(`${keyId}:${secret}`);
}

/** The secret's last 4 characters, to tell keys apart on the keys page. */
export function workKeyHint(secret: string): string {
  return secret.slice(-4);
}

/** What a revoked key keeps in place of its hash: a call with the real secret still learns it was revoked. */
export function revokedMarkOf(hash: string): string {
  return sha256(`revoked:${hash}`);
}

function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === 32 && y.length === 32 && timingSafeEqual(x, y);
}

/**
 * What a presented key is against its record, in constant time: `live` when it matches the hash,
 * `revoked` when it matches what a revoke kept, else `wrong`. An emptied hash never matches.
 */
export function checkWorkKeySecret(stored: { hash: string; revokedMark?: string | null }, keyId: string, secret: string): "live" | "revoked" | "wrong" {
  const presented = workKeyHash(keyId, secret);
  const live = stored.hash !== "" && sameHex(stored.hash, presented);
  const revoked = typeof stored.revokedMark === "string" && stored.revokedMark !== "" && sameHex(stored.revokedMark, revokedMarkOf(presented));
  return live ? "live" : revoked ? "revoked" : "wrong";
}
