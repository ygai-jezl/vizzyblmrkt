import { forTenant, TenantIsolationError, type TenantCollection, type WhereClause } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import {
  RAISE_UPDATE_LIMITS as L,
  isRaiseUpdateId,
  newUpdateId,
  parseRaiseUpdate,
  wentTo,
  type RaiseUpdate,
  type RaiseUpdateSummary,
  type Sent,
  type UpdateNumber,
  type UpdateText,
} from "./types";

/**
 * Investor updates in the brand's `raise_docs` store (kind "update"), through forTenant(ctx) only.
 * A save names the version it was made from and is refused as stale when the draft has moved on;
 * a sent update is never changed again and never deleted. Lists read every update of the brand
 * through a projection that leaves out the kept email and who it went to, and sort in memory, so
 * no composite index is needed. A brand holds at most 20 drafts; sent ones never count.
 */

export type UpdateResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string; version?: number };

export interface UpdateStoreDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const UPDATES_ONLY: WhereClause[] = [["kind", "==", "update"]];
const DRAFTS_ONLY: WhereClause[] = [...UPDATES_ONLY, ["status", "==", "draft"]];

/** What a list reads of each update: everything but the kept email and its recipients. */
export const LIST_FIELDS = [
  "tenantId", "kind", "status", "month", "title", "intro", "numbers", "wins", "hard", "help", "version", "made", "deleting",
  "createdAt", "createdBy", "updatedAt", "updatedBy",
  "sent.at", "sent.by", "sent.recipients", "sent.queued", "sent.stopped", "sent.unsure", "sent.subject", "sent.from", "sent.fromName", "sent.fromEmail", "sent.replyTo", "sent.privacyUrl",
];
// The store's typed view is the deck's: an update is the other kind in the same collection.
const repoOf = (ctx: TenantContext, deps: UpdateStoreDeps) => forTenant(ctx, deps.db).raiseDocs as unknown as TenantCollection<RaiseUpdate>;
const nowOf = (deps: UpdateStoreDeps) => (deps.now?.() ?? new Date()).toISOString();
const fail = (status: number, error: string, version?: number): UpdateResult<never> => ({ ok: false, status, error, ...(version !== undefined ? { version } : {}) });

const clean = (s: string, max: number) => s.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, max);
const cleanList = (items: readonly string[]) => items.map((i) => clean(i, L.item).replace(/\s+/g, " ")).filter(Boolean).slice(0, L.items);

/** A person's text, tidied and cut to its limits. Pure. */
export function cleanText(t: UpdateText): UpdateText {
  return { title: clean(t.title, L.subject).replace(/\s+/g, " "), intro: clean(t.intro, L.intro), wins: cleanList(t.wins), hard: cleanList(t.hard), help: cleanList(t.help) };
}

const sameText = (a: UpdateText, b: UpdateText) => JSON.stringify(cleanText(a)) === JSON.stringify(cleanText(b));
const sameNumbers = (a: readonly UpdateNumber[], b: readonly UpdateNumber[]) => JSON.stringify(a) === JSON.stringify(b);

/** Every update of the brand, whole, newest first. */
export async function listAllUpdates(ctx: TenantContext, deps: UpdateStoreDeps = {}): Promise<RaiseUpdate[]> {
  const rows = await repoOf(ctx, deps).find({ where: UPDATES_ONLY, limit: L.listed, select: LIST_FIELDS });
  return rows
    .flatMap((r) => {
      const u = parseRaiseUpdate(r);
      return u && !u.deleting ? [u] : [];
    })
    .sort((a, b) => b.month.localeCompare(a.month) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

export const summaryOf = (u: RaiseUpdate): RaiseUpdateSummary => ({
  id: u.id,
  title: u.title,
  month: u.month,
  status: u.status,
  version: u.version,
  updatedAt: u.updatedAt,
  ...(u.sent ? { sentAt: u.sent.at, recipients: wentTo(u.sent) } : {}),
});

/** The newest update that went out, other than `except`. */
export function lastSentOf(updates: readonly RaiseUpdate[], except?: string): RaiseUpdate | null {
  return [...updates].filter((u) => u.status === "sent" && u.sent && u.id !== except).sort((a, b) => b.sent!.at.localeCompare(a.sent!.at))[0] ?? null;
}

export async function readUpdate(ctx: TenantContext, id: string, deps: UpdateStoreDeps = {}): Promise<RaiseUpdate | null> {
  if (!isRaiseUpdateId(id)) return null;
  const u = parseRaiseUpdate(await repoOf(ctx, deps).getById(id));
  return u && !u.deleting ? u : null;
}

export interface NewUpdate extends UpdateText {
  month: string;
  numbers: UpdateNumber[];
  made?: RaiseUpdate["made"];
  /** "vizzy" or the person's user id. */
  by: string;
}

/** A new draft. Refused at 20 drafts; sent updates never count. */
export async function createUpdate(ctx: TenantContext, input: NewUpdate, deps: UpdateStoreDeps = {}): Promise<UpdateResult<RaiseUpdate>> {
  const repo = repoOf(ctx, deps);
  if ((await repo.count(DRAFTS_ONLY)) >= L.drafts) return fail(409, "draft_limit");
  const at = nowOf(deps);
  const text = cleanText(input);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const id = newUpdateId();
    const doc = parseRaiseUpdate({
      id,
      tenantId: ctx.tenantId,
      kind: "update",
      status: "draft",
      month: input.month,
      ...text,
      numbers: input.numbers.slice(0, L.numbers),
      version: 1,
      ...(input.made ? { made: input.made } : {}),
      createdAt: at,
      createdBy: ctx.userId ?? input.by,
      updatedAt: at,
      updatedBy: input.by,
    });
    if (!doc) return fail(400, "invalid_update");
    try {
      const { id: _i, tenantId: _t, ...data } = doc;
      await repo.create(id, data);
    } catch (err) {
      if (err instanceof TenantIsolationError) continue;
      throw err;
    }
    return { ok: true, value: doc };
  }
  return fail(500, "id_collision");
}

export interface UpdateChange {
  baseVersion: number;
  text?: UpdateText;
  numbers?: UpdateNumber[];
  /** "vizzy" or the person's user id. */
  by: string;
}

/** Save a change to a draft in one transaction. A sent update or a stale version is a 409. */
export async function saveUpdate(ctx: TenantContext, id: string, change: UpdateChange, deps: UpdateStoreDeps = {}): Promise<UpdateResult<{ update: RaiseUpdate; saved: boolean }>> {
  if (!isRaiseUpdateId(id)) return fail(404, "not_found");
  let outcome = fail(404, "not_found") as UpdateResult<{ update: RaiseUpdate; saved: boolean }>;
  const at = nowOf(deps);
  await repoOf(ctx, deps).claim(id, (raw) => {
    const u = parseRaiseUpdate(raw);
    if (!u || u.deleting) {
      outcome = fail(404, "not_found");
      return null;
    }
    if (u.status !== "draft") {
      outcome = fail(409, "already_sent");
      return null;
    }
    if (u.version !== change.baseVersion) {
      outcome = fail(409, "stale_version", u.version);
      return null;
    }
    const text = change.text ? cleanText(change.text) : null;
    const numbers = change.numbers ? change.numbers.slice(0, L.numbers) : null;
    const textSame = !text || sameText(text, u);
    const numbersSame = !numbers || sameNumbers(numbers, u.numbers);
    if (textSame && numbersSame) {
      outcome = { ok: true, value: { update: u, saved: false } };
      return null;
    }
    const next = parseRaiseUpdate({ ...u, ...(text ?? {}), ...(numbers ? { numbers } : {}), version: u.version + 1, updatedAt: at, updatedBy: change.by });
    if (!next) {
      outcome = fail(400, "invalid_update");
      return null;
    }
    outcome = { ok: true, value: { update: next, saved: true } };
    const { id: _i, tenantId: _t, createdAt: _c, ...patch } = next;
    return patch;
  });
  return outcome;
}

/**
 * Freeze a draft as sent, in one transaction: refused when it was sent already or has moved on
 * from the version that was checked. After this it is never changed, except how many were queued.
 */
export async function markSent(ctx: TenantContext, id: string, baseVersion: number, sent: Sent, deps: UpdateStoreDeps = {}): Promise<UpdateResult<RaiseUpdate>> {
  if (!isRaiseUpdateId(id)) return fail(404, "not_found");
  let outcome = fail(404, "not_found") as UpdateResult<RaiseUpdate>;
  await repoOf(ctx, deps).claim(id, (raw) => {
    const u = parseRaiseUpdate(raw);
    if (!u || u.deleting) return null;
    if (u.status !== "draft") {
      outcome = fail(409, "already_sent");
      return null;
    }
    if (u.version !== baseVersion) {
      outcome = fail(409, "stale_version", u.version);
      return null;
    }
    const next = parseRaiseUpdate({ ...u, status: "sent", sent, updatedAt: sent.at, updatedBy: sent.by });
    if (!next) {
      outcome = fail(400, "invalid_update");
      return null;
    }
    outcome = { ok: true, value: next };
    return { status: "sent" as const, sent, updatedAt: sent.at, updatedBy: sent.by };
  });
  return outcome;
}

/**
 * A person's erase: their sign-up ids come off every sent update's recipients (`sent.to`), as each
 * id is a hash of the list and their address. How many it went to stays as it was.
 */
export async function removeFromSentUpdates(ctx: TenantContext, signupIds: readonly string[], deps: UpdateStoreDeps = {}): Promise<number> {
  const gone = new Set(signupIds);
  if (!gone.size) return 0;
  const repo = repoOf(ctx, deps);
  const rows = await repo.find({ where: [...UPDATES_ONLY, ["status", "==", "sent"]], limit: L.listed, select: ["sent.to"] });
  let changed = 0;
  for (const row of rows) {
    const to = (row as { sent?: { to?: unknown } }).sent?.to;
    if (!Array.isArray(to) || !to.some((id) => gone.has(String(id)))) continue;
    const written = await repo.claim(row.id, (raw) => {
      const u = parseRaiseUpdate(raw);
      if (!u?.sent?.to) return null;
      const left = u.sent.to.filter((id) => !gone.has(id));
      return left.length === u.sent.to.length ? null : { sent: { ...u.sent, to: left } };
    });
    if (written) changed += 1;
  }
  return changed;
}

/** How many of a sent update's people are queued, once more of them are. Never lowers it. */
export async function setQueued(ctx: TenantContext, id: string, queued: number, deps: UpdateStoreDeps = {}): Promise<void> {
  await repoOf(ctx, deps).claim(id, (raw) => {
    const u = parseRaiseUpdate(raw);
    if (!u?.sent || u.sent.queued >= queued) return null;
    const { stopped: _finished, unsure: _asked, ...sent } = u.sent;
    return { sent: { ...sent, queued: Math.min(queued, sent.recipients) } };
  });
}

export interface Unsent {
  /** How many of its emails were due while the brand was stopped, and go. */
  left: number;
  /** How many of those a worker was on as it stopped, so they may have gone out. */
  unsure: number;
  /** Every email there is for it, those included. */
  jobs: number;
}

/**
 * Some of a sent update's people weren't sent it, as the brand was stopped when it was due
 * (src/lib/brands/startAgain.ts). Whoever a Send that was cut off never queued hasn't had it either.
 * The page says how many and how sure, and Finish sending queues them. Asked again once some of those
 * emails are gone, it says the same. False when there is no such update.
 */
export async function setUnsent(ctx: TenantContext, id: string, { left, unsure, jobs }: Unsent, deps: UpdateStoreDeps = {}): Promise<boolean> {
  let found = false;
  await repoOf(ctx, deps).claim(id, (raw) => {
    const u = parseRaiseUpdate(raw);
    found = Boolean(u?.sent);
    if (!u?.sent) return null;
    const neverQueued = u.sent.queued < u.sent.recipients ? Math.max(0, (u.sent.to?.length ?? 0) - jobs) : 0;
    // Whoever had it already still has.
    const had = Math.max(0, u.sent.recipients - left - neverQueued, u.sent.stopped ? u.sent.queued : 0);
    const maybe = Math.max(unsure, u.sent.unsure ?? 0);
    return { sent: { ...u.sent, queued: had, stopped: true as const, ...(maybe ? { unsure: maybe } : {}) } };
  });
  return found;
}

/**
 * Delete a draft. A sent update is kept: it is what investors were told. The draft is marked
 * `deleting` in a transaction that checks it is still a draft, so a Send that lands at the same
 * moment either wins (and the delete is refused) or finds it gone; only then is it removed.
 */
export async function deleteUpdate(ctx: TenantContext, id: string, deps: UpdateStoreDeps = {}): Promise<UpdateResult<true>> {
  if (!isRaiseUpdateId(id)) return fail(404, "not_found");
  let outcome = fail(404, "not_found") as UpdateResult<true>;
  const repo = repoOf(ctx, deps);
  const marked = await repo.claim(id, (raw) => {
    const u = parseRaiseUpdate(raw);
    if (!u) return null;
    if (u.status !== "draft") {
      outcome = fail(409, "sent_kept");
      return null;
    }
    return { deleting: true as const };
  });
  if (!marked) return outcome;
  await repo.delete(id);
  return { ok: true, value: true };
}
