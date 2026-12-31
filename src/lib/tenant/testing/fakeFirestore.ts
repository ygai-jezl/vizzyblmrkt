import { FieldValue } from "firebase-admin/firestore";
import type {
  AggregateQueryLike,
  AggregateSpecQueryLike,
  CollectionLike,
  DocRefLike,
  DocSnapLike,
  FirestoreLike,
  OrderDir,
  QueryLike,
  QuerySnapLike,
  TransactionLike,
  WhereOp,
} from "../types";

/** A fake doc ref carries a stable version key so runTransaction can detect writes. */
type VersionedDocRef = DocRefLike & { readonly _vkey: string };

/**
 * In-memory Firestore that implements exactly the structural surface the tenant
 * repository consumes. Lets the isolation invariants be proven in fast unit
 * tests with no emulator. NOT for production use.
 */

type Doc = Record<string, unknown>;
type Row = { id: string; data: Doc };

// Approximates Firestore matching. Notably: a document whose field is ABSENT
// (undefined) is excluded by every operator except a literal `== undefined`,
// matching real Firestore (which only returns docs that contain the field).
// This is an approximation only — it does NOT model cross-type ordering.
function matchOp(actual: unknown, op: WhereOp, expected: unknown): boolean {
  if (actual === undefined && op !== "==") return false;
  switch (op) {
    case "==":
      return actual === expected;
    case "!=":
      return actual !== expected;
    case ">":
      return (actual as number) > (expected as number);
    case ">=":
      return (actual as number) >= (expected as number);
    case "<":
      return (actual as number) < (expected as number);
    case "<=":
      return (actual as number) <= (expected as number);
    case "array-contains":
      return Array.isArray(actual) && actual.includes(expected);
    case "in":
      return Array.isArray(expected) && expected.includes(actual);
    case "not-in":
      return Array.isArray(expected) && !expected.includes(actual);
    case "array-contains-any":
      return (
        Array.isArray(actual) &&
        Array.isArray(expected) &&
        expected.some((e) => actual.includes(e))
      );
    default:
      return false;
  }
}

/** Mirror firebase-admin's ignoreUndefinedProperties: drop undefined-valued keys. */
function stripUndefined(data: Doc): Doc {
  return Object.fromEntries(
    Object.entries(data).filter(([, v]) => v !== undefined),
  );
}

const isDeleteSentinel = (v: unknown) => v instanceof FieldValue && v.isEqual(FieldValue.delete());

/** FieldValue.increment(n): its amount, or null for anything else. */
function incrementOf(v: unknown): number | null {
  if (!(v instanceof FieldValue)) return null;
  const t = v as unknown as { methodName?: string; operand?: unknown };
  return t.methodName === "FieldValue.increment" && typeof t.operand === "number" ? t.operand : null;
}

/**
 * set(data, { merge: true }), like Firestore's: nested maps merge into what is stored, an
 * increment adds to the stored number (0 when there is none), anything else replaces it. An
 * empty map replaces what is stored with {}, as Firestore's does: @google-cloud/firestore puts an
 * explicitly written empty map in the update mask as a field of its own (DocumentMask.fromObject).
 */
function mergeInto(cur: Doc | undefined, data: Doc): Doc {
  const next: Doc = { ...(cur ?? {}) };
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    const add = incrementOf(value);
    if (add !== null) {
      const was = next[key];
      next[key] = (typeof was === "number" ? was : 0) + add;
    } else if (value && typeof value === "object" && !Array.isArray(value) && !(value instanceof FieldValue) && Object.getPrototypeOf(value) === Object.prototype) {
      const was = next[key];
      next[key] = Object.keys(value).length === 0 ? {} : mergeInto(was && typeof was === "object" && !Array.isArray(was) ? (was as Doc) : {}, value as Doc);
    } else {
      put(next, key, value);
    }
  }
  return next;
}

/** Store `value` at `key`, or remove the field when it's FieldValue.delete() (as Firestore does). */
function put(obj: Doc, key: string, value: unknown): void {
  if (isDeleteSentinel(value)) delete obj[key];
  else obj[key] = value;
}

/**
 * update() semantics, like Firestore's: a key with dots is a FIELD PATH ("graph.nodes"
 * replaces the nested `nodes` of `graph`, leaving its siblings alone); other keys
 * replace the top-level field. (set() never interprets dots, in Firestore or here.)
 */
function applyUpdate(cur: Doc, data: Doc): Doc {
  const next: Doc = { ...cur };
  for (const [key, value] of Object.entries(data)) {
    if (!key.includes(".")) {
      put(next, key, value);
      continue;
    }
    const parts = key.split(".");
    let obj: Doc = next;
    for (const part of parts.slice(0, -1)) {
      const child = obj[part];
      obj[part] = child && typeof child === "object" && !Array.isArray(child) ? { ...(child as Doc) } : {};
      obj = obj[part] as Doc;
    }
    put(obj, parts[parts.length - 1]!, value);
  }
  return next;
}

class FakeQuery implements QueryLike {
  constructor(
    protected store: Map<string, Doc>,
    protected filters: Array<[string, WhereOp, unknown]> = [],
    protected orders: Array<[string, OrderDir]> = [],
    protected lim?: number,
    protected after?: unknown[],
    protected fields?: string[],
  ) {}

  /** A field's value for ordering and cursors; "__name__" is the document id, as in Firestore. */
  private static valueOf(r: Row, field: string): unknown {
    return field === "__name__" ? r.id : r.data[field];
  }

  /** A filter's value: the document id for "__name__", else the field at its path. */
  private static filterValue(r: Row, field: string): unknown {
    return field === "__name__" ? r.id : FakeQuery.atPath(r.data, field);
  }

  /** A filter's field: a dotted name is a path into nested maps, as Firestore reads it. */
  private static atPath(data: Doc, field: string): unknown {
    if (field in data || !field.includes(".")) return data[field];
    let v: unknown = data;
    for (const part of field.split(".")) {
      if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
      v = (v as Doc)[part];
    }
    return v;
  }

  /**
   * A projection, as Firestore's select() reads it: each named field path, a dotted one into nested
   * maps (`fields.fld_x` keeps only that key of `fields`). A path the row doesn't have is left out.
   */
  private static project(data: Doc, fields: readonly string[]): Doc {
    const out: Doc = {};
    for (const path of fields) {
      const parts = path.split(".");
      let from: unknown = data;
      for (const part of parts) from = from && typeof from === "object" && !Array.isArray(from) ? (from as Doc)[part] : undefined;
      if (from === undefined) continue;
      let to = out;
      for (const part of parts.slice(0, -1)) {
        const child = to[part];
        to[part] = child && typeof child === "object" && !Array.isArray(child) ? child : {};
        to = to[part] as Doc;
      }
      to[parts[parts.length - 1]!] = from;
    }
    return out;
  }

  where(field: string, op: WhereOp, value: unknown): QueryLike {
    return new FakeQuery(
      this.store,
      [...this.filters, [field, op, value]],
      this.orders,
      this.lim,
      this.after,
      this.fields,
    );
  }

  orderBy(field: string, dir: OrderDir = "asc"): QueryLike {
    return new FakeQuery(
      this.store,
      this.filters,
      [...this.orders, [field, dir]],
      this.lim,
      this.after,
      this.fields,
    );
  }

  limit(n: number): QueryLike {
    return new FakeQuery(this.store, this.filters, this.orders, n, this.after, this.fields);
  }

  startAfter(...values: unknown[]): QueryLike {
    return new FakeQuery(this.store, this.filters, this.orders, this.lim, values, this.fields);
  }

  select(...fields: string[]): QueryLike {
    return new FakeQuery(this.store, this.filters, this.orders, this.lim, this.after, fields);
  }

  protected rows(): Row[] {
    let rows: Row[] = [...this.store.entries()].map(([id, data]) => ({
      id,
      data,
    }));
    for (const [field, op, value] of this.filters) {
      rows = rows.filter((r) => matchOp(FakeQuery.filterValue(r, field), op, value));
    }
    // Real Firestore excludes any document missing an ordered field.
    for (const [field] of this.orders) {
      rows = rows.filter((r) => FakeQuery.valueOf(r, field) !== undefined);
    }
    for (const [field, dir] of [...this.orders].reverse()) {
      rows = [...rows].sort((a, b) => {
        const av = FakeQuery.valueOf(a, field) as number | string;
        const bv = FakeQuery.valueOf(b, field) as number | string;
        const c = av < bv ? -1 : av > bv ? 1 : 0;
        return dir === "asc" ? c : -c;
      });
    }
    // Cursor: keep only rows that sort strictly AFTER the supplied tuple
    // (aligned to orderBy), matching firebase-admin startAfter() semantics.
    if (this.after) {
      const cursor = this.after;
      rows = rows.filter((r) => {
        for (let i = 0; i < this.orders.length; i++) {
          const [field, dir] = this.orders[i]!;
          const av = FakeQuery.valueOf(r, field) as number | string;
          const bv = cursor[i] as number | string;
          const c = av < bv ? -1 : av > bv ? 1 : 0;
          if (c !== 0) return (dir === "asc" ? c : -c) > 0;
        }
        return false; // exactly equal to the cursor → excluded
      });
    }
    if (this.lim != null) rows = rows.slice(0, this.lim);
    return rows;
  }

  async get(): Promise<QuerySnapLike> {
    const rows = this.rows();
    return {
      empty: rows.length === 0,
      size: rows.length,
      docs: rows.map((r) => ({
        id: r.id,
        data: () => (this.fields ? FakeQuery.project(r.data, this.fields) : r.data),
      })),
    };
  }

  count(): AggregateQueryLike {
    return {
      get: async () => ({ data: () => ({ count: this.rows().length }) }),
    };
  }

  /**
   * firebase-admin's `AggregateField.count()`, `.sum(field)` and `.average(field)`, as Firestore
   * answers them: a sum or average over the numbers only (an average of none is null). The field
   * is the one `AggregateField` was given, which it keeps as `_field` (firebase-admin 13);
   * fakeFirestore.test.ts reads it from the real class, so a change there fails loudly.
   */
  aggregate(spec: Record<string, unknown>): AggregateSpecQueryLike {
    return {
      get: async () => {
        const rows = this.rows();
        const out: Record<string, number | null> = {};
        for (const [name, f] of Object.entries(spec)) {
          const a = f as { aggregateType?: unknown; _field?: unknown };
          if (a.aggregateType === "count") {
            out[name] = rows.length;
            continue;
          }
          if (typeof a._field !== "string") throw new Error(`fake aggregate: ${name} names no field`);
          const nums = rows.map((r) => FakeQuery.atPath(r.data, a._field as string)).filter((v): v is number => typeof v === "number");
          if (a.aggregateType === "sum") out[name] = nums.reduce((x, y) => x + y, 0);
          else if (a.aggregateType === "avg") out[name] = nums.length ? nums.reduce((x, y) => x + y, 0) / nums.length : null;
          else throw new Error(`fake aggregate: ${String(a.aggregateType)} isn't one`);
        }
        return { data: () => out };
      },
    };
  }
}

let autoIdSeq = 0;

class FakeCollection extends FakeQuery implements CollectionLike {
  constructor(
    store: Map<string, Doc>,
    private readonly colName: string,
    private readonly owner: FakeFirestore,
  ) {
    super(store);
  }

  /** firebase-admin's listDocuments: the documents here, and the deleted ones that still have something under them. */
  async listDocuments(): Promise<DocRefLike[]> {
    const under = [...this.owner.cols].filter(([name, docs]) => name.startsWith(`${this.colName}/`) && docs.size > 0).map(([name]) => name.slice(this.colName.length + 1).split("/")[0]!);
    return [...new Set([...this.store.keys(), ...under])].map((id) => this.doc(id));
  }

  doc(id?: string): DocRefLike {
    const store = this.store;
    const owner = this.owner;
    const docId = id ?? `auto_${(autoIdSeq += 1)}`; // never reused, even after deletes
    const colName = this.colName;
    const vkey = `${colName}::${docId}`;
    const bump = () => owner._bumpVersion(vkey);
    /** A plain write may be turned down here. One of a transaction's own was asked about when it went in. */
    const ask = () => owner._ask(`${colName}/${docId}`);
    const ref: VersionedDocRef = {
      id: docId,
      _vkey: vkey,
      async get(): Promise<DocSnapLike> {
        if (owner.getFails?.(colName, docId)) throw Object.assign(new Error(`UNAVAILABLE: get() of ${docId} turned down`), { code: 14 });
        const data = store.get(docId);
        const at = owner.readsAt?.();
        return { id: docId, exists: store.has(docId), data: () => data, ...(at === undefined ? {} : { readTime: { toMillis: () => at } }) };
      },
      async create(data: Doc) {
        ask();
        const wait = owner.createWaits?.(colName, docId);
        if (wait) await wait;
        if (owner.createFails?.(colName, docId)) throw Object.assign(new Error(`UNAVAILABLE: create() of ${docId} turned down`), { code: 14 });
        if (store.has(docId)) {
          throw Object.assign(new Error(`ALREADY_EXISTS: ${docId}`), { code: 6 });
        }
        store.set(docId, stripUndefined(data));
        bump();
      },
      async set(data: Doc, opts?: { merge?: boolean }) {
        ask();
        store.set(docId, opts?.merge ? mergeInto(store.get(docId), data) : stripUndefined(data));
        bump();
      },
      async update(data: Doc) {
        ask();
        const cur = store.get(docId);
        // As Firestore does: NOT_FOUND (gRPC code 5), never a create.
        if (!cur) throw Object.assign(new Error(`NOT_FOUND: update() on missing doc ${docId}`), { code: 5 });
        // firebase-admin refuses this before it sends anything.
        if (!Object.keys(data).length) throw new Error("At least one field must be updated.");
        store.set(docId, stripUndefined(applyUpdate(cur, data)));
        bump();
      },
      async delete() {
        ask();
        store.delete(docId);
        bump();
      },
    };
    return ref;
  }
}

export class FakeFirestore implements FirestoreLike {
  readonly cols = new Map<string, Map<string, Doc>>();
  /** Per-document write counter, keyed `${collection}::${id}` — powers optimistic
   *  concurrency in runTransaction (a read records the version; commit aborts if it
   *  changed). Bumped by every write, transactional or not. */
  private readonly versions = new Map<string, number>();
  /**
   * TEST HOOK: a one-shot callback fired inside the NEXT runTransaction, after its
   * reads but before commit. Use it to inject a concurrent writer and exercise the
   * abort/retry path (proves exactly-once). Cleared after it fires once.
   */
  onBeforeCommit?: () => Promise<void> | void;
  /**
   * TEST HOOK: the NEXT transaction that writes goes in and its answer is lost, so its function runs
   * again and sees its own write, as firebase-admin does after UNKNOWN or UNAVAILABLE. What this
   * runs, if anything, happens in between. Cleared after it fires once.
   */
  answerLost?: () => Promise<void> | void;
  /**
   * TEST HOOK: a plain (non-transactional) create() in a collection throws, as a write the
   * database turned down (UNAVAILABLE), whenever this says so for its collection and id.
   */
  createFails?: (collection: string, id: string) => boolean;
  /** TEST HOOK: the time a plain doc get() says the server read it at. Without it, it doesn't say. */
  readsAt?: () => number;
  /** TEST HOOK: a plain doc get() throws (UNAVAILABLE) whenever this says so for its collection and id. */
  getFails?: (collection: string, id: string) => boolean;
  /**
   * TEST HOOK: a plain (non-transactional) create() in a collection waits for the promise this
   * gives for its collection and id before it writes, as a slow regional write.
   */
  createWaits?: (collection: string, id: string) => Promise<void> | null | undefined;
  /**
   * TEST HOOK: a write is turned down (UNAVAILABLE) before any of it goes in, whenever this says so.
   * It is asked once for each plain create, set, update or delete, and once for a whole transaction.
   */
  writeFails?: () => boolean;
  private committing = false;
  /** Commits are serialised, so a commit's conflict check and its writes are atomic (as in Firestore). */
  private commitChain: Promise<void> = Promise.resolve();

  /** How many times each collection was opened: a test can prove a path read nothing it was handed. */
  private readonly opened = new Map<string, number>();

  collection(name: string): CollectionLike {
    this.opened.set(name, (this.opened.get(name) ?? 0) + 1);
    return new FakeCollection(this.mapFor(name), name, this);
  }

  /** How many reads or writes went to a collection since the fake was made (each opens it once). */
  collectionCalls(name: string): number {
    return this.opened.get(name) ?? 0;
  }

  /** How many getAll round trips were made, and how many documents each asked for. */
  readonly getAllCalls: number[] = [];

  /** firebase-admin's getAll: several documents in one round trip, in the order asked. */
  async getAll(...refs: DocRefLike[]): Promise<DocSnapLike[]> {
    this.getAllCalls.push(refs.length);
    return Promise.all(refs.map((r) => r.get()));
  }

  /** @internal — bump a document's version (called by fake doc refs on write). */
  _bumpVersion(key: string): void {
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
  }

  /** @internal: throws when `writeFails` turns this write down. */
  _ask(what: string): void {
    if (!this.committing && this.writeFails?.()) throw Object.assign(new Error(`UNAVAILABLE: write of ${what} turned down`), { code: 14 });
  }

  private versionOf(key: string): number {
    return this.versions.get(key) ?? 0;
  }

  /**
   * Approximates firebase-admin runTransaction: buffers writes, applies them
   * atomically on commit, and re-runs the function (up to a cap) when any document
   * it READ was written by someone else in the meantime (optimistic concurrency).
   * Single-threaded, so genuine interleaving is simulated via `onBeforeCommit`.
   */
  async runTransaction<R>(fn: (txn: TransactionLike) => Promise<R>): Promise<R> {
    const MAX_ATTEMPTS = 8;
    let lastConflict: unknown;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const reads = new Map<string, number>();
      const writes: Array<() => Promise<void>> = [];
      const txn: TransactionLike = {
        get: async (ref) => {
          const key = (ref as Partial<VersionedDocRef>)._vkey;
          if (typeof key !== "string") {
            // A re-wrapped/decorated ref that dropped _vkey would collapse every doc
            // into one version bucket → nonsense conflict detection. Fail loudly
            // instead of silently reporting a green-but-meaningless transaction test.
            throw new Error(
              "FakeFirestore.runTransaction: txn.get() needs a ref from this fake's collection().doc() (missing _vkey — a wrapper must preserve it)",
            );
          }
          // One read twice is held to what it was the first time: a write between the two is a conflict.
          if (!reads.has(key)) reads.set(key, this.versionOf(key));
          return ref.get();
        },
        create: (ref, data) => void writes.push(() => ref.create(data).then(() => {})),
        set: (ref, data) => void writes.push(() => ref.set(data).then(() => {})),
        update: (ref, data) => void writes.push(() => ref.update(data).then(() => {})),
        delete: (ref) => void writes.push(() => ref.delete().then(() => {})),
      };
      const result = await fn(txn);
      // Simulate a concurrent writer landing between our reads and our commit.
      const hook = this.onBeforeCommit;
      if (hook) {
        this.onBeforeCommit = undefined;
        await hook();
      }
      let release!: () => void;
      const previous = this.commitChain;
      this.commitChain = new Promise<void>((r) => (release = r));
      await previous;
      try {
        const conflicted = [...reads].some(([key, v]) => this.versionOf(key) !== v);
        if (conflicted) {
          lastConflict = Object.assign(new Error("ABORTED: transaction contention"), { code: 10 });
          continue; // re-run the function against fresh state
        }
        if (writes.length) this._ask("a transaction");
        for (const apply of writes) {
          // Each begins its write before it gives way, so a plain write meanwhile is still asked about.
          this.committing = true;
          const going = apply();
          this.committing = false;
          await going;
        }
        if (!this.answerLost || !writes.length) return result;
      } finally {
        release();
      }
      const between = this.answerLost;
      this.answerLost = undefined;
      await between();
    }
    throw lastConflict ?? Object.assign(new Error("ABORTED: transaction contention"), { code: 10 });
  }

  private mapFor(name: string): Map<string, Doc> {
    let m = this.cols.get(name);
    if (!m) {
      m = new Map();
      this.cols.set(name, m);
    }
    return m;
  }

  /** Seed a raw document, bypassing the repository (simulates other tenants). */
  seed(collection: string, id: string, data: Doc): void {
    this.mapFor(collection).set(id, data);
  }

  /** Read a raw document, bypassing the repository (to assert what was stored). */
  raw(collection: string, id: string): Doc | undefined {
    return this.cols.get(collection)?.get(id);
  }

  /** All documents in a collection (to assert appends, e.g. audit rows). */
  dump(collection: string): Doc[] {
    return Array.from(this.cols.get(collection)?.values() ?? []);
  }

  /** How many times a document was written (create/set/update/delete). Lets a test
   *  assert a contended doc was mutated EXACTLY once, i.e. no losing writer applied. */
  writeCountFor(collection: string, id: string): number {
    return this.versions.get(`${collection}::${id}`) ?? 0;
  }
}
