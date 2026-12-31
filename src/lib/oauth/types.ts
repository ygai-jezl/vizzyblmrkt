import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { isCanonicalInstant } from "@/lib/ontology/events";
import { workKeyChecksum } from "@/lib/work/keys/token";
import { SIGN_IN_LIMITS } from "./limits";

/**
 * Sign in with YouGrow (website builder 9, MCP_SIGN_IN_ENABLED): YouGrow as the OAuth server for its
 * own two MCP servers, so an AI app connects by signing in through the browser instead of a key.
 * The shapes and the numbers it keeps to live here, so the routes, the help and the developer docs
 * quote them from one place.
 *
 * What is kept, all in the control plane, never a token or a secret itself:
 * - apps (`oauth_clients`): an app that registered itself, or an app's own page read once a day;
 * - codes (`oauth_codes`): an Allow waiting on its page, then the one time code it gives;
 * - tokens (`oauth_tokens`): the fingerprints of the tokens a connection holds.
 * A connection itself is a Work key record with `signIn` (src/lib/work/keys/types.ts), so Work's
 * tools, limits, record of who did what and Revoke all work for it unchanged.
 */

/** The numbers sign in keeps to: in their own file, plain data, so help pages in the browser can quote them. */
export { SIGN_IN_LIMITS };

/** YouGrow's two MCP servers an app can sign in to, by the scope each asks for. */
export const SIGN_IN_SERVERS = ["sites", "work"] as const;
export type SignInServer = (typeof SIGN_IN_SERVERS)[number];

/** A token to call with, and one to get the next; neither is ever kept, only its fingerprint. */
export const ACCESS_TOKEN_PREFIX = "yga_";
export const REFRESH_TOKEN_PREFIX = "ygr_";
/** A one time code, and an Allow page's request. */
export const CODE_PREFIX = "ygo_";
export const REQUEST_PREFIX = "ygq_";
/** An app that registered itself. */
export const CLIENT_ID_PREFIX = "ygc_";
/** For repo hosts' secret scanning and Work's transcript scan, beside the key's own pattern. */
export const SIGN_IN_TOKEN_SCAN_PATTERN = "yg[ar]_[A-Za-z0-9_-]{43}[0-9A-Za-z]{6}";
/**
 * Every secret: its prefix, 43 base64url (256 random bits), then 6 base62, the CRC32 checksum of
 * everything before it, as a Work key carries (src/lib/work/keys/token.ts). A string with a wrong
 * checksum is refused before any read, so made up tokens cost no lookups.
 */
const TOKEN_SHAPE = /^yg[aroq]_[A-Za-z0-9_-]{43}[0-9A-Za-z]{6}$/;
const CHECK_CHARS = 6;
const CLIENT_ID_SHAPE = /^ygc_[a-z2-7]{20}$/;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** A new secret with its prefix: 32 random bytes, base64url, and its checksum. */
export function newSecret(prefix: typeof ACCESS_TOKEN_PREFIX | typeof REFRESH_TOKEN_PREFIX | typeof CODE_PREFIX | typeof REQUEST_PREFIX): string {
  const body = `${prefix}${randomBytes(32).toString("base64url")}`;
  return `${body}${workKeyChecksum(body)}`;
}

/** Whether a string has the shape of one of sign in's secrets, with this prefix and a right checksum. */
export function isSecretShape(value: unknown, prefix: string): value is string {
  if (typeof value !== "string" || !value.startsWith(prefix) || !TOKEN_SHAPE.test(value)) return false;
  const body = value.slice(0, -CHECK_CHARS);
  return workKeyChecksum(body) === value.slice(-CHECK_CHARS);
}

/** A new id for an app that registers itself: `ygc_` and 20 base32. */
export function newClientId(): string {
  const bytes = randomBytes(20);
  let out = CLIENT_ID_PREFIX;
  for (let i = 0; i < 20; i += 1) out += BASE32[bytes[i]! & 31];
  return out;
}

export function isRegisteredClientId(value: unknown): value is string {
  return typeof value === "string" && CLIENT_ID_SHAPE.test(value);
}

/** The fingerprint a secret or an app id is kept under: hex SHA-256. */
export function fingerprint(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const Canonical = z.string().refine(isCanonicalInstant, { message: "not a canonical instant (toISOString)" });
const OneLine = (max: number) => z.string().max(max).refine((s) => !/[\r\n\t]/.test(s), { message: "one line" });
const Uri = z.string().min(1).max(SIGN_IN_LIMITS.uriChars);
const UserId = z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/);
const KeyId = z.string().regex(/^wk_[a-z2-7]{20}$/);
/** PKCE S256: base64url of a SHA-256, 43 characters. */
const Challenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/**
 * An app YouGrow knows. `registered`: it registered itself at /oauth/register and its name is its
 * own claim. `document`: its id is the https address of its own page, read through the guard, and
 * `host` is that address's host, the one thing YouGrow can check about it.
 */
export const OAuthClientSchema = z.object({
  clientId: Uri,
  kind: z.enum(["registered", "document"]),
  name: OneLine(SIGN_IN_LIMITS.nameChars),
  redirectUris: z.array(Uri).min(1).max(SIGN_IN_LIMITS.redirectUris),
  /** The checked host of an app's own page; null for an app that registered itself. */
  host: z.string().max(253).nullable(),
  createdAt: Canonical,
  /** When someone last signed in with it. */
  usedAt: Canonical.nullable(),
});
export type OAuthClient = z.infer<typeof OAuthClientSchema>;

/**
 * An Allow page waiting for its click (`request`), or the one time code the click gives (`code`),
 * kept under the fingerprint of its secret. Both are tied to the person who saw the page, work
 * once and expire.
 */
export const OAuthCodeSchema = z.object({
  kind: z.enum(["request", "code"]),
  clientId: Uri,
  redirectUri: Uri,
  challenge: Challenge,
  server: z.enum(SIGN_IN_SERVERS),
  /** Whether the app named the server by its address (the resource). Missing reads as not. */
  byAddress: z.boolean().optional(),
  state: z.string().max(SIGN_IN_LIMITS.stateChars).nullable(),
  userId: UserId,
  /** The connection a code was made for; null on a request. */
  grantId: KeyId.nullable(),
  createdAt: Canonical,
  expiresAt: Canonical,
  usedAt: Canonical.nullable(),
});
export type OAuthCode = z.infer<typeof OAuthCodeSchema>;

/**
 * A token a connection holds, kept under its fingerprint. A token to call with works on one server
 * until it expires; a refresh token gives the next pair once, and `usedAt` marks that. `racedAt`
 * marks the one second pair a race may give. A refresh token names the one it came from (`parent`,
 * its fingerprint), and a parent marks when one of its children was used (`childUsedAt`): a raced
 * parent has two children, an app keeps one, so the second to be used is a copy.
 */
export const OAuthTokenSchema = z.object({
  kind: z.enum(["access", "refresh"]),
  grantId: KeyId,
  clientId: Uri,
  server: z.enum(SIGN_IN_SERVERS),
  createdAt: Canonical,
  expiresAt: Canonical,
  usedAt: Canonical.nullable(),
  racedAt: Canonical.nullable().optional(),
  parent: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(),
  childUsedAt: Canonical.nullable().optional(),
  /** The connection's count of endings for this server when the token was made (missing reads as 0). */
  ending: z.number().int().min(0).max(1_000_000).optional(),
});
export type OAuthToken = z.infer<typeof OAuthTokenSchema>;
