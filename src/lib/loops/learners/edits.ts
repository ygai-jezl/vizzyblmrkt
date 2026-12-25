import { generateJsonWithSchema } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { aiUsage } from "@/lib/plans/meter";
import { getTenantById } from "@/lib/tenant";
import { readBrandPointers } from "@/lib/tenant/loops";
import { getPatternVersion, listPatternVersions } from "@/lib/tenant/patternVersions";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandPointers } from "@/lib/types/loopDay";
import { countLearnOutcome } from "../count";
import { EDIT_LOOPS } from "../editLoops/registry";
import { rulesOf } from "../editLoops/rules";
import type { EditLoop, EditPair } from "../editLoops/types";
import { currentText, groundLearnings, LEARNINGS_SCHEMA, learningsFrom, pairsText } from "../editLoops/grounding";
import { textRefusalOf } from "../textCheck";
import { brandLearnFacts, learnLogEntry, onceTenant, writeLearnLog, type BrandLearnFacts, type LearnLogEntry, type LearnReason, type LearnResult, type TenantLoad } from "../learnLog";
import { LOOP_RULES } from "../registry";
import { proposeLearnedRules } from "../write";
import { DEADLINE_MARGIN_MS, takeCall, type LearnRun, type Synthesize } from "./votes";

/**
 * The edits learner (Work task 32, piece 2; ADR-0021 step 7; Work task 55): each scope of each edit
 * loop (../editLoops/registry.ts) learns from how the brand's team changed YouGrow's drafts there
 * before using them. Learnings only: it never keeps a draft, or a part of one, as an example.
 * The loops lane runs it for a brand on its usual visit (src/lib/loops/tick.ts). It adopts through
 * the one writer (proposeLearnedRules in ../write.ts), with a notice and Undo on the screens.
 *
 * - A loop never runs with its switch off or while it is paused; a scope never learns on rules a
 *   person set, while a Go back card for it is open, or past the copy's daily ceiling.
 * - A scope's first learnings come once it has LOOP_RULES.editsFloor changed drafts on as many
 *   different days. Then it learns again once LOOP_RULES.newEdits more arrive since the learnings
 *   in use began, at most every LOOP_RULES.learnEveryDays days.
 * - Evidence: the newest LOOP_RULES.editPairs drafts a person changed enough to teach anything, as
 *   the loop reads them on its store's index. A draft used as written, or a tiny change, teaches
 *   nothing (it still counts as kept or edited for the check).
 * - A loop that reads choices (`choice` in ../editLoops/facts.ts, Work task 54) learns the same way
 *   from what was offered beside what the team chose, with its own prompt: a choice taken as offered
 *   teaches nothing.
 * - Before the model sees a pair, the loop's own cleaning takes every person and fact out of it
 *   (for intros, src/lib/raise/said/introPairs.ts).
 * - One model call per scope under loop_learn, within the run's deadline. A model that is
 *   missing, fails or times out adopts nothing, and the learner tries again on the next visit.
 * - Pairs an Undo or a Forget left out (`excludedEvidence` on a version row) never teach again.
 * - Each outcome that isn't a wait writes a loop_learn line with its scope and is counted in the
 *   week's shards. Words are never counted or logged.
 *
 * Server only.
 */

const DAY_MS = 86_400_000;

/** Version rows read for what was left out: an Undo's and a Forget's. */
const VERSION_ROWS = 50;

/** Why a scope waited this visit: nothing is counted or logged for a wait. */
export type EditsWaitReason = "paused" | "set_by_person" | "go_back_open" | "week" | "floor" | "new_edits" | "unchanged";

export type EditsOutcome =
  | { scope: string; outcome: "learned"; v: number }
  | { scope: string; outcome: "refused"; reason: LearnReason; code?: string }
  | { scope: string; outcome: "waiting"; why: EditsWaitReason; have?: number; need?: number };

export interface EditsLearnerResult {
  /** Every edit loop is off, or every one that is on is paused. */
  skipped?: "switch" | "paused";
  outcomes: EditsOutcome[];
  /** Messages read. */
  rows: number;
  /** A read or write failed part way: the lane tries again on its next visit. */
  failed?: boolean;
  /** The scopes whose tried key changed this visit, for the lane's `introTried`: the pairs a refused learn read, or "" once one learns. */
  tried?: Record<string, string>;
}

/**
 * Refusals that the same pairs would meet again: a name, too many or too long, or nothing that held
 * across 2 pairs. An answer that couldn't be read is tried again on the next visit.
 */
const TRIED_AGAIN_REFUSES = (reason: LearnReason) => reason === "trust" || reason === "full" || reason === "floor";

/** The code a learn logs when nothing the team changes held across at least LOOP_RULES.learningPairs pairs: a good answer, not a failure. */
export const NOTHING_CONSISTENT = "nothing_consistent";

/** A short key for a set of pairs: the same ids in any order give the same key. */
export function pairsKey(ids: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const ch of [...ids].sort().join("|")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${ids.length}.${h.toString(36)}`;
}

export interface EditsLearnerDeps {
  db?: FirestoreLike;
  now?: Date;
  clock?: () => number;
  synthesize?: Synthesize;
  loadTenant?: TenantLoad;
  /** Scopes with a Go back card open: they never learn while it is. */
  goBackOpen?: () => Promise<ReadonlySet<string>>;
  /** For each scope, the key of the pairs its last refused learn read (the lane's `introTried`). */
  tried?: Readonly<Record<string, string>>;
  log?: (entry: LearnLogEntry) => Promise<void> | void;
  /** The loops to run, for tests: every edit loop when left out. */
  loops?: readonly EditLoop[];
}

const dayOf = (iso: string) => iso.slice(0, 10);

type Waiting = Extract<EditsOutcome, { outcome: "waiting" }>;

/** Why a scope waits whatever its changed drafts say: rules a person set, an open Go back card, or rules adopted under a week ago. Read before any draft. */
export function holdOf(scope: string, pointer: BrandPointers["scopes"][string] | undefined, goBack: ReadonlySet<string>, now: Date): Waiting | null {
  if (pointer?.setBy === "person") return { scope, outcome: "waiting", why: "set_by_person" };
  if (goBack.has(scope)) return { scope, outcome: "waiting", why: "go_back_open" };
  if (pointer && pointer.v > 0 && now.getTime() - Date.parse(pointer.adoptedAt) < LOOP_RULES.learnEveryDays * DAY_MS) return { scope, outcome: "waiting", why: "week" };
  return null;
}

/** Whether a scope may learn this visit, from its pointer, the Go back cards and its changed drafts. */
export function gateOf(
  scope: string,
  pointer: BrandPointers["scopes"][string] | undefined,
  hasRules: boolean,
  pairs: readonly EditPair[],
  goBack: ReadonlySet<string>,
  now: Date,
): { open: true } | Waiting {
  const hold = holdOf(scope, pointer, goBack, now);
  if (hold) return hold;
  if (!hasRules) {
    const days = new Set(pairs.map((p) => dayOf(p.at))).size;
    if (pairs.length < LOOP_RULES.editsFloor.pairs || days < LOOP_RULES.editsFloor.days) return { scope, outcome: "waiting", why: "floor", have: pairs.length, need: LOOP_RULES.editsFloor.pairs };
    return { open: true };
  }
  const fresh = pairs.filter((p) => pointer && p.at > pointer.adoptedAt).length;
  if (fresh < LOOP_RULES.newEdits) return { scope, outcome: "waiting", why: "new_edits", have: fresh, need: LOOP_RULES.newEdits };
  return { open: true };
}

/**
 * One visit of the edits learner to one brand: each scope of each edit loop that is on, free to
 * learn and due learns its next rules, within the run's budget. Never throws for a brand's own
 * trouble: a failure is an outcome, counted and logged.
 */
export async function runEditsLearner(ctx: TenantContext, run: LearnRun, deps: EditsLearnerDeps = {}): Promise<EditsLearnerResult> {
  const loops = (deps.loops ?? EDIT_LOOPS).filter((l) => l.isOn());
  if (loops.length === 0) return { skipped: "switch", outcomes: [], rows: 0 };
  const now = deps.now ?? new Date();
  const clock = deps.clock ?? Date.now;
  const db = deps.db;

  let facts: BrandLearnFacts | null = null;
  // Counted under the loop's own kind, so each loop's row shows its learning; logged as loop_learn with its scope.
  const log = async (result: LearnResult, kind: EditLoop["kind"], scope: string, entries?: number) => {
    facts ??= await brandLearnFacts(ctx, onceTenant(deps.loadTenant ?? getTenantById)).catch(() => ({ plan: "none" as const, granted: null, grantedOnly: false, region: ctx.region, agentRegion: null }));
    await (deps.log ?? writeLearnLog)(learnLogEntry("loop_learn", ctx.tenantId, facts, result, entries, scope));
    await countLearnOutcome(ctx, kind, result.outcome === "learned" ? "learned" : result.reason, { db, now });
  };

  const outcomes: EditsOutcome[] = [];
  let rows = 0;
  let failed = false;
  const tried: Record<string, string> = {};
  try {
    const pointers = await readBrandPointers(ctx, db);
    const running = loops.filter((l) => !pointers.pause?.[l.loop]);
    if (running.length === 0) return { skipped: "paused", outcomes, rows };
    const goBack = (await deps.goBackOpen?.()) ?? new Set<string>();

    for (const loop of loops) {
      if (!running.includes(loop)) {
        for (const scope of loop.scopes) outcomes.push({ scope, outcome: "waiting", why: "paused" });
        continue;
      }
      for (const scope of loop.scopes) {
        // One scope's failed read, such as an index still being made, stops only that scope: the
        // lane tries it again on its next visit.
        const learned = await learnScope(ctx, run, loop, scope, pointers, goBack, { ...deps, now, clock }, log).catch((err: unknown) => {
          console.warn(`[loops] the edits learner failed for ${scope}`, err instanceof Error ? err.message.slice(0, 200) : "error");
          return null;
        });
        if (!learned) {
          failed = true;
          continue;
        }
        rows += learned.rows;
        outcomes.push(learned.outcome);
        if (learned.tried !== undefined) tried[scope] = learned.tried;
      }
    }
  } catch (err) {
    console.warn("[loops] the edits learner failed for a brand", err instanceof Error ? err.message.slice(0, 200) : "error");
    failed = true;
  }
  return { outcomes, rows, ...(failed ? { failed } : {}), ...(Object.keys(tried).length ? { tried } : {}) };
}

/** One scope's learn this visit: its outcome, the drafts it read, and its new tried key when that changed. */
async function learnScope(
  ctx: TenantContext,
  run: LearnRun,
  loop: EditLoop,
  scope: string,
  pointers: BrandPointers,
  goBack: ReadonlySet<string>,
  deps: EditsLearnerDeps & { now: Date; clock: () => number },
  log: (result: LearnResult, kind: EditLoop["kind"], scope: string, entries?: number) => Promise<void>,
): Promise<{ outcome: EditsOutcome; rows: number; tried?: string }> {
  const { now, clock, db } = deps;
  let rows = 0;
  let key: string | null = null;
  const refused = async (reason: LearnReason, code?: string) => {
    await log({ outcome: "skipped", reason, ...(code ? { code } : {}) }, loop.kind, scope);
    return { outcome: { scope, outcome: "refused" as const, reason, ...(code ? { code } : {}) }, rows, ...(key && TRIED_AGAIN_REFUSES(reason) ? { tried: key } : {}) };
  };
  const pointer = pointers.scopes[scope];
  // A scope that waits whatever its drafts say reads none of them.
  const hold = holdOf(scope, pointer, goBack, now);
  if (hold) return { outcome: hold, rows };
  const row = pointer && pointer.v > 0 ? await getPatternVersion(ctx, scope, pointer.v, db) : null;
  const inUse = rulesOf(row, loop.limits);
  const [read, versions] = await Promise.all([loop.readPairs(ctx, scope, db), listPatternVersions(ctx, scope, VERSION_ROWS, db)]);
  rows += read.length;
  // Pairs an Undo or a Forget left out never teach again.
  const excluded = new Set(versions.flatMap((r) => r.excludedEvidence ?? []));
  const pairs = read.filter((p) => !excluded.has(p.id) && loop.changedEnough(p)).slice(0, LOOP_RULES.editPairs);
  const gate = gateOf(scope, pointer, inUse.rules.length > 0, pairs, goBack, now);
  if (!("open" in gate)) return { outcome: gate, rows };
  // The same pairs that taught the rules in use teach nothing new.
  const ids = pairs.map((p) => p.id);
  const before = new Set(row?.evidenceIds ?? []);
  if (row && ids.length > 0 && ids.every((id) => before.has(id))) return { outcome: { scope, outcome: "waiting", why: "unchanged" }, rows };

  // A read that fails while cleaning is an error, counted and tried again next visit, and the
  // other scopes and loops still run.
  const prepared = await loop.prepare(ctx, pairs, db).catch(() => null);
  if (!prepared) return refused("error", "prepare");
  // Pairs the cleaning left out (a person erased since) are gone, and what is left must still pass the floor and the new edits.
  const kept = prepared.kept;
  const keptGate = kept.length === pairs.length ? gate : gateOf(scope, pointer, inUse.rules.length > 0, kept, goBack, now);
  if (!("open" in keptGate)) return { outcome: keptGate, rows };
  // The same pairs a refused learn read teach nothing new either.
  key = pairsKey(kept.map((p) => p.id));
  if (deps.tried?.[scope] === key) return { outcome: { scope, outcome: "waiting", why: "unchanged" }, rows };

  const left = run.deadlineMs - clock();
  if (left < LOOP_RULES.learnStartMs) return refused("budget", "time");
  if (!takeCall(run)) return refused("budget", run.dayLeft <= 0 ? "day" : "run");
  const timeoutMs = Math.min(LOOP_RULES.learnCallMs, left - DEADLINE_MARGIN_MS);
  const started = clock();
  // The open prompts: no list of things to look for and no examples, so what the team's edits or
  // choices show is what is learned (../editLoops/grounding.ts).
  const prompt = renderPrompt(loop.choice ? "loops.choice_learnings" : "loops.edit_learnings", {
    draft_words: loop.words(scope),
    current: currentText(inUse.rules),
    pairs: pairsText(prepared.shown, loop.choice ? "choices" : "edits"),
    max_items: loop.limits.items,
    max_chars: loop.limits.chars,
  });
  const text = await (
    deps.synthesize ??
    ((p, o) =>
      generateJsonWithSchema(p, {
        schema: LEARNINGS_SCHEMA,
        timeoutMs: o.timeoutMs,
        temperature: 0.2,
        usage: o.usage,
      }))
  )(prompt, { timeoutMs, usage: aiUsage(ctx, "loop_learn") }).catch(() => null);
  if (text === null) return refused("error", clock() - started >= timeoutMs - 50 ? "deadline" : "model");
  const answer = learningsFrom(text);
  if (!answer) return refused("error", "answer");
  // A learning stands only when at least 2 of the pairs shown bear it out.
  const grounded = groundLearnings(answer, prepared.shown.length);
  // Nothing that held is a good answer: logged, and the rules in use stay.
  if (grounded.length === 0) return refused("floor", NOTHING_CONSISTENT);
  // A learning the writer would refuse (a name, link, address, handle or phone number) is left out
  // here, so one bad line doesn't cost the rest; the writer still checks them all. One too long
  // for the writer is left out too, and the rest stop at the loop's limit.
  const fine = (t: string) => t.length <= loop.limits.chars && !textRefusalOf(t) && !prepared.namesSomeone(t);
  const got = grounded.filter((l) => fine(l.text)).slice(0, loop.limits.items);
  if (got.length === 0) return refused("trust", "name");
  const evidence = kept.map((p) => p.id);
  const change = { op: inUse.rules.length ? ("replace" as const) : ("add" as const), rules: got.map((l) => l.text), seen: got.map((l) => l.seen) };
  const result = await proposeLearnedRules(ctx, scope, change, evidence, { basedOn: pointer?.v ?? 0, now, db });
  if (!result.ok) return refused(result.reason, result.code);
  await log({ outcome: "learned", via: "edits" }, loop.kind, scope, evidence.length);
  return { outcome: { scope, outcome: "learned", v: result.v }, rows, ...(deps.tried?.[scope] ? { tried: "" } : {}) };
}
