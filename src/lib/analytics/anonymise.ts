import type { Region } from "@/lib/types/tenant";
import { mirrorTable, mirrorTarget, runMirrorScript, type MirrorScriptResult, type MirrorTarget } from "./bigquery";
import { isBqAnonymiseDeletedEnabled } from "./flags";

/**
 * Anything deleted from YouGrow is anonymised in the BigQuery mirror (ADR-0036,
 * BQ_ANONYMISE_DELETED_ENABLED).
 *
 * The firestore-bigquery-export extension keeps every version of a `signups` and `email_events`
 * document in `<collection>_raw_changelog`: `data` holds the document after each change and
 * `old_data` the one before, so a DELETE row still holds the whole record. This sweep covers every
 * way a record leaves Firestore (a person's or a product user's erase, a launch's deletion; email
 * events have no time to live) and people erased before it existed, with no ids kept anywhere.
 *
 * The rewrite happens entirely in BigQuery. Each try is one multi-statement query per table, built
 * from constants only, with no query parameters, so no id, token or value ever appears in a job's
 * text, its parameters or a result the app reads (BigQuery keeps job history for about 180 days):
 * 1. a temp table of the documents to anonymise: each document (by its Firestore id) with a DELETE
 *    older than SWEEP.WAIT_MINUTES, its cut (the latest such DELETE), the collection path of that
 *    DELETE's name, and a token from GENERATE_UUID(), at most SWEEP.MAX_DOCS documents;
 * 2. one UPDATE that rewrites every row of those documents at or before the cut that isn't marked
 *    yet: `data` and `old_data` rebuilt from the keep-lists below plus `"_anon":true`,
 *    `document_id` and `document_name` built from the token, an event's `signupId` and `personId`
 *    set to it, `event_id` cleared. One statement, so a document is never half done;
 * 3. the counts into variables, the temp table dropped (also when a statement fails), then a
 *    SELECT of three counts, the job's only result.
 * Rows after the cut (a person who joined again with the same address) stay as they are. The dry
 * run (the operator script) builds the same temp table and counts what would change.
 *
 * It runs on the lifecycle tick in two windows a day, 03:00 to 05:00 and 15:00 to 17:00 UTC, every
 * region and table on every tick until each has nothing left, then once more on the window's last
 * tick to confirm. The wait (25 hours) outlasts the export's late deliveries: its trigger's events
 * are kept 24 hours, and its retry queue tries 5 times from 60 seconds. Logs carry counts and
 * stable codes only.
 */

export const SWEEP = {
  TICK_MS: 120_000,
  /** The sweep's windows each day, in UTC hours: [start, end). */
  WINDOWS_UTC: [
    [3, 5],
    [15, 17],
  ] as ReadonlyArray<readonly [number, number]>,
  /** A DELETE younger than this waits, so the export's late deliveries have all landed (ADR-0036). */
  WAIT_MINUTES: 25 * 60,
  /** Documents rewritten in one table a try, at most. */
  MAX_DOCS: 5_000,
  /** No job is submitted with less time left than this. */
  MIN_SUBMIT_MS: 3_000,
  /** A table whose job outlived its wait isn't tried again on this instance for this many ticks (10 minutes). */
  PENDING_HOLD_TICKS: 5,
} as const;

/** The collections the export extensions mirror. */
export const MIRRORED = ["signups", "email_events"] as const;
export type MirroredCollection = (typeof MIRRORED)[number];
export const REGIONS: readonly Region[] = ["us", "eu", "asia"];

/** The mark an anonymised row carries in `data` (and in `old_data` when it has one). */
export const ANON_MARK = "_anon";
/** What `referredBySignupToken` becomes, so the typed view's `referred_by_token IS NOT NULL` holds. */
export const REFERRED_MARK = "referred";
/** The UTM tags kept, each cut to UTM_MAX characters; content and term are dropped. */
export const UTM_KEEP = ["source", "medium", "campaign"] as const;
export const UTM_MAX = 100;
/** The label on the sweep's BigQuery jobs. */
export const JOB_LABEL = "bq_anonymise";

// --- The keep-lists, as SQL: allowlists, so a new field is dropped by default ------------------

/** A kept field's SQL: `col` is the JSON STRING column, `key` the field, `token` the document's token. */
type Rule = (col: string, key: string, token: string) => string;

const scalar: Rule = (c, k) => `JSON_VALUE(${c}, '$.${k}')`;
/** Times are ISO strings in YouGrow; anything else (an object) is dropped. */
const time: Rule = scalar;
const count: Rule = (c, k) => `SAFE_CAST(JSON_VALUE(${c}, '$.${k}') AS INT64)`;
const utm: Rule = (c, k) => `STRUCT(${UTM_KEEP.map((t) => `LEFT(JSON_VALUE(${c}, '$.${k}.${t}'), ${UTM_MAX}) AS ${t}`).join(", ")})`;
/** The referrer's registered domain only: no host, path, query or user, and no IP address. */
const regDomain: Rule = (c, k) => `NET.REG_DOMAIN(JSON_VALUE(${c}, '$.${k}'))`;
const referred: Rule = (c, k) => `IF(IFNULL(JSON_VALUE(${c}, '$.${k}'), '') = '', NULL, '${REFERRED_MARK}')`;
const token: Rule = (c, k, t) => `IF(JSON_VALUE(${c}, '$.${k}') IS NULL, NULL, ${t})`;

const SIGNUP_RULES: Readonly<Record<string, Rule>> = {
  tenantId: scalar,
  campaignId: scalar,
  status: scalar,
  createdAt: time,
  updatedAt: time,
  verifiedAt: time,
  amountReferred: count,
  utm,
  referrerUrl: regDomain,
  referredBySignupToken: referred,
};

const EMAIL_EVENT_RULES: Readonly<Record<string, Rule>> = {
  tenantId: scalar,
  campaignId: scalar,
  journeyId: scalar,
  nodeId: scalar,
  variantId: scalar,
  type: scalar,
  ts: time,
  signupId: token,
  personId: token,
};

const RULES: Readonly<Record<MirroredCollection, Readonly<Record<string, Rule>>>> = { signups: SIGNUP_RULES, email_events: EMAIL_EVENT_RULES };

/** What an anonymised version of a document keeps, besides the mark. */
export function keptFields(collection: MirroredCollection): string[] {
  return Object.keys(RULES[collection]);
}

const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/** One version (`data` or `old_data` of row alias `T`) rebuilt from the keep-list, as a JSON STRING. */
export function versionSql(collection: MirroredCollection, col: string, tokenCol: string): string {
  const fields = Object.entries(RULES[collection]).map(([key, rule]) => {
    if (!FIELD_NAME.test(key)) throw new Error("invalid_field_name");
    return `${rule(col, key, tokenCol)} AS ${key}`;
  });
  return `TO_JSON_STRING(STRUCT(${[...fields, `TRUE AS ${ANON_MARK}`].join(", ")}))`;
}

/** A row's document: its Firestore id, from `document_id` (when set) or the last part of `document_name`. */
const docKey = (p: string) => `COALESCE(NULLIF(${p}document_id, ''), REGEXP_EXTRACT(${p}document_name, r'[^/]+$'))`;
/** A row already anonymised: the mark is the source of truth for which rows change. */
const marked = (p: string) => `IFNULL(JSON_VALUE(${p}data, '$.${ANON_MARK}') = 'true', FALSE)`;

function checkedInt(n: number, min: number, max: number, what: string): number {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`invalid_${what}`);
  return n;
}

/**
 * One try at a table, as a multi-statement query of constants only. `apply` rewrites; without it
 * (the operator's dry run) it counts what would change. Its result is one row of three counts:
 * `docs` (documents done, or due), `rows_changed` (rows rewritten, or due) and `docs_left` (due
 * documents past the cap).
 *
 * The due list reads only DELETE rows' id, name, operation and time, never `data`: a document is
 * due when it has a DELETE old enough whose document id isn't a token yet. That is exact for
 * YouGrow's ids (`sig_...`, `evt:...`), because the one UPDATE that writes a token also writes the
 * mark, and a document whose own Firestore id began with `anon_` would never be swept. Only a try
 * with documents due reads `data` and `old_data`, in the UPDATE, which still checks the mark.
 *
 * The temp table is made before the BEGIN block, so a missing table or dataset fails the script
 * with BigQuery's own error (reason notFound) and there is nothing to drop. Inside the block, any
 * error drops the temp table and RAISE passes the original error on unchanged.
 */
export function sweepScript(
  table: string,
  collection: MirroredCollection,
  opts: { apply: boolean; maxDocs?: number; waitMinutes?: number },
): string {
  const maxDocs = checkedInt(opts.maxDocs ?? SWEEP.MAX_DOCS, 1, 100_000, "max_docs");
  const wait = checkedInt(opts.waitMinutes ?? SWEEP.WAIT_MINUTES, 1, 7 * 24 * 60, "wait");
  if (!/^`[A-Za-z0-9:_.-]+`$/.test(table)) throw new Error("invalid_table_name");
  const due = `${docKey("T.")} = C.doc_key AND T.timestamp <= C.cut_ts AND NOT ${marked("T.")}`;
  const change = opts.apply
    ? `
    UPDATE ${table} T
    SET document_name = CONCAT(C.name_prefix, C.token),
      document_id = C.token,
      event_id = '',
      data = IF(T.data IS NULL, TO_JSON_STRING(STRUCT(TRUE AS ${ANON_MARK})), ${versionSql(collection, "T.data", "C.token")}),
      old_data = IF(T.old_data IS NULL, NULL, ${versionSql(collection, "T.old_data", "C.token")})
    FROM anon_docs C
    WHERE ${due};
    SET rows_changed = @@row_count;`
    : `
    SET rows_changed = (SELECT COUNT(*) FROM ${table} T JOIN anon_docs C ON ${due});`;
  return `DECLARE docs_done INT64 DEFAULT 0;
DECLARE docs_left INT64 DEFAULT 0;
DECLARE rows_changed INT64 DEFAULT 0;
CREATE TEMP TABLE anon_docs AS
WITH cut AS (
  SELECT ${docKey("")} AS doc_key, MAX(timestamp) AS cut_ts,
    ARRAY_AGG(document_name ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS anchor_name
  FROM ${table}
  WHERE operation = 'DELETE'
    AND timestamp <= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${wait} MINUTE)
    AND NOT STARTS_WITH(${docKey("")}, 'anon_')
  GROUP BY doc_key
)
SELECT doc_key, cut_ts,
  REGEXP_REPLACE(anchor_name, r'[^/]*$', '') AS name_prefix,
  CONCAT('anon_', REPLACE(GENERATE_UUID(), '-', '')) AS token,
  COUNT(*) OVER () AS pending_docs
FROM cut
ORDER BY cut_ts, doc_key
LIMIT ${maxDocs};
BEGIN
  SET (docs_done, docs_left) = (SELECT AS STRUCT COUNT(*), IFNULL(MAX(pending_docs), 0) - COUNT(*) FROM anon_docs);
  IF docs_done > 0 THEN${change}
  END IF;
  DROP TABLE anon_docs;
EXCEPTION WHEN ERROR THEN
  DROP TABLE anon_docs;
  RAISE;
END;
SELECT docs_done AS docs, rows_changed AS rows_changed, docs_left AS docs_left;
`;
}

// --- Errors ----------------------------------------------------------------------------------

/**
 * A clash with the streaming buffer, another job on the table, no permission, no changelog table
 * (nothing was ever mirrored there), no dataset, or anything else.
 */
export type ErrorKind = "deferred" | "busy" | "denied" | "no_table" | "missing" | "failed";

interface BqErrorLike {
  code?: unknown;
  message?: unknown;
  errors?: Array<{ reason?: unknown; message?: unknown }>;
}

export function errorKind(err: unknown): ErrorKind {
  const e = (err ?? {}) as BqErrorLike;
  const details = Array.isArray(e.errors) ? e.errors : [];
  const text = [e.message, ...details.map((d) => d?.message)].filter((m): m is string => typeof m === "string").join(" ");
  const reasons = details.map((d) => d?.reason);
  if (/streaming buffer/i.test(text)) return "deferred";
  if (/concurrent update|could not serialize access/i.test(text)) return "busy";
  if (e.code === 403 || reasons.includes("accessDenied") || /\bAccess Denied\b|\bPermission [a-z.]+ denied\b/i.test(text)) return "denied";
  // BigQuery's reason is notFound for a table and a dataset alike; only its message tells them
  // apart. Anything not found that doesn't say Table counts as a missing dataset, which warns.
  if (e.code === 404 || reasons.includes("notFound") || /\bNot found:/i.test(text)) {
    return /\bNot found: Table\b/i.test(text) ? "no_table" : "missing";
  }
  return "failed";
}

/** A short code for the log: BigQuery's reason or the HTTP status, never the message. */
export function errorCode(err: unknown): string {
  const e = (err ?? {}) as BqErrorLike;
  const reason = Array.isArray(e.errors) ? e.errors[0]?.reason : undefined;
  if (typeof reason === "string" && /^[A-Za-z0-9_]{1,40}$/.test(reason)) return reason;
  if (typeof e.code === "number" && Number.isInteger(e.code)) return String(e.code);
  return "error";
}

// --- One table ----------------------------------------------------------------------------------

/**
 * done: nothing left; capped: the cap stopped it; pending: the job outlived the wait (it finishes in
 * BigQuery); held: not tried, because this instance's last job on it may still be running; unconfigured: no project or dataset set for the region; no_table: the dataset has no
 * changelog table (the export never wrote there, so nothing to anonymise); missing: the configured
 * dataset isn't there; denied: no permission; deferred: a streaming buffer clash; busy: another job
 * was changing the table; failed: anything else.
 */
export type TableState = "done" | "capped" | "pending" | "held" | "unconfigured" | "no_table" | "missing" | "denied" | "deferred" | "busy" | "failed";

/** What a table's try did: counts only. */
export interface TableResult {
  region: Region;
  collection: MirroredCollection;
  state: TableState;
  /** Documents anonymised (or, in a dry run, due within the cap). */
  docs: number;
  /** Changelog rows rewritten (or, in a dry run, due). */
  rows: number;
  /** Documents due past the cap. */
  left: number;
  /** BigQuery's reason when it failed, never its message. */
  error?: string;
}

export type ScriptRunner = (target: MirrorTarget, script: string, opts: { waitUntilMs: number; label: string }) => Promise<MirrorScriptResult>;

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** One try at one table: submit the script, wait until `waitUntilMs`, read the three counts. */
export async function sweepTable(
  target: MirrorTarget,
  collection: MirroredCollection,
  opts: { apply: boolean; waitUntilMs: number; maxDocs?: number },
  run: ScriptRunner = runMirrorScript,
): Promise<TableResult> {
  const result: TableResult = { region: target.region, collection, state: "done", docs: 0, rows: 0, left: 0 };
  const script = sweepScript(mirrorTable(target, `${collection}_raw_changelog`), collection, { apply: opts.apply, maxDocs: opts.maxDocs });
  let out: MirrorScriptResult;
  try {
    out = await run(target, script, { waitUntilMs: opts.waitUntilMs, label: JOB_LABEL });
  } catch (err) {
    const kind = errorKind(err);
    result.state = kind;
    if (kind === "failed" || kind === "denied") result.error = errorCode(err);
    return result;
  }
  if (!out.finished) {
    result.state = "pending";
    return result;
  }
  const row = out.rows[0] ?? {};
  result.docs = num(row.docs);
  result.rows = num(row.rows_changed);
  result.left = num(row.docs_left);
  result.state = result.left > 0 ? "capped" : "done";
  return result;
}

// --- The windows and the lane ------------------------------------------------------------------

export interface SweepWindow {
  /** The window's own id, such as 2026-12-01T03. */
  id: string;
  /** The window's last tick: every table is tried once more, to confirm the window cleared. */
  closing: boolean;
}

/** The window `startedMs` (the tick's start) falls in, or null. */
export function windowAt(startedMs: number): SweepWindow | null {
  const d = new Date(startedMs);
  const hour = d.getUTCHours();
  for (const [start, end] of SWEEP.WINDOWS_UTC) {
    if (hour < start || hour >= end) continue;
    const endMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), end);
    return { id: `${d.toISOString().slice(0, 10)}T${String(start).padStart(2, "0")}`, closing: startedMs >= endMs - SWEEP.TICK_MS };
  }
  return null;
}

/**
 * What this instance knows in the current window, per table (`<region>:<collection>`). Best effort:
 * another instance tries again and finds nothing, which is cheap and safe.
 * - settled: finished with nothing left, or with nothing it can do (no dataset, no table, no
 *   permission), so it isn't tried again until the window's last tick;
 * - pendingAt: the tick start of a try whose job outlived its wait. The table is held for
 *   SWEEP.PENDING_HOLD_TICKS ticks, so a slow job isn't joined by a queue of copies (BigQuery
 *   queues about 20 mutating statements a table, and bills each one's reads).
 */
interface WindowState {
  id: string;
  settled: Set<string>;
  pendingAt: Map<string, number>;
}

let state: WindowState | null = null;

function stateFor(windowId: string): WindowState {
  if (state?.id !== windowId) state = { id: windowId, settled: new Set(), pendingAt: new Map() };
  return state;
}

/** For tests: forget what this instance knows. */
export function __resetSweepState(): void {
  state = null;
}

const SETTLED_STATES: ReadonlySet<TableState> = new Set(["done", "unconfigured", "no_table", "missing", "denied"]);

/** Stable codes for alerts (log-based metrics on jsonPayload.code). */
export const ALERT = {
  /** A configured dataset (BQ_DATASET_*) isn't there, so the sweep can't run on it. */
  MISSING: "BQ_ANONYMISE_MISSING",
  /** The runtime account may not rewrite the table (setup.sh iam). */
  DENIED: "BQ_ANONYMISE_DENIED",
  /** The window's last try finished with documents still due. */
  WINDOW_LEFT: "BQ_ANONYMISE_WINDOW_LEFT",
  /** The window's last try didn't finish (failed, clashed or outlived its wait), so the window isn't confirmed. */
  WINDOW_FAILED: "BQ_ANONYMISE_WINDOW_FAILED",
} as const;

export type SweepLogEntry = Record<string, unknown> & { severity: "INFO" | "WARNING"; message: string; event: string; code?: string };

/** The event names on the lane's log lines. */
export const SWEEP_EVENT = "bq_anonymise_sweep";
export const ALERT_EVENT = "bq_anonymise_alert";

export interface LaneDeps {
  target?: (region: Region) => MirrorTarget | null;
  run?: ScriptRunner;
  log?: (entry: SweepLogEntry) => void;
  now?: () => number;
}

export interface LaneResult {
  window: string;
  closing: boolean;
  tables: TableResult[];
  docs: number;
  rows: number;
  left: number;
}

/** Structured log line: Cloud Logging reads a JSON line as jsonPayload, with its severity. */
function writeLog(entry: SweepLogEntry): void {
  const line = JSON.stringify(entry);
  if (entry.severity === "WARNING") console.warn(line);
  else console.info(line);
}

/**
 * The alerts one table's try raises, if any. On the window's last tick, a table held for this
 * instance's slow job, or a concurrent update while this instance has a job pending on it, is that
 * job still working, not a failure.
 */
function alertsFor(t: TableResult, closing: boolean, hadPending: boolean): string[] {
  const out: string[] = [];
  if (t.state === "missing") out.push(ALERT.MISSING);
  if (t.state === "denied") out.push(ALERT.DENIED);
  if (closing && t.state === "capped") out.push(ALERT.WINDOW_LEFT);
  const fine = ["done", "capped", "held", "unconfigured", "no_table"].includes(t.state) || (t.state === "busy" && hadPending);
  if (closing && !fine) out.push(ALERT.WINDOW_FAILED);
  return out;
}

/**
 * The tick's entry. While BQ_ANONYMISE_DELETED_ENABLED is on and the tick started inside a window,
 * it tries every region and table this instance hasn't settled in the window (all of them on the
 * window's last tick), side by side, and waits for their jobs until `deadlineMs`. A table whose
 * job outlived its wait is held for SWEEP.PENDING_HOLD_TICKS ticks, the last tick included. Null
 * when the switch is off, the tick is outside the windows, or nothing is left to try.
 */
export async function runBqAnonymiseLane(opts: { startedMs: number; deadlineMs: number }, deps: LaneDeps = {}): Promise<LaneResult | null> {
  if (!isBqAnonymiseDeletedEnabled()) return null;
  const win = windowAt(opts.startedMs);
  if (!win) return null;
  const now = deps.now ?? Date.now;
  const known = stateFor(win.id);
  const key = (t: { region: Region; collection: MirroredCollection }) => `${t.region}:${t.collection}`;
  const holdMs = SWEEP.PENDING_HOLD_TICKS * SWEEP.TICK_MS;
  const isHeld = (k: string) => {
    const at = known.pendingAt.get(k);
    return at !== undefined && opts.startedMs < at + holdMs;
  };
  const all = REGIONS.flatMap((region) => MIRRORED.map((collection) => ({ region, collection })));
  const held = all.filter((t) => isHeld(key(t)));
  const todo = all.filter((t) => !isHeld(key(t)) && (win.closing || !known.settled.has(key(t))));
  if (todo.length === 0) return null;
  if (opts.deadlineMs - now() < SWEEP.MIN_SUBMIT_MS) return null;
  const started = now();
  const resolve = deps.target ?? mirrorTarget;
  const tables = await Promise.all(
    todo.map(async ({ region, collection }): Promise<TableResult> => {
      const target = resolve(region);
      if (!target) return { region, collection, state: "unconfigured", docs: 0, rows: 0, left: 0 };
      try {
        return await sweepTable(target, collection, { apply: true, waitUntilMs: opts.deadlineMs }, deps.run);
      } catch (err) {
        return { region, collection, state: "failed", docs: 0, rows: 0, left: 0, error: errorCode(err) };
      }
    }),
  );
  const hadPending = new Set(tables.filter((t) => known.pendingAt.has(key(t))).map(key));
  for (const t of tables) {
    if (SETTLED_STATES.has(t.state)) known.settled.add(key(t));
    if (t.state === "pending") known.pendingAt.set(key(t), opts.startedMs);
    else if (t.state !== "busy") known.pendingAt.delete(key(t));
  }
  if (win.closing) for (const t of held) tables.push({ ...t, state: "held", docs: 0, rows: 0, left: 0 });
  const result: LaneResult = {
    window: win.id,
    closing: win.closing,
    tables,
    docs: tables.reduce((n, t) => n + t.docs, 0),
    rows: tables.reduce((n, t) => n + t.rows, 0),
    left: tables.reduce((n, t) => n + t.left, 0),
  };
  const log = deps.log ?? writeLog;
  const alerts = tables.flatMap((t) => alertsFor(t, win.closing, hadPending.has(key(t))).map((code) => ({ code, t })));
  log({
    severity: alerts.length > 0 || tables.some((t) => t.state === "failed") ? "WARNING" : "INFO",
    message: `[bq-anonymise] window ${win.id}${win.closing ? " (last try)" : ""}: ${result.docs} documents (${result.rows} rows) anonymised, ${result.left} still due; ${tables.map((t) => `${t.region} ${t.collection} ${t.state}`).join(", ")}`,
    event: SWEEP_EVENT,
    window: win.id,
    closing: win.closing,
    docs: result.docs,
    rows: result.rows,
    left: result.left,
    tables,
    ms: now() - started,
  });
  for (const { code, t } of alerts) {
    log({
      severity: "WARNING",
      message: `[bq-anonymise] ${code}: ${t.region} ${t.collection} ${t.state}, ${t.left} documents still due`,
      event: ALERT_EVENT,
      code,
      window: win.id,
      region: t.region,
      collection: t.collection,
      state: t.state,
      left: t.left,
      ...(t.error ? { error: t.error } : {}),
    });
  }
  return result;
}
