import { z } from "zod";
import { MEANINGS } from "@/lib/metrics/meanings";
import { isTimeZone } from "./period";

/**
 * The connector manifest: what a connector is, how it signs in, which hosts it may call, what it
 * reads and what it produces, as pure data. The same file works whether YouGrow writes it, a
 * contributor sends it or (later) a vendor publishes it, so it holds no functions: code a
 * connector needs is named by a hook id (`<connector>.<name>`) and lives in
 * src/lib/connectors/handlers. src/lib/connectors/manifest.test.ts checks every manifest parses,
 * survives a JSON round trip and writes in house style.
 *
 * Fields, in the order of the plan's design:
 * - connect: the sign-in methods: token_fields (connectors 1a), oauth_pkce, Sign in with Google
 *   (1b), share_access, a Google address made for the connection (1c), and mcp, the vendor's own
 *   remote MCP server (ADR-0019), whose connector is data only: one engine in
 *   src/lib/connectors/mcp runs every stream from the stream's own mcp block.
 * - api: every outbound call. Only these hosts are reachable, under these limits
 *   (src/lib/connectors/safeFetch.ts enforces them).
 * - verify: the one request that proves a connection works, run before anything is saved.
 * - shares: what we read or write, in plain words. Every permission or scope a sign-in asks for
 *   has a line that names it.
 * - produces: each stream for people and agents: its shape, keys, the meaning of every number
 *   (a MEANINGS key) and the shared keys it joins on.
 * - uses: what it plugs into in YouGrow.
 * - hooks: named handler ids, never functions: live reads a stream, accounts lists what a signed
 *   in connection or a pasted token can see, for the picker, and collect reads a stream's days for
 *   keeping (Connectors 2). An MCP connector names the engine's own hooks (MCP_HOOKS) instead.
 * - each stream's collect block (Connectors 2): what is kept each day and for how long, as data the
 *   collector enforces (rule 3 of the Connectors plan: vendor terms travel with the data).
 * - icon: the connector's own mark, as files on YouGrow's own site under
 *   public/marks/connectors/<id>/ (never a link to the vendor's host), with whoever owns it.
 *   Every connector ships with one (marks.test.ts checks); without one the screens fall back to
 *   the two letters.
 * - home: the provider's own dashboard, where people see these numbers. The source line under a
 *   Vizzy answer that read the connector links to it.
 */

/**
 * Ids the routes and pages use beside /connectors/[connectorId] and the Settings pages beside
 * /admin/account/connections/[connectorId] (Browse and Connected), so no connector may take them.
 */
export const RESERVED_CONNECTOR_IDS = ["browse", "callback", "connections", "connected", "signals"] as const;

/**
 * The platform's own switches that look like a connector's (CONNECTOR_*_ENABLED): no manifest may
 * claim one, as its own switch or a sign in method's, or turning a connector on would turn on
 * something else.
 */
export const PLATFORM_SWITCHES = ["CONNECTOR_SIGNALS_ENABLED", "CONNECTOR_GOOGLE_REVOKE_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_AI_ANSWERS_ENABLED", "CONNECTOR_PERSONAL_DATA_ENABLED", "CONNECTOR_INVESTORS_ENABLED"] as const;

/** A connector's switch: CONNECTOR_<NAME>_ENABLED, never one of the platform's own. */
const ConnectorSwitch = z
  .string()
  .regex(/^CONNECTOR_[A-Z0-9_]+_ENABLED$/)
  .refine((name) => !(PLATFORM_SWITCHES as readonly string[]).includes(name), "a platform switch, not a connector's");

export const CONNECT_METHODS = ["token_fields", "oauth_pkce", "share_access", "mcp"] as const;
export type ConnectMethodName = (typeof CONNECT_METHODS)[number];

/**
 * What a connector is about, kept fine grained in the manifest. Browse groups them only for display
 * (src/components/admin/connectors/words.ts, CATEGORY_GROUPS): analytics and search under "Search
 * and analytics", traffic under "Website and traffic", payments under "Payments and sales", files
 * under "Files and documents", fundraising (data rooms, decks shared with investors) under
 * "Fundraising".
 */
export const CONNECTOR_CATEGORIES = ["analytics", "search", "traffic", "social", "email", "code", "crm", "shop", "payments", "files", "fundraising"] as const;
export type ConnectorCategory = (typeof CONNECTOR_CATEGORIES)[number];
/**
 * What a stream gives. numbers are read live and may be collected; records are the provider's own
 * things (its links, its documents) with their ids and addresses, read live; events are things a
 * person did, each naming the person by email with a time and optional numbers, read live and
 * matched on the server to people already in the brand, the email then dropped (service.ts,
 * matchPeople); files are a person's own files at the provider, picked in the provider's own picker
 * and never read live or collected here (a files connector gives no numbers, and features use its
 * files through its files uses); firms are companies the provider lists, venture firms today, asked
 * for by the filters a person picks (the stream's find block, src/lib/connectors/investors.ts),
 * never read live by day, collected, or read as numbers.
 */
export const STREAM_SHAPES = ["numbers", "events", "records", "text", "files", "firms"] as const;
/**
 * The shared keys a stream may join on (ontology rule: one way of writing each). link is one of the
 * provider's own share links, by the provider's id for it; person is a person, named by email in
 * the provider's rows and by their contact id once matched; action is something people do on a site,
 * by the name the site gives it; tag is the code YouGrow put on a link it sent (src/lib/linkTags).
 */
export const JOIN_KEYS = ["day", "page", "topic", "person", "company", "idea", "link", "action", "tag"] as const;
export type JoinKey = (typeof JOIN_KEYS)[number];
/**
 * The fixed list of dimensions a live read may group by. A month is a whole calendar month, its
 * row keyed by its first day (a month's row joins on day), offered only while
 * CONNECTOR_MONTHS_ENABLED is on (registry.ts streamOffered). A link is a row for each of the
 * provider's share links, a person a row for each thing a person did (an events stream). An action is
 * a row for each thing a site marks as worth counting. A tag is a row for each of our tagged links that
 * brought somebody who then did one action, and for each page the others landed on.
 */
export const LIVE_BY = ["day", "page", "topic", "landing", "month", "link", "person", "action", "tag"] as const;
export type LiveBy = (typeof LIVE_BY)[number];
/** The groupings a day is collected by: never a month, as a collected day is one day's totals. */
export const COLLECT_BY = ["day", "page", "topic", "landing"] as const;
/** The shared key each grouping's rows join on: a landing page is a page, a month its first day. */
export const LIVE_BY_JOINS: Readonly<Record<LiveBy, JoinKey>> = { day: "day", page: "page", topic: "topic", landing: "page", month: "day", link: "link", person: "person", action: "action", tag: "tag" };
/**
 * The filters a live read may use, where its stream lists them: one page path, or one of the
 * provider's own ids (a link's, a view's) for an MCP stream whose call is about one thing. Google
 * Analytics matches the page exactly; Search Console matches it on every host of the site, keeping
 * hosts apart (src/lib/connectors/handlers/searchConsole.ts, pagePattern). An id is sent to the
 * tool as it is (the stream's mcp fill "id") and joins on nothing. An action is named exactly as the
 * site names it: a stream that takes one is about one action at a time, except grouped by action.
 */
export const LIVE_FILTERS = ["page", "id", "action"] as const;
/**
 * The kinds of data a connector gives, which features read by kind and never by vendor
 * (src/lib/connectors/byUse.ts, ADR-0019): vizzy.read (Vizzy may read it), searches, traffic,
 * crawler visits, AI answers (how a brand shows up in the answers of AI engines) and revenue
 * (money a payments tool took, by day: monthly recurring revenue, paying customers and revenue,
 * which the Raise kit's decks read) and room views (who opened the decks and data rooms a founder
 * shared, and how often: share links with their totals, and each view by a person in the brand),
 * and the cap table (equity.cap_table: a company's equity totals as they stand now, such as fully
 * diluted shares, the option pool and each round's cash raised, never a holder by name; nothing
 * reads it by use yet), and finding investors (investors.find: venture firms by stage, sector and
 * place, asked only when a person asks; src/lib/connectors/investors.ts, ADR-0051).
 */
export const USES = ["vizzy.read", "signals.search", "signals.traffic", "signals.bots", "signals.ai_answers", "signals.revenue", "room.views", "equity.cap_table", "investors.find", "files.pick", "files.save"] as const;
export type ConnectorUse = (typeof USES)[number];
/**
 * The uses of a files connector, and only of one: files.pick (a person picks their own files in the
 * provider's picker for a feature to use) and files.save (a feature saves a new file there when a
 * person asks, such as a deck as Google Slides; it never changes or deletes a file afterwards). A
 * connector that saves says so in a write line, and only one that saves has one.
 */
export const FILES_USES = ["files.pick", "files.save"] as const satisfies readonly ConnectorUse[];
const isFilesUse = (u: ConnectorUse) => (FILES_USES as readonly string[]).includes(u);
/** The use of a connector that lists firms, and only of one: finding investors by the filters a person picks. */
export const FIRMS_USE = "investors.find" as const satisfies ConnectorUse;

/**
 * Hard caps on every live read, whatever a manifest says: 93 days, or, for a read by month, 13
 * whole months (a lender's 12 and the month they fall in), and 100 rows either way.
 */
export const LIVE_LIMITS = { maxDays: 93, maxMonths: 13, maxRows: 100, maxListRows: 500, maxBytes: 512 * 1024 } as const;

/** True when a read of a stream covers days: one read by its own hooks, or an MCP stream whose call takes them; never a search for firms. */
export const takesDaysOf = (stream: { mcp?: { fill?: Record<string, string> }; find?: unknown }) =>
  !stream.find && (!stream.mcp || Object.values(stream.mcp.fill ?? {}).some((f) => f === "from" || f === "to" || f === "fromTime" || f === "toTime"));

/** True when a read of a stream is about one action by its name: a stream of a site's actions, unless it is grouped by action. */
export const needsAction = (stream: { liveFilters?: readonly string[] }, by: LiveBy): boolean => by !== "action" && (stream.liveFilters ?? []).includes("action");

/**
 * The most rows one read of a stream gives: a list in pages (an MCP cursor) as many as its pages
 * hold at maxRows a page, up to maxListRows; a search for firms its own most; any other stream
 * maxRows. A list read whole, for the cap check alone (HookInput.whole), takes up to MCP_MAX_PAGES
 * pages and CHECK_ROWS rows.
 */
export function rowsCapOf(stream: { mcp?: { cursor?: { maxPages: number } }; find?: { limit: { max: number } } } | undefined, whole = false): number {
  if (stream?.find) return stream.find.limit.max;
  const pages = stream?.mcp?.cursor?.maxPages;
  if (!pages) return LIVE_LIMITS.maxRows;
  return whole ? Math.min(CHECK_ROWS, MCP_MAX_PAGES * LIVE_LIMITS.maxRows) : Math.min(LIVE_LIMITS.maxListRows, pages * LIVE_LIMITS.maxRows);
}

/** The most pages one read of a list follows: its own cap, or MCP_MAX_PAGES when it is read whole for the cap check. */
export const pagesCapOf = (cursor: { maxPages: number }, whole = false): number => (whole ? MCP_MAX_PAGES : cursor.maxPages);

/** Plain words a person reads: one line, no markup. The house style test checks the words. */
const Copy = (max = 300) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\n<>]/.test(s), "one plain line");

/** A bare host: lower case, dotted, no scheme, port, path or wildcard. */
const Host = z.string().regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, "a bare host such as api.example.com");

const HttpsUrl = z
  .string()
  .max(2000)
  .refine((u) => {
    try {
      const url = new URL(u);
      return url.protocol === "https:" && !url.username && !url.password && !url.port;
    } catch {
      return false;
    }
  }, "an https URL with no port or credentials");

/**
 * A file of a connector's marks, served from YouGrow's own site: /marks/connectors/<id>/<name>,
 * an svg or png, lower case, with no dots or slashes in the name. The manifest checks the folder
 * is the connector's own; src/lib/connectors/marks.test.ts checks every file is there and safe.
 */
const MarkPath = z.string().regex(/^\/marks\/connectors\/[a-z][a-z0-9-]{1,39}\/[a-z0-9][a-z0-9-]{0,39}\.(?:svg|png)$/, "an svg or png under /marks/connectors/<id>/");

/**
 * A connector's marks: its square icon for tiles and rows, on a light background (and a file for
 * dark backgrounds when its owner gives one), who owns it, and a wide logo with its name where the
 * owner asks for one linked to them (Google Analytics wherever an app shows its data). The screens
 * keep the name beside every mark, so its alt text is empty; the wide logo is a link, so its alt
 * says the words in the image.
 */
export const ConnectorIconSchema = z
  .object({
    light: MarkPath,
    dark: MarkPath.optional(),
    /** Whose trademark it is, for the notice beside the files (public/marks/NOTICE.md). */
    owner: Copy(80),
    lockup: z
      .object({
        light: MarkPath,
        dark: MarkPath.optional(),
        /** Where the logo links: the owner's product page, or into the product itself. */
        href: HttpsUrl,
        alt: Copy(60),
        /** Its size on screen, in CSS pixels: at least the owner's minimum. */
        width: z.number().int().min(16).max(400),
        height: z.number().int().min(16).max(200),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ConnectorIcon = z.infer<typeof ConnectorIconSchema>;

/** Every file a connector's marks name. */
export function iconFiles(icon: ConnectorIcon): string[] {
  return [icon.light, icon.dark, icon.lockup?.light, icon.lockup?.dark].filter((p): p is string => typeof p === "string");
}

/** `<connector>.<name>`: a handler in src/lib/connectors/handlers. */
const HookId = z.string().regex(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/, "a hook id such as cloudflare.zoneDaily");

const MeaningKeySchema = z.string().refine((k) => Object.prototype.hasOwnProperty.call(MEANINGS, k), "a key in src/lib/metrics/meanings.ts");

const FieldKey = z.string().regex(/^[a-z][a-zA-Z0-9]{0,31}$/);

/** A regular expression source that compiles and is anchored at both ends. */
const AnchoredPattern = z.string().refine((p) => {
  if (!p.startsWith("^") || !p.endsWith("$")) return false;
  try {
    new RegExp(p);
    return true;
  } catch {
    return false;
  }
}, "an anchored regular expression");

export const TokenFieldSchema = z
  .object({
    key: FieldKey,
    label: Copy(60),
    /** A secret is sealed in the vault and never shown again; anything else is stored as typed. */
    secret: z.boolean(),
    help: Copy().optional(),
    pattern: AnchoredPattern,
    minLength: z.number().int().min(1).max(4096),
    maxLength: z.number().int().min(1).max(4096),
  })
  .strict()
  .refine((f) => f.minLength <= f.maxLength, "minLength is above maxLength");

const TokenFieldsMethodSchema = z
  .object({
    method: z.literal("token_fields"),
    fields: z.array(TokenFieldSchema).min(1).max(6),
    /**
     * The non secret field that names what was connected (a zone id, a site). Left out when the
     * verify hook names the account the token reads (ChartMogul's key belongs to one account), so
     * nothing but the token is pasted.
     */
    account: FieldKey.optional(),
    /**
     * The secret field, and how it goes out: `Authorization: Bearer <value>`, or, for a provider
     * that takes its key as the user name of a Basic sign in with no password (ChartMogul), Basic.
     * connectorFetch reads it here, so no call says it; such a key is its connector's only way in.
     */
    auth: z.object({ field: FieldKey, scheme: z.enum(["Bearer", "Basic"]) }).strict(),
    /** What the token must be allowed to do, in the provider's own words. */
    permissions: z.array(Copy(80)).min(1).max(10),
    /** A link that opens the provider's token form already filled in, where it has one. */
    tokenLink: HttpsUrl.optional(),
    /** How to make the token, step by step. */
    steps: z.array(Copy()).min(1).max(10),
    /**
     * How to make one token for an organisation's brands (Connectors 3), step by step, shown instead
     * of `steps` when an owner connects for the organisation, where nothing is picked: each brand is
     * given its own part later.
     */
    organisationSteps: z.array(Copy()).min(1).max(10).optional(),
    /**
     * Pick the account from a list after Check, where the token can list them (hooks.accounts):
     * the list's label, and the short note shown when the token can't list them, so the account
     * field is typed instead. Without it, every field is typed and Connect checks them together.
     */
    pick: z.object({ label: Copy(60), cantList: Copy(200) }).strict().optional(),
  })
  .strict();

const OAuthMethodSchema = z
  .object({
    method: z.literal("oauth_pkce"),
    client: z.literal("google"),
    /** One scope per connection (decision 3 of the Connectors 1 plan). */
    scopes: z.array(HttpsUrl).length(1),
    /**
     * What Google's screen asks for, in plain words, when it isn't to read only: the help page's
     * step says it instead of "It asks to read only, never to change anything".
     */
    asks: Copy(200).optional(),
    /**
     * A switch of its own that holds this sign in back, for a scope Google treats as sensitive:
     * Sign in waits for Google's review of the app while share access can go on. Read through
     * src/lib/connectors/flags.ts; the registry refuses a switch nothing reads.
     */
    switch: ConnectorSwitch.optional(),
  })
  .strict();

/**
 * Share access (Connectors 1c): the admin adds a Google address made for this one connection as a
 * user of their property, with this role, and YouGrow reads with a short lived token for that
 * address with only this scope. Needs the identities project (CONNECTORS_IDENTITIES_PROJECT).
 */
const ShareAccessMethodSchema = z
  .object({
    method: z.literal("share_access"),
    google: z.enum(["search-console", "ga4"]),
    /** The role to give the connection's own address, in the product's words. */
    role: Copy(60),
    /** The one read scope its tokens carry. */
    scopes: z.array(HttpsUrl).length(1),
    /** Where to add the address, step by step, in the product's words. */
    steps: z.array(Copy()).min(1).max(8),
    /** The same for an organisation's address (Connectors 3): added for every brand, then each brand given its part. */
    organisationSteps: z.array(Copy()).min(1).max(8).optional(),
  })
  .strict();

// --- MCP servers (ADR-0019) ------------------------------------------------------------------

/** The hooks of the one MCP engine (src/lib/connectors/mcp): every MCP connector names these, and only these. */
export const MCP_HOOKS = { verify: "mcp.verify", live: "mcp.live", collect: "mcp.collect", accounts: "mcp.accounts", find: "mcp.find" } as const;

/** A tool's name, as MCP allows it: letters, digits, underscore, dot and hyphen. */
const ToolName = z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/, "an MCP tool name");
/**
 * An argument's name, or a place inside an argument that is an object, names joined by dots
 * (`params.name` sends `{ params: { name } }`), at most three deep.
 */
const ArgName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}(?:\.[A-Za-z_][A-Za-z0-9_]{0,63}){0,2}$/, "an argument name, such as limit or params.name")
  .refine((n) => n.split(".").every((part) => !UNSAFE_NAMES.has(part)), "an argument name that isn't __proto__, constructor or prototype");
/**
 * Where a value is in a tool's result: `$` for the value itself, or names joined by dots
 * (`data`, `pagination.hasMore`, `metrics.totalCitations`). A number after the first name picks
 * that place in a list, counting from 0 (`results.0.value`). No wildcards.
 */
export const JsonPath = z.string().regex(/^(?:\$|[A-Za-z_][A-Za-z0-9_]{0,63}(?:\.(?:[A-Za-z_][A-Za-z0-9_]{0,63}|\d{1,3})){0,5})$/, "a path such as data, metrics.totalCitations or results.0.value");
/** A fixed argument: a short string, a number, true or false, or a short list of strings. */
const ArgValue = z.union([z.string().max(200), z.number().finite(), z.boolean(), z.array(z.string().max(100)).max(10)]);
const McpArgs = z
  .record(ArgName, ArgValue)
  .refine((a) => Object.keys(a).length <= 10, "at most 10 arguments")
  .refine((a) => argsNest(Object.keys(a)), "an argument is both a value and holds another (params and params.name)");

/** Names that would reach a shared object's own prototype when an argument is placed. */
export const UNSAFE_NAMES: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** True when no argument name is also the object another one sits in (params beside params.name). */
export function argsNest(names: readonly string[]): boolean {
  const all = new Set(names);
  return names.every((n) => {
    const parts = n.split(".");
    for (let i = 1; i < parts.length; i++) if (all.has(parts.slice(0, i).join("."))) return false;
    return true;
  });
}

/**
 * What an argument can be filled with on each read: the first and last day of the read (from, to,
 * YYYY-MM-DD in the stream's zone), the first and last moments of those days as UTC instants
 * (fromTime, toTime: 2026-11-01T00:00:00Z and 2026-11-30T23:59:59Z for a read in UTC), the rows
 * asked for (limit, at most LIVE_LIMITS.maxRows), the connection's account, the page path asked
 * for (page) or that page on the account's host (pageUrl, https://<account><page>), or the
 * provider's own id asked for (id). A stream whose fills name page or pageUrl is read for one page
 * only, and one whose fills name id for one thing only.
 */
export const MCP_FILLS = ["from", "to", "fromTime", "toTime", "limit", "account", "page", "pageUrl", "id"] as const;
export type McpFill = (typeof MCP_FILLS)[number];

/** An environment variable a manifest names (a client registered ahead), never its value. */
const EnvName = z.string().regex(/^CONNECTOR_[A-Z0-9_]{1,60}$/, "an environment variable such as CONNECTOR_ACME_OAUTH_CLIENT_ID");
/** One OAuth scope, as RFC 6749 section 3.3 allows it. */
const OAuthScope = z.string().regex(/^[\x21\x23-\x5B\x5D-\x7E]{1,100}$/, "an OAuth scope");

/** A key pasted as one sealed field and sent as `Authorization: Bearer <key>`. */
const McpKeyAuthSchema = z.object({ kind: z.literal("bearer"), field: TokenFieldSchema }).strict();

/**
 * Signing in to the MCP server with OAuth (ADR-0046): the server's own metadata says where
 * (RFC 9728, then RFC 8414), and YouGrow signs in as a public client with PKCE S256.
 *
 * - `scopes`: what the sign in asks for, each with a shares line ([] asks for the server's own).
 * - `issuer`: the vendor's authorization server, pinned and required: discovery that finds another
 *   is refused, so a catalogue MCP server can't send its sign in on to another vendor's server.
 * - `client`: a client this copy registered with the vendor ahead, by the names of the environment
 *   variables that hold its id and, when it has one, its secret (from Secret Manager), named for
 *   the connector (CONNECTOR_<ID>_OAUTH_CLIENT_ID and CONNECTOR_<ID>_OAUTH_CLIENT_SECRET), and the
 *   issuer it was registered with. Used first when its id is set and discovery finds that issuer;
 *   else a client metadata document, else registration on the spot.
 * - `accounts`: for a sign in that can read several accounts (companies, workspaces), the tool that
 *   lists them, where its rows are, each one's id and name, and what the vendor calls one (`noun`,
 *   lower case, such as company; account when left out), for the screens' words. `idPrefix`, when
 *   the tool lists other kinds of account too and marks the ones a connector reads by a prefix on
 *   the id: only ids with it are listed, each without it, as the vendor's tools take them. `cap`,
 *   when the tool lists at most that many accounts unasked (one page, the rest only by a search):
 *   a list that long may leave some out, so the picker says so, and a saved account missing from
 *   it isn't taken as gone (the verify stream, when there is one, reads it directly). With one, it is picked by itself;
 *   with several, an admin picks one after signing in. The pick is pinned to the connection and
 *   filled into every call as `account`: every stream's mcp block must fill `account`, and such a
 *   connector has no detail calls (they send only the row's key).
 * - `remove`: how to remove YouGrow's access at the vendor, said on Disconnect when the server
 *   has no revocation endpoint or revoking didn't go through.
 */
const McpOAuthSchema = z
  .object({
    kind: z.literal("oauth"),
    scopes: z.array(OAuthScope).max(20),
    issuer: HttpsUrl,
    client: z.object({ idEnv: EnvName, secretEnv: EnvName.optional(), issuer: HttpsUrl }).strict().optional(),
    accounts: z
      .object({
        tool: ToolName,
        args: McpArgs.optional(),
        rows: JsonPath,
        id: JsonPath,
        idPrefix: z.string().regex(/^[A-Za-z0-9_.:-]{1,40}$/, "a short prefix such as account_id:").optional(),
        label: JsonPath.optional(),
        noun: z.string().regex(/^[a-z]{2,20}(?: [a-z]{2,20})?$/, "one or two lower case words").optional(),
        cap: z.number().int().min(1).max(10_000).optional(),
      })
      .strict()
      .optional(),
    remove: Copy(200),
  })
  .strict();
export type McpOAuth = z.infer<typeof McpOAuthSchema>;

/**
 * A connector's own remote MCP server, over Streamable HTTP. `url` is its endpoint, on one of the
 * api hosts. `auth` says how YouGrow signs in to it: `bearer`, a key pasted as one sealed field and
 * sent as `Authorization: Bearer <key>`, or `oauth`, a sign in at the vendor (McpOAuthSchema). `verify` is the tool that proves a key works before anything is saved, and the path in
 * its result to the account the key reads (and, where it has one, that account's name).
 * `toolErrors` says where a tool that refused (`isError`) names why, in the JSON of its text, and
 * which of the provider's codes mean a plan without the API, a refused key, or slow down.
 */
const McpMethodSchema = z
  .object({
    method: z.literal("mcp"),
    url: HttpsUrl,
    auth: z.discriminatedUnion("kind", [McpKeyAuthSchema, McpOAuthSchema]),
    /**
     * The tool that proves a key works, and where its result names the account the key reads, that
     * account's name (label) and, for a connector with money, the account's own currency: the one a
     * stream's row is in when the row names none. A provider whose answers name no account (a key
     * is its team's, and nothing says which) leaves `account` out: the connection's account is then
     * the connector's id, so a brand holds one such connection, and a key for another team can't be
     * told apart from the first.
     *
     * `keyKind` is for a provider whose keys come in kinds that differ in what a call may do or cost:
     * where the verify tool's result names the key's kind, the kinds taken (`allow`), and the kinds
     * refused (`refuse`) with the words a person sees for them (`words`). A kind in neither, or none
     * named, is refused too, in words of its own (key_kind_unknown): one the provider adds later is
     * never used before someone has looked at what it costs. Checked before a key is saved, on Check
     * now, and before each search (find.usage).
     */
    verify: z
      .object({
        tool: ToolName,
        args: McpArgs.optional(),
        account: JsonPath.optional(),
        label: JsonPath.optional(),
        currency: JsonPath.optional(),
        stream: z.string().optional(),
        keyKind: z.object({ at: JsonPath, allow: z.array(z.string().min(1).max(60)).min(1).max(10), refuse: z.array(z.string().min(1).max(60)).min(1).max(5), words: Copy(200) }).strict().optional(),
      })
      .strict(),
    /**
     * Where each read's result names the account it answered for, for a provider that finds an
     * account by its name as well as its id (so an id sent as text could match another account's
     * name). A read whose result names another account is refused (account_refused); a result that
     * names none, or not as text or a number, is refused too (account_unconfirmed), so a wrong path
     * fails closed on the first read rather than passing unchecked.
     */
    accountEcho: JsonPath.optional(),
    /**
     * Where a refusing tool names its reason: in its text (`code`, a JSON path, such as error.code, or
     * up to three tried in order when the provider's docs don't settle which, the first that holds
     * text winning), in its result's own `_meta` (`meta`, read when the text names none), or in the
     * `data` of a JSON-RPC error (`data`), for a server that refuses that way; at least one of them. And which
     * reasons are a plan without the API (plan_refused), a key turned down or missing a read
     * permission (token_refused), a call too many (rate_limited), the plan's reads for the period used
     * up (`quota`, quota_used, which leaves the connection's health alone: the key still works, and
     * nothing is asked again until the provider starts a new period), an item asked for that isn't
     * there (item_not_found, which leaves the connection's health alone), a role at the provider
     * that can't see this read though the login reads the account (role_refused, which leaves
     * health alone too) or the provider's own fault (provider_error). `account` lists reasons that
     * mean the account itself can't be read (account_refused: the provider found none, or more
     * than one, for the account sent), and `accountField` where a refusal names the argument it is
     * about (up to three paths), the arguments that carry the account and the reasons (`codes`,
     * such as not found) that make a refusal about one of them account_refused too: a reason about
     * the argument's shape stays the question refused. Any other reason, or a text that isn't
     * JSON, is query_refused. The provider's words are never kept.
     *
     * The verify block's `stream`, when set, is one of the connector's own streams read once on
     * Check now and on a pick, for the account: a login that can't read it (a role that can't see
     * it, or an account the provider doesn't find) is account_refused, so Check now catches a sign
     * in that reads nothing. A stream whose call takes no days, page or id.
     */
    toolErrors: z
      .object({
        code: z.union([JsonPath, z.array(JsonPath).min(1).max(3)]).optional(),
        meta: z.union([JsonPath, z.array(JsonPath).min(1).max(3)]).optional(),
        data: z.union([JsonPath, z.array(JsonPath).min(1).max(3)]).optional(),
        plan: z.array(z.string().min(1).max(60)).max(5).optional(),
        token: z.array(z.string().min(1).max(60)).max(5).optional(),
        rate: z.array(z.string().min(1).max(60)).max(5).optional(),
        quota: z.array(z.string().min(1).max(60)).max(5).optional(),
        missing: z.array(z.string().min(1).max(60)).max(5).optional(),
        role: z.array(z.string().min(1).max(60)).max(5).optional(),
        server: z.array(z.string().min(1).max(60)).max(5).optional(),
        account: z.array(z.string().min(1).max(60)).max(5).optional(),
        accountField: z
          .object({ at: z.union([JsonPath, z.array(JsonPath).min(1).max(3)]), names: z.array(ArgName).min(1).max(5), codes: z.array(z.string().min(1).max(60)).min(1).max(5) })
          .strict()
          .optional(),
      })
      .strict()
      .refine((e) => e.code !== undefined || e.meta !== undefined || e.data !== undefined, "toolErrors says where a refusal names its reason (code, meta or data)")
      .optional(),
    /** What the key must be allowed to do, in the provider's own words. */
    permissions: z.array(Copy(80)).min(1).max(10),
    tokenLink: HttpsUrl.optional(),
    /** How to make the key, step by step. */
    steps: z.array(Copy()).min(1).max(10),
  })
  .strict();

/** The most pages one read follows through a tool's cursor, and the most detail calls it makes. */
export const MCP_MAX_PAGES = 10;
/**
 * The most rows a list gives the cap check, read whole (HookInput.whole): a normal company's share
 * classes, plans, valuations and rounds in full. Every page still counts in the connection's call
 * budget (safeFetch), and a list that goes on past it is told, never read as whole.
 */
export const CHECK_ROWS = 1_000;
export const MCP_MAX_DETAILS = 20;

/**
 * How an MCP connector's stream is read: the tool it calls, its fixed arguments, the arguments
 * filled on each read, where its rows are in the tool's result (`rows`, a path into the parsed text
 * or structuredContent), where the tool says it has more (`more`), and where each of the stream's
 * keys and numbers is in a row. No code per connector: the engine reads any stream from this.
 *
 * - oneRow: the rows path names one object (a link's totals), read as a single row.
 * - without: a row with a value at this path (anything but missing, null or empty text) is left
 *   out, so a list's sub items whose numbers a top row already counts (a sub plan whose shares
 *   come out of its parent's) aren't counted twice. The stream then holds top rows only.
 * - cursor: a list in pages. The engine sends the page's cursor in `arg`, reads the next one at
 *   `next` (none, null or empty is the last page), and follows at most `maxPages` pages or until it
 *   has the rows asked for. A list still going after its last page says the read stopped early.
 * - detail: one more call for each row, for numbers the list doesn't give (how long a view lasted):
 *   the row's key `from` sent in `arg`, each number read from that call's result. With `latestPer`,
 *   only the newest row of each value of that key (each person's latest view, newest by the
 *   stream's `at` key) is detailed. At most `max` calls a read; rows not detailed have no numbers.
 */
export const McpStreamSchema = z
  .object({
    tool: ToolName,
    args: McpArgs.optional(),
    fill: z.record(ArgName, z.enum(MCP_FILLS)).optional(),
    rows: JsonPath,
    more: JsonPath.optional(),
    keys: z.record(z.string(), JsonPath),
    measures: z.record(z.string(), JsonPath),
    /** The tool sends its numbers as text ("1250000"): a plain decimal is read as a number, anything else as no number. */
    numbersAsText: z.boolean().optional(),
    /**
     * For a stream with money: its key `currency`, where each row names its currency. A row that
     * names none is in the account's own currency (the verify tool's `currency`); one that names a
     * code nobody knows, or with neither, has no number, never a guess. Features read it by this name.
     */
    currency: z.literal("currency").optional(),
    /** Amounts are in the currency's smallest unit (cents, pence): each is divided by its minor unit, as ISO 4217 sets it (100 for GBP, 1 for JPY). */
    minorUnits: z.boolean().optional(),
    /** The tool's own decimal places for a currency where they differ from ISO 4217 (Stripe writes ISK and UGX with 2, MGA with none). */
    currencyDigits: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().int().min(0).max(4)).optional(),
    oneRow: z.literal(true).optional(),
    without: JsonPath.optional(),
    cursor: z.object({ arg: ArgName, next: JsonPath, maxPages: z.number().int().min(2).max(MCP_MAX_PAGES) }).strict().optional(),
    detail: z
      .object({
        tool: ToolName,
        arg: ArgName,
        from: z.string(),
        measures: z.record(z.string(), JsonPath),
        latestPer: z.string().optional(),
        max: z.number().int().min(1).max(MCP_MAX_DETAILS),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.minorUnits && !s.currency) ctx.addIssue({ code: "custom", message: "minorUnits needs the currency key, to know each amount's minor unit" });
    if (s.currencyDigits && !s.minorUnits) ctx.addIssue({ code: "custom", message: "currencyDigits is for amounts in minor units" });
    if (!argsNest([...Object.keys(s.args ?? {}), ...Object.keys(s.fill ?? {})])) ctx.addIssue({ code: "custom", message: "an argument is both a value and holds another (params and params.name)" });
    for (const name of Object.keys(s.fill ?? {})) if (s.args && name in s.args) ctx.addIssue({ code: "custom", message: `the argument ${name} is both fixed and filled` });
    const fills = Object.values(s.fill ?? {});
    if (new Set(fills).size !== fills.length) ctx.addIssue({ code: "custom", message: "a fill is used twice" });
    if (s.oneRow && (s.cursor || s.more)) ctx.addIssue({ code: "custom", message: "a stream read as one row has no pages (cursor or more)" });
    if (s.oneRow && s.without) ctx.addIssue({ code: "custom", message: "a stream read as one row leaves no row out (without)" });
    if (s.cursor && s.more) ctx.addIssue({ code: "custom", message: "a list in pages says it has more by its cursor, not more" });
    if (s.cursor) {
      const name = s.cursor.arg;
      const clash = [...Object.keys(s.args ?? {}), ...Object.keys(s.fill ?? {})].some((n) => n === name || n.startsWith(`${name}.`) || name.startsWith(`${n}.`));
      if (clash) ctx.addIssue({ code: "custom", message: "the cursor's argument is also fixed or filled" });
    }
    if (s.detail) {
      if (!Object.prototype.hasOwnProperty.call(s.keys, s.detail.from)) ctx.addIssue({ code: "custom", message: "detail.from must be one of the stream's keys" });
      if (s.detail.latestPer && !Object.prototype.hasOwnProperty.call(s.keys, s.detail.latestPer)) ctx.addIssue({ code: "custom", message: "detail.latestPer must be one of the stream's keys" });
      if (!Object.keys(s.detail.measures).length) ctx.addIssue({ code: "custom", message: "a detail call reads at least one number" });
      for (const m of Object.keys(s.detail.measures)) if (Object.prototype.hasOwnProperty.call(s.measures, m)) ctx.addIssue({ code: "custom", message: `${m} is read from both the list and the detail call` });
    }
  });
export type McpStream = z.infer<typeof McpStreamSchema>;

/**
 * What a person can narrow a search for firms by, in one vocabulary for every tool: the stage a firm
 * invests at, its sector, the country or the region it is in, and the day its latest close came on or
 * after. A tool lists the ones it takes, each with its own argument.
 */
export const FIND_FILTERS = ["stage", "sector", "country", "region", "closedSince"] as const;
export type FindFilter = (typeof FIND_FILTERS)[number];
/** The most firms one search may ask any tool for. */
export const FIND_MAX_FIRMS = 50;

/** One of a filter's values: what the tool takes, and the words a person picks it by. */
const FindChoiceSchema = z.object({ value: z.string().regex(/^[A-Za-z0-9_.-]{1,60}$/, "a value such as series_a"), label: Copy(60) }).strict();
const FindChoicesSchema = z
  .object({ arg: ArgName, choices: z.array(FindChoiceSchema).min(1).max(100) })
  .strict()
  .refine((f) => new Set(f.choices.map((c) => c.value)).size === f.choices.length, "a choice is listed twice");

/**
 * How a firms stream is asked, for a connector that finds investors (ADR-0051), as data the one MCP
 * engine runs (hooks.find): the tool, its fixed arguments, how many firms one search gives, and which
 * filters it takes. No code per connector.
 *
 * - limit: the argument that says how many firms to send, and the most a search asks for: the fewest
 *   any plan of the provider allows, so no plan turns a search down for it.
 * - filters: each filter the tool takes, by the shared names above. stage, sector and region list the
 *   tool's own values with their words; country is picked as an ISO 3166 code and sent as the
 *   country's English name; closedSince is a day (YYYY-MM-DD). A filter that isn't listed is never sent.
 * - rows, matched, more: where the firms are in the result, how many match in all, and whether the
 *   tool left some out.
 * - firm: where each thing is in a row. A row with no name is left out; one with no website, or an
 *   address that isn't one, is kept without it. stages and sectors are the tool's own values, shown by
 *   the filter's words. size is the provider's own words for the fund's size, sizeKind what kind of
 *   size that is and closeKind what kind of close the last one was, each only where its value is
 *   listed (sizeKinds, closeKinds). profile is the firm's page at the provider, kept only when it is on
 *   one of the connector's own hosts.
 * - suggest: one short sentence after the line that suggests the tool to a brand set up for raising,
 *   such as that a free account is enough.
 * - usage: the free tool that says how much of the plan's reads are used, called before each search in
 *   the same session, so a search is never sent once they are used up, or with a kind of key the
 *   verify block refuses. `inMeta` when a search's own result carries the same names in its `_meta`,
 *   for the count after it.
 */
export const McpFindSchema = z
  .object({
    tool: ToolName,
    args: McpArgs.optional(),
    limit: z.object({ arg: ArgName, max: z.number().int().min(1).max(FIND_MAX_FIRMS) }).strict(),
    filters: z
      .object({
        stage: FindChoicesSchema.optional(),
        sector: FindChoicesSchema.optional(),
        country: z.object({ arg: ArgName }).strict().optional(),
        region: FindChoicesSchema.optional(),
        closedSince: z.object({ arg: ArgName }).strict().optional(),
      })
      .strict(),
    rows: JsonPath,
    matched: JsonPath.optional(),
    more: JsonPath.optional(),
    firm: z
      .object({
        name: JsonPath,
        website: JsonPath,
        country: JsonPath.optional(),
        stages: JsonPath.optional(),
        sectors: JsonPath.optional(),
        size: JsonPath.optional(),
        sizeKind: JsonPath.optional(),
        lastClose: JsonPath.optional(),
        closeKind: JsonPath.optional(),
        profile: JsonPath.optional(),
      })
      .strict(),
    sizeKinds: z.record(z.string().min(1).max(60), Copy(60)).optional(),
    closeKinds: z.record(z.string().min(1).max(60), Copy(60)).optional(),
    suggest: Copy(80).optional(),
    usage: z.object({ tool: ToolName, args: McpArgs.optional(), used: JsonPath, limit: JsonPath, left: JsonPath, resetsAt: JsonPath, inMeta: z.literal(true).optional() }).strict().optional(),
  })
  .strict()
  .superRefine((f, ctx) => {
    const args = [...Object.keys(f.args ?? {}), f.limit.arg, ...FIND_FILTERS.flatMap((k) => (f.filters[k] ? [f.filters[k].arg] : []))];
    if (new Set(args).size !== args.length) ctx.addIssue({ code: "custom", message: "an argument is given twice" });
    if (!argsNest(args)) ctx.addIssue({ code: "custom", message: "an argument is both a value and holds another (params and params.name)" });
    if (!FIND_FILTERS.some((k) => f.filters[k])) ctx.addIssue({ code: "custom", message: "a search for firms takes at least one filter" });
    if (!!f.firm.sizeKind !== !!f.sizeKinds) ctx.addIssue({ code: "custom", message: "firm.sizeKind comes with the words for its values (sizeKinds)" });
    if (!!f.firm.closeKind !== !!f.closeKinds) ctx.addIssue({ code: "custom", message: "firm.closeKind comes with the words for its values (closeKinds)" });
    // Their values are shown by the filter's words, so a row's values need the filter that names them.
    if (f.firm.stages && !f.filters.stage) ctx.addIssue({ code: "custom", message: "firm.stages is shown by the words of the stage filter, so it needs one" });
    if (f.firm.sectors && !f.filters.sector) ctx.addIssue({ code: "custom", message: "firm.sectors is shown by the words of the sector filter, so it needs one" });
  });
export type McpFind = z.infer<typeof McpFindSchema>;

export const ConnectMethodSchema = z.discriminatedUnion("method", [TokenFieldsMethodSchema, OAuthMethodSchema, ShareAccessMethodSchema, McpMethodSchema]);

const RateLimitSchema = z
  .object({
    perMinute: z.number().int().min(1).max(600),
    perHour: z.number().int().min(1).max(36_000),
  })
  .strict();

/**
 * The third bucket, per organisation connection (Connectors 3, ADR-0015): one sign in, address or
 * token serves several brands, and the provider counts their calls together (Search Console per
 * user, Cloudflare per token), so their parts share one budget beside each brand's own. `holds`
 * says where a quota answer holds collecting: "connection" stops every part (Search Console,
 * Cloudflare), "part" only the brand's own record (GA4 counts per property). `holdMinutes`, when
 * set, is how long an organisation's hold lasts at least (Cloudflare blocks every call for five
 * minutes); otherwise it lasts as the brand's own quota hold does. A connector without it is never
 * shared. Data only.
 */
const SourceLimitSchema = z
  .object({
    perMinute: z.number().int().min(1).max(600),
    perHour: z.number().int().min(1).max(36_000),
    holds: z.enum(["connection", "part"]),
    holdMinutes: z.number().int().min(1).max(60).optional(),
  })
  .strict();

export const ShareSchema = z
  .object({
    /** What is read, from the provider's side. */
    what: Copy(120),
    detail: Copy(160).optional(),
    /** read; write, only for a files connector, which saves new files a person asks for; never. */
    direction: z.enum(["read", "write", "never"]),
    /** Where it goes in YouGrow and how long it is kept. */
    where: Copy(160),
    /** The permissions or scopes this line relies on: every one a sign-in asks for is named by a line. */
    needs: z.array(z.string().min(1).max(200)).max(10).default([]),
    /**
     * A read line about people, shown only while this copy reads personal data from connectors
     * (CONNECTOR_PERSONAL_DATA_ENABLED), as the personal streams it describes are offered only then.
     */
    personal: z.literal(true).optional(),
    /** A read line about one stream with a switch of its own, shown only while that stream is offered. */
    stream: z.string().optional(),
  })
  .strict()
  .refine((s) => !s.personal || s.direction === "read", "only a read line is about people")
  .refine((s) => !s.stream || s.direction === "read", "only a read line is about a stream");

/**
 * The features that offer more of a connector while their own switch is on: saving a deck as Google
 * Slides (`saving`, files.save), Google Drive files in Knowledge (`knowledge`) and investors from a
 * Google Sheet (`sheets`). The registry reads their switches (offeredNow); the help page passes what
 * the server said.
 */
export const OFFERED_FEATURES = ["saving", "knowledge", "sheets"] as const;
export type OfferedFeature = (typeof OFFERED_FEATURES)[number];
/** Which of those features this copy offers now. */
export type Offered = Readonly<Record<OfferedFeature, boolean>>;
/** None of them: what a copy with every one of their switches off shows. */
export const NOTHING_OFFERED: Offered = { saving: false, knowledge: false, sheets: false };

/**
 * What a connector shows while one feature that uses it is offered: the summary, Google's asks line
 * and the Disconnect words in its place, read lines it adds, and the hosts and timeout its own calls
 * need (savingCalls). Each one only where that feature needs it.
 */
const WhileOnSchema = z
  .object({
    summary: Copy(160).optional(),
    asks: Copy(200).optional(),
    disconnect: Copy().optional(),
    shares: z.array(ShareSchema).min(1).max(2).optional(),
    hosts: z.array(Host).min(1).max(2).optional(),
    timeoutMs: z.number().int().min(1000).max(30_000).optional(),
  })
  .strict();
export type WhileOn = z.infer<typeof WhileOnSchema>;

/** The most days of collected numbers any stream keeps (decision 35). */
export const MAX_KEEP_DAYS = 90;
/** The most rows a collected grouping keeps for one day (decision 35). */
export const MAX_ROWS_PER_DAY = 500;

/**
 * What the collector keeps of a stream (Connectors 2): the groupings it collects each day, the
 * rows it keeps of each, and for how many days, which the lane enforces by deleting older days.
 * `where` says so for the Listing and the help page, `lag` says when a day arrives, and `keeps`
 * says what a day holds when it isn't the top rows of each grouping.
 */
export const CollectSchema = z
  .object({
    by: z.array(z.enum(COLLECT_BY)).min(1).max(COLLECT_BY.length),
    rowsPerDay: z.number().int().min(1).max(MAX_ROWS_PER_DAY),
    keepDays: z.number().int().min(1).max(MAX_KEEP_DAYS),
    where: Copy(160),
    lag: Copy(160),
    keeps: Copy(200).optional(),
    /**
     * True when a day is collected once the provider lists it final, so it can come late (Search
     * Console): the Connected view says which day it waits for.
     */
    waitsForFinal: z.boolean().optional(),
  })
  .strict();
export type StreamCollect = z.infer<typeof CollectSchema>;

export const ProduceSchema = z
  .object({
    stream: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    description: Copy(160),
    shape: z.enum(STREAM_SHAPES),
    /** The stream's own key names, e.g. day, page, query. */
    keys: z.array(z.string().regex(/^[a-z][a-zA-Z0-9]{0,31}$/)).min(1).max(6),
    /** Each number's meaning key. A number with no meaning never reaches an agent. */
    measures: z.array(MeaningKeySchema).max(20),
    /** Which of its keys join on which shared key. */
    joins: z.record(z.string(), z.enum(JOIN_KEYS)),
    /** Days before a day's numbers settle. */
    lagDays: z.number().int().min(0).max(14),
    /**
     * The IANA time zone the provider's days are in, when it is fixed (Search Console: Pacific
     * time; Cloudflare: UTC). Without it, the hook learns the zone from each answer (a Google
     * Analytics property's own zone). "today" for a read is worked out in this zone.
     */
    timeZone: z.string().refine(isTimeZone, "an IANA time zone such as America/Los_Angeles").optional(),
    /** How a read's days match the provider's own report, in plain words, for people and agents. */
    days: Copy().optional(),
    /** A switch of its own that holds this stream back beside the connector's (registry.ts streamOffered). */
    switch: ConnectorSwitch.optional(),
    /**
     * True when a row is about a person: offered only while this copy reads personal data from
     * connectors (CONNECTOR_PERSONAL_DATA_ENABLED), once its privacy notice and data processing
     * agreement name the data. A stream with a key that joins on person always is.
     */
    personal: z.boolean(),
    /** For an events stream: the key that holds when each event happened, written as a UTC instant. */
    at: z.string().optional(),
    /** The dimensions a live read of this stream may group by: at least one, or none for a files or firms stream, which is never read live. */
    liveBy: z.array(z.enum(LIVE_BY)).max(LIVE_BY.length),
    /** The filters a live read of this stream may use. */
    liveFilters: z.array(z.enum(LIVE_FILTERS)).max(LIVE_FILTERS.length).optional(),
    /** Collected once a day and kept (Connectors 2); without it the stream is read live only. */
    collect: CollectSchema.optional(),
    /** The most days one read may ask for, where the provider allows fewer than LIVE_LIMITS.maxDays (Stripe's daily metrics: 92). */
    maxDays: z.number().int().min(1).max(LIVE_LIMITS.maxDays).optional(),
    /** The most whole months one read by month may ask for, where fewer than LIVE_LIMITS.maxMonths. Only for a stream read by month. */
    maxMonths: z.number().int().min(1).max(LIVE_LIMITS.maxMonths).optional(),
    /** How an MCP connector reads it (ADR-0019): its tool, arguments and where its rows are. */
    mcp: McpStreamSchema.optional(),
    /** How a firms stream is asked: its tool, its filters and where each firm's details are. Only for a firms stream. */
    find: McpFindSchema.optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.shape === "numbers" && p.measures.length === 0) ctx.addIssue({ code: "custom", message: "a numbers stream needs at least one measure" });
    // An event may carry numbers of its own (how long a view lasted); records, text and files never do.
    if (p.shape !== "numbers" && p.shape !== "events" && p.measures.length > 0) ctx.addIssue({ code: "custom", message: "only a numbers or events stream has measures" });
    const personKeys = Object.entries(p.joins).filter(([, shared]) => shared === "person");
    if (personKeys.length && !p.personal) ctx.addIssue({ code: "custom", message: "a stream with a key that joins on person is personal" });
    // Its people are matched to the brand's own through that key; a personal stream without one would pass emails on.
    if (p.personal && !personKeys.length) ctx.addIssue({ code: "custom", message: "a personal stream has a key that joins on person" });
    if (p.shape === "events") {
      // Each event names a person, matched to the brand's own people on the server, and says when.
      if (personKeys.length !== 1) ctx.addIssue({ code: "custom", message: "an events stream has one key that joins on person" });
      if (!p.at || !p.keys.includes(p.at)) ctx.addIssue({ code: "custom", message: "an events stream names its time key (at), one of its keys" });
      if (p.at && p.joins[p.at]) ctx.addIssue({ code: "custom", message: "the time key (at) joins on nothing" });
      if (!p.mcp) ctx.addIssue({ code: "custom", message: "an events stream is read through an mcp block" });
    } else if (p.at !== undefined) ctx.addIssue({ code: "custom", message: "only an events stream has a time key (at)" });
    if (p.shape === "records" && !p.mcp) ctx.addIssue({ code: "custom", message: "a records stream is read through an mcp block" });
    if (p.shape === "files") {
      // A person's own files, picked in the provider's picker: never read live, collected or read through an MCP tool here.
      if (p.liveBy.length || p.liveFilters?.length) ctx.addIssue({ code: "custom", message: "a files stream is never read live (no liveBy or liveFilters)" });
      if (p.maxDays !== undefined || p.maxMonths !== undefined) ctx.addIssue({ code: "custom", message: "a files stream has no days or months to cap" });
      if (p.mcp) ctx.addIssue({ code: "custom", message: "a files stream has no mcp block" });
      if (p.personal) ctx.addIssue({ code: "custom", message: "a files stream is a brand's own files, never about a person" });
    } else if (p.shape === "firms") {
      // Firms are asked for by a person's filters, through the find block alone: no days, no numbers, nothing kept here.
      if (!p.find) ctx.addIssue({ code: "custom", message: "a firms stream is asked through a find block" });
      if (p.liveBy.length || p.liveFilters?.length) ctx.addIssue({ code: "custom", message: "a firms stream is never read live (no liveBy or liveFilters)" });
      if (p.maxDays !== undefined || p.maxMonths !== undefined) ctx.addIssue({ code: "custom", message: "a firms stream has no days or months to cap" });
      if (p.mcp) ctx.addIssue({ code: "custom", message: "a firms stream has no mcp block: its find block says how it is asked" });
      if (p.personal) ctx.addIssue({ code: "custom", message: "a firms stream is about firms, never about a person" });
      if (p.keys.length !== 2 || !p.keys.includes("name") || !p.keys.includes("website")) ctx.addIssue({ code: "custom", message: "a firms stream's keys are the firm's name and website" });
      if (p.joins.website !== "company") ctx.addIssue({ code: "custom", message: "a firm joins on company, by its website" });
    } else if (p.liveBy.length === 0) ctx.addIssue({ code: "custom", message: "a stream needs at least one liveBy grouping" });
    for (const k of Object.keys(p.joins)) {
      if (!p.keys.includes(k)) ctx.addIssue({ code: "custom", message: `joins names ${k}, which is not one of its keys` });
    }
    for (const by of p.liveBy) {
      if (!Object.values(p.joins).includes(LIVE_BY_JOINS[by])) ctx.addIssue({ code: "custom", message: `liveBy ${by} has no key that joins on it` });
    }
    if (p.liveBy.includes("tag") && !(p.liveFilters ?? []).includes("action")) ctx.addIssue({ code: "custom", message: "a stream read by tag is about one action: it needs liveFilters action" });
    const byMonth = p.liveBy.includes("month");
    if (p.maxMonths !== undefined && !byMonth) ctx.addIssue({ code: "custom", message: "maxMonths is only for a stream read by month" });
    // An MCP call names one grain in its fixed arguments, so a stream read by month is read by month only.
    if (byMonth && p.mcp && p.liveBy.length > 1) ctx.addIssue({ code: "custom", message: "an mcp stream read by month is read by month only" });
    if (byMonth && p.liveBy.length === 1 && p.maxDays !== undefined) ctx.addIssue({ code: "custom", message: "a stream read only by month caps its months (maxMonths), not its days" });
    // An MCP stream whose call takes the page is filtered by its tool, so its rows needn't carry it.
    const pageFilled = Object.values(p.mcp?.fill ?? {}).some((f) => f === "page" || f === "pageUrl");
    // An id is the provider's own, sent to its tool as it is: it joins on nothing.
    const idFilled = Object.values(p.mcp?.fill ?? {}).includes("id");
    for (const f of p.liveFilters ?? []) {
      if (f === "id") continue;
      if (!(Object.values(p.joins) as string[]).includes(f) && !(f === "page" && pageFilled)) ctx.addIssue({ code: "custom", message: `liveFilters ${f} has no key that joins on it` });
    }
    if (pageFilled && !(p.liveFilters ?? []).includes("page")) ctx.addIssue({ code: "custom", message: "an mcp call that takes a page needs liveFilters page, so a read can give one" });
    if (idFilled !== (p.liveFilters ?? []).includes("id")) ctx.addIssue({ code: "custom", message: "liveFilters id and an mcp fill of id come together: a read gives the id its tool takes" });
    if (new Set(p.measures).size !== p.measures.length) ctx.addIssue({ code: "custom", message: "a measure is listed twice" });
    for (const by of p.collect?.by ?? []) {
      if (!p.liveBy.includes(by)) ctx.addIssue({ code: "custom", message: `collect.by ${by} is not one of its liveBy groupings` });
    }
    if (p.find && p.shape !== "firms") ctx.addIssue({ code: "custom", message: "only a firms stream has a find block" });
    if (p.collect && p.shape !== "numbers") ctx.addIssue({ code: "custom", message: "only a numbers stream is collected" });
    if (p.collect && p.personal) ctx.addIssue({ code: "custom", message: "a personal stream is never collected" });
    if (p.mcp) {
      // Every key and every number has a place in a row, and nothing else is read.
      const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k) => b.includes(k));
      if (!same(Object.keys(p.mcp.keys), p.keys)) ctx.addIssue({ code: "custom", message: "mcp.keys must name each of the stream's keys, and only those" });
      const read = [...Object.keys(p.mcp.measures), ...Object.keys(p.mcp.detail?.measures ?? {})];
      if (!same(read, p.measures)) ctx.addIssue({ code: "custom", message: "mcp.measures and mcp.detail.measures must name each of the stream's measures, and only those" });
      if (p.mcp.detail?.latestPer && !p.at) ctx.addIssue({ code: "custom", message: "detail.latestPer needs the stream's time key (at), to know which row is newest" });
      if (p.collect && (p.mcp.cursor || p.mcp.detail || p.mcp.oneRow)) ctx.addIssue({ code: "custom", message: "a collected stream is read in one call (no cursor, detail or oneRow)" });
      // The engine collects a day's totals, one row a day, as Cloudflare's zone totals are kept.
      if (p.collect && (p.collect.by.length !== 1 || p.collect.by[0] !== "day")) ctx.addIssue({ code: "custom", message: "an MCP stream is collected by day only" });
      if (p.mcp.currency && !p.keys.includes(p.mcp.currency)) ctx.addIssue({ code: "custom", message: "mcp.currency must be one of the stream's keys" });
    }
    // Money is always read with its currency, and kept docs add numbers up, so money is read live only.
    const money = p.measures.filter((k) => MEANINGS[k as keyof typeof MEANINGS]?.unit === "money");
    // An MCP stream says which key holds it; a stream a connector's own hook reads calls it currency.
    if (money.length && !(p.mcp ? p.mcp.currency : p.keys.includes("currency"))) ctx.addIssue({ code: "custom", message: "a stream with money names the key its currency is in (mcp.currency, or a key named currency)" });
    if (money.length && p.collect) ctx.addIssue({ code: "custom", message: "a stream with money is read live only" });
  });

export const ConnectorManifestSchema = z
  .object({
    /** The manifest format's version. */
    schema: z.literal(1),
    id: z
      .string()
      .regex(/^[a-z][a-z0-9-]{1,39}$/)
      .refine((id) => !(RESERVED_CONNECTOR_IDS as readonly string[]).includes(id), "a reserved id"),
    name: Copy(60),
    /**
     * The two letters on its tile on Browse and its Listing, when its words' first letters aren't
     * them (Cloudflare is CF, as the approved screens). Without it the screens work them out.
     */
    initials: z.string().regex(/^[A-Z0-9]{2}$/, "two capital letters or digits").optional(),
    /** Its own marks, shown beside its name; the two letters stay the fallback. */
    icon: ConnectorIconSchema.optional(),
    /**
     * The provider's own dashboard, where people see these numbers: the source line under a Vizzy
     * answer that read this connector links to it (src/components/admin/chat/SourceLine.tsx).
     */
    home: HttpsUrl.optional(),
    /** One line for Browse. */
    summary: Copy(160),
    /**
     * Which of the provider's plans include its API, in one line, for the message when a key's plan
     * has none (plan_refused): "This <name> plan has no API." and then this.
     */
    planNeeded: Copy(160).optional(),
    /**
     * Set while the connector is in beta, in one plain line saying why (built from the provider's
     * docs and not yet tried with a real account, say). Browse and Connected show a Beta tag, its
     * Listing the tag and this line, and the help page this line. Take the line out to end the beta.
     */
    beta: Copy(160).refine((s) => s.endsWith("."), "ends with a full stop, as a sentence").optional(),
    category: z.enum(CONNECTOR_CATEGORIES),
    publisher: z.literal("yougrow"),
    /** The switch that lists it (src/lib/connectors/flags.ts reads it); never a platform switch. */
    switch: ConnectorSwitch,
    /**
     * True when a brand may hold only one connection of this connector: a second sign in is refused
     * with plain words, so the reads of a use never mix two accounts (two companies' cap tables, say).
     * Signing in again on the connection a brand has stays open.
     */
    onePerBrand: z.literal(true).optional(),
    connect: z.array(ConnectMethodSchema).min(1).max(3),
    api: z
      .object({
        hosts: z.array(Host).min(1).max(5),
        limits: z.object({ connection: RateLimitSchema, brand: RateLimitSchema, source: SourceLimitSchema.optional() }).strict(),
        timeoutMs: z.number().int().min(1000).max(30_000),
        maxBytes: z.number().int().min(1024).max(LIVE_LIMITS.maxBytes),
      })
      .strict(),
    verify: z.object({ method: z.enum(["GET", "POST"]), url: HttpsUrl, hook: HookId }).strict(),
    shares: z.array(ShareSchema).min(1).max(10),
    produces: z.array(ProduceSchema).min(1).max(10),
    uses: z.array(z.enum(USES)).max(USES.length),
    /**
     * What a files connector shows while each feature that uses it is offered on this copy
     * (OFFERED_FEATURES), by feature. The rest of the manifest is what a copy with them all off
     * shows, except that a save (files.save) and its write line stay listed for the raw catalogue:
     * offeredAs below drops them while saving is off, and applies each block whose feature is on.
     * `saving` holds its Browse line, its Sign in asks line, the hosts its saves call and how long
     * a save's call may take (for the save's calls only, savingCalls, so the verify request keeps
     * api.timeoutMs). `knowledge` holds what Knowledge reads and what Disconnect leaves there.
     * `sheets` holds what Find investors reads of a picked Google Sheet.
     */
    whileOn: z.object({ saving: WhileOnSchema.optional(), knowledge: WhileOnSchema.optional(), sheets: WhileOnSchema.optional() }).strict().optional(),
    /**
     * live reads a stream; accounts lists what a signed in connection, or a pasted token before
     * it is saved, can see (sites, properties, zones), for the picker. A connection that signs in
     * needs accounts, and so does a token method that picks from a list. A files connector has no
     * live read, and names its account (the signed in Google account) from its verify request. find
     * asks a firms stream, the only hook a connector that finds investors has.
     */
    hooks: z.object({ live: HookId.optional(), accounts: HookId.optional(), collect: HookId.optional(), find: HookId.optional() }).strict(),
    /** What Disconnect can and can't do at the provider, for the screen and help. */
    disconnect: Copy(),
  })
  .strict()
  .superRefine((m, ctx) => {
    const hostOf = (u: string) => new URL(u).hostname;
    for (const file of m.icon ? iconFiles(m.icon) : []) {
      if (!file.startsWith(`/marks/connectors/${m.id}/`)) ctx.addIssue({ code: "custom", path: ["icon"], message: `${file} is not in the connector's own folder, /marks/connectors/${m.id}/` });
    }
    if (!m.api.hosts.includes(hostOf(m.verify.url))) ctx.addIssue({ code: "custom", message: "verify.url is not on a declared host" });
    const needs = new Set(m.shares.flatMap((s) => s.needs));
    const mcp = mcpMethod(m);
    const firms = m.produces.some((p) => p.shape === "firms");
    if (mcp) {
      // Data only (ADR-0019): the one MCP engine runs it, so it names the engine's hooks and no code of its own.
      // The start route and the callbacks choose the sign in by connector, so one signs in with Google
      // or to its MCP server, never both; said first, as the plainest reason.
      if (mcp.auth.kind === "oauth" && m.connect.some((c) => c.method === "oauth_pkce")) {
        ctx.addIssue({ code: "custom", message: "a connector signs in with Google (oauth_pkce) or to its MCP server, never both: the start route chooses the sign in by connector" });
      } else if (m.connect.length > 1) ctx.addIssue({ code: "custom", message: "an MCP connector connects by mcp alone" });
      if (!m.api.hosts.includes(hostOf(mcp.url))) ctx.addIssue({ code: "custom", message: "the MCP server's url is not on a declared host" });
      if (m.verify.url !== mcp.url || m.verify.method !== "POST" || m.verify.hook !== MCP_HOOKS.verify) ctx.addIssue({ code: "custom", message: `an MCP connector verifies with POST to its server's url and ${MCP_HOOKS.verify}` });
      if (!firms && m.hooks.live !== MCP_HOOKS.live) ctx.addIssue({ code: "custom", message: `an MCP connector reads live with ${MCP_HOOKS.live}` });
      if (m.hooks.collect && m.hooks.collect !== MCP_HOOKS.collect) ctx.addIssue({ code: "custom", message: `an MCP connector collects with ${MCP_HOOKS.collect}` });
      if (mcp.auth.kind === "bearer") {
        if (m.hooks.accounts) ctx.addIssue({ code: "custom", message: "an MCP connector names its account from the verify tool, not hooks.accounts" });
        if (!mcp.auth.field.secret) ctx.addIssue({ code: "custom", message: "an MCP key is a secret field" });
        const kind = mcp.verify.keyKind;
        if (kind?.allow.some((k) => kind.refuse.includes(k))) ctx.addIssue({ code: "custom", message: "a kind of key is both taken and refused (verify.keyKind)" });
      } else {
        if (mcp.verify.keyKind) ctx.addIssue({ code: "custom", message: "verify.keyKind is for a pasted key" });
        // An OAuth sign in that can read several accounts lists them with the engine's own hook, and only then.
        const accounts = mcp.auth.accounts;
        if (accounts ? m.hooks.accounts !== MCP_HOOKS.accounts : m.hooks.accounts) ctx.addIssue({ code: "custom", message: `an MCP sign in that picks an account lists them with ${MCP_HOOKS.accounts}, and only then` });
        if (accounts && mcp.verify.account) ctx.addIssue({ code: "custom", message: "an MCP sign in that picks an account reads it from its accounts tool, not verify.account" });
        // The verify call names no account, so its currency would be the vendor's default account's, not the one picked.
        if (accounts && mcp.verify.currency) ctx.addIssue({ code: "custom", message: "an MCP sign in that picks an account can't take its currency from verify.currency, which reads the default account" });
        // The account picked goes into every call: a call without it would read the vendor's default account instead.
        if (accounts) {
          for (const p of m.produces) {
            if (p.mcp && !Object.values(p.mcp.fill ?? {}).includes("account")) ctx.addIssue({ code: "custom", message: `${p.stream} reads one of several accounts, so its call fills account` });
            if (p.mcp?.detail) ctx.addIssue({ code: "custom", message: `${p.stream} reads one of several accounts, and its detail call can't name one: leave detail out` });
          }
        }
        for (const sc of mcp.auth.scopes) if (!needs.has(sc)) ctx.addIssue({ code: "custom", message: `the scope ${sc} has no shares line` });
        if (new Set(mcp.auth.scopes).size !== mcp.auth.scopes.length) ctx.addIssue({ code: "custom", message: "a scope is listed twice" });
        // A registered client's variables are named for this connector, so one connector never signs in as another's client.
        const client = mcp.auth.client;
        if (client) {
          const name = `CONNECTOR_${m.id.toUpperCase().replace(/-/g, "_")}_OAUTH_CLIENT`;
          if (client.idEnv !== `${name}_ID`) ctx.addIssue({ code: "custom", message: `a registered client's id is in ${name}_ID` });
          if (client.secretEnv && client.secretEnv !== `${name}_SECRET`) ctx.addIssue({ code: "custom", message: `a registered client's secret is in ${name}_SECRET` });
          if (mcp.auth.issuer !== client.issuer) ctx.addIssue({ code: "custom", message: "a registered client's issuer is the one the sign in pins" });
        }
      }
      for (const p of mcp.permissions) if (!needs.has(p)) ctx.addIssue({ code: "custom", message: `the permission "${p}" has no shares line` });
      for (const p of m.produces) if (!p.mcp && p.shape !== "firms") ctx.addIssue({ code: "custom", message: `${p.stream} needs an mcp block: the tool it calls and where its rows are` });
      // Sharing one key across an organisation's brands (Connectors 3) isn't built for MCP servers.
      if (m.api.limits.source) ctx.addIssue({ code: "custom", message: "an MCP connector is never shared (limits.source)" });
      // The verify stream is read once for the account, with nothing else to fill: no days, page or id.
      if (mcp.verify.stream) {
        const proving = m.produces.find((p) => p.stream === mcp.verify.stream);
        const fills = Object.values(proving?.mcp?.fill ?? {});
        if (!proving?.mcp || takesDaysOf(proving) || fills.some((f) => f === "page" || f === "pageUrl" || f === "id")) {
          ctx.addIssue({ code: "custom", message: "verify.stream names one of the connector's streams whose call takes no days, page or id" });
        }
      }
      // Collecting retries a day until it is read; an item that isn't there would never say so.
      if (mcp.toolErrors?.missing?.length && m.produces.some((p) => p.collect)) ctx.addIssue({ code: "custom", message: "a connector that collects names no missing item codes (toolErrors.missing)" });
      // Nor a role that can't see a read: it leaves health alone, so a day would be retried forever, without a strike.
      if (mcp.toolErrors?.role?.length && m.produces.some((p) => p.collect)) ctx.addIssue({ code: "custom", message: "a connector that collects names no role codes (toolErrors.role)" });
      // Nor reads used up, for the same reason: every retry until the provider's next period would be turned down.
      if (mcp.toolErrors?.quota?.length && m.produces.some((p) => p.collect)) ctx.addIssue({ code: "custom", message: "a connector that collects names no used up codes (toolErrors.quota)" });
      if (mcp.toolErrors?.plan?.length && !m.planNeeded) ctx.addIssue({ code: "custom", message: "a connector whose tools can refuse for the plan says which plan includes the API (planNeeded)" });
    } else {
      if (firms) ctx.addIssue({ code: "custom", message: "a firms connector connects by mcp" });
      for (const hook of [m.verify.hook, ...(m.hooks.live ? [m.hooks.live] : []), ...(m.hooks.accounts ? [m.hooks.accounts] : []), ...(m.hooks.collect ? [m.hooks.collect] : [])]) {
        if (!hook.startsWith(`${m.id.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())}.`)) {
          ctx.addIssue({ code: "custom", message: `hook ${hook} must start with the connector's own name` });
        }
      }
      for (const p of m.produces) if (p.mcp) ctx.addIssue({ code: "custom", message: `${p.stream} has an mcp block, but the connector doesn't connect by mcp` });
    }
    const methods = m.connect.map((c) => c.method);
    if (new Set(methods).size !== methods.length) ctx.addIssue({ code: "custom", message: "a sign-in method is listed twice" });
    for (const c of m.connect) {
      if (c.method === "token_fields") {
        const keys = c.fields.map((f) => f.key);
        if (new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", message: "a field is listed twice" });
        if (c.account !== undefined) {
          const account = c.fields.find((f) => f.key === c.account);
          if (!account || account.secret) ctx.addIssue({ code: "custom", message: "account must name a field that is not secret" });
        } else {
          if (c.pick) ctx.addIssue({ code: "custom", message: "token_fields pick needs an account field, typed when the token can't list them" });
          // One key reads one account, so there is nothing to give each of an organisation's brands.
          if (m.api.limits.source) ctx.addIssue({ code: "custom", message: "a token that names its own account is never shared (limits.source)" });
        }
        // A connection stores its account and its sealed secrets, nothing else a person typed.
        for (const f of c.fields) if (!f.secret && f.key !== c.account) ctx.addIssue({ code: "custom", message: `${f.key} is neither the account nor a secret` });
        // connectorFetch sends every call of a connector the one way, so a Basic key can't sit beside another way in.
        if (c.auth.scheme === "Basic" && m.connect.length > 1) ctx.addIssue({ code: "custom", message: "a Basic sign in is its connector's only way in" });
        const auth = c.fields.find((f) => f.key === c.auth.field);
        if (!auth || !auth.secret) ctx.addIssue({ code: "custom", message: "auth.field must name a secret field" });
        for (const p of c.permissions) if (!needs.has(p)) ctx.addIssue({ code: "custom", message: `the permission "${p}" has no shares line` });
        // Picking from a list needs the hook that lists what the token can see.
        if (c.pick && !m.hooks.accounts) ctx.addIssue({ code: "custom", message: "token_fields pick needs hooks.accounts, the list" });
      }
      if (c.method === "oauth_pkce" || c.method === "share_access") {
        for (const s of c.scopes) if (!needs.has(s)) ctx.addIssue({ code: "custom", message: `the scope ${s} has no shares line` });
      }
      // A sign in or a shared address can see many sites or properties: an admin picks one.
      if ((c.method === "oauth_pkce" || c.method === "share_access") && !m.hooks.accounts && !m.produces.some((p) => p.shape === "files")) {
        ctx.addIssue({ code: "custom", message: `${c.method} needs hooks.accounts, the picker` });
      }
    }
    if (!m.shares.some((s) => s.direction === "never")) ctx.addIssue({ code: "custom", message: "shares needs a line saying what is never read or written" });
    // Connectors read: only a files connector writes, and only the new files a person asks it to save.
    if (m.shares.some((s) => s.direction === "write") && !m.produces.some((p) => p.shape === "files")) ctx.addIssue({ code: "custom", message: "only a files connector has a write line" });
    const files = m.produces.some((p) => p.shape === "files");
    if (files) {
      // A files connector (a person's own files, picked in the provider's picker) gives files only.
      if (!m.produces.every((p) => p.shape === "files")) ctx.addIssue({ code: "custom", message: "a connector gives files or numbers, not both" });
      if (m.connect.some((c) => c.method !== "oauth_pkce")) ctx.addIssue({ code: "custom", message: "a files connector signs in with Google (oauth_pkce) only" });
      for (const u of m.uses) if (!isFilesUse(u)) ctx.addIssue({ code: "custom", message: `a files connector has files uses only, not ${u}` });
      if (!m.uses.some(isFilesUse)) ctx.addIssue({ code: "custom", message: "a files connector names its files uses (files.pick, files.save)" });
      // Saving and its write line come together: a write line promises a save, and a save is listed.
      if (m.uses.includes("files.save") !== m.shares.some((s) => s.direction === "write")) {
        ctx.addIssue({ code: "custom", message: "files.save and a write line come together" });
      }
      // Its words while saving is on: the plain summary and asks line stay true while it is off.
      const saving = m.whileOn?.saving;
      if (m.uses.includes("files.save") !== !!saving) ctx.addIssue({ code: "custom", message: "files.save comes with its words for while saving is on (whileOn.saving)" });
      if (saving && !(saving.summary && saving.asks && saving.hosts && saving.timeoutMs)) ctx.addIssue({ code: "custom", message: "whileOn.saving names its summary, asks, hosts and timeoutMs" });
      if (m.hooks.live || m.hooks.collect) ctx.addIssue({ code: "custom", message: "a files connector has no live or collect hook" });
      if (m.hooks.accounts) ctx.addIssue({ code: "custom", message: "a files connector names its account from its verify request, not hooks.accounts" });
      if (m.api.limits.source) ctx.addIssue({ code: "custom", message: "a files connector is never shared (limits.source)" });
      if (m.category !== "files") ctx.addIssue({ code: "custom", message: "a files connector is in the files category" });
    } else if (firms) {
      // A connector that finds investors gives firms only: no numbers for Vizzy or planning to read, nothing collected.
      if (!m.produces.every((p) => p.shape === "firms") || m.produces.length > 1) ctx.addIssue({ code: "custom", message: "a connector that finds investors has one firms stream, and nothing else" });
      if (m.uses.length !== 1 || m.uses[0] !== FIRMS_USE) ctx.addIssue({ code: "custom", message: `a firms connector has the use ${FIRMS_USE}, and only that` });
      if (m.hooks.find !== MCP_HOOKS.find) ctx.addIssue({ code: "custom", message: `a firms connector is asked with ${MCP_HOOKS.find}` });
      if (m.hooks.live || m.hooks.collect || m.hooks.accounts) ctx.addIssue({ code: "custom", message: "a firms connector has no live, collect or accounts hook" });
      // Its search names no account, so one that picks an account would search the vendor's default one.
      if (mcp?.auth.kind === "oauth" && mcp.auth.accounts) ctx.addIssue({ code: "custom", message: "a firms connector can't pick one of several accounts" });
      // The kind of key is read again before each search, from the free tool that answers for both.
      const usage = m.produces.find((p) => p.find)?.find?.usage;
      if (mcp?.verify.keyKind && usage?.tool !== mcp.verify.tool) ctx.addIssue({ code: "custom", message: "a firms connector that refuses a kind of key reads it before each search: find.usage calls the verify tool" });
    } else {
      for (const u of m.uses) if (isFilesUse(u)) ctx.addIssue({ code: "custom", message: `${u} is for a files connector` });
      if (!m.hooks.live) ctx.addIssue({ code: "custom", message: "a numbers connector needs hooks.live" });
      if (m.category === "files") ctx.addIssue({ code: "custom", message: "only a files connector is in the files category" });
      // A numbers sign in asks to read only: the help page says so, in its own words.
      if (m.connect.some((c) => c.method === "oauth_pkce" && c.asks)) ctx.addIssue({ code: "custom", message: "only a files connector says what Google's screen asks (asks)" });
    }
    if (!firms && m.uses.includes(FIRMS_USE)) ctx.addIssue({ code: "custom", message: `${FIRMS_USE} is for a connector that lists firms` });
    if (!firms && m.hooks.find) ctx.addIssue({ code: "custom", message: "hooks.find is for a connector that lists firms" });
    // What each feature adds while it is on: a files connector's only, read lines on the scopes it
    // asks for, and never two features setting the same words, so every mix of switches reads right.
    if (m.whileOn) {
      if (!files) ctx.addIssue({ code: "custom", message: "only a files connector has whileOn" });
      const scopes = new Set(m.connect.flatMap((c) => (c.method === "oauth_pkce" || c.method === "share_access" ? c.scopes : [])));
      const setBy = new Map<string, string>();
      for (const f of OFFERED_FEATURES) {
        const w = m.whileOn[f];
        if (!w) continue;
        for (const s of w.shares ?? []) {
          if (s.direction !== "read") ctx.addIssue({ code: "custom", message: `whileOn.${f} adds read lines only` });
          for (const n of s.needs) if (!scopes.has(n)) ctx.addIssue({ code: "custom", message: `whileOn.${f}'s line needs ${n}, which the connector doesn't ask for` });
        }
        if (!!w.hosts !== !!w.timeoutMs) ctx.addIssue({ code: "custom", message: `whileOn.${f} names its hosts and their timeout together` });
        for (const words of ["summary", "asks", "disconnect"] as const) {
          if (!w[words]) continue;
          const other = setBy.get(words);
          if (other) ctx.addIssue({ code: "custom", message: `whileOn.${other} and whileOn.${f} both set the ${words}` });
          setBy.set(words, f);
        }
      }
    }
    const streams = m.produces.map((p) => p.stream);
    if (new Set(streams).size !== streams.length) ctx.addIssue({ code: "custom", message: "a stream is listed twice" });
    // A connection keeps one collect cursor, so at most one stream is collected, through hooks.collect.
    const collected = m.produces.filter((p) => p.collect);
    if (collected.length > 1) ctx.addIssue({ code: "custom", message: "at most one stream is collected" });
    if (collected.length && !m.hooks.collect) ctx.addIssue({ code: "custom", message: "a collected stream needs hooks.collect" });
    if (!collected.length && m.hooks.collect) ctx.addIssue({ code: "custom", message: "hooks.collect needs a stream with a collect block" });
    // Brands never share people (v5; ADR-0011's registry rule): a connector with a personal stream is never shared.
    if (m.api.limits.source && m.produces.some((p) => p.personal)) ctx.addIssue({ code: "custom", message: "a connector with a personal stream is never shared (limits.source)" });
    // What it reads about people is said in its own line, shown only while personal data is read.
    const personal = m.produces.some((p) => p.personal);
    if (personal !== m.shares.some((s) => s.personal)) ctx.addIssue({ code: "custom", message: "a personal stream and a personal shares line come together" });
    // The same for a stream with a switch of its own: what it reads is said in a line that comes and goes with it.
    const held = m.produces.filter((p) => p.switch).map((p) => p.stream);
    const said = new Set(m.shares.flatMap((s) => (s.stream ? [s.stream] : [])));
    if (held.length !== said.size || held.some((s) => !said.has(s))) ctx.addIssue({ code: "custom", message: "a stream with a switch and a shares line that names it come together" });
    // An MCP server's tools say so by code; a token connector's own hooks tell a plan's refusal apart.
    if (m.planNeeded && !mcp?.toolErrors?.plan?.length && !m.connect.some((c) => c.method === "token_fields")) ctx.addIssue({ code: "custom", message: "planNeeded is for a connector whose tools refuse for the plan (toolErrors.plan), or one read with a pasted token" });
  });

export type ConnectorManifest = z.infer<typeof ConnectorManifestSchema>;
export type ConnectorManifestInput = z.input<typeof ConnectorManifestSchema>;
export type ConnectMethod = z.infer<typeof ConnectMethodSchema>;
export type TokenFieldsMethod = Extract<ConnectMethod, { method: "token_fields" }>;
export type OAuthMethod = Extract<ConnectMethod, { method: "oauth_pkce" }>;
export type ShareAccessMethod = Extract<ConnectMethod, { method: "share_access" }>;
export type McpMethod = Extract<ConnectMethod, { method: "mcp" }>;
export type TokenField = z.infer<typeof TokenFieldSchema>;
export type ProducedStream = z.infer<typeof ProduceSchema>;

/** The first problem zod found, by path and rule. */
export function manifestIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.map(String).join(".") || "manifest"}: ${issue.message}` : "invalid";
}

/** Parse a manifest, or throw naming the connector and the first problem. */
export function parseManifest(input: unknown): ConnectorManifest {
  const parsed = ConnectorManifestSchema.safeParse(input);
  if (!parsed.success) {
    const id = input && typeof input === "object" && "id" in input ? String((input as { id: unknown }).id) : "unknown";
    throw new Error(`bad_connector_manifest:${id}:${manifestIssue(parsed.error)}`);
  }
  return parsed.data;
}

/** The oauth_pkce method of a manifest, when it has one. */
export function oauthMethod(m: ConnectorManifest): OAuthMethod | null {
  return (m.connect.find((c) => c.method === "oauth_pkce") as OAuthMethod | undefined) ?? null;
}

/** The share_access method of a manifest, when it has one. */
export function shareMethod(m: ConnectorManifest): ShareAccessMethod | null {
  return (m.connect.find((c) => c.method === "share_access") as ShareAccessMethod | undefined) ?? null;
}

/** The token_fields method of a manifest, when it has one. */
export function tokenMethod(m: ConnectorManifest): TokenFieldsMethod | null {
  return (m.connect.find((c) => c.method === "token_fields") as TokenFieldsMethod | undefined) ?? null;
}

/** The mcp method of a manifest, when it has one (ADR-0019). */
export function mcpMethod(m: Pick<ConnectorManifest, "connect">): McpMethod | null {
  return (m.connect.find((c) => c.method === "mcp") as McpMethod | undefined) ?? null;
}

/** The mcp method of a manifest when it signs in with OAuth (ADR-0046), with that sign in; else null. */
export function mcpOAuthOf(m: Pick<ConnectorManifest, "connect">): (McpMethod & { auth: McpOAuth }) | null {
  const mcp = mcpMethod(m);
  return mcp && mcp.auth.kind === "oauth" ? (mcp as McpMethod & { auth: McpOAuth }) : null;
}

/**
 * What one account a sign in to an MCP server picks is called (ADR-0046): the manifest's noun, else
 * "account". Null for a connector whose sign in picks none, and for every other connector.
 */
export function mcpAccountNoun(m: Pick<ConnectorManifest, "connect">): string | null {
  const accounts = mcpOAuthOf(m)?.auth.accounts;
  return accounts ? (accounts.noun ?? "account") : null;
}

/** The mcp method of a manifest when it connects with a pasted key; else null. */
export function mcpKeyOf(m: Pick<ConnectorManifest, "connect">): (McpMethod & { auth: z.infer<typeof McpKeyAuthSchema> }) | null {
  const mcp = mcpMethod(m);
  return mcp && mcp.auth.kind === "bearer" ? (mcp as McpMethod & { auth: z.infer<typeof McpKeyAuthSchema> }) : null;
}

/**
 * The fields a person pastes to connect, for a connector that connects with them: an API token's
 * (token_fields), or an MCP server's key (mcp), with the secret that goes out with each call and
 * the field that names the account, when one is typed. An MCP key's account comes from its verify
 * tool instead, and a token's from its verify hook where the manifest names no account field, so
 * those have none. An MCP server signed in to with OAuth has nothing to paste.
 */
export function pastedFieldsOf(m: Pick<ConnectorManifest, "connect">): { fields: TokenField[]; bearer: string; account: string | null } | null {
  const token = m.connect.find((c) => c.method === "token_fields") as TokenFieldsMethod | undefined;
  if (token) return { fields: token.fields, bearer: token.auth.field, account: token.account ?? null };
  const mcp = mcpKeyOf(m);
  return mcp ? { fields: [mcp.auth.field], bearer: mcp.auth.field.key, account: null } : null;
}

/** True for a files connector: a person's own files, picked in the provider's picker, and no numbers. */
export function givesFiles(m: Pick<ConnectorManifest, "produces">): boolean {
  return m.produces.length > 0 && m.produces.every((p) => p.shape === "files");
}

/** True for a connector that finds investors: firms by the filters a person picks, and no numbers. */
export function givesFirms(m: Pick<ConnectorManifest, "produces">): boolean {
  return m.produces.length > 0 && m.produces.every((p) => p.shape === "firms");
}

/** The firms stream of a connector that finds investors, with its find block, or null. */
export function firmsStreamOf(m: Pick<ConnectorManifest, "produces">): (ProducedStream & { find: McpFind }) | null {
  return (m.produces.find((p) => p.shape === "firms" && p.find) as (ProducedStream & { find: McpFind }) | undefined) ?? null;
}

/** A stream of a manifest by name. */
export function streamOf(m: ConnectorManifest, stream: string): ProducedStream | null {
  return m.produces.find((p) => p.stream === stream) ?? null;
}

/** The stream a manifest collects each day, with its collect block, or null when it collects none. */
export function collectedStream(m: Pick<ConnectorManifest, "produces">): (ProducedStream & { collect: StreamCollect }) | null {
  return (m.produces.find((p) => p.collect) as (ProducedStream & { collect: StreamCollect }) | undefined) ?? null;
}

/** The rows a grouping keeps, in words. */
const ROW_NOUNS: Readonly<Record<string, string>> = { page: "pages", topic: "searches", landing: "landing pages" };

/** What each kept day holds, from a stream's collect block, as the Connected view and help say it. */
export function keepsWords(collect: StreamCollect): string {
  if (collect.keeps) return collect.keeps;
  const parts = collect.by.filter((b) => ROW_NOUNS[b]).map((b) => `the top ${collect.rowsPerDay} ${ROW_NOUNS[b]}`);
  return parts.length ? `Each day keeps ${parts.join(" and ")}.` : "Each day keeps its totals.";
}

/** One feature's block applied: its words in place, its read lines after the others, its hosts added. */
function applyWhileOn(m: ConnectorManifest, w: WhileOn): ConnectorManifest {
  const at = m.shares.findIndex((s) => s.direction !== "read");
  const i = at < 0 ? m.shares.length : at;
  return {
    ...m,
    ...(w.summary ? { summary: w.summary } : {}),
    ...(w.disconnect ? { disconnect: w.disconnect } : {}),
    connect: w.asks ? m.connect.map((c) => (c.method === "oauth_pkce" ? { ...c, asks: w.asks } : c)) : m.connect,
    shares: w.shares ? [...m.shares.slice(0, i), ...w.shares, ...m.shares.slice(i)] : m.shares,
    api: w.hosts ? { ...m.api, hosts: [...m.api.hosts, ...w.hosts.filter((h) => !m.api.hosts.includes(h))] } : m.api,
  };
}

/**
 * A connector as offered with each feature that uses it on or off (`on`). Off, saving takes its
 * files.save and write line away, and the words that name only the files a person picks stand.
 * Each feature that is on applies its whileOn block, in OFFERED_FEATURES order: no two set the same
 * words (the parser checks), so the order never changes what they say. The blocks of the features on
 * stay on the result (savingCalls reads saving's timeout); with none on there is no whileOn. A
 * manifest with no save and no whileOn comes back as it is. Pure, so the help page can call it with
 * the switches it was given.
 */
export function offeredAs(m: ConnectorManifest, on: Offered): ConnectorManifest {
  const saves = m.uses.includes("files.save");
  if (!m.whileOn && !saves) return m;
  const { whileOn: blocks, ...base } = m;
  let out: ConnectorManifest = saves && !on.saving ? { ...base, uses: base.uses.filter((u) => u !== "files.save"), shares: base.shares.filter((s) => s.direction !== "write") } : base;
  const kept: Partial<Record<OfferedFeature, WhileOn>> = {};
  for (const f of OFFERED_FEATURES) {
    const w = blocks?.[f];
    if (!w || !on[f]) continue;
    kept[f] = w;
    out = applyWhileOn(out, w);
  }
  return Object.keys(kept).length ? { ...out, whileOn: kept } : out;
}

/** The manifest a save's calls go through: its saving timeout, where it has one. Every other call keeps api.timeoutMs. */
export function savingCalls(m: ConnectorManifest): ConnectorManifest {
  const ms = m.whileOn?.saving?.timeoutMs;
  return ms ? { ...m, api: { ...m.api, timeoutMs: ms } } : m;
}
