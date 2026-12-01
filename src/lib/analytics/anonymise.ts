import { randomBytes } from "node:crypto";
import type { Region } from "@/lib/types/tenant";
import { mirrorTable, mirrorTarget, queryMirror, type MirrorTarget } from "./bigquery";
import { isBqAnonymiseDeletedEnabled } from "./flags";

/**
 * Anything deleted from YouGrow is anonymised in the BigQuery mirror (ADR-0036,
 * BQ_ANONYMISE_DELETED_ENABLED).
 *
 * The firestore-bigquery-export extension keeps every version of a `signups` and `email_events`
 * document in `<collection>_raw_changelog`: `data` holds the document after each change and
 * `old_data` the one before, so a DELETE row still holds the whole record. This daily sweep covers
 * every way a record leaves Firestore (a person's erase, a launch or brand deletion, an email
 * event's time to live), and people erased before it existed, with no ids kept anywhere.
 *
 * For each region's dataset and each changelog table, once a day in the table's own 2 minute slot:
 * 1. find the documents with a DELETE row older than 3 hours (safely past the streaming buffer);
 * 2. read every row of each such document, with `data` and `old_data` cut down in SQL to the fields
 *    the keep-lists below read, so a voice chat transcript never reaches the app;
 * 3. rewrite each row at or before the document's latest such DELETE that isn't anonymised yet:
 *    `data` and `old_data` become the keep-list's fields plus `"_anon":true`, and `document_id`,
 *    `document_name` (and an event's `signupId` and `personId`) one random token per document;
 * 4. write them back with one MERGE per batch of whole documents, keyed on the row's document
 *    name, event id, operation and time (imported rows share an empty event id).
 * Rows after that DELETE (a person who joined again with the same address) stay as they are.
 *
 * A document is identified by its Firestore id, not its full name, because the backfill script
 * names every imported row in the `(default)` database. All of a document's rewritten rows take one
 * name, built from its DELETE row's, so the extension's latest view sees one deleted document.
 *
 * Bounded per run: at most SWEEP.MAX_DOCS documents a table, and no MERGE starts with less than
 * SWEEP.MIN_LEFT_MS left; the rest waits for the next day, and the count left is logged. A missing
 * dataset or table (a copy without the BigQuery add-on or a region) is nothing to do; a streaming
 * buffer clash waits for the next day. Logs carry counts only, never a value or an id. The mirror
 * is shared by every brand and holds no tenant context, so this runs per region, not per brand, and
 * touches no Firestore.
 */

export const SWEEP = {
  TICK_MS: 120_000,
  /** 2 minute slots in a day. */
  SLOTS: 720,
  /** Each region's first slot (UTC): 03:00, 03:10 and 03:20. Its tables follow, one slot each. */
  REGION_SLOT: { us: 90, eu: 95, asia: 100 } as Readonly<Record<Region, number>>,
  /** A DELETE younger than this waits: BigQuery's streaming buffer holds rows for up to 90 minutes. */
  BUFFER_MS: 3 * 60 * 60 * 1000,
  /** Documents rewritten in one table a run, at most. */
  MAX_DOCS: 5_000,
  /** Rows in one MERGE, about 1 MB of parameters; a bigger document goes in a MERGE of its own. */
  BATCH_ROWS: 1_000,
  /** No MERGE starts with less time left than this. */
  MIN_LEFT_MS: 15_000,
} as const;

/** The collections the export extensions mirror, in the order a region's slots take them. */
export const MIRRORED = ["signups", "email_events"] as const;
export type MirroredCollection = (typeof MIRRORED)[number];

/** The mark an anonymised row carries in `data` (and in `old_data` when it has one). */
export const ANON_MARK = "_anon";
/** What `referredBySignupToken` becomes, so the typed view's `referred_by_token IS NOT NULL` holds. */
export const REFERRED_MARK = "referred";

// --- The keep-lists: pure, and allowlists, so a new field is dropped by default ---------------

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Rule = (value: unknown) => Json | undefined;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const text: Rule = (v) => (typeof v === "string" ? v : undefined);
const count: Rule = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** A time as the mirror holds it: an ISO string, a number, or a serialised Firestore timestamp. */
const time: Rule = (v) => {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (isPlainObject(v)) {
    const keys = Object.keys(v);
    if (keys.length > 0 && keys.every((k) => /^_?(seconds|nanoseconds)$/.test(k) && typeof v[k] === "number")) {
      return Object.fromEntries(keys.map((k) => [k, v[k] as number]));
    }
  }
  return undefined;
};

/** The five UTM tags, as strings only. */
export const UTM_KEEP = ["source", "medium", "campaign", "content", "term"] as const;
const utm: Rule = (v) => {
  if (!isPlainObject(v)) return undefined;
  const out: Record<string, Json> = {};
  for (const k of UTM_KEEP) if (typeof v[k] === "string") out[k] = v[k] as string;
  return Object.keys(out).length > 0 ? out : undefined;
};

/**
 * The host of a referrer address, lower case, and nothing else: no path, query, fragment, port or
 * user. An http(s) address, or a bare host; anything else (a mailto: link, text) is dropped.
 */
export function referrerHost(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw || raw.length > 2048) return undefined;
  const hasScheme = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw);
  let url: URL;
  try {
    url = new URL(hasScheme ? raw : `https://${raw}`);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (!hasScheme && (url.username || url.password)) return undefined;
  const host = url.hostname.toLowerCase();
  return host || undefined;
}

const SIGNUP_RULES = {
  tenantId: text,
  campaignId: text,
  status: text,
  createdAt: time,
  updatedAt: time,
  verifiedAt: time,
  amountReferred: count,
  utm,
  referrerUrl: (v) => referrerHost(v),
  referredBySignupToken: (v) => (typeof v === "string" && v !== "" ? REFERRED_MARK : undefined),
} satisfies Record<string, Rule>;

const EMAIL_EVENT_RULES = {
  tenantId: text,
  campaignId: text,
  journeyId: text,
  nodeId: text,
  variantId: text,
  type: text,
  ts: time,
} satisfies Record<string, Rule>;

/** An email event's person fields: replaced with the document's random token when present. */
export const EMAIL_EVENT_TOKEN_FIELDS = ["signupId", "personId"] as const;

/** What an anonymised sign-up keeps. */
export const SIGNUP_KEEP = Object.keys(SIGNUP_RULES) as ReadonlyArray<keyof typeof SIGNUP_RULES>;
/** What an anonymised email event keeps, besides its token fields. */
export const EMAIL_EVENT_KEEP = Object.keys(EMAIL_EVENT_RULES) as ReadonlyArray<keyof typeof EMAIL_EVENT_RULES>;

function applyRules(doc: unknown, rules: Record<string, Rule>): Record<string, Json> {
  const out: Record<string, Json> = {};
  if (!isPlainObject(doc)) return out;
  for (const [key, rule] of Object.entries(rules)) {
    if (!Object.prototype.hasOwnProperty.call(doc, key)) continue;
    const kept = rule(doc[key]);
    if (kept !== undefined) out[key] = kept;
  }
  return out;
}

/** A sign-up cut down to its keep-list. Pure. */
export function keepSignupFields(doc: unknown): Record<string, Json> {
  return applyRules(doc, SIGNUP_RULES);
}

/** An email event cut down to its keep-list, its person fields replaced with `token`. Pure. */
export function keepEmailEventFields(doc: unknown, token: string): Record<string, Json> {
  const out = applyRules(doc, EMAIL_EVENT_RULES);
  if (isPlainObject(doc)) {
    for (const key of EMAIL_EVENT_TOKEN_FIELDS) if (doc[key] !== undefined && doc[key] !== null) out[key] = token;
  }
  return out;
}

/** A document version as it is written back: the keep-list's fields and the mark. Pure. */
export function anonymisedJson(collection: MirroredCollection, doc: unknown, token: string): string {
  const kept = collection === "signups" ? keepSignupFields(doc) : keepEmailEventFields(doc, token);
  return JSON.stringify({ ...kept, [ANON_MARK]: true });
}

/** The fields the SELECT cuts `data` and `old_data` down to: what the keep-list reads. */
export function projectedFields(collection: MirroredCollection): readonly string[] {
  return collection === "signups" ? SIGNUP_KEEP : [...EMAIL_EVENT_KEEP, ...EMAIL_EVENT_TOKEN_FIELDS];
}

/** One random token per document: crypto random, never derived from the person or the id. */
export function newToken(): string {
  return `anon_${randomBytes(16).toString("hex")}`;
}

// --- Planning: which rows change, and to what (pure) ---------------------------------------------

/** One changelog row as the SELECT returns it, `data` and `old_data` already cut down. */
export interface ChangelogRow {
  /** The Firestore document id (`document_id`, or the last part of `document_name`). */
  docKey: string;
  eventId: string;
  documentName: string;
  operation: string;
  /** `timestamp` in microseconds since the epoch. */
  tsMicros: bigint;
  /** `"_anon":true` in `data` already. */
  anon: boolean;
  /** Null when the row's `data` (or `old_data`) is NULL. */
  data: Record<string, unknown> | null;
  oldData: Record<string, unknown> | null;
}

/** One row of a MERGE's source: the row's key, then what it becomes. Every field is a string. */
export interface RewriteRow {
  document_name: string;
  event_id: string;
  operation: string;
  ts_micros: string;
  new_document_name: string;
  new_document_id: string;
  new_data: string;
  /** "" stands for NULL (the MERGE writes NULLIF(new_old_data, '')), so no parameter is null. */
  new_old_data: string;
}

export interface PlannedDocument {
  rows: RewriteRow[];
}

const ROW_TYPES: Record<keyof RewriteRow, "STRING"> = {
  document_name: "STRING",
  event_id: "STRING",
  operation: "STRING",
  ts_micros: "STRING",
  new_document_name: "STRING",
  new_document_id: "STRING",
  new_data: "STRING",
  new_old_data: "STRING",
};

/**
 * Which rows of each document change, and to what. A document's cut is its latest DELETE at or
 * before `cutoffMicros`; every row at or before the cut that isn't anonymised yet is rewritten,
 * all with one token. Rows after the cut stay. A document with no DELETE that old, or nothing left
 * to rewrite, is left out. Duplicate rows (the extension delivers at least once) are written once:
 * the MERGE then rewrites every copy. Pure, apart from `makeToken`.
 */
export function planDocuments(
  collection: MirroredCollection,
  rows: readonly ChangelogRow[],
  cutoffMicros: bigint,
  makeToken: () => string = newToken,
): PlannedDocument[] {
  const byDoc = new Map<string, ChangelogRow[]>();
  for (const r of rows) {
    const list = byDoc.get(r.docKey) ?? [];
    list.push(r);
    byDoc.set(r.docKey, list);
  }
  const out: PlannedDocument[] = [];
  for (const docRows of byDoc.values()) {
    let cut: ChangelogRow | null = null;
    for (const r of docRows) {
      if (r.operation !== "DELETE" || r.tsMicros > cutoffMicros) continue;
      if (!cut || r.tsMicros > cut.tsMicros) cut = r;
    }
    if (!cut) continue;
    const cutMicros = cut.tsMicros;
    const todo = docRows.filter((r) => r.tsMicros <= cutMicros && !r.anon);
    if (todo.length === 0) continue;
    const token = makeToken();
    const newName = cut.documentName.replace(/[^/]*$/, token);
    const seen = new Set<string>();
    const rewrites: RewriteRow[] = [];
    for (const r of todo) {
      const key = `${r.documentName}\n${r.eventId}\n${r.operation}\n${r.tsMicros}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rewrites.push({
        document_name: r.documentName,
        event_id: r.eventId,
        operation: r.operation,
        ts_micros: r.tsMicros.toString(),
        new_document_name: newName,
        new_document_id: token,
        // A DELETE row's NULL data becomes the mark alone, so every rewritten row carries it.
        new_data: anonymisedJson(collection, r.data, token),
        new_old_data: r.oldData === null ? "" : anonymisedJson(collection, r.oldData, token),
      });
    }
    out.push({ rows: rewrites });
  }
  return out;
}

/** Whole documents per batch, up to `maxRows` rows; a bigger document is a batch of its own. */
export function batchDocuments(docs: readonly PlannedDocument[], maxRows: number = SWEEP.BATCH_ROWS): PlannedDocument[][] {
  const batches: PlannedDocument[][] = [];
  let current: PlannedDocument[] = [];
  let rows = 0;
  for (const d of docs) {
    if (current.length > 0 && rows + d.rows.length > maxRows) {
      batches.push(current);
      current = [];
      rows = 0;
    }
    current.push(d);
    rows += d.rows.length;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

// --- SQL ------------------------------------------------------------------------------------

const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * The documents to anonymise and all their rows. `@cutoff_micros` is now less SWEEP.BUFFER_MS and
 * `maxDocs` the cap, written in as a checked whole number; `pending_docs` counts every document
 * due, before the cap. `table` comes from mirrorTable (env-only identifiers); the field names are
 * the constant keep-lists.
 */
export function selectSql(table: string, fields: readonly string[], maxDocs: number = SWEEP.MAX_DOCS): string {
  for (const f of fields) if (!FIELD_NAME.test(f)) throw new Error("invalid_field_name");
  if (!Number.isSafeInteger(maxDocs) || maxDocs < 1 || maxDocs > 100_000) throw new Error("invalid_max_docs");
  const projected = [
    ...fields.map((f, i) => `JSON_QUERY(keyed.data, '$.${f}') AS d_${i}`),
    ...fields.map((f, i) => `JSON_QUERY(keyed.old_data, '$.${f}') AS o_${i}`),
  ].join(",\n      ");
  return `
    WITH keyed AS (
      SELECT
        COALESCE(document_id, REGEXP_EXTRACT(document_name, r'[^/]+$')) AS doc_key,
        event_id, document_name, operation, timestamp, data, old_data,
        IFNULL(JSON_VALUE(data, '$.${ANON_MARK}') = 'true', FALSE) AS anon
      FROM ${table}
    ),
    cut AS (
      SELECT doc_key, MAX(timestamp) AS cut_ts
      FROM keyed
      WHERE operation = 'DELETE' AND timestamp <= TIMESTAMP_MICROS(CAST(@cutoff_micros AS INT64))
      GROUP BY doc_key
    ),
    pending AS (
      SELECT cut.doc_key, cut.cut_ts
      FROM cut
      JOIN keyed ON keyed.doc_key = cut.doc_key AND keyed.timestamp <= cut.cut_ts AND NOT keyed.anon
      GROUP BY cut.doc_key, cut.cut_ts
    ),
    picked AS (
      SELECT doc_key, COUNT(*) OVER () AS pending_docs
      FROM pending
      ORDER BY cut_ts, doc_key
      LIMIT ${maxDocs}
    )
    SELECT
      keyed.doc_key, keyed.event_id, keyed.document_name, keyed.operation,
      CAST(UNIX_MICROS(keyed.timestamp) AS STRING) AS ts_micros,
      keyed.anon, keyed.data IS NULL AS data_null, keyed.old_data IS NULL AS old_null,
      picked.pending_docs,
      ${projected}
    FROM keyed
    JOIN picked ON picked.doc_key = keyed.doc_key
    ORDER BY keyed.doc_key, keyed.timestamp
  `;
}

/** Rewrite a batch of rows, matched on name, event id, operation and time. */
export function mergeSql(table: string): string {
  return `
    MERGE ${table} T
    USING (SELECT * FROM UNNEST(@rows)) S
    ON T.document_name = S.document_name
      AND T.event_id = S.event_id
      AND T.operation = S.operation
      AND T.timestamp = TIMESTAMP_MICROS(CAST(S.ts_micros AS INT64))
    WHEN MATCHED THEN UPDATE SET
      document_name = S.new_document_name,
      document_id = S.new_document_id,
      data = S.new_data,
      old_data = NULLIF(S.new_old_data, '')
  `;
}

/** A SELECT row, raw. */
type RawRow = Record<string, unknown>;

function parseProjected(raw: RawRow, prefix: "d" | "o", fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  fields.forEach((f, i) => {
    const v = raw[`${prefix}_${i}`];
    if (typeof v !== "string") return;
    try {
      out[f] = JSON.parse(v);
    } catch {
      // A value that isn't JSON is dropped, like any field the keep-list doesn't name.
    }
  });
  return out;
}

/** A SELECT row as a ChangelogRow, or null when it can't be read (it is then left alone). */
export function parseRow(raw: RawRow, fields: readonly string[]): ChangelogRow | null {
  const { doc_key, event_id, document_name, operation, ts_micros } = raw;
  if (typeof doc_key !== "string" || typeof document_name !== "string" || typeof operation !== "string") return null;
  if (typeof event_id !== "string" || typeof ts_micros !== "string" || !/^-?\d+$/.test(ts_micros)) return null;
  return {
    docKey: doc_key,
    eventId: event_id,
    documentName: document_name,
    operation,
    tsMicros: BigInt(ts_micros),
    anon: raw.anon === true,
    data: raw.data_null === true ? null : parseProjected(raw, "d", fields),
    oldData: raw.old_null === true ? null : parseProjected(raw, "o", fields),
  };
}

// --- Errors ----------------------------------------------------------------------------------

export type ErrorKind = "missing" | "streaming" | "failed";

interface BqErrorLike {
  code?: unknown;
  message?: unknown;
  errors?: Array<{ reason?: unknown; message?: unknown }>;
}

/** A missing dataset or table, a clash with the streaming buffer, or anything else. */
export function errorKind(err: unknown): ErrorKind {
  const e = (err ?? {}) as BqErrorLike;
  const details = Array.isArray(e.errors) ? e.errors : [];
  const messages = [e.message, ...details.map((d) => d?.message)].filter((m): m is string => typeof m === "string").join(" ");
  if (/streaming buffer/i.test(messages)) return "streaming";
  if (e.code === 404 || details.some((d) => d?.reason === "notFound") || /\bNot found: (Dataset|Table)\b/i.test(messages)) return "missing";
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

// --- The sweep --------------------------------------------------------------------------------

export type TableState = "done" | "capped" | "missing" | "deferred" | "failed";

/** What a table's run did: counts only. */
export interface TableResult {
  collection: MirroredCollection;
  /** done: nothing left; capped: the cap or the time stopped it; missing: no dataset or table;
   *  deferred: a streaming buffer clash; failed: any other error. */
  state: TableState;
  /** Documents anonymised. */
  docs: number;
  /** Changelog rows rewritten. */
  rows: number;
  /** Documents still due, for the next day. */
  left: number;
  /** BigQuery's reason when it failed, never its message. */
  error?: string;
}

export interface SweepResult {
  region: Region;
  /** False when the project or the region's dataset isn't configured. */
  configured: boolean;
  tables: TableResult[];
  docs: number;
  rows: number;
  left: number;
}

export type SweepLogEntry = Record<string, unknown> & { severity: "INFO" | "WARNING"; message: string; event: string };

export type MirrorQuery = <T = RawRow>(target: MirrorTarget, sql: string, params: Record<string, unknown>, types?: Record<string, unknown>) => Promise<T[]>;

export interface SweepDeps {
  now?: () => number;
  target?: (region: Region) => MirrorTarget | null;
  query?: MirrorQuery;
  token?: () => string;
  log?: (entry: SweepLogEntry) => void;
  /** The per-run cap on documents a table, SWEEP.MAX_DOCS unless a test sets it. */
  maxDocs?: number;
}

/** The event name on the run's log line. */
export const SWEEP_EVENT = "bq_anonymise_sweep";

/** Structured log line: Cloud Logging reads a JSON line as jsonPayload, with its severity. */
function writeLog(entry: SweepLogEntry): void {
  const line = JSON.stringify(entry);
  if (entry.severity === "WARNING") console.warn(line);
  else console.info(line);
}

/** Anonymise one changelog table's deleted documents, within the cap and the time. */
export async function sweepTable(
  target: MirrorTarget,
  collection: MirroredCollection,
  opts: { cutoffMicros: bigint; deadlineMs: number },
  deps: Required<Pick<SweepDeps, "now" | "query" | "token" | "maxDocs">>,
): Promise<TableResult> {
  const result: TableResult = { collection, state: "done", docs: 0, rows: 0, left: 0 };
  const table = mirrorTable(target, `${collection}_raw_changelog`);
  const fields = projectedFields(collection);
  let raw: RawRow[];
  try {
    raw = await deps.query<RawRow>(
      target,
      selectSql(table, fields, deps.maxDocs),
      { cutoff_micros: opts.cutoffMicros.toString() },
      { cutoff_micros: "STRING" },
    );
  } catch (err) {
    return failWith(result, err);
  }
  const pending = Number(raw[0]?.pending_docs ?? 0) || 0;
  const rows = raw.map((r) => parseRow(r, fields)).filter((r): r is ChangelogRow => r !== null);
  const docs = planDocuments(collection, rows, opts.cutoffMicros, deps.token);
  for (const batch of batchDocuments(docs)) {
    if (opts.deadlineMs - deps.now() < SWEEP.MIN_LEFT_MS) {
      result.state = "capped";
      break;
    }
    const source = batch.flatMap((d) => d.rows);
    try {
      await deps.query(target, mergeSql(table), { rows: source }, { rows: [ROW_TYPES] });
    } catch (err) {
      failWith(result, err);
      break;
    }
    result.docs += batch.length;
    result.rows += source.length;
  }
  result.left = Math.max(0, Math.max(pending, docs.length) - result.docs);
  if (result.state === "done" && result.left > 0) result.state = "capped";
  return result;
}

function failWith(result: TableResult, err: unknown): TableResult {
  const kind = errorKind(err);
  result.state = kind === "missing" ? "missing" : kind === "streaming" ? "deferred" : "failed";
  if (kind === "failed") result.error = errorCode(err);
  return result;
}

/** Sweep a region's tables (all of them, or the one named), one after the other. */
export async function sweepRegion(
  region: Region,
  opts: { deadlineMs: number; collections?: readonly MirroredCollection[] },
  deps: SweepDeps = {},
): Promise<SweepResult> {
  const now = deps.now ?? Date.now;
  const result: SweepResult = { region, configured: false, tables: [], docs: 0, rows: 0, left: 0 };
  const target = (deps.target ?? mirrorTarget)(region);
  if (!target) return result;
  result.configured = true;
  const cutoffMicros = BigInt(Math.floor(now() - SWEEP.BUFFER_MS)) * BigInt(1000);
  const run = { now, query: deps.query ?? (queryMirror as MirrorQuery), token: deps.token ?? newToken, maxDocs: deps.maxDocs ?? SWEEP.MAX_DOCS };
  for (const collection of opts.collections ?? MIRRORED) {
    const t = await sweepTable(target, collection, { cutoffMicros, deadlineMs: opts.deadlineMs }, run);
    result.tables.push(t);
    result.docs += t.docs;
    result.rows += t.rows;
    result.left += t.left;
  }
  return result;
}

/** The region and table whose 2 minute slot of the day `nowMs` falls in, or null. */
export function sweepSlotAt(nowMs: number): { region: Region; collection: MirroredCollection } | null {
  const slot = Math.floor(nowMs / SWEEP.TICK_MS) % SWEEP.SLOTS;
  for (const region of Object.keys(SWEEP.REGION_SLOT) as Region[]) {
    const collection = MIRRORED[slot - SWEEP.REGION_SLOT[region]];
    if (collection) return { region, collection };
  }
  return null;
}

/**
 * The tick's entry: while BQ_ANONYMISE_DELETED_ENABLED is on, sweeps the table whose slot this is
 * and logs one line of counts. Null when the switch is off or no table's slot is now.
 */
export async function runBqAnonymiseLane(opts: { deadlineMs: number }, deps: SweepDeps = {}): Promise<SweepResult | null> {
  if (!isBqAnonymiseDeletedEnabled()) return null;
  const now = deps.now ?? Date.now;
  const at = sweepSlotAt(now());
  if (!at) return null;
  const started = now();
  const result = await sweepRegion(at.region, { deadlineMs: opts.deadlineMs, collections: [at.collection] }, deps);
  const failed = result.tables.some((t) => t.state === "failed");
  const states = result.tables.map((t) => `${t.collection} ${t.state}`).join(", ");
  (deps.log ?? writeLog)({
    severity: failed ? "WARNING" : "INFO",
    message: result.configured
      ? `[bq-anonymise] ${result.region}: ${result.docs} documents (${result.rows} rows) anonymised, ${result.left} left for tomorrow; ${states}`
      : `[bq-anonymise] ${result.region}: no dataset configured, nothing to do`,
    event: SWEEP_EVENT,
    region: result.region,
    configured: result.configured,
    docs: result.docs,
    rows: result.rows,
    left: result.left,
    tables: result.tables,
    ms: now() - started,
  });
  return result;
}
