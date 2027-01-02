import { z } from "zod";

/**
 * Brand search: the shapes shared by the indexer, the store (src/lib/tenant/searchIndex.ts, the
 * only code that touches the search databases), the query and the screens.
 *
 * People's words (sign-up answers, AI conversations, comments, contacts) are NOT one of
 * SEARCH_KINDS: they wait for the data processing agreement to cover a new store of personal data.
 * The one exception is PEOPLE_SEARCH_KINDS, kept apart from SEARCH_KINDS so nothing that reads
 * SEARCH_KINDS (Vizzy's search, the readers by meaning) ever sees it. NAMED_SEARCH_KINDS (what the
 * press wrote) are kept apart the same way, for the readers that name them.
 */

/** What a brand wrote, by kind. The order is the order the Search panel lists them in. */
export const SEARCH_KINDS = [
  "article",
  "newsletter",
  "ebook",
  "post",
  "idea_board",
  "template",
  "journey_email",
  "broadcast",
  "brand_kit",
  "subject",
  "situation",
  "question",
  "note",
  "research",
  "knowledge",
  "competitor",
  "repo_map",
  "image",
  "learned",
  "raise_doc",
  // An application's questions and the answers kept now (RAISE_APPLICATIONS_ENABLED).
  "raise_application",
  // A list's name, what it is for, its stages and its field labels (LISTS_ENABLED, piece E): never who is in it.
  "list",
  // An idea page's live version: the words visitors read (SITES_BLOCKS_ENABLED), never a draft or who is quoted.
  "page",
  // A product's approved What's new section (NEWSLETTER_WHATS_NEW_ENABLED): its lines only, never a pull request's description.
  "whats_new",
  // A press release as written (PRESS_RELEASES_ENABLED): its headline, words, quotes and About text, never the press contact.
  "press_release",
] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export function isSearchKind(value: unknown): value is SearchKind {
  return typeof value === "string" && (SEARCH_KINDS as readonly string[]).includes(value);
}

/**
 * People's words, as a kind of their own (ADR-0032): a sign-up voice chat's AI summary and topics
 * (`voice_chat`, SEARCH_KIND_VOICE_CHAT_ENABLED), never what was said. Kept out of SEARCH_KINDS:
 * the store leaves them out unless asked by name, and the query asks only for a person in the app
 * whose role is admin. Never Vizzy, a member or a search with no viewer, and never reranked.
 */
export const PEOPLE_SEARCH_KINDS = ["voice_chat"] as const;
export type PeopleSearchKind = (typeof PEOPLE_SEARCH_KINDS)[number];

export function isPeopleSearchKind(value: unknown): value is PeopleSearchKind {
  return typeof value === "string" && (PEOPLE_SEARCH_KINDS as readonly string[]).includes(value);
}

/**
 * Kinds found only when a search names them (PUBLISHER_ARTICLES_ENABLED): what the press wrote, the
 * publisher articles a brand had read (`publisher`, ref `{publisherId}/{articleId}`). Never in the
 * default kinds, so people's search, Vizzy's search, Next up, planning and the competitor readers
 * (questionsNobodyCovers, competitorArticlesNear) never see one; only a reader that asks for it by
 * name does.
 */
export const NAMED_SEARCH_KINDS = ["publisher"] as const;
export type NamedSearchKind = (typeof NAMED_SEARCH_KINDS)[number];

export function isNamedSearchKind(value: unknown): value is NamedSearchKind {
  return typeof value === "string" && (NAMED_SEARCH_KINDS as readonly string[]).includes(value);
}

/** A kind the readers that match by meaning may ask for: what a brand wrote, or a kind found only when named. */
export type ReaderKind = SearchKind | NamedSearchKind;

/** Any kind the index holds: what a brand wrote (SEARCH_KINDS), people's words (PEOPLE_SEARCH_KINDS) or a kind found only when named (NAMED_SEARCH_KINDS). */
export type IndexKind = SearchKind | PeopleSearchKind | NamedSearchKind;

/**
 * Older kind names that may be stored or asked for, read as one of today's kinds. An Idea Board
 * item was `idea` until it became `idea_board`, which frees "idea" for a business idea. It is
 * still written as `idea` while SEARCH_KIND_IDEA_BOARD_ENABLED is off (storedKindOf in
 * ./indexer.ts), and reads take both names either way. Piece 0a shipped the reverse alias
 * ({idea_board: "idea"}), so reverting this change still reads both names.
 */
export const SEARCH_KIND_ALIASES = { idea: "idea_board" } as const satisfies Readonly<Record<string, SearchKind>>;

/** An older kind name (SEARCH_KIND_ALIASES). */
export type SearchKindAlias = keyof typeof SEARCH_KIND_ALIASES;

/** A kind name as the index stores it: one of today's kinds, an older name read as one, a people kind or a named kind. */
export type StoredSearchKind = SearchKind | SearchKindAlias | PeopleSearchKind | NamedSearchKind;

/** How many alias names there are, for limits on lists of kinds. */
export const SEARCH_KIND_ALIAS_COUNT = Object.keys(SEARCH_KIND_ALIASES).length;

/** A stored or requested kind as one of today's kinds: a current kind, an alias mapped to its kind, or null. */
export function readSearchKind(value: unknown): SearchKind | null {
  if (isSearchKind(value)) return value;
  if (typeof value === "string" && Object.prototype.hasOwnProperty.call(SEARCH_KIND_ALIASES, value)) return SEARCH_KIND_ALIASES[value as SearchKindAlias];
  return null;
}

/** A stored or requested kind of any list: a brand kind (aliases read as today's), a people kind, a named kind, or null. */
export function readIndexKind(value: unknown): IndexKind | null {
  return readSearchKind(value) ?? (isPeopleSearchKind(value) || isNamedSearchKind(value) ? value : null);
}

/** A stored kind as a reader by meaning reads it: a brand kind (aliases read as today's), or a named kind; never a people kind. */
export function readReaderKind(value: unknown): ReaderKind | null {
  return readSearchKind(value) ?? (isNamedSearchKind(value) ? value : null);
}

/** The kind values to look for in the index: the kinds, plus every alias stored for one of them. */
export function storedKindsFor(kinds: readonly IndexKind[]): StoredSearchKind[] {
  const out = new Set<StoredSearchKind>(kinds);
  for (const [alias, kind] of Object.entries(SEARCH_KIND_ALIASES) as Array<[SearchKindAlias, SearchKind]>) if (kinds.includes(kind)) out.add(alias);
  return [...out];
}

/** Each kind once, in first seen order. */
export function dedupeKinds<T extends string>(kinds: readonly T[]): T[] {
  return [...new Set(kinds)];
}

/** A kind as a request names it: a current kind or an alias, read as the current kind. */
export const SearchKindInput = z.string().transform(readSearchKind).pipe(z.enum(SEARCH_KINDS));

/** A kind as a person's search names it: SearchKindInput, or a people kind (the query decides who may have it). */
export const IndexKindInput = z.string().transform(readIndexKind).pipe(z.enum([...SEARCH_KINDS, ...PEOPLE_SEARCH_KINDS]));

/**
 * Where a record stands, kept on its chunks (SEARCH_FAMILY_INDEX_ENABLED, ADR-0025): the brand map's
 * subjects and situations are `decided` or `proposed`, notes `kept`, open questions `asked` or
 * `answered`, competitor articles `kept`. Every other record has none.
 */
export const SEARCH_STATUSES = ["decided", "proposed", "kept", "asked", "answered"] as const;
export type SearchStatus = (typeof SEARCH_STATUSES)[number];

export function isSearchStatus(value: unknown): value is SearchStatus {
  return typeof value === "string" && (SEARCH_STATUSES as readonly string[]).includes(value);
}

/**
 * What people's search (Ctrl K, the Search card and Vizzy's search_brand) shows: a chunk with no
 * status, or one of these. Proposals and answered questions are only for the readers that match
 * by meaning (SearchStore.nearest).
 */
export const PEOPLE_STATUSES = ["decided", "kept", "asked"] as const satisfies readonly SearchStatus[];

/** Whether people's search may show a chunk or count a record with this status. */
export function shownToPeople(status: unknown): boolean {
  return status === undefined || status === null || (PEOPLE_STATUSES as readonly unknown[]).includes(status);
}

/** One record to index, as a feeder reads it through the tenant layer. */
export interface SearchSource {
  kind: IndexKind;
  /** The record's id within its kind. */
  ref: string;
  title: string;
  body: string;
  /** Where the record stands (SEARCH_STATUSES); none for most kinds. Not part of the text's hash. */
  status?: SearchStatus;
  /** How `body` is written. Default "plain". */
  format?: "plain" | "markdown" | "html";
  /** The admin page that opens the record, e.g. "/admin/content/abc". */
  url?: string;
  /** BCP-47 language of the text. Default "en". */
  lang?: string;
  /**
   * Already in pieces (a knowledge source's chunks): each part becomes one chunk with its own
   * title and link, and `body` is ignored.
   */
  parts?: Array<{ title?: string; text: string; url?: string }>;
}

/**
 * What the scheduled check sees of a record before reading it in full: a version that changes
 * when the record does. Unchanged version, nothing read or embedded.
 */
export interface SearchStub {
  kind: IndexKind;
  ref: string;
  version: string;
  /** The record's status, when it has one (it is part of `version`). */
  status?: SearchStatus;
  load(): Promise<SearchSource | null>;
}

/**
 * Why the scheduled check would index a record it found changed, for a dry run's breakdown
 * (scripts/search-backfill.ts): it has no entry yet; its text changed (embedded again); only its
 * status moved; only its version did (one manifest write, nothing embedded); it was kept without
 * vectors (embedded again); or `other`, nothing to index now (it would be removed) or it couldn't
 * be read. The indexer's indexChange says which.
 */
export const INDEX_CHANGES = ["no_entry", "text", "status", "version", "no_vectors", "other"] as const;
export type IndexChange = (typeof INDEX_CHANGES)[number];

/** One stored chunk (brands/{tenantId}/search_docs/{id}). */
export interface SearchChunkDoc {
  tenantId: string;
  /** The name it is stored under (storedKindOf); reads give today's kind. */
  kind: StoredSearchKind;
  ref: string;
  sourceKey: string;
  chunk: number;
  title: string;
  text: string;
  url: string;
  lang: string;
  updatedAt: string;
  /** Where the record stands, when it has a status (people's search shows only PEOPLE_STATUSES or none). */
  status?: SearchStatus;
  /** Unit length, SEARCH_EMBEDDING_DIM numbers. Missing when embedding failed (words still find it). */
  embedding?: number[];
  embeddingModel?: string;
}

/** What is indexed for one record (brands/{tenantId}/search_sources/{id}): the scheduled check reads only these. */
export interface SearchManifest {
  sourceKey: string;
  kind: IndexKind;
  ref: string;
  /** Hash of the model, title, link, language and chunks: unchanged means nothing to do. */
  hash: string;
  chunks: number;
  /** False when some chunk has no embedding yet; the scheduled check tries again. */
  embedded: boolean;
  indexedAt: string;
  /** The SearchStub version it was indexed at, when the scheduled check indexed it. */
  version?: string;
  /** The record's status, as its chunks hold it. */
  status?: SearchStatus;
}

/** A manifest as written: its kind is the name it is stored under (storedKindOf), which may be an older one. */
export type StoredSearchManifest = Omit<SearchManifest, "kind"> & { kind: StoredSearchKind };

/** A chunk a search found, in rank order. */
export interface RankedChunk {
  id: string;
  sourceKey: string;
  kind: IndexKind;
  ref: string;
  chunk: number;
  title: string;
  text: string;
  url: string;
  status?: SearchStatus;
}

/** A record a reader found by meaning (SearchStore.nearest): once, by its best chunk. */
export interface NearestHit {
  sourceKey: string;
  kind: ReaderKind;
  ref: string;
  status: SearchStatus;
  /** The dot product of unit vectors (cosine), clamped to 0 to 1. */
  score: number;
}

/**
 * The scheduled check's note that a brand's family turn ran out of time, or wasn't reached, so its
 * family is read again at a later check rather than waiting about 6 hours for its turn (ADR-0025, 4 Dec
 * addendum). `resumes`: how many checks in a row it has been carried on (FAMILY_RESUMES at most).
 */
export interface FamilyResume {
  resumes: number;
  /** When the check that noted it ran. */
  at: string;
}

/** One brand's index. Every method is already bound to one brand (see searchStoreFor). */
export interface SearchStore {
  getManifest(sourceKey: string): Promise<SearchManifest | null>;
  listManifests(): Promise<SearchManifest[]>;
  /** Replace a record's chunks (and drop chunks past the new count), then its manifest. */
  putSource(manifest: StoredSearchManifest, chunks: SearchChunkDoc[], previousChunks: number): Promise<void>;
  /** Rewrite only a manifest, whole. */
  putManifest(manifest: StoredSearchManifest): Promise<void>;
  /**
   * Merge a version, and when, into a manifest as it is now (its text didn't change): never the
   * rest, so a write landed since it was read keeps its hash and chunks. Nothing when it is gone.
   */
  stampManifest(sourceKey: string, fields: { version: string; indexedAt?: string }): Promise<void>;
  removeSource(sourceKey: string): Promise<void>;
  /**
   * Rewrite a record's status on its chunks and manifest, with no embedding (null: take it off).
   * Its text didn't change, so its vectors stay.
   */
  setStatus(sourceKey: string, status: SearchStatus | null): Promise<void>;
  /** The vector of a record's first chunk, or null (not indexed, or not embedded). */
  vectorOf(sourceKey: string): Promise<number[] | null>;
  /**
   * People's text search: only chunks people may find (shownToPeople), filtered before the
   * search. `query` is already in the words query syntax (see wordsQueries). No `kinds`: every one
   * of SEARCH_KINDS, never a people kind (PEOPLE_SEARCH_KINDS), which comes only when named.
   */
  words(query: string, opts: { limit: number; kinds?: IndexKind[]; lang?: string }): Promise<RankedChunk[]>;
  /** People's search by meaning: only chunks people may find, filtered before the nearest are taken. Kinds as in words. */
  meaning(vector: number[], opts: { limit: number; kinds?: IndexKind[] }): Promise<RankedChunk[]>;
  /**
   * For the readers that match by meaning (ADR-0025): the records of these kinds and statuses
   * nearest a vector, filtered before the nearest are taken, each record once (its best chunk),
   * nearest first. A chunk with no status never matches. A named kind (NAMED_SEARCH_KINDS) comes back
   * only when it is one of `kinds`.
   */
  nearest(kinds: ReaderKind[], vector: number[], opts: { statuses: SearchStatus[]; limit: number }): Promise<NearestHit[]>;
  /** How many chunks this brand has in the index. */
  size(): Promise<number>;
  /** Delete everything this brand has in the index; returns how many chunks went. */
  clear(): Promise<number>;
  /**
   * The scheduled check's note to read the brand's family again at a later check, or null. Kept
   * beside the manifests, under an id no manifest has, and never listed as one.
   */
  familyResume(): Promise<FamilyResume | null>;
  /** Keep that note, or take it away (null). */
  setFamilyResume(resume: FamilyResume | null): Promise<void>;
}

/** A record's key in the index, from the kind name it is stored under (see storedSourceKey in ./indexer.ts). */
export function sourceKeyOf(kind: StoredSearchKind, ref: string): string {
  return `${kind}:${ref}`;
}
