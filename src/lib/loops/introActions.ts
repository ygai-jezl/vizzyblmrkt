import { getAgentAction } from "@/lib/ontology/agentActions";
import type { EventActor } from "@/lib/ontology/events";
import { isIntroLearningOn } from "@/lib/raise/said/flags";
import { forTenant, transitionAgentAction } from "@/lib/tenant";
import { loopDayId, readBrandPointers, readBrandPointersTx, readLoopDays, runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersionTx, getPatternVersion, listPatternVersions, readPatternVersionTx, removeWordsTx } from "@/lib/tenant/patternVersions";
import type { FirestoreLike, TenantContext, TransactionLike } from "@/lib/tenant/types";
import { isAgentActionId, type AgentAction } from "@/lib/types/agentAction";
import { EVIDENCE_IDS_MAX, type LearnedItem, type LearnedPatternVersion } from "@/lib/types/learnedPatternVersion";
import { VersionTotalsSchema, type BrandPointers } from "@/lib/types/loopDay";
import { goBackOf, openGoBackCards, supersedeGoBackCards } from "./cards";
import { countCard, countLearnedSignal } from "./count";
import { clipExample, INTRO_KIND, INTRO_LOOP, introRulesOf, introWordsRemoved, isIntroScope } from "./introRules";
import { LOOP_RULES, type IntroScope } from "./registry";
import { INTRO_RULES_REFUSED, INTRO_RULES_SHAPE } from "./introWords";
import { textRefusalOf } from "./textCheck";
import { newestRead } from "./verdictWords";

/**
 * The person actions on the rules Vizzy learned for an intro channel (Work task 32, piece 2),
 * behind POST /api/admin/raise/learned: Undo, Edit the rules, Forget, Pause and Resume, Keep these
 * rules and Go back. Admins only (the route checks), and only with intro learning on. Each that
 * moves a channel's rules writes a new version row and the brand's pointer (`lb:`) in one regional
 * transaction, as the image actions do (./actions.ts), so the two never disagree; `by` comes from
 * the signed in member, onto the row.
 *
 * - Undo writes the version before's rules again as a new version (undoing a first version leaves
 *   none), leaves out the changed intros that made the undone rules due (those sent after the
 *   version before began), counts undone, and closes an open Go back card for the channel. It is
 *   refused on a Forget, or when the rules it would restore had their words removed.
 * - Edit writes rules set by a person, never held back and left alone by the learner; the same text
 *   check as the learner's refuses links, email addresses, handles and phone numbers.
 * - Forget writes a version with no rules, leaves out every intro that taught them, takes the words
 *   out of every older row of the channel that held any of them, and closes open cards.
 * - Pause keeps the rules in use and learns nothing new on either channel until Resume.
 * - Keep puts keptAt on the pointer with the look of the worse read it kept, and writes no new
 *   version; Go back writes the named earlier version's rules again. Both answer a Go back card, or
 *   the worse read on the card's own notice.
 * Server only.
 */

export type IntroOp = "undo" | "edit" | "forget" | "pause" | "resume" | "keep" | "go_back";

export type IntroActionError = "switch" | "scope" | "nothing_to_undo" | "nothing_to_forget" | "forgotten" | "words_removed" | "moved" | "not_found" | "not_worse" | "text_refused" | "write_failed";

export type IntroActionResult = { ok: true; v?: number; restored?: number; restoredAt?: string | null; wasPerson?: boolean } | { ok: false; error: IntroActionError; message?: string };

export interface IntroActionDeps {
  db?: FirestoreLike;
  now?: Date;
}

const fail = (error: IntroActionError, message?: string): IntroActionResult => ({ ok: false, error, ...(message ? { message } : {}) });

/** The member who acted, as the version row keeps it: an id, never an address. */
function byOf(ctx: TenantContext): string | undefined {
  const id = ctx.userId;
  return id && !id.includes("@") ? id.slice(0, 128) : undefined;
}

const actorOf = (ctx: TenantContext): EventActor => ({ type: "member", id: byOf(ctx) ?? null });

type VersionInput = Omit<LearnedPatternVersion, "id" | "tenantId">;

function versionRow(scope: string, v: number, at: string, rest: Partial<VersionInput> & Pick<VersionInput, "createdBy" | "setBy" | "items" | "change">): VersionInput {
  return { channel: scope, version: v, directive: null, perform: [], avoid: [], judgeRationale: "", evidence: [], createdAt: at, loop: INTRO_LOOP, ...rest };
}

/** A row's items that still hold words, copied for a new row. */
const wordsOf = (row: LearnedPatternVersion | null): LearnedItem[] => (row?.items ?? []).filter((i) => typeof i.text === "string" && i.text.trim().length > 0).map((i) => ({ ...i }));

/** Run a change in one regional transaction; a failed commit is a write_failed, never a throw. */
async function inTransaction(ctx: TenantContext, deps: IntroActionDeps, fn: (txn: TransactionLike) => Promise<IntroActionResult>): Promise<IntroActionResult> {
  try {
    return await runLoopsTransaction(ctx, fn, deps.db);
  } catch (err) {
    console.warn("[loops] a person's change to learned intro rules failed", err instanceof Error ? err.message.slice(0, 200) : "error");
    return fail("write_failed");
  }
}

function guard(scope: unknown): IntroActionResult | null {
  if (!isIntroLearningOn()) return fail("switch");
  if (!isIntroScope(scope)) return fail("scope");
  return null;
}

/** The changed intros that taught a version and were sent after the version before began: what made it due. */
async function triggerPairs(ctx: TenantContext, row: LearnedPatternVersion, prevAt: string | null, db?: FirestoreLike): Promise<string[]> {
  const ids = row.evidenceIds ?? [];
  if (ids.length === 0) return [];
  const repo = forTenant(ctx, db).personMessages;
  const rows = await Promise.all(ids.map((id) => repo.getById(id)));
  return rows
    .filter((r) => r && (!prevAt || r.at > prevAt))
    .map((r) => r!.id)
    .slice(0, EVIDENCE_IDS_MAX);
}

/**
 * Write the rules of version `to` again as the channel's next version (Undo and Go back), after
 * checking in the transaction that the channel still uses `from`.
 */
async function restore(ctx: TenantContext, scope: IntroScope, input: { from: number; to: number; createdBy: "undo" | "revert"; excluded: string[] }, deps: IntroActionDeps): Promise<IntroActionResult> {
  const at = (deps.now ?? new Date()).toISOString();
  return inTransaction(ctx, deps, async (txn) => {
    const pointers = await readBrandPointersTx(txn, ctx, deps.db);
    const cur = pointers.scopes[scope];
    if (!cur || cur.v !== input.from) return fail("moved");
    const [curRow, target] = await Promise.all([readPatternVersionTx(txn, ctx, scope, input.from, deps.db), input.to > 0 ? readPatternVersionTx(txn, ctx, scope, input.to, deps.db) : Promise.resolve(null)]);
    if (curRow?.createdBy === "forget") return fail("forgotten");
    if (input.to > 0 && (!target || introWordsRemoved(target))) return fail("words_removed");
    const items = wordsOf(target);
    const has = introRulesOf(target).rules.length > 0;
    const v = input.from + 1;
    const setBy = has ? (target?.setBy ?? "learned") : "learned";
    appendPatternVersionTx(
      txn,
      ctx,
      versionRow(scope, v, at, {
        createdBy: input.createdBy,
        setBy,
        items: has ? items : [],
        change: { op: "revert", itemId: "r1" },
        ...(input.excluded.length ? { excludedEvidence: input.excluded.slice(0, EVIDENCE_IDS_MAX) } : {}),
        // The intros that taught the rules come back with them, so a later Forget leaves them out too.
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

/** Undo: the rules before come back as a new version, and the changed intros that made the undone rules due are left out from now on. */
export async function undoIntroRules(ctx: TenantContext, scope: unknown, deps: IntroActionDeps = {}): Promise<IntroActionResult> {
  const blocked = guard(scope);
  if (blocked) return blocked;
  const s = scope as IntroScope;
  const pointers = await readBrandPointers(ctx, deps.db);
  const cur = pointers.scopes[s];
  if (!cur || cur.v <= 0) return fail("nothing_to_undo");
  const [curRow, prevRow] = await Promise.all([getPatternVersion(ctx, s, cur.v, deps.db), cur.v > 1 ? getPatternVersion(ctx, s, cur.v - 1, deps.db) : Promise.resolve(null)]);
  if (!curRow) return fail("not_found");
  if (curRow.createdBy === "forget") return fail("forgotten");
  const excluded = curRow.setBy === "learned" ? await triggerPairs(ctx, curRow, prevRow?.createdAt ?? null, deps.db) : [];
  const r = await restore(ctx, s, { from: cur.v, to: cur.v - 1, createdBy: "undo", excluded }, deps);
  if (r.ok) {
    await countLearnedSignal(ctx, INTRO_KIND, s, cur.v, "undone", { db: deps.db, now: deps.now });
    await supersedeGoBackCards(ctx, s, actorOf(ctx), { db: deps.db, now: deps.now });
  }
  return r;
}

/** A person's rules and examples, one line each, checked as the learner's are; or why not. */
export function checkIntroRules(input: { rules: unknown; examples?: unknown }): { ok: true; rules: string[]; examples: string[] } | { ok: false; message: string } {
  const lines = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean) : null);
  const rules = lines(input.rules);
  const examples = input.examples === undefined ? [] : lines(input.examples);
  if (!rules || !examples || rules.length === 0) return { ok: false, message: INTRO_RULES_SHAPE };
  if (rules.length > LOOP_RULES.ruleItems || examples.length > LOOP_RULES.examples) return { ok: false, message: INTRO_RULES_SHAPE };
  if (rules.some((r) => r.length > LOOP_RULES.ruleChars)) return { ok: false, message: INTRO_RULES_SHAPE };
  const clipped = examples.map(clipExample);
  for (const t of [...rules, ...clipped]) if (textRefusalOf(t)) return { ok: false, message: INTRO_RULES_REFUSED };
  return { ok: true, rules, examples: clipped };
}

/** Edit: rules set by a person, always used, never held back, and left alone by the learner. */
export async function editIntroRules(ctx: TenantContext, scope: unknown, input: { rules: unknown; examples?: unknown }, deps: IntroActionDeps = {}): Promise<IntroActionResult> {
  const blocked = guard(scope);
  if (blocked) return blocked;
  const s = scope as IntroScope;
  const words = checkIntroRules(input);
  if (!words.ok) return fail("text_refused", words.message);
  const at = (deps.now ?? new Date()).toISOString();
  const r = await inTransaction(ctx, deps, async (txn) => {
    const pointers = await readBrandPointersTx(txn, ctx, deps.db);
    const cur = pointers.scopes[s];
    const curRow = cur && cur.v > 0 ? await readPatternVersionTx(txn, ctx, s, cur.v, deps.db) : null;
    const v = (cur?.v ?? 0) + 1;
    const items: LearnedItem[] = [
      ...words.rules.map((text, i) => ({ id: `r${i + 1}`, type: "rule" as const, text, trust: "person" as const, from: "person" as const })),
      ...words.examples.map((text, i) => ({ id: `e${i + 1}`, type: "example" as const, text, trust: "person" as const, from: "person" as const })),
    ];
    appendPatternVersionTx(
      txn,
      ctx,
      versionRow(s, v, at, { createdBy: "person", setBy: "person", items, change: { op: introRulesOf(curRow).rules.length ? "edit" : "add", itemId: "r1" }, ...(byOf(ctx) ? { by: byOf(ctx) } : {}) }),
      deps.db,
    );
    writeBrandPointersTx(txn, ctx, { ...pointers, scopes: { ...pointers.scopes, [s]: { v, setBy: "person", adoptedAt: at } } }, deps.db);
    return { ok: true, v };
  });
  if (r.ok) await supersedeGoBackCards(ctx, s, actorOf(ctx), { db: deps.db, now: deps.now });
  return r;
}

/** Forget: no rules for the channel, and never learn again from the intros that taught them. */
export async function forgetIntroRules(ctx: TenantContext, scope: unknown, deps: IntroActionDeps = {}): Promise<IntroActionResult> {
  const blocked = guard(scope);
  if (blocked) return blocked;
  const s = scope as IntroScope;
  const at = (deps.now ?? new Date()).toISOString();
  const pointers = await readBrandPointers(ctx, deps.db);
  const cur = pointers.scopes[s];
  if (!cur || cur.v <= 0) return fail("nothing_to_forget");
  const curRow = await getPatternVersion(ctx, s, cur.v, deps.db);
  const forgotten = new Set(wordsOf(curRow).map((i) => i.text!.trim()));
  if (!curRow || introRulesOf(curRow).rules.length === 0) return fail("nothing_to_forget");
  // Every older row of the channel that holds any of the same words (an Undo or Go back copies them).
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
      versionRow(s, v, at, { createdBy: "forget", setBy: "learned", items: [], change: { op: "retire", itemId: "r1" }, ...(evidence.length ? { excludedEvidence: evidence } : {}), ...(byOf(ctx) ? { by: byOf(ctx) } : {}) }),
      deps.db,
    );
    writeBrandPointersTx(txn, ctx, { ...now, scopes: { ...now.scopes, [s]: { v, setBy: "learned", adoptedAt: at } } }, deps.db);
    return { ok: true, v };
  });
  if (r.ok) await supersedeGoBackCards(ctx, s, actorOf(ctx), { db: deps.db, now: deps.now });
  return r;
}

/** Pause or resume intro learning on both channels: the rules in use stay in use, and nothing new is learned until Resume. */
export async function setIntroLearningPaused(ctx: TenantContext, paused: boolean, deps: IntroActionDeps = {}): Promise<IntroActionResult> {
  if (!isIntroLearningOn()) return fail("switch");
  const at = (deps.now ?? new Date()).toISOString();
  return inTransaction(ctx, deps, async (txn) => {
    const pointers = await readBrandPointersTx(txn, ctx, deps.db);
    const next: BrandPointers = { ...pointers };
    if (paused) next.pause = { ...(pointers.pause ?? {}), intro: pointers.pause?.intro ?? { at } };
    else if (pointers.pause) {
      const { intro: _was, ...rest } = pointers.pause;
      void _was;
      next.pause = rest;
    }
    writeBrandPointersTx(txn, ctx, next, deps.db);
    return { ok: true };
  });
}

/** The card a Keep or Go back answers, or the channel's worse read on the card's own notice. */
async function answerOf(
  ctx: TenantContext,
  input: { cardId?: unknown; scope?: unknown },
  deps: IntroActionDeps,
): Promise<{ ok: true; scope: IntroScope; from: number; to: number; card: AgentAction | null; look: number | null } | { ok: false; error: IntroActionError }> {
  if (!isIntroLearningOn()) return { ok: false, error: "switch" };
  const readsOf = async (scope: string, v: number) => {
    const [doc] = await readLoopDays(ctx, [loopDayId.version(ctx.tenantId, scope, v)], deps.db);
    const totals = VersionTotalsSchema.safeParse(doc?.d ?? {});
    return totals.success ? totals.data : null;
  };
  if (input.cardId !== undefined) {
    if (!isAgentActionId(input.cardId)) return { ok: false, error: "not_found" };
    const card = await getAgentAction(ctx, input.cardId, { db: deps.db });
    const g = card ? goBackOf(card) : null;
    if (!card || !g || !isIntroScope(g.scope)) return { ok: false, error: "not_found" };
    if (card.state !== "proposed") return { ok: false, error: "moved" };
    const totals = await readsOf(g.scope, g.from);
    const looks = [newestRead(totals?.looks)?.look, totals?.card?.look].filter((n): n is number => typeof n === "number");
    return { ok: true, scope: g.scope, from: g.from, to: g.to, card, look: looks.length ? Math.max(...looks) : null };
  }
  if (!isIntroScope(input.scope)) return { ok: false, error: "scope" };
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
export async function keepIntroRules(ctx: TenantContext, input: { cardId?: unknown; scope?: unknown }, deps: IntroActionDeps = {}): Promise<IntroActionResult> {
  const a = await answerOf(ctx, input, deps);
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
    if (t.ok) await countCard(ctx, "loop_learn", "declined", { db: deps.db, now: deps.now });
  }
  return r;
}

/** Go back: the named earlier version's rules come back as a new version, refused once the channel moved on. */
export async function goBackIntroRules(ctx: TenantContext, input: { cardId?: unknown; scope?: unknown }, deps: IntroActionDeps = {}): Promise<IntroActionResult> {
  const a = await answerOf(ctx, input, deps);
  if (!a.ok) return fail(a.error);
  const r = await restore(ctx, a.scope, { from: a.from, to: a.to, createdBy: "revert", excluded: [] }, deps);
  if (!r.ok) return r;
  const at = (deps.now ?? new Date()).toISOString();
  await countLearnedSignal(ctx, INTRO_KIND, a.scope, a.from, "reversed", { db: deps.db, now: deps.now });
  if (a.card) {
    const t = await transitionAgentAction(ctx, a.card.id, { to: "acted", by: actorOf(ctx), at, expectRev: a.card.rev, result: { v: r.v ?? null } }, { db: deps.db });
    if (t.ok) await countCard(ctx, "loop_learn", "acted", { db: deps.db, now: deps.now });
  }
  return r;
}
