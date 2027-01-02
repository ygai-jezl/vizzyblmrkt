import { FieldValue } from "firebase-admin/firestore";
import { getDb, isAlreadyExists, isNotFound } from "./firestore";
import { databaseIdForRegion } from "./region";
import { TenantIsolationError, TenantValidationError } from "./errors";
import type {
  FirestoreLike,
  OrderDir,
  QueryLike,
  TenantContext,
  WhereOp,
} from "./types";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import type { TenantUser } from "@/lib/types/tenantUser";
import type { Broadcast } from "@/lib/types/broadcast";
import type { Journey } from "@/lib/types/journey";
import type { EmailJob } from "@/lib/types/emailJob";
import type { EmailEvent } from "@/lib/types/emailEvent";
import type { EmailSend } from "@/lib/types/emailSend";
import type { ProductEventDay, WidgetViewDay } from "@/lib/types/dailyCounts";
import type { EmailSuppression } from "@/lib/types/emailSuppression";
import type { Contact } from "@/lib/types/contact";
import type { Company } from "@/lib/types/company";
import type { IngestionTicket } from "@/lib/types/ingestionTicket";
import type { Workspace } from "@/lib/types/workspace";
import type { ScheduledPost } from "@/lib/types/scheduledPost";
import type { SocialEvent } from "@/lib/types/socialEvent";
import type { EngagedContact } from "@/lib/types/engagedContact";
import type { ImageAsset } from "@/lib/types/imageAsset";
import type { BrandLogo } from "@/lib/types/brandLogo";
import type { BrandFont } from "@/lib/types/brandFont";
import type { BrandAsset } from "@/lib/types/brandAsset";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { RepoAnalysis } from "@/lib/types/repoAnalysis";
import type { WhatsNewDraft } from "@/lib/types/whatsNew";
import type { CatalogRevision } from "@/lib/types/catalogRevision";
import type { ProductUser } from "@/lib/types/productUser";
import type { ProductEvent, ConnectionDiagnostics } from "@/lib/types/productEvent";
import type {
  AiDraft,
  LifecycleJourney,
  LifecycleVersion,
  LifecycleEnrolment,
  WaitlistEnrolment,
  LifecycleWebhook,
  LifecycleCounter,
} from "@/lib/types/lifecycle";
import type { Invite, InviteWave } from "@/lib/types/invite";
import type { PersonPlan } from "@/lib/types/personPlan";
import type { PersonMove } from "@/lib/types/personMove";
import type { BrandMapRecord } from "@/lib/types/brandMap";
import type { BrandStrategyRecord } from "@/lib/types/brandStrategy";
import type { VoiceThemesDoc } from "@/lib/types/voiceThemes";
import type { ContentStrategyRecord } from "@/lib/types/contentStrategy";
import type { BrandMapPage } from "@/lib/types/brandMapPage";
import type { BrandMapStoredRecord } from "@/lib/types/brandMapRecords";
import type { BrandAuthor } from "@/lib/types/brandAuthor";
import type { BrandNote } from "@/lib/types/brandNote";
import type { BrandSkill, BrandSkillUse, BrandSkillVersion } from "@/lib/types/brandSkill";
import type { PressDetails } from "@/lib/types/pressDetails";
import type { WorkRule } from "@/lib/work/rules/types";
import type { SiteKey } from "@/lib/types/siteKey";
import type { PageKey } from "@/lib/types/pageKey";
import type { TestSignup } from "@/lib/types/testSignup";
import type { LaunchPage } from "@/lib/types/launchPage";
import type { BuiltPage } from "@/lib/types/builtPage";
import type { SitePage, SitePageVersion } from "@/lib/types/sitePage";
import type { Competitor, CompetitorArticle, CompetitorChange, CompetitorPagesChunk, CompetitorPost } from "@/lib/types/competitor";
import type { Publisher, PublisherArticle, PublisherDay } from "@/lib/types/publisher";
import type { PressSignals } from "@/lib/types/pressSignals";
import type { BrandSignal } from "@/lib/types/brandSignal";
import type { AutopilotRun, LearnedEntry, NextUpDoc } from "@/lib/types/autopilot";
import type { UsageMeterDoc } from "@/lib/types/usageMeter";
import type { LoopDayDoc } from "@/lib/types/loopDay";
import type { ResultWeekDoc } from "@/lib/types/resultWeek";
import type { LiveWatchDoc, LiveWatchSeen } from "@/lib/types/liveWatch";
import type { FreshnessWatchDoc } from "@/lib/types/freshness";
import type { ArticleReviewDoc, ArticleVersionsDoc, RefreshRecord } from "@/lib/types/articleRefresh";
import type { ArticleResult } from "@/lib/types/articleResult";
import type { AiOriginalDoc } from "@/lib/types/aiOriginal";
import type { AiDraftDoc } from "@/lib/types/aiDraft";
import type { StoredEvent } from "@/lib/types/ontologyEvent";
import type { AgentAction } from "@/lib/types/agentAction";
import type { SettingsVersion } from "@/lib/types/settingsVersion";
import type { RecordFieldListDoc } from "@/lib/types/recordField";
import type { ListEntry } from "@/lib/types/list";
import type { FieldEraseJob } from "@/lib/types/fieldEraseJob";
import type { DataConnection, DataConnectionActivity } from "@/lib/types/dataConnection";
import type { MetricSnapshot } from "@/lib/types/metricSnapshot";
import type { DataSignal } from "@/lib/types/dataSignal";
import type { BusinessFact, OnboardingConversation } from "@/lib/types/onboarding";
import type { BrandFigure } from "@/lib/types/brandFigure";
import type { NextActionRecord } from "@/lib/types/nextAction";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import type { RoomCounter, RoomQuestion } from "@/lib/raise/room/chat/types";
import type { PersonMessage } from "@/lib/types/personMessage";
import type { Translation } from "@/lib/types/translation";

/** The reserved partition field present on every tenant-scoped document. */
export const TENANT_FIELD = "tenantId" as const;

export type WhereClause = [field: string, op: WhereOp, value: unknown];

export interface FindOptions {
  where?: WhereClause[];
  orderBy?: Array<[field: string, dir: OrderDir]>;
  limit?: number;
  /**
   * Cursor for keyset pagination — the order-field values of the last row of the
   * previous page (aligned to `orderBy`). Prefer this over an offset for the CRM
   * lists. Add an `id`/`createdAt` tiebreak to `orderBy` to disambiguate ties.
   */
  startAfter?: unknown[];
  /**
   * Read only these fields of each row (a projection), each a field path such as `memberOf` or
   * `fields.fld_abc123def456`; the id always comes back. Firestore still bills each row read, but a
   * projection keeps what a large read holds in memory small (a view reads up to 5,000 people).
   */
  select?: string[];
}

type TenantScoped = { tenantId: string; id: string };
type CreateInput<T extends TenantScoped> = Omit<T, "tenantId" | "id">;

/**
 * A tenant-scoped view of a single Firestore collection. EVERY operation is
 * forced through the tenant predicate:
 *
 *  - find/count always inject `where(tenantId == ctx.tenantId)` and ignore any
 *    caller attempt to override the tenant filter.
 *  - getById re-checks the stored document's tenantId (defence in depth against
 *    an id guessed from another tenant).
 *  - create strips any caller-supplied tenantId/id and stamps the trusted one.
 *  - update/delete verify tenant ownership before mutating, and refuse to change
 *    the tenantId.
 *
 * This is the platform's #1 security control. See docs/ARCHITECTURE-AND-DELIVERY.md §4.
 */
export class TenantCollection<T extends TenantScoped> {
  constructor(
    private readonly db: FirestoreLike,
    private readonly name: string,
    private readonly tenantId: string,
  ) {}

  /** Base query, already partitioned to this tenant. */
  private base(): QueryLike {
    return this.db
      .collection(this.name)
      .where(TENANT_FIELD, "==", this.tenantId);
  }

  private applyWhere(q: QueryLike, where: WhereClause[] = []): QueryLike {
    for (const [field, op, value] of where) {
      // The tenant predicate is non-negotiable. Silently drop any attempt to
      // re-filter (or widen) the tenant field.
      if (field === TENANT_FIELD) continue;
      q = q.where(field, op, value);
    }
    return q;
  }

  async find(opts: FindOptions = {}): Promise<T[]> {
    let q = this.applyWhere(this.base(), opts.where);
    for (const [field, dir] of opts.orderBy ?? []) q = q.orderBy(field, dir);
    if (opts.startAfter != null) q = q.startAfter(...opts.startAfter);
    if (opts.limit != null) q = q.limit(opts.limit);
    if (opts.select) {
      if (typeof q.select !== "function") throw new TenantValidationError("this database can't read a projection (select)");
      q = q.select(...opts.select);
    }
    const snap = await q.get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
  }

  /**
   * find, reading only the named fields of each document (a projection), so a read of many rows
   * holds only what its caller uses. The tenant predicate and the stored tenant id check apply as
   * in find; a database without projections reads whole documents and keeps the named fields.
   */
  async findFields<K extends keyof T & string>(fields: readonly K[], opts: FindOptions = {}): Promise<Array<Pick<T, K | "id">>> {
    let q = this.applyWhere(this.base(), opts.where);
    for (const [field, dir] of opts.orderBy ?? []) q = q.orderBy(field, dir);
    if (opts.startAfter != null) q = q.startAfter(...opts.startAfter);
    if (opts.limit != null) q = q.limit(opts.limit);
    const keep = [...new Set<string>([TENANT_FIELD, ...fields])];
    if (q.select) q = q.select(...keep);
    const snap = await q.get();
    const out: Array<Pick<T, K | "id">> = [];
    for (const d of snap.docs) {
      const data = d.data() ?? {};
      if (data[TENANT_FIELD] !== this.tenantId) continue; // defence in depth
      const row: Record<string, unknown> = { id: d.id };
      for (const f of fields) if (f in data) row[f] = data[f];
      out.push(row as Pick<T, K | "id">);
    }
    return out;
  }

  /**
   * Aggregation count. Cheap per call (1 read per 1000 index entries) but it
   * scales with dataset size and needs a matching composite index. Do NOT use
   * it per-request on hot public paths (e.g. live leaderboard rank) — cache or
   * denormalise into a counter instead. See docs/ARCHITECTURE-AND-DELIVERY.md §6.
   *
   * A range is counted in rising order unless `orderBy` says otherwise, and Firestore wants an
   * index in that order: with only a newest first index, count newest first.
   */
  async count(where: WhereClause[] = [], orderBy: FindOptions["orderBy"] = []): Promise<number> {
    let q = this.applyWhere(this.base(), where);
    for (const [field, dir] of orderBy) q = q.orderBy(field, dir);
    const snap = await q.count().get();
    return snap.data().count;
  }

  async getById(id: string): Promise<T | null> {
    const snap = await this.db.collection(this.name).doc(id).get();
    if (!snap.exists) return null;
    const data = snap.data() ?? {};
    // Defence in depth: a direct id fetch must still belong to this tenant.
    if (data[TENANT_FIELD] !== this.tenantId) return null;
    return { id: snap.id, ...data } as T;
  }

  /**
   * Create a document with a caller-provided id (use a UUID for signups, a slug
   * for campaigns). The tenantId is stamped from context — any tenantId/id in
   * `data` is ignored.
   *
   * SECURITY: uses Firestore's ATOMIC create(), which rejects if the id already
   * exists — in ANY tenant. We cannot pre-check with getById() (it is
   * tenant-scoped and would report a foreign-tenant document as absent, letting
   * a guessed id silently overwrite and re-home another tenant's record).
   * A collision surfaces as TenantIsolationError; callers that need
   * idempotent retries should handle it explicitly.
   */
  async create(id: string, data: CreateInput<T>): Promise<T> {
    if (!id) throw new TenantValidationError("create() requires a document id");
    const { tenantId: _t, id: _i, ...rest } = data as Record<string, unknown>;
    const doc = { ...rest, [TENANT_FIELD]: this.tenantId };
    try {
      await this.db.collection(this.name).doc(id).create(doc);
    } catch (err) {
      if (isAlreadyExists(err)) {
        throw new TenantIsolationError(
          `${this.name}/${id} already exists; refusing to overwrite`,
        );
      }
      throw err;
    }
    return { id, ...doc } as unknown as T;
  }

  /**
   * Update fields of a document this tenant owns. `remove` names top level fields to take off it
   * (FieldValue.delete), such as a stamp the record no longer holds; identity fields are never removed.
   */
  async update(
    id: string,
    patch: Partial<CreateInput<T>>,
    opts: { remove?: ReadonlyArray<Exclude<keyof CreateInput<T> & string, "createdAt">> } = {},
  ): Promise<void> {
    const existing = await this.getById(id); // verifies tenant ownership
    if (!existing) {
      throw new TenantIsolationError(
        `${this.name}/${id} not found in tenant ${this.tenantId}`,
      );
    }
    // Identity/immutable fields are defended HERE (not just by callers' schemas):
    // tenantId/id can never be re-homed, and createdAt can never be rewritten,
    // regardless of what a caller passes in the patch.
    const {
      tenantId: _t,
      id: _i,
      createdAt: _c,
      ...rest
    } = patch as Record<string, unknown>;
    const removed = Object.fromEntries(
      (opts.remove ?? [])
        .map((k): string => k)
        .filter((k) => k !== TENANT_FIELD && k !== "id" && k !== "createdAt" && !(k in rest))
        .map((k) => [k, FieldValue.delete()]),
    );
    await this.db.collection(this.name).doc(id).update({ ...rest, ...removed });
  }

  /**
   * Atomically claim a document for exclusive processing. Inside a Firestore
   * transaction, reads the FRESHEST state and runs `plan(current)`: a returned patch
   * is applied and the updated doc returned; `null` declines the claim (returns null).
   *
   * This is the exactly-once primitive for the delivery/scheduler workers: under
   * overlapping cron runs only ONE transaction commits the pending→processing
   * transition; every racing worker re-reads `processing` inside its own transaction
   * and declines — so no external side-effect (e.g. a tweet with no idempotency key)
   * fires twice. Tenant ownership is re-verified inside the transaction, and the
   * identity/immutable fields (tenantId/id/createdAt) are stripped from the patch,
   * exactly as `update()` does.
   */
  async claim(
    id: string,
    plan: (current: T) => Partial<CreateInput<T>> | null,
  ): Promise<T | null> {
    const ref = this.db.collection(this.name).doc(id);
    return this.db.runTransaction(async (txn) => {
      const snap = await txn.get(ref);
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      // Defence in depth: a guessed foreign-tenant id is invisible, never claimable.
      if (data[TENANT_FIELD] !== this.tenantId) return null;
      const current = { id: snap.id, ...data } as T;
      const patch = plan(current);
      if (!patch) return null;
      const {
        tenantId: _t,
        id: _i,
        createdAt: _c,
        ...rest
      } = patch as Record<string, unknown>;
      txn.update(ref, rest);
      return { ...current, ...rest } as T;
    });
  }

  /**
   * Atomically create-or-update a document with a caller-provided id. Inside a
   * transaction: if the id is free, `create()` supplies the new document; if it
   * exists in THIS tenant, `mutate(current)` returns a patch (or null to leave it
   * unchanged). Racing upserts serialise — a concurrent create is seen on retry
   * and takes the update path.
   *
   * SECURITY: like create(), an id that exists in ANOTHER tenant throws
   * TenantIsolationError — it is never overwritten or re-homed. Identity fields
   * (tenantId/id) are stamped/stripped, and createdAt is never rewritten on update.
   */
  /**
   * Add to numbers in a document without reading it first: `deltas` is a nested map whose
   * leaves are amounts to add (a missing field starts at 0), merged in one write with
   * FieldValue.increment, so many writers at once never wait on a transaction. `fields` are
   * set as given. The id must carry this tenant's id (the caller builds it from ctx), and the
   * tenant field is stamped, so a write can never land in another tenant's document. Keys are
   * nested map keys, never dotted paths, so a key may contain dots (a model id).
   */
  async increment(id: string, deltas: Record<string, unknown>, fields: Record<string, unknown> = {}): Promise<void> {
    // "um_<tenantId>_<month>", or "lw:<tenantId>:<week>:<shard>" (src/lib/tenant/loops.ts): the
    // tenant's id whole, between separators, never a longer one's prefix. No tenant id holds a colon.
    const t = this.tenantId;
    if (!id || !(id.includes(`_${t}_`) || id.startsWith(`${t}_`) || id.includes(`:${t}:`))) {
      throw new TenantValidationError("increment() requires an id that carries the tenant's id");
    }
    // Zeros are left out, and so is a map left empty by them: a merged set writes an empty map as
    // {} over what is stored (Firestore puts it in the update mask), which would wipe the month's
    // counts under it, such as a meter's byPurpose when a lost call records 0.
    const toIncrements = (obj: Record<string, unknown>): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(obj)
          .filter(([, v]) => v !== undefined && v !== 0)
          .map(([k, v]) => [k, typeof v === "number" ? FieldValue.increment(v) : toIncrements(v as Record<string, unknown>)] as const)
          .filter(([, v]) => !(v && typeof v === "object" && !(v instanceof FieldValue) && Object.keys(v).length === 0)),
      );
    const { tenantId: _t, id: _i, ...rest } = fields;
    await this.db.collection(this.name).doc(id).set({ ...rest, ...toIncrements(deltas), [TENANT_FIELD]: this.tenantId }, { merge: true });
  }

  async upsert(
    id: string,
    create: () => CreateInput<T>,
    mutate: (current: T) => Partial<CreateInput<T>> | null,
  ): Promise<{ doc: T; created: boolean }> {
    if (!id) throw new TenantValidationError("upsert() requires a document id");
    const ref = this.db.collection(this.name).doc(id);
    return this.db.runTransaction(async (txn) => {
      const snap = await txn.get(ref);
      if (!snap.exists) {
        const { tenantId: _t, id: _i, ...rest } = create() as Record<string, unknown>;
        const doc = { ...rest, [TENANT_FIELD]: this.tenantId };
        txn.create(ref, doc);
        return { doc: { id, ...doc } as unknown as T, created: true };
      }
      const data = snap.data() ?? {};
      if (data[TENANT_FIELD] !== this.tenantId) {
        throw new TenantIsolationError(
          `${this.name}/${id} already exists; refusing to overwrite`,
        );
      }
      const current = { id: snap.id, ...data } as T;
      const patch = mutate(current);
      if (!patch) return { doc: current, created: false };
      const {
        tenantId: _t,
        id: _i,
        createdAt: _c,
        ...rest
      } = patch as Record<string, unknown>;
      txn.update(ref, rest);
      return { doc: { ...current, ...rest } as T, created: false };
    });
  }

  /**
   * Delete one document unless `keep(current)` says to keep it, read and deleted in one
   * transaction, so a write that lands between a caller's read and this delete (a person
   * accepting it, say) is seen here. A missing or another tenant's document is left alone.
   * Returns whether it was deleted.
   */
  async deleteUnless(id: string, keep: (current: T) => boolean): Promise<boolean> {
    const ref = this.db.collection(this.name).doc(id);
    return this.db.runTransaction(async (txn) => {
      const snap = await txn.get(ref);
      if (!snap.exists) return false;
      const data = snap.data() ?? {};
      if (data[TENANT_FIELD] !== this.tenantId) return false;
      if (keep({ id: snap.id, ...data } as T)) return false;
      txn.delete(ref);
      return true;
    });
  }

  async delete(id: string): Promise<void> {
    const existing = await this.getById(id); // verifies tenant ownership
    if (!existing) {
      throw new TenantIsolationError(
        `${this.name}/${id} not found in tenant ${this.tenantId}`,
      );
    }
    await this.db.collection(this.name).doc(id).delete();
  }

  /**
   * Hard-delete EVERY document in this tenant matching `where`, in bounded
   * pages, and return the number removed. The tenant predicate is always
   * applied (a bulk delete can never escape this tenant), and any caller attempt
   * to re-filter the tenant field is dropped — same guarantee as find().
   *
   * Pagination re-queries with a `limit` until a page comes back empty: deleted
   * docs drop out of the next query's result, so no cursor/startAfter is needed
   * (works identically against firebase-admin and the in-memory fake). Each page
   * is deleted by id directly — the query already proved tenant ownership, so a
   * per-doc getById re-check would only burn reads on a destructive bulk purge.
   *
   * Intended for irreversible cleanup (purging a launch's children), NOT a hot
   * path. `maxPages` is a runaway backstop, not an expected limit.
   *
   * When a delete is refused, the rest of its page is waited for and then this
   * throws. `onDeleted` hears how many of each page went, that page included.
   */
  async deleteWhere(
    where: WhereClause[],
    opts: { pageSize?: number; maxPages?: number; onDeleted?: (n: number) => void } = {},
  ): Promise<number> {
    const pageSize = opts.pageSize ?? 200;
    const maxPages = opts.maxPages ?? 100_000;
    let total = 0;
    for (let page = 0; page < maxPages; page += 1) {
      const snap = await this.applyWhere(this.base(), where).limit(pageSize).get();
      if (snap.empty) break;
      const tried = await Promise.allSettled(
        snap.docs.map((d) => this.db.collection(this.name).doc(d.id).delete()),
      );
      const refused = tried.filter((t) => t.status === "rejected");
      opts.onDeleted?.(tried.length - refused.length);
      if (refused.length) throw refused[0]!.reason;
      total += snap.docs.length;
      if (snap.docs.length < pageSize) break; // last (partial) page
    }
    return total;
  }

  /**
   * Update ONE page of this tenant's documents matching `where`, ordered by document id: each row
   * goes through `plan(row)`, and a returned patch is written to that row (null leaves it alone).
   * Pass the result's `last` back as `startAfter` for the next page while `more` is true. Safe to
   * stop between pages and resume later from a stored `last`.
   *
   * SECURITY: the tenant predicate is always applied and any tenantId clause in `where` is
   * dropped, as in find(). Rows are written by id with no second read, because the query already
   * proved tenant ownership (the deleteWhere precedent); each row's tenantId is still checked
   * from the data the query returned. tenantId, id and createdAt are stripped from every patch,
   * as update() does. A row deleted between the read and the write (a time to live, an erase) is
   * counted as gone and never created again: update() refuses a missing document.
   *
   * Not a transaction or a batch: one row that expired would fail the whole write. With `dryRun`
   * it plans and counts, writing nothing.
   */
  async updateWhere(
    where: WhereClause[],
    plan: (row: T) => UpdatePatch<T> | null | Promise<UpdatePatch<T> | null>,
    opts: { startAfter?: string | null; limit: number; dryRun?: boolean },
  ): Promise<UpdateWhereResult> {
    let q = this.applyWhere(this.base(), where).orderBy("__name__", "asc");
    if (opts.startAfter) q = q.startAfter(opts.startAfter);
    const snap = await q.limit(opts.limit).get();
    const writes: Array<[id: string, patch: Record<string, unknown>]> = [];
    let unchanged = 0;
    for (const d of snap.docs) {
      const data = d.data() ?? {};
      if (data[TENANT_FIELD] !== this.tenantId) continue; // defence in depth
      const patch = await plan({ id: d.id, ...data } as T);
      const {
        tenantId: _t,
        id: _i,
        createdAt: _c,
        ...rest
      } = (patch ?? {}) as Record<string, unknown>;
      if (!patch || Object.keys(rest).length === 0) unchanged += 1;
      else writes.push([d.id, rest]);
    }
    let gone = 0;
    if (!opts.dryRun) {
      const results = await Promise.allSettled(
        writes.map(([id, rest]) => this.db.collection(this.name).doc(id).update(rest)),
      );
      for (const r of results) {
        if (r.status === "fulfilled") continue;
        if (isNotFound(r.reason)) gone += 1;
        else throw r.reason;
      }
    }
    const docs = snap.docs;
    return {
      scanned: docs.length,
      updated: writes.length - gone,
      unchanged,
      gone,
      last: docs.length ? docs[docs.length - 1]!.id : (opts.startAfter ?? null),
      more: docs.length === opts.limit,
    };
  }
}

/** A patch updateWhere may write. Identity fields are stripped whatever the plan returns. */
export type UpdatePatch<T extends TenantScoped> = Partial<CreateInput<T>>;

/** What one updateWhere page did. In a dry run, `updated` counts the rows it would write. */
export interface UpdateWhereResult {
  /** Rows the query returned. */
  scanned: number;
  updated: number;
  /** Rows the plan left alone. */
  unchanged: number;
  /** Rows deleted between the read and the write: counted, never created again. */
  gone: number;
  /** The last row's id, the next page's startAfter (the given one when the page was empty). */
  last: string | null;
  /** True when the page was full, so there may be more. */
  more: boolean;
}

/**
 * The event history's and agent actions' view through forTenant: reads, and the erase's paged
 * delete. No create, update, upsert, claim or single delete, so a write that skips their writers
 * (./ontologyEvents.ts and ./agentActions.ts, which write inside transactions) fails typecheck,
 * however the store is reached. src/lib/ontology/appendOnly.test.ts keeps deleteWhere to the
 * writers.
 */
export type HistoryCollection<T extends TenantScoped> = Pick<TenantCollection<T>, "find" | "getById" | "count" | "deleteWhere">;

/**
 * The settings log's view through forTenant: reads only. Versions are created by
 * commitSettingsChange (./settingsLog.ts) in one transaction with their setting, and never
 * changed or deleted, so any other write fails typecheck however the store is reached.
 */
export type VersionCollection<T extends TenantScoped> = Pick<TenantCollection<T>, "find" | "getById" | "count">;

/**
 * Connected data's records through forTenant: reads only. A connection and the activity that
 * records each change are written together by ./dataConnections.ts, its only writer.
 */
export type ConnectionRecords<T extends TenantScoped> = Pick<TenantCollection<T>, "find" | "getById" | "count">;

/**
 * List entries through forTenant (piece E): reads only. An entry and its events are written together
 * by ./listEntries.ts, its only writer, so any other write fails typecheck however the store is reached.
 */
export type ListEntryCollection<T extends TenantScoped> = Pick<TenantCollection<T>, "find" | "getById" | "count">;

/** Connected data's activity log through forTenant: a count only. The app writes it and never queries it. */
export type ActivityLog<T extends TenantScoped> = Pick<TenantCollection<T>, "count">;

/** The set of tenant-scoped repositories available within a request context. */
export interface TenantRepositories {
  campaigns: TenantCollection<Campaign>;
  signups: TenantCollection<Signup>;
  members: TenantCollection<TenantUser>;
  /** Email hub: one-off broadcasts, journey graphs, and the delivery queue. */
  broadcasts: TenantCollection<Broadcast>;
  journeys: TenantCollection<Journey>;
  emailJobs: TenantCollection<EmailJob>;
  /** Per-recipient engagement events (opens/clicks/...) from Mandrill webhooks. */
  emailEvents: TenantCollection<EmailEvent>;
  /** One record per email sent: its attribution (from a short Mandrill id) and, with
   *  EMAIL_ENGAGEMENT_DETAIL_ENABLED, every open, click and bounce detail. Personal data. */
  emailSends: TenantCollection<EmailSend>;
  /** Widget views per launch per day, sharded, kept forever (WIDGET_VIEW_COUNTS_ENABLED). No person. */
  widgetViewDays: TenantCollection<WidgetViewDay>;
  /** Accepted product events per connection per day by name, sharded, kept after the events' TTL (PRODUCT_EVENT_DAYS_ENABLED). */
  productEventDays: TenantCollection<ProductEventDay>;
  /** Tenant-wide unsubscribe / spam / hard-bounce opt-outs (send-time suppression). */
  emailSuppressions: TenantCollection<EmailSuppression>;
  /** Unified CRM: person records + company intelligence. Email history is read
   *  from `emailEvents` (the Mandrill-webhook engagement stream), keyed by signupId. */
  contacts: TenantCollection<Contact>;
  companies: TenantCollection<Company>;
  /** Knowledge ingestion: durable per-run status tickets. The chunks they
   *  produce live in the {campaigns|workspaces}/{id}/knowledge_bases subcollection
   *  (see src/lib/tenant/knowledge.ts) — not a TenantCollection. */
  ingestionTickets: TenantCollection<IngestionTicket>;
  /** Content OS: top-level workspaces (each owns a knowledge base). */
  workspaces: TenantCollection<Workspace>;
  /** Distribute: the scheduled-post queue (mirrors emailJobs; drained by the
   *  distribute worker/cron). Each doc is both content payload + queue job. */
  scheduledPosts: TenantCollection<ScheduledPost>;
  /** Distribute: inbound social engagement (replies/mentions/likes/DMs) ingested
   *  from the platform webhooks (mirrors emailEvents). Marketing PII → regional DB. */
  socialEvents: TenantCollection<SocialEvent>;
  /** CRM "Engaged" tab: distinct social profiles who engaged. Separate from
   *  `contacts` so scraped social identities never pollute the email CRM. */
  socialEngaged: TenantCollection<EngagedContact>;
  /** Brand Kit: registry of every AI-generated image across the tenant's workspaces.
   *  The bytes live in the private GCS bucket; each row carries the workspaceId +
   *  filename needed to serve them via the authenticated workspace-asset proxy. */
  imageAssets: TenantCollection<ImageAsset>;
  /** Brand Kit: the tenant's uploaded corporate logos (brand-global). Bytes live at the
   *  tenant-level GCS key `brand/{tenantId}/logos/...` and are served by the public
   *  /api/brand-logo proxy so the primary logo can render in recipient-facing emails. */
  logos: TenantCollection<BrandLogo>;
  /** Brand Kit: uploaded custom FONT FILES (brand-global). Bytes live at `brand/{tenantId}/fonts/...`
   *  and are served by the public /api/brand-font proxy for in-app @font-face preview. */
  brandFonts: TenantCollection<BrandFont>;
  /** Brand Kit: uploaded ICONS + GRAPHICS (brand-global, discriminated by `category`). Bytes live at
   *  `brand/{tenantId}/{category}s/...` and are served by the public /api/brand-asset proxy;
   *  also fed into image generation as visual references. */
  brandAssets: TenantCollection<BrandAsset>;
  /** Lifecycle: the tenant's connected products (keys, endpoints, catalog). */
  productConnections: TenantCollection<ProductConnection>;
  /** Lifecycle: "Learn from your repo" runs — a product map proposed from the customer's code (read-only). */
  repoAnalyses: TenantCollection<RepoAnalysis>;
  /** What's new (NEWSLETTER_WHATS_NEW_ENABLED): a product's drafted sections from its merged pull requests, newest 26 kept. */
  whatsNewDrafts: TenantCollection<WhatsNewDraft>;
  /** Lifecycle: the last few saved versions of each connection's catalog, for undo. */
  catalogRevisions: TenantCollection<CatalogRevision>;
  /** Lifecycle: the connected products' end users, built from ingested events. */
  productUsers: TenantCollection<ProductUser>;
  /** Lifecycle: the ingested identify/track log (idempotency gate + debugger). */
  productEvents: TenantCollection<ProductEvent>;
  /** Lifecycle: per-connection observed catalog + recent rejections. */
  connectionDiagnostics: TenantCollection<ConnectionDiagnostics>;
  /** Lifecycle journeys (draft) and their immutable published versions. */
  lifecycleJourneys: TenantCollection<LifecycleJourney>;
  lifecycleVersions: TenantCollection<LifecycleVersion>;
  /** Per-user journey progress — also the lifecycle runner's queue. */
  lifecycleEnrolments: TenantCollection<LifecycleEnrolment>;
  /** Waitlist journeys on the lifecycle engine: per-signup progress, in its own queue. */
  waitlistEnrolments: TenantCollection<WaitlistEnrolment>;
  /** Signed webhooks awaiting delivery to connected products. */
  lifecycleWebhooks: TenantCollection<LifecycleWebhook>;
  /** Exact daily send counters per journey. */
  lifecycleCounters: TenantCollection<LifecycleCounter>;
  /** Lifecycle: per-person AI lines awaiting (or past) staff approval. */
  lifecycleDrafts: TenantCollection<AiDraft>;
  /** Invite your waitlist (nav v2 phase 4): one invite per person per launch, and the waves that send them. */
  invites: TenantCollection<Invite>;
  inviteWaves: TenantCollection<InviteWave>;
  /** The person view: one plan per product user, drafted by Vizzy and approved by staff. */
  personPlans: TenantCollection<PersonPlan>;
  /** A product user who moved to another person (ONTOLOGY_PERSON_IDS_ENABLED), and whether their rows have followed. */
  personMoves: TenantCollection<PersonMove>;
  /** The brand map: one document per brand (`bm_<tenantId>`), parsed by src/lib/brandMap/store.ts. */
  brandMaps: TenantCollection<BrandMapRecord>;
  /** The brand map's pages: a row per article written here, and per page already on the site. */
  brandMapPages: TenantCollection<BrandMapPage>;
  /**
   * The brand map at any size: its groups, subjects, questions, buying situations, research
   * runs and imports, one document each. Reach them through brandMapRecords() in
   * ./brandMapRecords.ts, which keys each document by a digest of brand and record id.
   */
  brandMapGroups: TenantCollection<BrandMapStoredRecord>;
  brandMapSubjects: TenantCollection<BrandMapStoredRecord>;
  brandMapQuestions: TenantCollection<BrandMapStoredRecord>;
  brandMapSituations: TenantCollection<BrandMapStoredRecord>;
  brandMapRuns: TenantCollection<BrandMapStoredRecord>;
  brandMapImports: TenantCollection<BrandMapStoredRecord>;
  /** The brand strategy: one document per brand (`bst_<tenantId>`), parsed by src/lib/brandStrategy/store.ts. */
  brandStrategy: TenantCollection<BrandStrategyRecord>;
  /** What people said: one launch's voice chat themes (`vt_<campaignId>`, VOICE_INSIGHTS_THEMES_ENABLED, src/lib/voiceInsights/themes.ts). */
  voiceThemes: TenantCollection<VoiceThemesDoc>;
  /** The content strategy: one document per brand (`cst_<tenantId>`), parsed by src/lib/contentStrategy/store.ts. */
  contentStrategy: TenantCollection<ContentStrategyRecord>;
  /** Decks for investors and packs for lenders (RAISE_KIT_ENABLED): one document per deck with its kept versions (src/lib/raise/docs/store.ts). */
  raiseDocs: TenantCollection<RaiseDoc>;
  /** Ask the room (ROOM_CHAT_ENABLED): each question an investor asked on their room page, with its reply, kept 180 days (src/lib/raise/room/chat/store.ts). */
  roomQuestions: TenantCollection<RoomQuestion>;
  /** Ask the room's counters: each link's questions in a day and the brand's in a month, off the room doc (src/lib/raise/room/chat/store.ts). */
  roomCounters: TenantCollection<RoomCounter>;
  /** Messages to a person (RAISE_MESSAGE_HISTORY_ENABLED): each one the team recorded with I sent it, with its words and the words offered (src/lib/raise/said/messages.ts). */
  personMessages: TenantCollection<PersonMessage>;
  /** The authors a brand's articles are written under (role, bio, profile page), one per name. */
  brandAuthors: TenantCollection<BrandAuthor>;
  /** The press contact and the About its press releases end with: one document per brand (src/lib/pressReleases/details.ts). */
  pressDetails: TenantCollection<PressDetails>;
  /** What we've seen: the brand's own first-hand notes (src/lib/brandNotes/store.ts). */
  brandNotes: TenantCollection<BrandNote>;
  /** How the brand does a job (src/lib/brandSkills/store.ts). Written only through brandSkills.ts. */
  brandSkills: TenantCollection<BrandSkill>;
  /** Each skill's versions, never changed once saved. */
  brandSkillVersions: TenantCollection<BrandSkillVersion>;
  /** Which skills an answer used, with no end date (src/lib/brandSkills/uses.ts). */
  brandSkillUses: TenantCollection<BrandSkillUse>;
  /** Rules for the brand's coding agents (WORK_RULES_ENABLED, src/lib/work/rules/service.ts). Read here, written only through workRules.ts. */
  workRules: TenantCollection<WorkRule>;
  /** A launch's site key, one per launch by launch id (src/lib/waitlist/siteKeys.ts). */
  siteKeys: TenantCollection<SiteKey>;
  /** A launch's page key, one per launch by launch id (SITES_PAGE_KEYS_ENABLED, src/lib/sites/pageKeys.ts). */
  pageKeys: TenantCollection<PageKey>;
  /**
   * Test sign-ups from a person's own computer (SITES_TEST_SIGNUPS_ENABLED, src/lib/sites/testSignups.ts),
   * apart from `signups` so nothing that reads sign-ups counts one; gone a day on by a TTL on ttlAt.
   */
  testSignups: TenantCollection<TestSignup>;
  /**
   * The pages of the brand's own that carry a launch's waitlist (SITES_VISITS_ENABLED and
   * SITES_PAGES_ENABLED, src/lib/sites/launchPages.ts): seen by a visit or connected by address.
   */
  launchPages: TenantCollection<LaunchPage>;
  /**
   * An idea's page made from blocks (SITES_PUBLISH_ENABLED, src/lib/sites/pages/service.ts): one per
   * idea, its draft and its live version's number; each publish keeps a numbered version.
   */
  sitePages: TenantCollection<SitePage>;
  sitePageVersions: TenantCollection<SitePageVersion>;
  /**
   * An idea's page built in a person's own editor (SITES_HOSTING_ENABLED, src/lib/sites/built/drafts.ts):
   * one per idea, what its draft is and its checks. The files are in builtPageStore.ts.
   */
  builtPages: TenantCollection<BuiltPage>;
  /** Competitors a brand watches (src/lib/competitors/store.ts), with their sitemap's pages, posts and changes. */
  competitors: TenantCollection<Competitor>;
  competitorPages: TenantCollection<CompetitorPagesChunk>;
  competitorPosts: TenantCollection<CompetitorPost>;
  competitorChanges: TenantCollection<CompetitorChange>;
  /** Their articles read in full (COMPETITOR_ARTICLES_ENABLED): findings and short quotes, never the text. */
  competitorArticles: TenantCollection<CompetitorArticle>;
  /**
   * Publishers a brand watches (PUBLISHERS_ENABLED, src/lib/publishers/store.ts), kept apart from
   * competitors, and each day's posts from them: titles and addresses, never their text.
   */
  publishers: TenantCollection<Publisher>;
  publisherDays: TenantCollection<PublisherDay>;
  /**
   * The publisher posts on the brand's subjects read in full (PUBLISHER_ARTICLES_ENABLED,
   * src/lib/publishers/articleStore.ts), `pa_<publisherId>_<postHash>`: findings and short quotes,
   * never the text. Kept apart from competitor articles.
   */
  publisherArticles: TenantCollection<PublisherArticle>;
  /**
   * What the press tells a brand, one record per brand (`ps_<tenantId>`): its suggested publishers
   * and the sites it dismissed (PUBLISHER_SUGGEST_ENABLED, src/lib/publishers/pressSignals.ts).
   */
  pressSignals: TenantCollection<PressSignals>;
  /** Outside numbers about the brand (BRAND_SIGNALS_ENABLED): Google's results per question (src/lib/signals). */
  brandSignals: TenantCollection<BrandSignal>;
  /** What the autopilot learned from people's choices (src/lib/autopilot/learned.ts). */
  autopilotLearned: TenantCollection<LearnedEntry>;
  /** Next up: the brand's three best next articles, one doc per brand (src/lib/nextUp). */
  nextUp: TenantCollection<NextUpDoc>;
  /** Autopilot runs: one question found, sorted and (Draft mode) written (src/lib/autopilot/runs.ts). */
  autopilotRuns: TenantCollection<AutopilotRun>;
  /** Paid resources used per brand per month, such as web searches for research (src/lib/plans/meter.ts). */
  usageMeters: TenantCollection<UsageMeterDoc>;
  /** The learning loops' counts and pointers, no words and no person (src/lib/tenant/loops.ts). */
  loopDays: TenantCollection<LoopDayDoc>;
  /** The weeks of the brand's one number (BRAND_RESULT_ENABLED): reads only, ./resultWeeks.ts writes them. */
  resultWeeks: Pick<TenantCollection<ResultWeekDoc>, "find" | "getById" | "count">;
  /** Found live: when to look next and which addresses it checks (src/lib/content/blog/liveWatch.ts). */
  liveWatch: TenantCollection<LiveWatchDoc>;
  /** Found live: the brand's pages it already opened, hashed (src/lib/content/blog/liveWatch.ts). */
  liveWatchSeen: TenantCollection<LiveWatchSeen>;
  /** Article freshness: the brand's due articles and counts (src/lib/content/blog/freshnessWatch.ts). */
  freshnessWatch: TenantCollection<FreshnessWatchDoc>;
  /** Article refresh: each blog article's last 10 versions, `av_<planId>` (src/lib/content/blog/versions.ts). */
  articleVersions: TenantCollection<ArticleVersionsDoc>;
  /** The AI original of each piece a writer made, and how a person changed it before approving it, `ao_<planId>_<nodeId>` (src/lib/content/create/aiOriginals.ts). */
  aiOriginals: TenantCollection<AiOriginalDoc>;
  /** Each AI draft beside the version the team used, and what changed, `ad_<what>_<id>` (src/lib/aiDrafts/keep.ts). */
  aiDrafts: TenantCollection<AiDraftDoc>;
  /** Article refresh: each blog article's current or last review, `ar_<planId>` (src/lib/content/blog/refreshReview.ts). */
  articleReviews: TenantCollection<ArticleReviewDoc>;
  /** Article refresh: one record per review, for the monthly cap and the clock readout (src/lib/content/blog/refreshRecords.ts). */
  refreshRecords: TenantCollection<RefreshRecord>;
  /** What each live article got from Google after it began, added up while its days are kept (src/lib/content/blog/articleResults.ts). */
  articleResults: TenantCollection<ArticleResult>;
  /**
   * The event history: one row per thing that happened to a person, company, idea or agent
   * action. Append only: written only through ./ontologyEvents.ts and ./agentActions.ts.
   */
  ontologyEvents: HistoryCollection<StoredEvent>;
  /** Agents' suggestions, one record each, with their agent.* trail in ontologyEvents (./agentActions.ts writes them). */
  agentActions: HistoryCollection<AgentAction>;
  /** The settings log: every version of a brand's settings, kept whole (./settingsLog.ts writes them). */
  settingsVersions: VersionCollection<SettingsVersion>;
  /**
   * The brand's People and Company field lists, one document each (AUDIENCE_FIELDS_ENABLED). Read
   * only here: a list changes only with its settings version (./settingsLog.ts).
   */
  recordFieldLists: VersionCollection<RecordFieldListDoc>;
  /**
   * List entries (LISTS_ENABLED): one record in one list, with its stage and the list's own values.
   * Read only here: ./listEntries.ts writes them with their events. Erase and repoint reach them
   * whatever any switch says.
   */
  listEntries: ListEntryCollection<ListEntry>;
  /**
   * An archived field's count and erase (SETTINGS_ERASE_ENABLED), one per field with a fixed id
   * (src/lib/settings/eraseArchived.ts writes them): ids, counts and times only.
   */
  fieldEraseJobs: TenantCollection<FieldEraseJob>;
  /** Connected data (CONNECTORS_ENABLED): one record per connection, its secrets sealed (./dataConnections.ts writes them). */
  dataConnections: ConnectionRecords<DataConnection>;
  /** Each change to a connection, kept 90 days by a TTL on ttlAt (./dataConnections.ts writes them). */
  dataConnectionActivity: ActivityLog<DataConnectionActivity>;
  /**
   * Collected numbers (CONNECTORS_COLLECT_ENABLED): a connection's day, rolled and planning docs, by
   * fixed id, kept 90 days by a TTL on ttlAt (src/lib/connectors/snapshots.ts writes them).
   */
  metricSnapshots: TenantCollection<MetricSnapshot>;
  /**
   * What collected numbers suggest (CONNECTOR_SIGNALS_ENABLED): one row per connection, rule and
   * key, by fixed id, kept 30 days by a TTL on ttlAt (src/lib/connectors/signals/store.ts writes them).
   */
  dataSignals: TenantCollection<DataSignal>;
  /**
   * What an admin said to Vizzy about the business (ONBOARDING_ENABLED): one record per
   * conversation, words only, with what Vizzy learned from it (src/lib/onboarding/store.ts).
   */
  onboardingConversations: TenantCollection<OnboardingConversation>;
  /** What an admin kept of what Vizzy heard, each with the member's own words (src/lib/onboarding/store.ts). */
  businessFacts: TenantCollection<BusinessFact>;
  /**
   * Your figures (BRAND_FIGURES_ENABLED): totals counted from the brand's own product that an admin
   * approved for its articles, one record per figure and period (src/lib/brandFigures/store.ts).
   */
  brandFigures: TenantCollection<BrandFigure>;
  /**
   * Home's Your next action (NEXT_ACTION_CARD_ENABLED): one record per brand, the card Vizzy wrote
   * and the newest outcomes of its steps (./nextActionCards.ts and src/lib/nextAction/service.ts).
   */
  nextActionCards: TenantCollection<NextActionRecord>;
  /**
   * Journey emails in other languages (ASSET_TRANSLATIONS_ENABLED): one record per email and
   * language, its draft and its approved words (./translations.ts, src/lib/i18n/).
   */
  translations: TenantCollection<Translation>;
}

/**
 * Entry point for all tenant-scoped data access. Pass a request's
 * TenantContext; receive repositories that can only ever see this tenant's
 * data.
 *
 * Residency routing: `campaigns` and `signups` (the PII) live in the tenant's
 * REGIONAL database (selected from ctx.region); `tenant_users` (membership
 * metadata, no end-user PII) stays in the control-plane (default) database
 * alongside the `tenants` registry. In tests, inject a fake Firestore as the
 * second argument — it backs every collection.
 */
export function forTenant(
  ctx: TenantContext,
  db?: FirestoreLike,
): TenantRepositories {
  if (!ctx?.tenantId) {
    throw new TenantValidationError("TenantContext.tenantId is required");
  }
  if (!ctx.region) {
    // Non-defaulting on purpose: a silent default would write a tenant's data
    // into the wrong region's database and break residency invisibly.
    throw new TenantValidationError("TenantContext.region is required");
  }
  const regionalDb =
    db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const controlDb = db ?? (getDb() as unknown as FirestoreLike);
  const t = ctx.tenantId;
  return {
    campaigns: new TenantCollection<Campaign>(regionalDb, "campaigns", t),
    signups: new TenantCollection<Signup>(regionalDb, "signups", t),
    members: new TenantCollection<TenantUser>(controlDb, "tenant_users", t),
    // Email-hub data is campaign/marketing PII → regional DB, like signups.
    broadcasts: new TenantCollection<Broadcast>(regionalDb, "broadcasts", t),
    journeys: new TenantCollection<Journey>(regionalDb, "journeys", t),
    emailJobs: new TenantCollection<EmailJob>(regionalDb, "email_jobs", t),
    emailEvents: new TenantCollection<EmailEvent>(regionalDb, "email_events", t),
    emailSends: new TenantCollection<EmailSend>(regionalDb, "email_sends", t),
    widgetViewDays: new TenantCollection<WidgetViewDay>(regionalDb, "widget_view_days", t),
    productEventDays: new TenantCollection<ProductEventDay>(regionalDb, "product_event_days", t),
    // Opt-outs are keyed by email (marketing PII) → regional DB, like signups.
    emailSuppressions: new TenantCollection<EmailSuppression>(
      regionalDb,
      "email_suppressions",
      t,
    ),
    // Unified CRM PII → regional DB, like signups.
    contacts: new TenantCollection<Contact>(regionalDb, "contacts", t),
    companies: new TenantCollection<Company>(regionalDb, "companies", t),
    // Knowledge ingestion status tickets → regional DB (chunks live alongside,
    // in the campaigns/{id}/knowledge_bases subcollection).
    ingestionTickets: new TenantCollection<IngestionTicket>(
      regionalDb,
      "ingestion_tickets",
      t,
    ),
    workspaces: new TenantCollection<Workspace>(regionalDb, "workspaces", t),
    // Distribute queue: marketing content + scheduling metadata → regional DB,
    // like broadcasts/emailJobs.
    scheduledPosts: new TenantCollection<ScheduledPost>(
      regionalDb,
      "campaign_scheduled_posts",
      t,
    ),
    // Inbound social engagement PII → regional DB, like email_events.
    socialEvents: new TenantCollection<SocialEvent>(regionalDb, "social_events", t),
    socialEngaged: new TenantCollection<EngagedContact>(regionalDb, "social_engaged", t),
    // Brand Kit image registry: generated-content metadata (no end-user PII) →
    // regional DB, colocated with the workspaces/content it references.
    imageAssets: new TenantCollection<ImageAsset>(regionalDb, "image_assets", t),
    // Brand logos: brand-global metadata (no end-user PII) → regional DB, colocated with
    // the workspaces/content that reference them.
    logos: new TenantCollection<BrandLogo>(regionalDb, "brand_logos", t),
    // Brand fonts + assets: brand-global metadata (no end-user PII) → regional DB, colocated
    // with the workspaces/content that reference them, like logos.
    brandFonts: new TenantCollection<BrandFont>(regionalDb, "brand_fonts", t),
    brandAssets: new TenantCollection<BrandAsset>(regionalDb, "brand_assets", t),
    // Lifecycle: connected products and their end users' PII/events → regional DB,
    // like signups. The control-plane `connection_keys` lookup (no PII) lives in
    // src/lib/tenant/connectionKeys.ts.
    productConnections: new TenantCollection<ProductConnection>(
      regionalDb,
      "product_connections",
      t,
    ),
    repoAnalyses: new TenantCollection<RepoAnalysis>(regionalDb, "repo_analyses", t),
    whatsNewDrafts: new TenantCollection<WhatsNewDraft>(regionalDb, "whats_new_drafts", t),
    catalogRevisions: new TenantCollection<CatalogRevision>(regionalDb, "catalog_revisions", t),
    productUsers: new TenantCollection<ProductUser>(regionalDb, "product_users", t),
    productEvents: new TenantCollection<ProductEvent>(regionalDb, "product_events", t),
    connectionDiagnostics: new TenantCollection<ConnectionDiagnostics>(
      regionalDb,
      "connection_diagnostics",
      t,
    ),
    // Lifecycle runtime: journeys, versions, enrolments (end-user progress = PII
    // adjacent), webhook queue and counters → regional DB, with the product users.
    lifecycleJourneys: new TenantCollection<LifecycleJourney>(regionalDb, "lifecycle_journeys", t),
    lifecycleVersions: new TenantCollection<LifecycleVersion>(regionalDb, "lifecycle_versions", t),
    lifecycleEnrolments: new TenantCollection<LifecycleEnrolment>(regionalDb, "lifecycle_enrolments", t),
    waitlistEnrolments: new TenantCollection<WaitlistEnrolment>(regionalDb, "waitlist_enrolments", t),
    lifecycleWebhooks: new TenantCollection<LifecycleWebhook>(regionalDb, "lifecycle_webhooks", t),
    lifecycleCounters: new TenantCollection<LifecycleCounter>(regionalDb, "lifecycle_counters", t),
    lifecycleDrafts: new TenantCollection<AiDraft>(regionalDb, "lifecycle_drafts", t),
    // Invites tie a signup to a product sign-up (marketing PII-adjacent: an email
    // hash, no address) → regional DB, like signups.
    invites: new TenantCollection<Invite>(regionalDb, "invites", t),
    inviteWaves: new TenantCollection<InviteWave>(regionalDb, "invite_waves", t),
    // A plan is about one end user (their situation, in staff's words) → regional DB, with the person.
    personPlans: new TenantCollection<PersonPlan>(regionalDb, "person_plans", t),
    // A move names a product user and two people (ids only, no address): end-user data → regional DB, with them.
    personMoves: new TenantCollection<PersonMove>(regionalDb, "person_moves", t),
    // The brand map sits with the content it steers (programmes and their plans) → regional DB.
    brandMaps: new TenantCollection<BrandMapRecord>(regionalDb, "brand_maps", t),
    brandMapPages: new TenantCollection<BrandMapPage>(regionalDb, "brand_map_pages", t),
    brandMapGroups: new TenantCollection<BrandMapStoredRecord>(regionalDb, "brand_map_groups", t),
    brandMapSubjects: new TenantCollection<BrandMapStoredRecord>(regionalDb, "brand_map_subjects", t),
    brandMapQuestions: new TenantCollection<BrandMapStoredRecord>(regionalDb, "brand_map_questions", t),
    brandMapSituations: new TenantCollection<BrandMapStoredRecord>(regionalDb, "brand_map_situations", t),
    brandMapRuns: new TenantCollection<BrandMapStoredRecord>(regionalDb, "brand_map_runs", t),
    brandMapImports: new TenantCollection<BrandMapStoredRecord>(regionalDb, "brand_map_imports", t),
    // The brand strategy steers the same content as the brand map, and sits beside it → regional DB.
    brandStrategy: new TenantCollection<BrandStrategyRecord>(regionalDb, "brand_strategy", t),
    // A launch's voice chat themes name its sign-ups (ids only) → regional DB, with the sign-ups.
    voiceThemes: new TenantCollection<VoiceThemesDoc>(regionalDb, "voice_themes", t),
    // The content strategy plans the same articles, from the brand map and the strategy → regional DB.
    contentStrategy: new TenantCollection<ContentStrategyRecord>(regionalDb, "content_strategy", t),
    // A deck is the brand's own work about the business, drafted from the brand map and strategy beside it → regional DB.
    raiseDocs: new TenantCollection<RaiseDoc>(regionalDb, "raise_docs", t),
    // An investor's questions on their room page name them (a person id) and hold their words → regional DB, with them.
    roomQuestions: new TenantCollection<RoomQuestion>(regionalDb, "room_questions", t),
    // Counts only (a link's id and a period), kept beside the questions they cap → regional DB.
    roomCounters: new TenantCollection<RoomCounter>(regionalDb, "room_counters", t),
    // A message to a person names them (a person id) and holds the team's words to them → regional DB, with them.
    personMessages: new TenantCollection<PersonMessage>(regionalDb, "person_messages", t),
    // An article's author (a person's name, role and bio) sits with the articles → regional DB.
    brandAuthors: new TenantCollection<BrandAuthor>(regionalDb, "brand_authors", t),
    // A press contact is a person's name, email address and phone number → regional DB, with the releases they end.
    pressDetails: new TenantCollection<PressDetails>(regionalDb, "press_details", t),
    // The brand's first-hand notes may name its customers → regional DB, with the content they inform.
    brandNotes: new TenantCollection<BrandNote>(regionalDb, "brand_notes", t),
    brandSkills: new TenantCollection<BrandSkill>(regionalDb, "brand_skills", t),
    brandSkillVersions: new TenantCollection<BrandSkillVersion>(regionalDb, "brand_skill_versions", t),
    brandSkillUses: new TenantCollection<BrandSkillUse>(regionalDb, "brand_skill_uses", t),
    // How a brand's own team wants its coding agents to work, no end-user PII → regional DB, like its skills.
    workRules: new TenantCollection<WorkRule>(regionalDb, "work_rules", t),
    // A launch's site key (a sealed secret, no end-user PII) sits with its launch → regional DB.
    // The control-plane `launch_keys` lookup lives in src/lib/tenant/launchKeys.ts.
    // The control-plane `page_keys` lookup lives in src/lib/tenant/pageKeys.ts.
    siteKeys: new TenantCollection<SiteKey>(regionalDb, "launch_site_keys", t),
    pageKeys: new TenantCollection<PageKey>(regionalDb, "launch_page_keys", t),
    // A test sign-up holds what someone typed into a test form, for a day → regional DB, like signups.
    testSignups: new TenantCollection<TestSignup>(regionalDb, "test_signups", t),
    // The pages that carry a launch's waitlist (an address, no end-user PII) sit with the launch → regional DB.
    launchPages: new TenantCollection<LaunchPage>(regionalDb, "launch_pages", t),
    // An idea's page and its versions: the brand's own words for the idea, no end-user PII, kept
    // with the launch it shows → regional DB.
    sitePages: new TenantCollection<SitePage>(regionalDb, "site_pages", t),
    sitePageVersions: new TenantCollection<SitePageVersion>(regionalDb, "site_page_versions", t),
    // A page built elsewhere for an idea, its file names and checks, no end-user PII → regional DB, with the launch.
    builtPages: new TenantCollection<BuiltPage>(regionalDb, "built_pages", t),
    // What a brand learns about its competitors (their public pages, no end-user PII) sits with
    // the content it informs → regional DB, like the brand map.
    competitors: new TenantCollection<Competitor>(regionalDb, "competitors", t),
    competitorPages: new TenantCollection<CompetitorPagesChunk>(regionalDb, "competitor_pages", t),
    competitorPosts: new TenantCollection<CompetitorPost>(regionalDb, "competitor_posts", t),
    competitorChanges: new TenantCollection<CompetitorChange>(regionalDb, "competitor_changes", t),
    competitorArticles: new TenantCollection<CompetitorArticle>(regionalDb, "competitor_articles", t),
    // The public sites in the brand's field it watches, and the titles and addresses of their
    // posts (no end-user PII), sit with the content they inform → regional DB, like competitors.
    publishers: new TenantCollection<Publisher>(regionalDb, "publishers", t),
    publisherDays: new TenantCollection<PublisherDay>(regionalDb, "publisher_days", t),
    publisherArticles: new TenantCollection<PublisherArticle>(regionalDb, "publisher_articles", t),
    // Public sites suggested to the brand, with counts, and those it dismissed: beside its publishers.
    pressSignals: new TenantCollection<PressSignals>(regionalDb, "press_signals", t),
    // Public search results for the brand's questions (no end-user PII) sit with the content they
    // inform → regional DB, like competitors and the brand map.
    brandSignals: new TenantCollection<BrandSignal>(regionalDb, "brand_signals", t),
    // What the brand's people kept, skipped and moved while planning: brand content → regional DB.
    autopilotLearned: new TenantCollection<LearnedEntry>(regionalDb, "autopilot_learned", t),
    nextUp: new TenantCollection<NextUpDoc>(regionalDb, "next_up", t),
    autopilotRuns: new TenantCollection<AutopilotRun>(regionalDb, "autopilot_runs", t),
    // What the brand used of paid resources this month: counts only, beside the work that used them.
    usageMeters: new TenantCollection<UsageMeterDoc>(regionalDb, "usage_meters", t),
    // The learning loops' counts and pointers: no words and no person, beside the work they count.
    loopDays: new TenantCollection<LoopDayDoc>(regionalDb, "loop_days", t),
    // The brand's one number each week, with what went out by its title: regional, beside that work.
    resultWeeks: new TenantCollection<ResultWeekDoc>(regionalDb, "result_weeks", t),
    // Found live's working state about the brand's own site and articles: regional, beside them.
    liveWatch: new TenantCollection<LiveWatchDoc>(regionalDb, "live_watch", t),
    liveWatchSeen: new TenantCollection<LiveWatchSeen>(regionalDb, "live_watch_seen", t),
    freshnessWatch: new TenantCollection<FreshnessWatchDoc>(regionalDb, "freshness_watch", t),
    articleVersions: new TenantCollection<ArticleVersionsDoc>(regionalDb, "article_versions", t),
    aiOriginals: new TenantCollection<AiOriginalDoc>(regionalDb, "ai_originals", t),
    aiDrafts: new TenantCollection<AiDraftDoc>(regionalDb, "ai_drafts", t),
    articleReviews: new TenantCollection<ArticleReviewDoc>(regionalDb, "article_reviews", t),
    refreshRecords: new TenantCollection<RefreshRecord>(regionalDb, "refresh_records", t),
    articleResults: new TenantCollection<ArticleResult>(regionalDb, "article_results", t),
    // A person's history and agents' suggestions are personal: regional, beside the person.
    ontologyEvents: new TenantCollection<StoredEvent>(regionalDb, "ontology_events", t),
    agentActions: new TenantCollection<AgentAction>(regionalDb, "agent_actions", t),
    settingsVersions: new TenantCollection<SettingsVersion>(regionalDb, "settings_versions", t),
    recordFieldLists: new TenantCollection<RecordFieldListDoc>(regionalDb, "record_field_lists", t),
    // A record in a list, with its stage and values: personal, regional beside the person.
    listEntries: new TenantCollection<ListEntry>(regionalDb, "list_entries", t),
    // An erase of a field's values runs where the values are kept → regional DB.
    fieldEraseJobs: new TenantCollection<FieldEraseJob>(regionalDb, "field_erase_jobs", t),
    // A connection holds a brand's sealed tokens and settings, kept in its region beside the data
    // it reads; its activity names team members by id only. Both regional, like launch_site_keys.
    dataConnections: new TenantCollection<DataConnection>(regionalDb, "data_connections", t),
    dataConnectionActivity: new TenantCollection<DataConnectionActivity>(regionalDb, "data_connection_activity", t),
    // Numbers collected from a brand's connections, with Search Console's searches and page paths
    // (Google's aggregates, decision 37): regional, beside the connection that read them.
    metricSnapshots: new TenantCollection<MetricSnapshot>(regionalDb, "metric_snapshots", t),
    // What those numbers suggest, with the search words or page path it fired on: regional too.
    dataSignals: new TenantCollection<DataSignal>(regionalDb, "data_signals", t),
    // People's own words about the business, and what was kept of them: regional, like brand notes.
    onboardingConversations: new TenantCollection<OnboardingConversation>(regionalDb, "onboarding_conversations", t),
    businessFacts: new TenantCollection<BusinessFact>(regionalDb, "business_facts", t),
    // Totals of a brand's product, with who approved each one by id: regional, beside the articles.
    brandFigures: new TenantCollection<BrandFigure>(regionalDb, "brand_figures", t),
    // The card can hold the founder's words (its lines, a dismissal's reason): regional, beside the facts.
    nextActionCards: new TenantCollection<NextActionRecord>(regionalDb, "next_action_cards", t),
    // A brand's own email words in another language: regional, beside the journeys they translate.
    translations: new TenantCollection<Translation>(regionalDb, "translations", t),
  };
}
