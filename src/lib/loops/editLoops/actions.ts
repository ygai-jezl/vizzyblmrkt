import { getAgentAction } from "@/lib/ontology/agentActions";
import type { EventActor } from "@/lib/ontology/events";
import { transitionAgentAction } from "@/lib/tenant";
import { loopDayId, readBrandPointers, readBrandPointersTx, readLoopDays, runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersionTx, getPatternVersion, listPatternVersions, readPatternVersionTx, removeWordsTx } from "@/lib/tenant/patternVersions";
import type { FirestoreLike, TenantContext, TransactionLike } from "@/lib/tenant/types";
import { isAgentActionId, type AgentAction } from "@/lib/types/agentAction";
import { EVIDENCE_IDS_MAX, type LearnedItem, type LearnedPatternVersion } from "@/lib/types/learnedPatternVersion";
import { VersionTotalsSchema, type BrandPointers } from "@/lib/types/loopDay";
import { cardKindOf, goBackOf, openGoBackCards, supersedeGoBackCards } from "../cards";
import { countCard, countLearnedSignal } from "../count";
import { textRefusalOf } from "../textCheck";
import { newestRead } from "../verdictWords";
import type { EditLoopLimits } from "./facts";
import { rulesOf, wordsRemoved } from "./rules";
import type { EditLoop } from "./types";
import { RULES_REFUSED, rulesShapeMessage } from "./words";

/**
 * The person actions on the rules an edit loop learned for a scope (Work task 32, piece 2; Work
 * task 55), behind POST /api/admin/loops/learned (and /api/admin/raise/learned for intros): Undo,
 * Edit the rules, Forget, Pause and Resume, Keep these rules and Go back. Admins only (the route
 * checks), and only with the loop on. Each that moves a scope's rules writes a new version row and
 * the brand's pointer (`lb:`) in one regional transaction, as the image actions do (../actions.ts),
 * so the two never disagree; `by` comes from the signed in member, onto the row.
 *
 * - Undo writes the version before's rules again as a new version (undoing a first version leaves
 *   none), leaves out the changed drafts that made the undone rules due (those used after the
 *   version before began), counts undone, and closes an open Go back card for the scope. It is
 *   refused on a Forget, or when the rules it would restore had their words removed.
 * - Edit writes rules set by a person, never held back and left alone by the learner; the same text
 *   check as the learner's refuses links, email addresses, handles and phone numbers.
 * - Forget writes a version with no rules, leaves out every draft that taught them, takes the words
 *   out of every older row of the scope that held any of them, and closes open cards.
 * - Pause keeps the rules in use and learns nothing new in any of the loop's scopes until Resume.
 * - Keep puts keptAt on the pointer with the look of the worse read it kept, and writes no new
 *   version; Go back writes the named earlier version's rules again. Both answer a Go back card, or
 *   the worse read on the card's own notice.
 * Server only.
 */

export type EditOp = "undo" | "edit" | "forget" | "pause" | "resume" | "keep" | "go_back";

export type EditActionError = "switch" | "scope" | "nothing_to_undo" | "nothing_to_forget" | "forgotten" | "words_removed" | "moved" | "not_found" | "not_worse" | "text_refused" | "write_failed";

export type EditActionResult = { ok: true; v?: number; restored?: number; restoredAt?: string | null; wasPerson?: boolean } | { ok: false; error: EditActionError; message?: string };

export interface EditActionDeps {
  db?: FirestoreLike;
  now?: Date;
}

const fail = (error: EditActionError, message?: string): EditActionResult => ({ ok: false, error, ...(message ? { message } : {}) });

/** The member who acted, as the version row keeps it: an id, never an address. */
function byOf(ctx: TenantContext): string | undefined {
  const id = ctx.userId;
  return id && !id.includes("@") ? id.slice(0, 128) : undefined;
}

const actorOf = (ctx: TenantContext): EventActor => ({ type: "member", id: byOf(ctx) ?? null });

type VersionInput = Omit<LearnedPatternVersion, "id" | "tenantId">;

function versionRow(loop: EditLoop, scope: string, v: number, at: string, rest: Partial<VersionInput> & Pick<VersionInput, "createdBy" | "setBy" | "items" | "change">): VersionInput {
  return { channel: scope, version: v, directive: null, perform: [], avoid: [], judgeRationale: "", evidence: [], createdAt: at, loop: loop.loop, ...rest };
}

/** A row's items that still hold words, copied for a new row. */
const wordsOf = (row: LearnedPatternVersion | null): LearnedItem[] => (row?.items ?? []).filter((i) => typeof i.text === "string" && i.text.trim().length > 0).map((i) => ({ ...i }));

/** Run a change in one regional transaction; a failed commit is a write_failed, never a throw. */
async function inTransaction(ctx: TenantContext, deps: EditActionDeps, fn: (txn: TransactionLike) => Promise<EditActionResult>): Promise<EditActionResult> {
  try {
    return await runLoopsTransaction(ctx, fn, deps.db);
  } catch (err) {
    console.warn("[loops] a person's change to learned rules failed", err instanceof Error ? err.message.slice(0, 200) : "error");
    return fail("write_failed");
  }
}

const inLoop = (loop: EditLoop, scope: unknown): scope is string => typeof scope === "string" && loop.scopes.includes(scope);

function guard(loop: EditLoop, scope: unknown): EditActionResult | null {
  if (!loop.isOn()) return fail("switch");
  if (!inLoop(loop, scope)) return fail("scope");
  return null;
}

/** The changed drafts that taught a version and were used after the version before began: what made it due. */
async function triggerPairs(ctx: TenantContext, loop: EditLoop, row: LearnedPatternVersion, prevAt: string | null, db?: FirestoreLike): Promise<string[]> {
  const ids = row.evidenceIds ?? [];
  if (ids.length === 0) return [];
  const rows = await loop.readAt(ctx, ids, db);
  return rows
    .filter((r) => !prevAt || r.at > prevAt)
    .map((r) => r.id)
    .slice(0, EVIDENCE_IDS_MAX);
}

/**
 * Write the rules of version `to` again as the scope's next version (Undo and Go back), after
 * checking in the transaction that the scope still uses `from`.
 */
async function restore(ctx: TenantContext, loop: EditLoop, scope: string, input: { from: number; to: number; createdBy: "undo" | "revert"; excluded: string[] }, deps: EditActionDeps): Promise<EditActionResult> {
  const at = (deps.now ?? new Date()).toISOString();
  return inTransaction(ctx, deps, async (txn) => {
    const pointers = await readBrandPointersTx(txn, ctx, deps.db);
    const cur = pointers.scopes[scope];
    if (!cur || cur.v !== input.from) return fail("moved");
    const [curRow, target] = await Promise.all([readPatternVersionTx(txn, ctx, scope, input.from, deps.db), input.to > 0 ? readPatternVersionTx(txn, ctx, scope, input.to, deps.db) : Promise.resolve(null)]);
    if (curRow?.createdBy === "forget") return fail("forgotten");
    if (input.to > 0 && (!target || wordsRemoved(target, loop.limits))) return fail("words_removed");
    // Rules only: an example an older version holds (from before rules only) is never copied forward.
    const items = wordsOf(target).filter((i) => i.type === "rule");
    const has = rulesOf(target, loop.limits).rules.length > 0;
    const v = input.from + 1;
    const setBy = has ? (target?.setBy ?? "learned") : "learned";
    appendPatternVersionTx(
      txn,
      ctx,
      versionRow(loop, scope, v, at, {
        createdBy: input.createdBy,
        setBy,
        items: has ? items : [],
        change: { op: "revert", itemId: "r1" },
        ...(input.excluded.length ? { excludedEvidence: input.excluded.slice(0, EVIDENCE_IDS_MAX) } : {}),
        // The drafts that taught the rules come back with them, so a later Forget leaves them out too.
        ...(has && target?.evidenceIds?.length ? { evidenceIds: target.evidenceIds.slice(0, EVIDENCE_IDS_MAX) } : {}),
        ...(has && target?.editCounts ? { editCounts: target.editCounts } : {}),
        ...(byOf(ctx) ? { by: byOf(ctx) } : {}),
      }),
      deps.db,
    );
    writeBrandPointersTx(txn, ctx, { ...pointers, scopes: { ...pointers.scopes, [scope]: { v, setBy, adoptedAt: at } } }, deps.db);
    return { ok: true, v, restored: has ? input.to : 0, restoredAt: has ? (target?.createdAt ?? null) : null, wasPerson: curRow?.setBy === "person" };
  });
}

/** Undo: the rules before come back as a new version, and the changed drafts that made the undone rules due are left out from now on. */
export async function undoEditRules(ctx: TenantContext, loop: EditLoop, scope: unknown, deps: EditActionDeps = {}): Promise<EditActionResult> {
  const blocked = guard(loop, scope);
  if (blocked) return blocked;
  const s = scope as string;
  const pointers = await readBrandPointers(ctx, deps.db);
  const cur = pointers.scopes[s];
  if (!cur || cur.v <= 0) return fail("nothing_to_undo");
  const [curRow, prevRow] = await Promise.all([getPatternVersion(ctx, s, cur.v, deps.db), cur.v > 1 ? getPatternVersion(ctx, s, cur.v - 1, deps.db) : Promise.resolve(null)]);
  if (!curRow) return fail("not_found");
  if (curRow.createdBy === "forget") return fail("forgotten");
  const excluded = curRow.setBy === "learned" ? await triggerPairs(ctx, loop, curRow, prevRow?.createdAt ?? null, deps.db) : [];
  const r = await restore(ctx, loop, s, { from: cur.v, to: cur.v - 1, createdBy: "undo", excluded }, deps);
  if (r.ok) {
    await countLearnedSignal(ctx, loop.kind, s, cur.v, "undone", { db: deps.db, now: deps.now });
    await supersedeGoBackCards(ctx, s, actorOf(ctx), { db: deps.db, now: deps.now });
  }
  return r;
}

/** A person's rules, one line each, checked as the learner's are, within the loop's limits; or why not. Rules only, as the learner keeps. */
export function checkEditRules(input: { rules: unknown }, limits: Pick<EditLoopLimits, "items" | "chars">): { ok: true; rules: string[] } | { ok: false; message: string } {
  const lines = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean) : null);
  const rules = lines(input.rules);
  const shape = rulesShapeMessage(limits);
  if (!rules || rules.length === 0) return { ok: false, message: shape };
  if (rules.length > limits.items) return { ok: false, message: shape };
  if (rules.some((r) => r.length > limits.chars)) return { ok: false, message: shape };
  for (const t of rules) if (textRefusalOf(t)) return { ok: false, message: RULES_REFUSED };
  return { ok: true, rules };
}

/** Edit: rules set by a person, always used, never held back, and left alone by the learner. */
export async function editEditRules(ctx: TenantContext, loop: EditLoop, scope: unknown, input: { rules: unknown }, deps: EditActionDeps = {}): Promise<EditActionResult> {
  const blocked = guard(loop, scope);
  if (blocked) return blocked;
  const s = scope as string;
  const words = checkEditRules(input, loop.limits);
  if (!words.ok) return fail("text_refused", words.message);
  const at = (deps.now ?? new Date()).toISOString();
  const r = await inTransaction(ctx, deps, async (txn) => {
    const pointers = await readBrandPointersTx(txn, ctx, deps.db);
    const cur = pointers.scopes[s];
    const curRow = cur && cur.v > 0 ? await readPatternVersionTx(txn, ctx, s, cur.v, deps.db) : null;
    const v = (cur?.v ?? 0) + 1;
    const items: LearnedItem[] = words.rules.map((text, i) => ({ id: `r${i + 1}`, type: "rule" as const, text, trust: "person" as const, from: "person" as const }));
    appendPatternVersionTx(
      txn,
      ctx,
      versionRow(loop, s, v, at, { createdBy: "person", setBy: "person", items, change: { op: rulesOf(curRow, loop.limits).rules.length ? "edit" : "add", itemId: "r1" }, ...(byOf(ctx) ? { by: byOf(ctx) } : {}) }),
      deps.db,
    );
    writeBrandPointersTx(txn, ctx, { ...pointers, scopes: { ...pointers.scopes, [s]: { v, setBy: "person", adoptedAt: at } } }, deps.db);
    return { ok: true, v };
  });
  if (r.ok) await supersedeGoBackCards(ctx, s, actorOf(ctx), { db: deps.db, now: deps.now });
  return r;
}

/** Forget: no rules for the scope, and never learn again from the drafts that taught them. */
export async function forgetEditRules(ctx: TenantContext, loop: EditLoop, scope: unknown, deps: EditActionDeps = {}): Promise<EditActionResult> {
  const blocked = guard(loop, scope);
  if (blocked) return blocked;
  const s = scope as string;
  const at = (deps.now ?? new Date()).toISOString();
  const pointers = await readBrandPointers(ctx, deps.db);
  const cur = pointers.scopes[s];
  if (!cur || cur.v <= 0) return fail("nothing_to_forget");
  const curRow = await getPatternVersion(ctx, s, cur.v, deps.db);
  const forgotten = new Set(wordsOf(curRow).map((i) => i.text!.trim()));
  if (!curRow || rulesOf(curRow, loop.limits).rules.length === 0) return fail("nothing_to_forget");
  // Every older row of the scope that holds any of the same words (an Undo or Go back copies them).
  const history = await listPatternVersions(ctx, s, 50, deps.db);
  const holding = history.filter((r) => r.version <= cur.v && r.items?.some((i) => typeof i.text === "string" && forgotten.has(i.text.trim()))).map((r) => r.version);
  const evidence = [...new Set(history.filter((r) => holding.includes(r.version)).flatMap((r) => r.evidenceIds ?? []))].slice(0, EVIDENCE_IDS_MAX);

  const r = await inTransaction(ctx, deps, async (txn) => {
    const now: BrandPointers = await readBrandPointersTx(txn, ctx, deps.db);
    if (now.scopes[s]?.v !== cur.v) return fail("moved");
    const rows = await Promise.all(holding.map((v) => readPatternVersionTx(txn, ctx, s, v, deps.db)));
    const v = cur.v + 1;
    for (const row of rows) if (row) removeWordsTx(txn, ctx, row, deps.db);
    appendPatternVersionTx(
      txn,
      ctx,
      versionRow(loop, s, v, at, { createdBy: "forget", setBy: "learned", items: [], change: { op: "retire", itemId: "r1" }, ...(evidence.length ? { excludedEvidence: evidence } : {}), ...(byOf(ctx) ? { by: byOf(ctx) } : {}) }),
      deps.db,
    );
    writeBrandPointersTx(txn, ctx, { ...now, scopes: { ...now.scopes, [s]: { v, setBy: "learned", adoptedAt: at } } }, deps.db);
    return { ok: true, v };
  });
  if (r.ok) await supersedeGoBackCards(ctx, s, actorOf(ctx), { db: deps.db, now: deps.now });
  return r;
}

/** Pause or resume a loop's learning in all its scopes: the rules in use stay in use, and nothing new is learned until Resume. */
export async function setEditLearningPaused(ctx: TenantContext, loop: EditLoop, paused: boolean, deps: EditActionDeps = {}): Promise<EditActionResult> {
  if (!loop.isOn()) return fail("switch");
  const at = (deps.now ?? new Date()).toISOString();
  const key = loop.loop;
  return inTransaction(ctx, deps, async (txn) => {
    const pointers = await readBrandPointersTx(txn, ctx, deps.db);
    const next: BrandPointers = { ...pointers };
    if (paused) next.pause = { ...(pointers.pause ?? {}), [key]: pointers.pause?.[key] ?? { at } };
    else if (pointers.pause) {
      const rest = { ...pointers.pause };
      delete rest[key];
      next.pause = rest;
    }
    writeBrandPointersTx(txn, ctx, next, deps.db);
    return { ok: true };
  });
}

/** The card a Keep or Go back answers, or the scope's worse read on the card's own notice. */
async function answerOf(
  ctx: TenantContext,
  loop: EditLoop,
  input: { cardId?: unknown; scope?: unknown },
  deps: EditActionDeps,
): Promise<{ ok: true; scope: string; from: number; to: number; card: AgentAction | null; look: number | null } | { ok: false; error: EditActionError }> {
  if (!loop.isOn()) return { ok: false, error: "switch" };
  const readsOf = async (scope: string, v: number) => {
    const [doc] = await readLoopDays(ctx, [loopDayId.version(ctx.tenantId, scope, v)], deps.db);
    const totals = VersionTotalsSchema.safeParse(doc?.d ?? {});
    return totals.success ? totals.data : null;
  };
  if (input.cardId !== undefined) {
    if (!isAgentActionId(input.cardId)) return { ok: false, error: "not_found" };
    const card = await getAgentAction(ctx, input.cardId, { db: deps.db });
    const g = card ? goBackOf(card) : null;
    if (!card || !g || !inLoop(loop, g.scope)) return { ok: false, error: "not_found" };
    if (card.state !== "proposed") return { ok: false, error: "moved" };
    const totals = await readsOf(g.scope, g.from);
    const looks = [newestRead(totals?.looks)?.look, totals?.card?.look].filter((n): n is number => typeof n === "number");
    return { ok: true, scope: g.scope, from: g.from, to: g.to, card, look: looks.length ? Math.max(...looks) : null };
  }
  if (!inLoop(loop, input.scope)) return { ok: false, error: "scope" };
  const scope = input.scope;
  const pointers = await readBrandPointers(ctx, deps.db);
  const cur = pointers.scopes[scope];
  if (!cur || cur.v <= 0) return { ok: false, error: "not_found" };
  const read = newestRead((await readsOf(scope, cur.v))?.looks);
  if (read?.call !== "worse") return { ok: false, error: "not_worse" };
  const open = await openGoBackCards(ctx, { db: deps.db, now: deps.now }).catch(() => [] as AgentAction[]);
  const card = open.find((a) => goBackOf(a)?.scope === scope && goBackOf(a)?.from === cur.v) ?? null;
  return { ok: true, scope, from: cur.v, to: cur.v - 1, card, look: read.look };
}

/** Keep these rules: keptAt on the pointer with the look of the read it kept, no new version; a card asks again only if a later look reads worse. */
export async function keepEditRules(ctx: TenantContext, loop: EditLoop, input: { cardId?: unknown; scope?: unknown }, deps: EditActionDeps = {}): Promise<EditActionResult> {
  const a = await answerOf(ctx, loop, input, deps);
  if (!a.ok) return fail(a.error);
  const at = (deps.now ?? new Date()).toISOString();
  const r = await inTransaction(ctx, deps, async (txn) => {
    const pointers = await readBrandPointersTx(txn, ctx, deps.db);
    const cur = pointers.scopes[a.scope];
    if (!cur || cur.v !== a.from) return fail("moved");
    const keptLook = Math.max(a.look ?? -1, cur.keptLook ?? -1);
    writeBrandPointersTx(txn, ctx, { ...pointers, scopes: { ...pointers.scopes, [a.scope]: { ...cur, keptAt: at, ...(keptLook >= 0 ? { keptLook } : {}) } } }, deps.db);
    return { ok: true, v: cur.v };
  });
  if (r.ok && a.card) {
    const t = await transitionAgentAction(ctx, a.card.id, { to: "declined", reason: "dismissed", by: actorOf(ctx), at, expectRev: a.card.rev }, { db: deps.db });
    if (t.ok) await countCard(ctx, cardKindOf(a.scope), "declined", { db: deps.db, now: deps.now });
  }
  return r;
}

/** Go back: the named earlier version's rules come back as a new version, refused once the scope moved on. */
export async function goBackEditRules(ctx: TenantContext, loop: EditLoop, input: { cardId?: unknown; scope?: unknown }, deps: EditActionDeps = {}): Promise<EditActionResult> {
  const a = await answerOf(ctx, loop, input, deps);
  if (!a.ok) return fail(a.error);
  const r = await restore(ctx, loop, a.scope, { from: a.from, to: a.to, createdBy: "revert", excluded: [] }, deps);
  if (!r.ok) return r;
  const at = (deps.now ?? new Date()).toISOString();
  await countLearnedSignal(ctx, loop.kind, a.scope, a.from, "reversed", { db: deps.db, now: deps.now });
  if (a.card) {
    const t = await transitionAgentAction(ctx, a.card.id, { to: "acted", by: actorOf(ctx), at, expectRev: a.card.rev, result: { v: r.v ?? null } }, { db: deps.db });
    if (t.ok) await countCard(ctx, cardKindOf(a.scope), "acted", { db: deps.db, now: deps.now });
  }
  return r;
}
