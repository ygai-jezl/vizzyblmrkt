import { randomUUID } from "node:crypto";
import { forTenant, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { siteOf } from "@/lib/knowledge/site";
import { normalizeUrl } from "@/lib/content/blog/brief";
import { MAX_WATCHED, watchedLimit, type WatchSource } from "@/lib/plans/limits";
import { assertSafeHttpsUrl } from "@/lib/security/ssrf";
import { removePublisherArticlesOrLater } from "./articleIndex";
import { refreshBrandDue } from "./brandState";
import {
  isPublisherId,
  parsePublisher,
  PUBLISHER_LIMITS as LIMITS,
  type Publisher,
  type PublisherPatch,
  type WatchPublisherInput,
} from "@/lib/types/publisher";

/**
 * Publishers' storage, all through forTenant(ctx): one document per publisher. Every query is
 * equality only (no composite index): the list is read whole (10 at most) and sorted here, with
 * its ring of counted posts left out wherever it isn't needed. A publisher is never put on the
 * brand map, and nothing here reads or writes a competitor.
 */

export interface StoreDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The brand's record, for its watched limit. Unset: read by id (from `db` when given, as tests keep one fake database). */
  loadTenant?: (id: string) => Promise<Tenant | null>;
}

export type Result<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      status: number;
      error: string;
      id?: string;
      /** With `too_many`, when it isn't the most any brand may watch: the brand's limit and where it comes from. */
      limit?: number;
      from?: WatchSource;
    };

const repoOf = (ctx: TenantContext, deps: StoreDeps) => forTenant(ctx, deps.db).publishers;
export const nowOf = (deps: StoreDeps) => (deps.now ?? (() => new Date()))();

/** Every field but the ring and the pending list, which only the steps read: lists stay small whatever a publisher has counted. */
export const LIST_FIELDS = [
  "name",
  "address",
  "site",
  "feedUrl",
  "feedKind",
  "reader",
  "status",
  "problem",
  "failures",
  "errors",
  "waiting",
  "dropped",
  "learningUntil",
  "nextCheckAt",
  "lastCheckAt",
  "leaseUntil",
  "leaseId",
  "addedBy",
  "createdAt",
  "updatedAt",
] as const satisfies ReadonlyArray<keyof Publisher>;

/**
 * An address as a person typed it, as the https address we read from: "news.example/health",
 * "http://news.example" and "https://news.example/feed.xml" are all fine, a fragment is dropped.
 * Anything that isn't a public https address is refused, with words for why.
 */
export function addressOf(raw: string): { ok: true; url: string; site: string } | { ok: false; error: string } {
  let text = (raw ?? "").trim();
  if (!text) return { ok: false, error: "address_required" };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  text = text.replace(/^http:\/\//i, "https://");
  let url: URL;
  try {
    url = assertSafeHttpsUrl(text);
  } catch (err) {
    const why = err instanceof Error ? err.message : "";
    return { ok: false, error: why === "scheme_not_https" ? "address_not_https" : "address_invalid" };
  }
  url.hash = "";
  const site = siteOf(url.hostname);
  if (!site || !url.hostname.includes(".")) return { ok: false, error: "address_invalid" };
  const out = url.toString();
  if (out.length > LIMITS.MAX_ADDRESS) return { ok: false, error: "address_invalid" };
  return { ok: true, url: out, site };
}

/** Two addresses that read the same page: "https://news.example/health/" and "https://NEWS.example/health". */
const sameAddress = (a: string, b: string) => (normalizeUrl(a) || a) === (normalizeUrl(b) || b);

/** "news.example/health" → "News": a starting point for the name, which a person can change. */
export function nameFromAddress(url: string): string {
  try {
    const label = siteOf(new URL(url).hostname).split(".")[0] ?? "";
    return (
      label
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ")
        .slice(0, LIMITS.MAX_NAME) || "Publisher"
    );
  } catch {
    return "Publisher";
  }
}

const byCreated = (a: Pick<Publisher, "createdAt" | "id">, b: Pick<Publisher, "createdAt" | "id">) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** The brand's publishers, oldest first, without their ring and pending list (both read empty). */
export async function listPublishers(ctx: TenantContext, deps: StoreDeps = {}): Promise<Publisher[]> {
  const rows = await repoOf(ctx, deps).findFields(LIST_FIELDS, { limit: MAX_WATCHED.publishers + 10 });
  return rows
    .map((r) => parsePublisher({ ...r, tenantId: ctx.tenantId, ring: "", pending: "" }))
    .filter((p): p is Publisher => p !== null)
    .sort(byCreated);
}

/** One publisher, whole (its ring too), or null. */
export async function getPublisher(ctx: TenantContext, id: string, deps: StoreDeps = {}): Promise<Publisher | null> {
  if (!isPublisherId(id)) return null;
  return parsePublisher(await repoOf(ctx, deps).getById(id));
}

/**
 * How many publishers the brand may watch (src/lib/plans/limits.ts watchedLimit): its own limit,
 * its plan's with WATCH_LIMITS_ENABLED, else MAX_WATCHED. A brand that can't be read counts as one
 * with no record.
 */
export async function publishersWatchedLimit(ctx: TenantContext, deps: StoreDeps = {}): Promise<{ limit: number; from: WatchSource }> {
  const load = deps.loadTenant ?? ((id: string) => getTenantById(id, deps.db));
  const tenant = await load(ctx.tenantId).catch(() => null);
  return watchedLimit(tenant, "publishers");
}

/**
 * Start watching a publisher: one per address per brand, at most the brand's watched limit (never
 * more than MAX_WATCHED). A brand already over its limit keeps every publisher it watches, and
 * adds another only once it is under. Its feed is found next (the steps), and it never goes on the
 * brand map.
 */
export async function watchPublisher(ctx: TenantContext, input: WatchPublisherInput, deps: StoreDeps = {}): Promise<Result<Publisher>> {
  const address = addressOf(input.address);
  if (!address.ok) return { ok: false, status: 400, error: address.error };
  const all = await listPublishers(ctx, deps);
  const same = all.find((p) => sameAddress(p.address, address.url) || (p.feedUrl !== null && sameAddress(p.feedUrl, address.url)));
  if (same) return { ok: false, status: 409, error: "already_watching", id: same.id };
  const cap = await publishersWatchedLimit(ctx, deps);
  if (all.length >= Math.min(cap.limit, MAX_WATCHED.publishers)) {
    return { ok: false, status: 409, error: "too_many", ...(cap.from === "default" ? {} : { limit: cap.limit, from: cap.from }) };
  }
  const now = nowOf(deps).toISOString();
  const id = `pub_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const row: Omit<Publisher, "id" | "tenantId"> = {
    name: input.name?.trim() || nameFromAddress(address.url),
    address: address.url,
    site: address.site,
    feedUrl: null,
    feedKind: "feed",
    reader: "direct",
    status: "finding",
    problem: null,
    failures: 0,
    errors: 0,
    ring: "",
    pending: "",
    waiting: 0,
    dropped: 0,
    learningUntil: null,
    nextCheckAt: null,
    lastCheckAt: null,
    leaseUntil: null,
    leaseId: null,
    addedBy: ctx.email ?? ctx.userId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  const made = parsePublisher(await repoOf(ctx, deps).create(id, row))!;
  await refreshBrandDue(ctx, deps);
  return { ok: true, value: made };
}

/** Finding the feed again from the start: reading it ourselves first, as a site that turned us away may let us in now. */
const findAgain = (now: string): Partial<Publisher> => ({
  status: "finding",
  feedUrl: null,
  feedKind: "feed",
  reader: "direct",
  problem: null,
  failures: 0,
  errors: 0,
  nextCheckAt: null,
  googleQueue: null,
  updatedAt: now,
});

/**
 * A person's change: rename, give a new address (its feed is found again; posts already counted
 * stay counted), or pause and resume.
 */
export async function updatePublisher(ctx: TenantContext, id: string, patch: PublisherPatch, deps: StoreDeps = {}): Promise<Result<Publisher>> {
  const p = await getPublisher(ctx, id, deps);
  if (!p) return { ok: false, status: 404, error: "not_found" };
  const now = nowOf(deps).toISOString();
  let next: Partial<Publisher> = { updatedAt: now };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.address !== undefined) {
    const address = addressOf(patch.address);
    if (!address.ok) return { ok: false, status: 400, error: address.error };
    const other = (await listPublishers(ctx, deps)).find((o) => o.id !== id && (sameAddress(o.address, address.url) || (o.feedUrl !== null && sameAddress(o.feedUrl, address.url))));
    if (other) return { ok: false, status: 409, error: "already_watching", id: other.id };
    next = { ...next, ...findAgain(now), address: address.url, site: address.site };
  }
  if (patch.paused === true && p.status !== "paused") next.status = "paused";
  if (patch.paused === false && (next.status ?? p.status) === "paused") {
    const feedUrl = next.feedUrl !== undefined ? next.feedUrl : p.feedUrl;
    Object.assign(next, feedUrl ? { status: "watching", nextCheckAt: now } : findAgain(now));
  }
  await repoOf(ctx, deps).update(id, next);
  await refreshBrandDue(ctx, deps);
  return { ok: true, value: { ...p, ...next } };
}

/** Try again after it needed a person: a check of the feed it has, or finding one from the start. */
export async function retryPublisher(ctx: TenantContext, id: string, deps: StoreDeps = {}): Promise<Result<Publisher>> {
  const p = await getPublisher(ctx, id, deps);
  if (!p) return { ok: false, status: 404, error: "not_found" };
  const now = nowOf(deps).toISOString();
  const next: Partial<Publisher> = p.feedUrl && p.problem !== "no_feed" ? { status: "watching", problem: null, failures: 0, errors: 0, nextCheckAt: now, updatedAt: now } : findAgain(now);
  await repoOf(ctx, deps).update(id, next);
  await refreshBrandDue(ctx, deps);
  return { ok: true, value: { ...p, ...next } };
}

/** Check now: the daily check falls due at once (rate limited by the route). */
export async function checkPublisherNow(ctx: TenantContext, id: string, deps: StoreDeps = {}): Promise<Result<Publisher>> {
  const p = await getPublisher(ctx, id, deps);
  if (!p) return { ok: false, status: 404, error: "not_found" };
  if (p.status !== "watching") return { ok: false, status: 409, error: "not_watching" };
  const now = nowOf(deps).toISOString();
  await repoOf(ctx, deps).update(id, { nextCheckAt: now, updatedAt: now });
  await refreshBrandDue(ctx, deps);
  return { ok: true, value: { ...p, nextCheckAt: now } };
}

/**
 * Stop watching: the publisher goes first, then the articles read from it (PUBLISHER_ARTICLES_ENABLED)
 * with their entries in brand search, whatever any switch says. Should removing those fail for a
 * moment, the publisher has still gone, and the daily clean up removes them later (articlesLeft). Its posts stay in their days, never counted again (counts
 * are only for publishers still watched), until those days go at KEEP_DAYS.
 */
export async function removePublisher(ctx: TenantContext, id: string, deps: StoreDeps = {}): Promise<Result<null>> {
  const p = await getPublisher(ctx, id, deps);
  if (!p) return { ok: false, status: 404, error: "not_found" };
  // The publisher goes first, so a read that claims, saves or indexes after this sees it gone and
  // cleans up after itself; then its articles and their entries (a passing failure leaves them for
  // the daily clean up, and never stops Stop watching).
  await repoOf(ctx, deps).delete(id);
  await removePublisherArticlesOrLater(ctx, id, deps);
  await refreshBrandDue(ctx, deps);
  return { ok: true, value: null };
}
