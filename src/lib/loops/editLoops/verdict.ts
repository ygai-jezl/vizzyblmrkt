import { loopDayId, mergeLoopDay, readLoopDays } from "@/lib/tenant/loops";
import { getPatternVersion } from "@/lib/tenant/patternVersions";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { VersionTotalsSchema, type BrandPointers, type LookRead, type VersionTotals } from "@/lib/types/loopDay";
import { proposeGoBack, type ProposeCardOutcome } from "../cards";
import { priorOf } from "../defaults";
import { LOOP_RULES, LOOPS, type Loop, type LoopKind } from "../registry";
import { verdict, type Outputs } from "../verdict";
import { lookReadOf } from "../verdictWords";
import { editLoopsOn } from "./registry";
import { rulesOf, wordsRemoved } from "./rules";
import type { EditLoop } from "./types";

/**
 * The check for an edit loop's rules (Work task 32, piece 2; Work task 55): for the version each
 * scope of each edit loop that is on uses, the loops lane runs the one verdict (../verdict.ts) on
 * edit share, guarded by unused share, at the edits learner's band (0.1), from the scope's per
 * version counters (`lv:`, which the fold adds up from the weeks' shards). A worse read offers a Go
 * back card in Review, as image looks do.
 *
 * - Before: the version before's drafts, written with its rules or with none (arm learned or none;
 *   held back drafts left out). After: this version's drafts written with its rules (arm learned).
 * - Check: of the drafts used, those the team changed (edited) against those used word for word
 *   (kept). In a loop that reads choices (`choice` in ./facts.ts, Work task 54) turning one down is
 *   an answer to what was offered, so it counts with the changed ones: more Suggest another after a
 *   learning offers Go back. Where a person changes words, a draft declined says nothing about them.
 *   Guard: of the drafts made, those never used (made less every answer: kept, edited and declined),
 *   the platform's unused share for a version (unusedOfVersion).
 * - Counters keep no order, so each side's outputs are laid out evenly in the order the verdict
 *   reads them. A version's totals run through the last closed week the fold reached, so a draft
 *   from the last days of a closed week can still be sent after it was counted unused: the guard
 *   leans toward worse, never toward better, which only makes a Go back card come sooner.
 * - The read is kept on the version's `lv:` (by look), for the card on Content › Raise kit.
 *
 * Server only.
 */

/** One scope's read this visit. */
export interface EditVerdict {
  scope: string;
  v: number;
  read: LookRead;
  card?: ProposeCardOutcome | "notice";
}

export interface EditVerdictDeps {
  db?: FirestoreLike;
  now?: Date;
  /** Go back cards the brand's open week has counted already, for the weekly budget. */
  proposedThisWeek?: number;
  /** Cards drop to a notice on the card instead of Review (the attention rule). */
  noticeOnly?: () => Promise<boolean>;
  /** The loops to check, for tests: every edit loop that is on when left out. */
  loops?: readonly EditLoop[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : 0);

/** A version's counters for a kind by arm: made, kept, edited and declined, from its `lv:` totals. */
export function armCounts(totals: VersionTotals | null | undefined, kind: LoopKind, arms: readonly string[]): { made: number; kept: number; edited: number; declined: number } {
  const out = { made: 0, kept: 0, edited: 0, declined: 0 };
  const byArm = isObj(totals?.c) && isObj(totals.c[kind]) ? (totals.c[kind] as Record<string, unknown>) : {};
  for (const arm of arms) {
    const s = byArm[arm];
    if (!isObj(s)) continue;
    out.made += num(s.made);
    out.kept += num(s.kept);
    out.edited += num(s.edited);
    out.declined += num(s.declined);
  }
  return out;
}

/** `hits` of `n` outputs laid out evenly, oldest first: counters keep no order of their own. */
export function spread(hits: number, n: number): boolean[] {
  const h = Math.min(Math.max(0, Math.floor(hits)), Math.max(0, Math.floor(n)));
  return Array.from({ length: Math.max(0, Math.floor(n)) }, (_, i) => Math.floor(((i + 1) * h) / n) > Math.floor((i * h) / n));
}

/** The check's and guard's outputs either side of a version's start, from the two versions' counters for the kind; with `choice`, one turned down counts as a no beside the changed ones. */
export function editOutputs(kind: LoopKind, before: VersionTotals | null | undefined, after: VersionTotals | null | undefined, choice = false): { check: Outputs; guard: Outputs } {
  const b = armCounts(before, kind, ["learned", "none"]);
  const a = armCounts(after, kind, ["learned"]);
  const no = (c: typeof b) => c.edited + (choice ? c.declined : 0);
  const unused = (c: typeof b) => Math.max(0, c.made - c.kept - c.edited - c.declined);
  return {
    check: { before: spread(no(b), b.kept + no(b)), after: spread(no(a), a.kept + no(a)) },
    guard: { before: spread(unused(b), b.made), after: spread(unused(a), a.made) },
  };
}

const totalsOf = (d: unknown): VersionTotals | null => {
  const p = VersionTotalsSchema.safeParse(d ?? {});
  return p.success ? p.data : null;
};

/** The learns line of a loop's kind. */
function lineOf(loop: EditLoop): Loop | null {
  const d = LOOPS[loop.kind];
  return "loop" in d ? d.loop : null;
}

/**
 * Read each edit loop scope's version in use and offer to go back from one that reads worse.
 * Never on rules a person set, never on too few, only from rules in use to a version that can
 * still come back, and never again for a read a person already kept.
 */
export async function runEditVerdicts(ctx: TenantContext, pointers: BrandPointers, deps: EditVerdictDeps = {}): Promise<EditVerdict[]> {
  const now = deps.now ?? new Date();
  const out: EditVerdict[] = [];
  let proposed = deps.proposedThisWeek ?? 0;
  for (const loop of deps.loops ?? editLoopsOn()) {
    const line = lineOf(loop);
    if (!line) continue;
    for (const scope of loop.scopes) {
      const item = await checkScope(ctx, loop, line, scope, pointers, proposed, { ...deps, now });
      if (!item) continue;
      if (item.card === "proposed") proposed += 1;
      out.push(item);
    }
  }
  return out;
}

/** One scope's read and card, or null when it has no rules in use to check. */
async function checkScope(ctx: TenantContext, loop: EditLoop, line: Loop, scope: string, pointers: BrandPointers, proposed: number, deps: EditVerdictDeps & { now: Date }): Promise<EditVerdict | null> {
  const { now } = deps;
  const pointer = pointers.scopes[scope];
  if (!pointer || pointer.v <= 0) return null;
  const [lvNow, lvBefore] = await readLoopDays(ctx, [loopDayId.version(ctx.tenantId, scope, pointer.v), loopDayId.version(ctx.tenantId, scope, pointer.v - 1)], deps.db);
  const [row, prevRow] = await Promise.all([getPatternVersion(ctx, scope, pointer.v, deps.db), pointer.v > 1 ? getPatternVersion(ctx, scope, pointer.v - 1, deps.db) : Promise.resolve(null)]);
  // A version with no rules (a Forget's, or an Undo of a first version) has nothing to check.
  if (rulesOf(row, loop.limits).rules.length === 0) return null;
  const totals = totalsOf(lvNow?.d);
  const outputs = editOutputs(loop.kind, totalsOf(lvBefore?.d), totals, Boolean(loop.choice));
  // The channel's first outputs are its warm up; a later version's before side starts past it.
  const startsAt = pointer.v - 1 === 0 ? 0 : LOOP_RULES.warmUp;
  const v = verdict({ line, check: outputs.check, guard: outputs.guard, prior: { check: priorOf(line.check), guard: priorOf(line.guard) }, startsAt });
  const read = lookReadOf(v, { usableBefore: Math.max(0, outputs.check.before.length - Math.max(0, LOOP_RULES.warmUp - startsAt)), after: outputs.check.after.length, at: now.toISOString() });
  const item: EditVerdict = { scope, v: pointer.v, read };
  await mergeLoopDay(ctx, loopDayId.version(ctx.tenantId, scope, pointer.v), { looks: { [String(read.look ?? 0)]: read } }, deps.db);

  const canGoBack = row?.createdBy !== "forget" && (pointer.v - 1 === 0 || (prevRow !== null && !wordsRemoved(prevRow, loop.limits)));
  if (read.call === "worse" && read.look !== null && pointer.setBy !== "person" && canGoBack) {
    const previous = totals?.card;
    const keptLook = pointer.keptAt ? Math.max(pointer.keptLook ?? -1, previous?.look ?? -1) : -1;
    if (keptLook < read.look) {
      if (deps.noticeOnly && (await deps.noticeOnly().catch(() => false))) item.card = "notice";
      else {
        const r = await proposeGoBack(
          ctx,
          { scope, from: pointer.v, to: pointer.v - 1, proposedThisWeek: proposed, previous: previous ? { id: previous.id } : null, basis: { read, since: pointer.adoptedAt, evidence: null } },
          { db: deps.db, now },
        );
        item.card = r.outcome;
        if (r.outcome === "proposed" && r.id) {
          await mergeLoopDay(ctx, loopDayId.version(ctx.tenantId, scope, pointer.v), { card: { id: r.id, look: read.look, at: now.toISOString() } }, deps.db);
        }
      }
    }
  }
  return item;
}
