import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { isCanonicalInstant } from "@/lib/ontology/events";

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

/** The numbers sign in keeps to (the plan's build page, "Numbers the build fixes"). */
export const SIGN_IN_LIMITS = {
  /** A token to call with. */
  accessMs: 60 * 60_000,
  /** A connection whose refresh token goes unused this long ends. */
  refreshIdleMs: 30 * 24 * 60 * 60_000,
  /** A connection at most: the longest a key lasts. */
  connectionMs: 365 * 24 * 60 * 60_000,
  /** Two refreshes with one token this close together are a race, not a theft. */
  raceMs: 30_000,
  /** A one time code. Antigravity has its person paste the code back, so it isn't seconds. */
  codeMs: 10 * 60_000,
  /** An Allow page waiting for its click. */
  requestMs: 10 * 60_000,
  /** An app's own page: the most read, how long to wait, and how long it is kept. */
  appPageBytes: 5_000,
  appPageMs: 5_000,
  appPageKeepMs: 24 * 60 * 60_000,
  /** An app that registered itself and that nobody signed in with. */
  unusedAppMs: 24 * 60 * 60_000,
  /** Live connections, apart from the key caps. */
  perPerson: 20,
  perOrganisation: 200,
  /** Self registrations an hour from one address, and from everyone: an address can be made up. */
  registerHour: 20,
  registerAllHour: 500,
  /** Token requests a minute for one app. */
  tokenMinute: 60,
  /** Allow clicks a minute for one person. */
  allowMinute: 30,
  /** Sign in pages a minute from one address. */
  authorizeMinute: 30,
  /** Return addresses one app may register. */
  redirectUris: 10,
  /** The longest return address, app id or app name kept. */
  uriChars: 600,
  nameChars: 60,
  /** The longest state an app may send; Google's account linking sends about 1.3 KB. */
  stateChars: 2048,
} as const;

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
export const SIGN_IN_TOKEN_SCAN_PATTERN = "yg[ar]_[A-Za-z0-9_-]{43}";
const TOKEN_SHAPE = /^yg[aroq]_[A-Za-z0-9_-]{43}$/;
const CLIENT_ID_SHAPE = /^ygc_[a-z2-7]{20}$/;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** A new secret with its prefix: 32 random bytes, base64url. */
export function newSecret(prefix: typeof ACCESS_TOKEN_PREFIX | typeof REFRESH_TOKEN_PREFIX | typeof CODE_PREFIX | typeof REQUEST_PREFIX): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

/** Whether a string has the shape of one of sign in's secrets, with this prefix. */
export function isSecretShape(value: unknown, prefix: string): value is string {
  return typeof value === "string" && value.startsWith(prefix) && TOKEN_SHAPE.test(value);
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
 * until it expires; a refresh token gives the next pair once, and `usedAt` marks that.
 */
export const OAuthTokenSchema = z.object({
  kind: z.enum(["access", "refresh"]),
  grantId: KeyId,
  clientId: Uri,
  server: z.enum(SIGN_IN_SERVERS),
  createdAt: Canonical,
  expiresAt: Canonical,
  usedAt: Canonical.nullable(),
});
export type OAuthToken = z.infer<typeof OAuthTokenSchema>;
