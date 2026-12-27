import { readBrandPointers, loopDayId, readLaneState, readLoopDays } from "@/lib/tenant/loops";
import { getPatternVersion, listPatternVersions } from "@/lib/tenant/patternVersions";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { VersionTotalsSchema, type LaneState, type LookRead } from "@/lib/types/loopDay";
import { introCheckLine, introGoBackDetail, introGoBackTitle, introHistoryLine } from "../introWords";
import { gateOf, pairsKey } from "../learners/edits";
import { LOOP_RULES } from "../registry";
import { newestRead } from "../verdictWords";
import type { EditLoopKey } from "./facts";
import { rulesOf, wordsRemoved } from "./rules";
import type { EditLoop } from "./types";
import { pendingLine as pendingWords, seenLine, triedLine, unreadLine, versionLine as versionWords } from "./words";

/**
 * What an edit loop learned (Work task 32, piece 2; Work task 55): the card each loop shows, one
 * part per scope (a "channel" on the card), and the same facts as data for Vizzy's get_learning.
 * Every read is the brand's own, through the tenant layer, in its region; the words come from
 * ./words.ts and ../introWords.ts. The caller checks that the loop is on. Server only.
 */

export type EditScopeState = "in_use" | "set_by_team" | "not_yet" | "forgotten";

export interface EditScopeView {
  scope: string;
  name: string;
  state: EditScopeState;
  /** The version in use (0 for none). */
  v: number;
  versionLine: string | null;
  rules: string[];
  /** For each rule, in how many of the changed drafts it showed, or null when not counted (set by your team, or learned before counts). */
  seen: Array<string | null>;
  checkLine: string | null;
  /** With nothing learned yet: how far it is from learning, or that its drafts couldn't be read. */
  pendingLine: string | null;
  /** A worse read with no Go back card to answer it (a copy without Review, or the attention rule): Keep or Go back here. */
  notice: { title: string; detail: string } | null;
  canUndo: boolean;
  canForget: boolean;
  history: string[];
}

export interface EditLearnedView {
  loop: EditLoopKey;
  role: "admin" | "member";
  paused: boolean;
  channels: EditScopeView[];
}

export interface EditViewDeps {
  db?: FirestoreLike;
  now?: Date;
}

/** Older versions shown in History. */
export const HISTORY_ROWS = 10;

async function scopeView(
  ctx: TenantContext,
  loop: EditLoop,
  scope: string,
  pointer: Awaited<ReturnType<typeof readBrandPointers>>["scopes"][string] | undefined,
  triedOf: (scope: string) => Promise<string | undefined>,
  deps: EditViewDeps,
): Promise<EditScopeView> {
  const now = deps.now ?? new Date();
  const v = pointer?.v ?? 0;
  const [row, versions, lv] = await Promise.all([
    v > 0 ? getPatternVersion(ctx, scope, v, deps.db) : Promise.resolve(null),
    listPatternVersions(ctx, scope, 50, deps.db),
    v > 0 ? readLoopDays(ctx, [loopDayId.version(ctx.tenantId, scope, v)], deps.db).then(([d]) => d) : Promise.resolve(null),
  ]);
  const inUse = rulesOf(row, loop.limits);
  const has = inUse.rules.length > 0;
  const totals = VersionTotalsSchema.safeParse(lv?.d ?? {});
  const read: LookRead | null = totals.success ? newestRead(totals.data.looks) : null;
  const state: EditScopeState = has ? (pointer?.setBy === "person" ? "set_by_team" : "in_use") : row?.createdBy === "forget" ? "forgotten" : "not_yet";

  let pendingLine: string | null = null;
  if (!has) {
    const excluded = new Set(versions.flatMap((r) => r.excludedEvidence ?? []));
    const found = await loop.readPairs(ctx, scope, deps.db).catch(() => null);
    const pairs = (found ?? []).filter((p) => !excluded.has(p.id) && loop.changedEnough(p));
    const gate = gateOf(scope, pointer, false, pairs, new Set(), now);
    // The learner read these same drafts and learned nothing (its tried key, on the lane): it waits for another changed draft.
    // It reads the learner's key only when a run would be due, and the learner keys the pairs its
    // cleaning kept, so a pair it dropped (a person erased since) shows the next run line instead.
    const sent = pairs.slice(0, LOOP_RULES.editPairs);
    const tried = "open" in gate ? await triedOf(scope) : undefined;
    if (!found) pendingLine = unreadLine(loop);
    else pendingLine = tried && tried === pairsKey(sent.map((p) => p.id)) ? triedLine(loop, sent.length) : pendingWords(loop, pairs.length, LOOP_RULES.editsFloor, "open" in gate);
  }

  const kept = pointer?.keptAt ? Math.max(pointer.keptLook ?? -1, totals.success ? (totals.data.card?.look ?? -1) : -1) : -1;
  const worse = has && read?.call === "worse" && read.look !== null && pointer?.setBy !== "person" && kept < read.look && !totals.data?.card;
  return {
    scope,
    name: loop.scopeName(scope),
    state,
    v,
    versionLine: has && pointer ? versionWords(loop, { v, at: pointer.adoptedAt, changed: row?.editCounts?.changed ?? null, setBy: pointer.setBy }) : null,
    rules: inUse.rules.map((r) => r.text),
    seen: inUse.rules.map((r) => {
      const item = row?.items?.find((i) => i.id === r.id);
      return item?.seen ? seenLine(loop, item.seen) : null;
    }),
    checkLine: has ? introCheckLine(read, loop.unused, loop.choice) : null,
    pendingLine,
    notice: worse && read ? { title: introGoBackTitle(scope, v, read), detail: introGoBackDetail(read, v, v - 1, loop.drafts, loop.unused, loop.choice) } : null,
    canUndo: v > 0 && row?.createdBy !== "forget",
    canForget: has,
    history: versions
      .filter((r) => r.version < v)
      .sort((a, b) => b.version - a.version)
      .slice(0, HISTORY_ROWS)
      .map((r) => introHistoryLine({ v: r.version, at: r.createdAt, createdBy: r.createdBy, setBy: r.setBy ?? "learned", rules: rulesOf(r, loop.limits).rules.length, removed: wordsRemoved(r, loop.limits) })),
  };
}

/** The card: each scope's rules in use, its check, and how far a scope with none is from learning. */
export async function editLearnedView(ctx: TenantContext, loop: EditLoop, deps: EditViewDeps = {}): Promise<EditLearnedView> {
  const pointers = await readBrandPointers(ctx, deps.db);
  // The lane's tried keys (`ls:`), read once and only for a scope with no rules whose run is due.
  let lane: Promise<LaneState> | null = null;
  const triedOf = (scope: string) => (lane ??= readLaneState(ctx, deps.db).catch((): LaneState => ({}))).then((l) => l.introTried?.[scope]);
  const channels = await Promise.all(loop.scopes.map((scope) => scopeView(ctx, loop, scope, pointers.scopes[scope], triedOf, deps)));
  return { loop: loop.loop, role: ctx.role === "admin" ? "admin" : "member", paused: Boolean(pointers.pause?.[loop.loop]), channels };
}
