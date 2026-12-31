import type { TenantRole } from "@/lib/types/tenantUser";
import type { Region } from "@/lib/types/tenant";

/**
 * The verified identity a request operates under. CRITICAL: `tenantId` and
 * `region` are always derived server-side — from the verified host→tenant
 * mapping (public endpoints) or a verified ID-token claim (admin portal). They
 * must NEVER be taken from a request body or query string.
 */
export interface TenantContext {
  tenantId: string;
  /** Data-residency region — selects the regional Firestore database. */
  region: Region;
  userId?: string;
  role?: TenantRole;
  /**
   * The verified admin's email + whether the provider verified it. Carried from
   * the session cookie for the domain-ownership email-match fast-path (see
   * src/lib/domains/ownership.ts). Present only on admin (idtoken) contexts.
   */
  email?: string;
  emailVerified?: boolean;
  /**
   * How the tenant was established, for auditing. `agent` = reconstructed from a
   * signed capability token minted by the verified admin-chat proxy and echoed
   * back by an agent tool (see src/lib/canvas/auth.ts). `api_key` = resolved from a
   * product connection's key id AFTER its secret checked out (see
   * src/lib/connect/connectionAuth.ts). `work_key` = a person's Work key, AFTER its secret checked
   * out and the person's place on the brand's team was read live (see src/lib/work/keys/auth.ts):
   * it carries the person's user id and role, and never an address.
   */
  source: "host" | "tenant_param" | "idtoken" | "system" | "agent" | "api_key" | "work_key";
}

/**
 * A minimal STRUCTURAL view of the Firestore API surface this layer consumes.
 * The real firebase-admin `Firestore` satisfies it at runtime; tests inject an
 * in-memory fake that implements exactly this interface — so the isolation
 * invariants are proven without a live database.
 */
export type WhereOp =
  | "<"
  | "<="
  | "=="
  | "!="
  | ">="
  | ">"
  | "array-contains"
  | "in"
  | "array-contains-any"
  | "not-in";
export type OrderDir = "asc" | "desc";

export interface DocSnapLike {
  readonly id: string;
  readonly exists: boolean;
  /** When the server read it, by its own clock. */
  readonly readTime?: { toMillis(): number };
  data(): Record<string, unknown> | undefined;
}
export interface QueryDocLike {
  readonly id: string;
  data(): Record<string, unknown>;
}
export interface QuerySnapLike {
  readonly empty: boolean;
  readonly size: number;
  readonly docs: QueryDocLike[];
}
export interface AggregateSnapLike {
  data(): { count: number };
}
export interface AggregateQueryLike {
  get(): Promise<AggregateSnapLike>;
}
/** An aggregation's answer, by the names its spec gave: a sum is a number, an average may be null. */
export interface AggregateSpecQueryLike {
  get(): Promise<{ data(): Record<string, number | null> }>;
}
export interface QueryLike {
  where(field: string, op: WhereOp, value: unknown): QueryLike;
  orderBy(field: string, dir?: OrderDir): QueryLike;
  limit(n: number): QueryLike;
  /** Cursor pagination: values aligned to the active orderBy() fields. */
  startAfter(...values: unknown[]): QueryLike;
  /** Read only these fields of each document (a projection). Optional: not every fake has it. */
  select?(...fields: string[]): QueryLike;
  get(): Promise<QuerySnapLike>;
  count(): AggregateQueryLike;
  /**
   * Firestore's aggregation, with firebase-admin's `AggregateField` values (`AggregateField.sum`),
   * answered from index entries. Optional: not every fake has it, and a caller falls back.
   */
  aggregate?(spec: Record<string, unknown>): AggregateSpecQueryLike;
}
export interface DocRefLike {
  readonly id: string;
  get(): Promise<DocSnapLike>;
  /** Atomic create — rejects with ALREADY_EXISTS if the document already exists. */
  create(data: Record<string, unknown>): Promise<unknown>;
  /** With `merge`, nested maps are merged into what is stored (FieldValue.increment adds to a number). */
  set(data: Record<string, unknown>, opts?: { merge?: boolean }): Promise<unknown>;
  update(data: Record<string, unknown>): Promise<unknown>;
  delete(): Promise<unknown>;
}
export interface CollectionLike extends QueryLike {
  doc(id?: string): DocRefLike;
  /**
   * Every document in the collection, whoever's it is, and every id that has only subcollections left
   * because its document was deleted. Optional: not every fake has it.
   */
  listDocuments?(): Promise<Array<Pick<DocRefLike, "id">>>;
}
/**
 * The subset of a Firestore transaction the repository uses. Mirrors firebase-admin:
 * ALL reads must precede writes; writes are buffered and applied atomically on commit,
 * and the whole function re-runs on a contention conflict. Read the FRESHEST doc state
 * inside the transaction — that is what makes a claim/mutate race-safe.
 */
export interface TransactionLike {
  get(ref: DocRefLike): Promise<DocSnapLike>;
  create(ref: DocRefLike, data: Record<string, unknown>): void;
  set(ref: DocRefLike, data: Record<string, unknown>): void;
  update(ref: DocRefLike, data: Record<string, unknown>): void;
  delete(ref: DocRefLike): void;
}
export interface FirestoreLike {
  collection(name: string): CollectionLike;
  runTransaction<T>(updateFn: (txn: TransactionLike) => Promise<T>): Promise<T>;
}

/**
 * A database that reads several documents in one round trip (firebase-admin's `getAll`, and the
 * test fake's). Not part of FirestoreLike, whose fakes needn't have it: a reader checks for it and
 * falls back to one `get` each. Missing documents come back with `exists: false`.
 */
export interface GetAllLike {
  getAll(...refs: DocRefLike[]): Promise<DocSnapLike[]>;
}

// ── Vector search (knowledge_bases subcollection) ────────────────────────────
// A minimal STRUCTURAL view of Firestore's native vector-search surface. The
// real CollectionReference.findNearest(...) satisfies it; tests inject a fake
// that returns a controlled snapshot. Kept separate from FirestoreLike because
// vector search only applies to the knowledge_bases subcollection and the fake
// used by the isolation suite does not model it.
export type VectorDistanceMeasure = "COSINE" | "EUCLIDEAN" | "DOT_PRODUCT";
export interface VectorQueryOptionsLike {
  /** Document field holding the FieldValue.vector() embedding. */
  vectorField: string;
  /** The query embedding to find neighbours of. */
  queryVector: number[];
  limit: number;
  distanceMeasure: VectorDistanceMeasure;
  /** Optional output field the computed distance is written into on each result. */
  distanceResultField?: string;
  /** Optional max distance — neighbours beyond it are dropped. */
  distanceThreshold?: number;
}
export interface VectorQueryLike {
  get(): Promise<QuerySnapLike>;
}
/**
 * A collection ref (or pre-filtered query) that supports a K-nearest-neighbour
 * vector query. `where()` returns the same shape so a retrieval can pre-filter
 * before findNearest (e.g. `.where("topic","==",t).findNearest(...)`) — requires
 * a matching composite vector index. The real Firestore CollectionReference/Query
 * satisfies this structurally; the test fake implements it.
 */
export interface KnowledgeCollectionLike {
  where(field: string, op: WhereOp, value: unknown): KnowledgeCollectionLike;
  findNearest(opts: VectorQueryOptionsLike): VectorQueryLike;
}
