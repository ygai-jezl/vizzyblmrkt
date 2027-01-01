import { z } from "zod";
import { isCanonicalInstant } from "@/lib/ontology/events";
import { isDay, SESSION_APPS, WORK_KEY_APPS, WORK_KEY_ID, type SessionApp, type WorkKeyApp } from "@/lib/work/types";

// Kept with Work's own shapes, which name a key's id and app on plans and suggestions.
export { SESSION_APPS, WORK_KEY_APPS, WORK_KEY_ID, type SessionApp, type WorkKeyApp };

/**
 * Work keys (K's Work slice, plan decisions 1 to 6): a person's key for their coding agent or a
 * script, kept in the control plane's `work_keys`, written only through
 * src/lib/tenant/workKeys.ts.
 *
 * - A key belongs to a person, acting as them from the brand they made it in. It holds no
 *   organisation: who sees it, its view and its organisation's limits are worked out live from the
 *   brand on every call (decision 5), so a brand move needs no change to any key.
 * - Only a hash of the secret is kept (`hash`), with its last 4 characters (`hint`) to tell keys
 *   apart. Never the key, an address or an IP.
 * - Revoking clears the hash first, then marks the key revoked; the record is kept for audit.
 *
 * Pure: zod and plain data, so the keys page can use it in the browser.
 */

/**
 * A Work key's shape, for repo hosts that take a custom secret scanning pattern. The help page
 * quotes it, so it lives here, where the browser can read it; src/lib/work/keys/token.ts parses
 * keys by it.
 */
export const WORK_KEY_SCAN_PATTERN = "ygw_[a-z2-7]{20}_[A-Za-z0-9_-]{43}[A-Za-z0-9]{6}";

/** What people read for each app a key is made for. A script is always read only (decision 3). */
export const WORK_KEY_APP_LABEL: Record<WorkKeyApp, string> = {
  claude_code: "Claude Code",
  cursor: "Cursor",
  vscode: "VS Code",
  mcp_other: "Another MCP app",
  script: "A script",
  antigravity: "Antigravity",
  base44: "Base44",
  lovable: "Lovable",
};

/**
 * Cursor is now Grok Build, with its files still under .cursor (found 22 Dec 2026). While
 * SITES_MORE_EDITORS_ENABLED is on, the screens that set up an editor call it by both names; its
 * stored id stays `cursor`.
 */
export const GROK_BUILD_LABEL = "Grok Build (Cursor)";

/** An app's label on the screens that set up an editor: Cursor's new name while the switch is on. */
export function workKeyAppLabel(app: WorkKeyApp, moreEditors: boolean): string {
  return moreEditors && app === "cursor" ? GROK_BUILD_LABEL : WORK_KEY_APP_LABEL[app];
}

/**
 * What a key opens (website builder slice 4): Work (tasks, plans, logs and coding sessions, through
 * Work's MCP server and REST reads) and Sites (YouGrow's tools for building a page in a person's own
 * AI editor, at /api/mcp/sites). A key made before permissions holds none and opens Work only.
 * Products (Work tasks 34 and 85) adds the Sites server's tools that read the brand's product
 * connections and propose their catalog. Only an app builder's AI opens it, with a key made for that
 * builder (BUILDER_KEY_APPS).
 */
export const WORK_KEY_PERMISSIONS = ["work", "sites", "products"] as const;
export type WorkKeyPermission = (typeof WORK_KEY_PERMISSIONS)[number];

export const WORK_KEY_PERMISSION_LABEL: Record<WorkKeyPermission, string> = {
  work: "Work",
  sites: "Sites",
  products: "Products",
};

/**
 * The app builders a key can be made for, by the builder's own id: Base44 (Work task 34) and Lovable
 * (Work task 85), each while its AI's switch is on.
 */
export const BUILDER_KEY_APPS = ["base44", "lovable"] as const satisfies readonly WorkKeyApp[];
export type BuilderKeyApp = (typeof BUILDER_KEY_APPS)[number];
/** Why an app builder's key can't be made, or has no tools: YouGrow doesn't work inside that builder's AI on this copy. */
export type BuilderOff = `${BuilderKeyApp}_off`;

/** Whether a key for this app is for an app builder's AI, and not for a person's own editor or script. */
export function isBuilderKeyApp(app: WorkKeyApp): app is BuilderKeyApp {
  return (BUILDER_KEY_APPS as readonly string[]).includes(app);
}

/**
 * What each app's key may open, and opens until the person changes it. An app builder's key is for the
 * AI that builds the brand's app there, so it opens the Sites server and never Work; Products only on
 * such a key.
 */
export function permissionsAllowed(app: WorkKeyApp): readonly WorkKeyPermission[] {
  return isBuilderKeyApp(app) ? ["sites", "products"] : ["work", "sites"];
}
export function defaultPermissions(app: WorkKeyApp): WorkKeyPermission[] {
  if (isBuilderKeyApp(app)) return ["sites", "products"];
  return app === "antigravity" ? ["sites"] : ["work"];
}

/** Read only, or Read and write back (the write tools). */
export const WORK_KEY_ACCESS = ["read", "read_write"] as const;
export type WorkKeyAccess = (typeof WORK_KEY_ACCESS)[number];

export const WORK_KEY_ACCESS_LABEL: Record<WorkKeyAccess, string> = {
  read: "Read only",
  read_write: "Read and write back",
};

/** How long a key lasts: 30, 90 or 365 days, with no "never" (decision 4). */
export const WORK_KEY_EXPIRY_DAYS = [30, 90, 365] as const;
export type WorkKeyExpiryDays = (typeof WORK_KEY_EXPIRY_DAYS)[number];
export const DEFAULT_WORK_KEY_EXPIRY: WorkKeyExpiryDays = 90;

/** Why a key was revoked. */
export const WORK_KEY_REVOKE_WHY = ["lost", "not_needed", "left_team", "replaced"] as const;
export type WorkKeyRevokeWhy = (typeof WORK_KEY_REVOKE_WHY)[number];

export const WORK_KEY_REVOKE_LABEL: Record<WorkKeyRevokeWhy, string> = {
  lost: "Lost or leaked",
  not_needed: "Not needed",
  left_team: "Left the team",
  replaced: "Replaced",
};

/**
 * The counters a key keeps for its day caps (plan section 5), reset on a new day. Logs,
 * suggestions, drafts, plans and rules are the write tools'; sessions and notes are coding sessions'.
 */
export const WORK_KEY_DAY_COUNTERS = ["logs", "suggestions", "drafts", "plans", "sessions", "notes", "rules"] as const;
export type WorkKeyDayCounter = (typeof WORK_KEY_DAY_COUNTERS)[number];

export const WORK_KEY_LIMITS = {
  /** A key's name, one line. */
  name: 60,
  /** Live keys one person has in an organisation. */
  livePerPerson: 5,
  /** Live keys in an organisation. */
  livePerOrganisation: 50,
  /** A key's day caps (plan section 5), each counted on the key's own record. */
  day: { logs: 100, suggestions: 20, drafts: 20, plans: 40, sessions: 30, notes: 50, rules: 20 } satisfies Record<WorkKeyDayCounter, number>,
  /** Making a key needs a sign in this recent (decision 6). */
  freshSignInMs: 10 * 60_000,
  /** When this little is left, a key is about to expire (decision 4). */
  expiringMs: 7 * 24 * 60 * 60_000,
  /** How long a revoked key still shows on the keys page; its record is kept. */
  revokedShownMs: 30 * 24 * 60 * 60_000,
  /** lastUsedAt and lastTool are written at most this often a key. */
  touchEveryMs: 15 * 60_000,
} as const;

/**
 * What a key's calls are held to (plan section 5): src/lib/work/keys/http.ts counts the calls and
 * the body, src/lib/work/keyTools.ts the list reads, the writes, what waits in Review and the size
 * of an answer. The help page and the developer docs quote them from here.
 */
export const WORK_KEY_CALL_LIMITS = {
  callsMinute: 30,
  callsHour: 600,
  callsOrganisationHour: 2000,
  listsHour: 60,
  listsOrganisationHour: 120,
  writesMinute: 10,
  writesHour: 120,
  /** Coding agents' suggestions, and their drafted decisions, waiting in one brand's Review. */
  waiting: 10,
  /** The most tasks list_tasks gives. */
  listTasks: 50,
  /** A plan's text in parts of this many characters. */
  planPartChars: 20_000,
  /** The most a key's request may be: a plan's longest text fits inside it. */
  bodyBytes: 256_000,
} as const;

const Canonical = z.string().refine(isCanonicalInstant, { message: "not a canonical instant (toISOString)" });
const Hash = z.string().regex(/^(?:[0-9a-f]{64})?$/);
/** A team member's user id: no address, no spaces. */
const UserId = z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/);
const BrandId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
/** A tool name, as the MCP tools and REST reads name themselves. */
const Tool = z.string().regex(/^[a-z][a-z_]{0,39}$/);

export const WorkKeyNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(WORK_KEY_LIMITS.name)
  .refine((s) => !/[\r\n\t]/.test(s), { message: "one line" });

const Count = z.number().int().min(0).default(0);

export const WorkKeyDaySchema = z.object({
  day: z.string().refine(isDay, { message: "not a YYYY-MM-DD day" }),
  logs: Count,
  suggestions: Count,
  drafts: Count,
  plans: Count,
  sessions: Count,
  notes: Count,
  /** Rules offered today (Work task 68). Missing reads as 0. */
  rules: z.number().int().min(0).optional(),
  /** Transcript bytes kept today, gzipped (a key keeps at most 1 GB a day). Missing reads as 0. */
  transcriptBytes: z.number().int().min(0).optional(),
});
export type WorkKeyDay = z.infer<typeof WorkKeyDaySchema>;

export const WorkKeySchema = z.object({
  id: z.string().regex(WORK_KEY_ID),
  userId: UserId,
  brandId: BrandId,
  name: WorkKeyNameSchema,
  app: z.enum(WORK_KEY_APPS),
  access: z.enum(WORK_KEY_ACCESS),
  /** Hex of sha256(id + ":" + secret); "" once revoked. */
  hash: Hash,
  /** The secret's last 4 characters. */
  hint: z.string().regex(/^[A-Za-z0-9_-]{4}$/),
  createdAt: Canonical,
  expiresAt: Canonical,
  lastUsedAt: Canonical.nullable(),
  lastTool: Tool.nullable(),
  today: WorkKeyDaySchema.nullable(),
  revokedAt: Canonical.nullable(),
  /** The user id of who revoked it. */
  revokedBy: UserId.nullable(),
  revokedWhy: z.enum(WORK_KEY_REVOKE_WHY).nullable(),
  /**
   * sha256("revoked:" + the hash it had), set when it is revoked, so a call with the real secret
   * hears it was revoked while `hash` stays empty and nothing can match it (src/lib/work/keys/token.ts).
   */
  revokedMark: Hash.nullable().default(null),
  /**
   * What the key opens: Work, Sites or both (website builder slice 4). Missing on keys made before
   * permissions, and on keys made while the Sites tools are off: those open Work only.
   */
  permissions: z.array(z.enum(WORK_KEY_PERMISSIONS)).min(1).max(WORK_KEY_PERMISSIONS.length).optional(),
  /**
   * Record coding sessions (K's Work slice, decision S15): a Claude Code or Antigravity key that
   * writes back records each chat its hook sees, unless its person turned it off. Every other key
   * records none.
   * Missing on keys made before sessions, which read as off.
   */
  sessions: z.boolean().default(false),
  /** Keep full transcripts of those sessions, where the organisation keeps them. */
  transcripts: z.boolean().default(false),
  /**
   * The hook on this key's computer needs updating (decision S18): the server refused a part for
   * its scan version, or removed something it missed. Shown on its person's Review; cleared by the
   * next part kept clean.
   */
  hook: z
    .object({ alert: z.enum(["old_scan", "caught"]), at: Canonical, scan: z.number().int().min(0).nullable() })
    .nullable()
    .optional(),
  /**
   * A connection an app made by signing in (Sign in with YouGrow, website builder 9,
   * MCP_SIGN_IN_ENABLED), not a key: it has no secret anyone holds (its hash is random, so no key
   * can match it, and it reads as live until revoked) and takes calls only with the tokens in
   * oauth_tokens. Missing on every key.
   */
  signIn: z
    .object({
      /** The app's id: the https address of its own page, or the id it registered itself with. */
      client: z.string().min(1).max(600),
      /** The checked host of the app's own page; null for an app that registered itself. */
      host: z.string().min(1).max(253).nullable(),
      /** Where YouGrow sends its person back: a host, or "localhost" for this computer. */
      back: z.string().min(1).max(253),
      /**
       * The app builder whose AI signed in (Work task 85, builderSigningIn). Set once, when the connection
       * is made, and only that AI's next sign in ever joins it, so every token it has went to that
       * builder. Missing for any other app.
       */
      builder: z.string().regex(/^[a-z0-9_]{1,40}$/).optional(),
      /**
       * How many times each server's tokens were ended while the connection lived on (the app
       * handed one back, or a code came back). A token made under a lower count is refused, so an
       * end holds even for a token made while the old ones were being deleted.
       */
      endings: z.object({ sites: z.number().int().min(0).max(1_000_000).optional(), work: z.number().int().min(0).max(1_000_000).optional() }).optional(),
    })
    .optional(),
});
export type WorkKey = z.infer<typeof WorkKeySchema>;

/** Whether a record is a connection an app made by signing in, rather than a key. */
export function isSignInConnection(key: Pick<WorkKey, "signIn">): boolean {
  return key.signIn !== undefined;
}

/** How many times a connection's tokens for a server were ended; 0 for none, or for a key. */
export function signInEnding(key: Pick<WorkKey, "signIn">, server: "sites" | "work"): number {
  return key.signIn?.endings?.[server] ?? 0;
}
/** A key as it is made: the session ticks may be left out, and read as off. */
export type WorkKeyInput = z.input<typeof WorkKeySchema>;

/** What a key opens: what it was made with, or Work alone for a key made before permissions. */
export function keyPermissions(key: Pick<WorkKey, "permissions">): readonly WorkKeyPermission[] {
  return key.permissions?.length ? [...new Set(key.permissions)] : ["work"];
}

/** Whether a key opens Work, Sites or Products. */
export function keyOpens(key: Pick<WorkKey, "permissions">, permission: WorkKeyPermission): boolean {
  return keyPermissions(key).includes(permission);
}

/** Whether Work records this app's chats as coding sessions (SESSION_APPS). */
export function isSessionApp(app: WorkKeyApp): app is SessionApp {
  return (SESSION_APPS as readonly string[]).includes(app);
}

/** A key that keeps transcripts of its sessions, where its organisation and its region keep them: Claude Code's only. */
export function keepsTranscripts(key: Pick<WorkKey, "app" | "access" | "sessions" | "transcripts">): boolean {
  return key.app === "claude_code" && recordsSessions(key) && key.transcripts;
}

/** A key that records coding sessions: a Claude Code or Antigravity key that writes back, with Record coding sessions on. */
export function recordsSessions(key: Pick<WorkKey, "app" | "access" | "sessions">): boolean {
  return isSessionApp(key.app) && key.access === "read_write" && key.sessions;
}

/** A key that works: not revoked and not expired. */
export function isLiveWorkKey(key: Pick<WorkKey, "hash" | "revokedAt" | "expiresAt">, now: Date): boolean {
  return key.revokedAt === null && key.hash !== "" && Date.parse(key.expiresAt) > now.getTime();
}

/** A live key with 7 days or fewer left. */
export function isExpiringWorkKey(key: Pick<WorkKey, "hash" | "revokedAt" | "expiresAt">, now: Date): boolean {
  return isLiveWorkKey(key, now) && Date.parse(key.expiresAt) - now.getTime() <= WORK_KEY_LIMITS.expiringMs;
}
