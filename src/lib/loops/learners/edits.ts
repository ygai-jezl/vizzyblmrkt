import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { aiUsage } from "@/lib/plans/meter";
import { isIntroLearningOn } from "@/lib/raise/said/flags";
import { changedEnough, draftWords, introNames, namedIn, namesSomeone, readChangedIntros, scrubIntroText, sentWords, type IntroPair } from "@/lib/raise/said/introPairs";
import { getTenantById } from "@/lib/tenant";
import { readBrandPointers } from "@/lib/tenant/loops";
import { getPatternVersion, listPatternVersions } from "@/lib/tenant/patternVersions";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandPointers } from "@/lib/types/loopDay";
import { countLearnOutcome } from "../count";
import { introChannelOf, introRulesOf } from "../introRules";
import { textRefusalOf } from "../textCheck";
import { brandLearnFacts, learnLogEntry, onceTenant, writeLearnLog, type BrandLearnFacts, type LearnLogEntry, type LearnReason, type LearnResult, type TenantLoad } from "../learnLog";
import { INTRO_SCOPES, LOOP_RULES, type IntroScope } from "../registry";
import { proposeLearnedRules } from "../write";
import { DEADLINE_MARGIN_MS, takeCall, type LearnRun, type Synthesize } from "./votes";

/**
 * The edits learner (Work task 32, piece 2; ADR-0021 step 7): each intro channel learns up to 6
 * rules and 2 examples from how the brand's team changed Vizzy's intro drafts before I sent it.
 * The loops lane runs it for a brand on its usual visit (src/lib/loops/tick.ts). It adopts through
 * the one writer (proposeLearnedRules in ../write.ts), with a notice and Undo on the screens.
 *
 * - It never runs with intro learning off, while intro learning is paused, on rules a person set,
 *   while a Go back card for the channel is open, or past the copy's daily ceiling.
 * - A channel's first rules come once it has LOOP_RULES.editsFloor changed drafts on as many
 *   different days. Then it learns again once LOOP_RULES.newEdits more arrive since the rules in
 *   use began, at most every LOOP_RULES.learnEveryDays days.
 * - Evidence: the newest LOOP_RULES.editPairs intros Vizzy drafted that a person changed by
 *   LEARN_MIN_WORDS words or more, read on the message store's index. A send with no Vizzy draft,
 *   or a tiny change, teaches nothing (it still counts as kept or edited for the check).
 * - Before the model sees a pair, code takes out each investor's name and address, their firm, the
 *   person named in Route in, every link, handle, phone number and figure, and any word the pairs
 *   write with a capital where a sentence doesn't call for one (src/lib/raise/said/introNames.ts).
 * - One model call per channel under loop_learn, within the run's deadline. A model that is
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

/** Why a channel waited this visit: nothing is counted or logged for a wait. */
export type EditsWaitReason = "set_by_person" | "go_back_open" | "week" | "floor" | "new_edits" | "unchanged";

export type EditsOutcome =
  | { scope: IntroScope; outcome: "learned"; v: number }
  | { scope: IntroScope; outcome: "refused"; reason: LearnReason; code?: string }
  | { scope: IntroScope; outcome: "waiting"; why: EditsWaitReason; have?: number; need?: number };

export interface EditsLearnerResult {
  skipped?: "switch" | "paused";
  outcomes: EditsOutcome[];
  /** Messages read. */
  rows: number;
  /** A read or write failed part way: the lane tries again on its next visit. */
  failed?: boolean;
  /** The channels whose tried key changed this visit, for the lane's `introTried`: the pairs a refused learn read, or "" once one learns. */
  tried?: Record<string, string>;
}

/** Refusals that the same pairs would meet again: a name, or too many or too long. An answer that couldn't be read is tried again on the next visit. */
const TRIED_AGAIN_REFUSES = (reason: LearnReason) => reason === "trust" || reason === "full";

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
  /** Channels with a Go back card open: they never learn while it is. */
  goBackOpen?: () => Promise<ReadonlySet<string>>;
  /** For each channel, the key of the pairs its last refused learn read (the lane's `introTried`). */
  tried?: Readonly<Record<string, string>>;
  log?: (entry: LearnLogEntry) => Promise<void> | void;
}

/** The rules' JSON from the model, cleaned, or null. */
export function rulesFrom(text: string | null): { rules: string[]; examples: string[] } | null {
  if (!text) return null;
  const parsed = parseFirstJson(text) as { rules?: unknown; examples?: unknown } | null;
  if (!parsed || !Array.isArray(parsed.rules)) return null;
  const words = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  // An example keeps its lines, so an email's subject isn't read with the greeting under it as one name.
  const lines = (v: unknown) =>
    typeof v === "string"
      ? v
          .split("\n")
          .map((l) => l.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .join("\n")
      : "";
  const rules = parsed.rules.map(words).filter(Boolean).slice(0, LOOP_RULES.ruleItems);
  const examples = (Array.isArray(parsed.examples) ? parsed.examples : []).map(lines).filter(Boolean).slice(0, LOOP_RULES.examples);
  return rules.length ? { rules, examples } : null;
}

/** The pairs as the prompt shows them, newest first, each already scrubbed. */
export function pairsText(pairs: ReadonlyArray<{ draft: string; sent: string }>): string {
  return pairs.map((p, i) => `Pair ${i + 1}\nVizzy's draft:\n${p.draft}\nWhat the team sent:\n${p.sent}`).join("\n\n");
}

const dayOf = (iso: string) => iso.slice(0, 10);

type Waiting = Extract<EditsOutcome, { outcome: "waiting" }>;

/** Why a channel waits whatever its changed drafts say: rules a person set, an open Go back card, or rules adopted under a week ago. Read before any message. */
export function holdOf(scope: IntroScope, pointer: BrandPointers["scopes"][string] | undefined, goBack: ReadonlySet<string>, now: Date): Waiting | null {
  if (pointer?.setBy === "person") return { scope, outcome: "waiting", why: "set_by_person" };
  if (goBack.has(scope)) return { scope, outcome: "waiting", why: "go_back_open" };
  if (pointer && pointer.v > 0 && now.getTime() - Date.parse(pointer.adoptedAt) < LOOP_RULES.learnEveryDays * DAY_MS) return { scope, outcome: "waiting", why: "week" };
  return null;
}

/** Whether a channel may learn this visit, from its pointer, the Go back cards and its changed drafts. */
export function gateOf(
  scope: IntroScope,
  pointer: BrandPointers["scopes"][string] | undefined,
  hasRules: boolean,
  pairs: readonly IntroPair[],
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
 * One visit of the edits learner to one brand: each intro channel that is free to learn and due
 * learns its next rules, within the run's budget. Never throws for a brand's own trouble: a
 * failure is an outcome, counted and logged.
 */
export async function runEditsLearner(ctx: TenantContext, run: LearnRun, deps: EditsLearnerDeps = {}): Promise<EditsLearnerResult> {
  if (!isIntroLearningOn()) return { skipped: "switch", outcomes: [], rows: 0 };
  const now = deps.now ?? new Date();
  const clock = deps.clock ?? Date.now;
  const db = deps.db;

  let facts: BrandLearnFacts | null = null;
  const log = async (result: LearnResult, scope: IntroScope, entries?: number) => {
    facts ??= await brandLearnFacts(ctx, onceTenant(deps.loadTenant ?? getTenantById)).catch(() => ({ plan: "none" as const, granted: null, grantedOnly: false, region: ctx.region, agentRegion: null }));
    await (deps.log ?? writeLearnLog)(learnLogEntry("loop_learn", ctx.tenantId, facts, result, entries, scope));
    await countLearnOutcome(ctx, "loop_learn", result.outcome === "learned" ? "learned" : result.reason, { db, now });
  };

  const outcomes: EditsOutcome[] = [];
  let rows = 0;
  let failed = false;
  const tried: Record<string, string> = {};
  try {
    const pointers = await readBrandPointers(ctx, db);
    if (pointers.pause?.intro) return { skipped: "paused", outcomes, rows };
    const goBack = (await deps.goBackOpen?.()) ?? new Set<string>();

    for (const scope of INTRO_SCOPES) {
      let key: string | null = null;
      const refused = async (reason: LearnReason, code?: string) => {
        outcomes.push({ scope, outcome: "refused", reason, ...(code ? { code } : {}) });
        if (key && TRIED_AGAIN_REFUSES(reason)) tried[scope] = key;
        await log({ outcome: "skipped", reason, ...(code ? { code } : {}) }, scope);
      };
      const pointer = pointers.scopes[scope];
      // A channel that waits whatever its drafts say reads none of them.
      const hold = holdOf(scope, pointer, goBack, now);
      if (hold) {
        outcomes.push(hold);
        continue;
      }
      const row = pointer && pointer.v > 0 ? await getPatternVersion(ctx, scope, pointer.v, db) : null;
      const inUse = introRulesOf(row);
      const [read, versions] = await Promise.all([readChangedIntros(ctx, introChannelOf(scope), { db }), listPatternVersions(ctx, scope, VERSION_ROWS, db)]);
      rows += read.length;
      // Pairs an Undo or a Forget left out never teach again.
      const excluded = new Set(versions.flatMap((r) => r.excludedEvidence ?? []));
      const pairs = read.filter((p) => !excluded.has(p.id) && changedEnough(p)).slice(0, LOOP_RULES.editPairs);
      const gate = gateOf(scope, pointer, inUse.rules.length > 0, pairs, goBack, now);
      if (!("open" in gate)) {
        outcomes.push(gate);
        continue;
      }
      // The same pairs that taught the rules in use teach nothing new.
      const ids = pairs.map((p) => p.id);
      const before = new Set(row?.evidenceIds ?? []);
      if (row && ids.length > 0 && ids.every((id) => before.has(id))) {
        outcomes.push({ scope, outcome: "waiting", why: "unchanged" });
        continue;
      }

      const names = await introNames(ctx, pairs.map((p) => p.personId), db);
      // Pairs of people erased since are left out, and what is left must still pass the floor and the new edits.
      const kept = pairs.filter((p) => names.people.has(p.personId));
      const keptGate = kept.length === pairs.length ? gate : gateOf(scope, pointer, inUse.rules.length > 0, kept, goBack, now);
      if (!("open" in keptGate)) {
        outcomes.push(keptGate);
        continue;
      }
      // The same pairs a refused learn read teach nothing new either.
      key = pairsKey(kept.map((p) => p.id));
      if (deps.tried?.[scope] === key) {
        outcomes.push({ scope, outcome: "waiting", why: "unchanged" });
        continue;
      }
      // The words the kept pairs use as names, as the one writer will work them out from the same pairs.
      const named = namedIn(names, kept);
      const shown = kept.map((p) => {
        const scrub = names.people.get(p.personId)!;
        const own = names.own.get(p.personId);
        return { draft: scrubIntroText(draftWords(p), scrub, names, named, own), sent: scrubIntroText(sentWords(p), scrub, names, named, own) };
      });

      const left = run.deadlineMs - clock();
      if (left < LOOP_RULES.learnStartMs) {
        await refused("budget", "time");
        continue;
      }
      if (!takeCall(run)) {
        await refused("budget", run.dayLeft <= 0 ? "day" : "run");
        continue;
      }
      const timeoutMs = Math.min(LOOP_RULES.learnCallMs, left - DEADLINE_MARGIN_MS);
      const started = clock();
      const prompt = renderPrompt("loops.intro_rules", {
        channel_words: scope === "intro.email" ? "emails (a subject and a body)" : "LinkedIn connection notes (300 characters at most)",
        current_rules: inUse.rules.length ? inUse.rules.map((r) => `- ${r.text}`).join("\n") : "(none yet)",
        pairs: pairsText(shown),
      });
      const text = await (
        deps.synthesize ??
        ((p, o) =>
          generateJsonWithSchema(p, {
            schema: { type: "object", properties: { rules: { type: "array", items: { type: "string" } }, examples: { type: "array", items: { type: "string" } } }, required: ["rules"] },
            timeoutMs: o.timeoutMs,
            temperature: 0.2,
            usage: o.usage,
          }))
      )(prompt, { timeoutMs, usage: aiUsage(ctx, "loop_learn") }).catch(() => null);
      if (text === null) {
        await refused("error", clock() - started >= timeoutMs - 50 ? "deadline" : "model");
        continue;
      }
      const answer = rulesFrom(text);
      // A rule or example the writer would refuse (a name, link, address, handle or phone number)
      // is left out here, so one bad line doesn't cost the rest; the writer still checks them all.
      const fine = (t: string, example: boolean) => !textRefusalOf(t) && !namesSomeone(t, names, named, { example });
      // A rule too long for the writer is left out too, so one long rule doesn't cost the rest.
      const got = answer ? { rules: answer.rules.filter((r) => r.length <= LOOP_RULES.ruleChars && fine(r, false)), examples: answer.examples.filter((e) => fine(e, true)) } : null;
      if (!got) {
        await refused("error", "answer");
        continue;
      }
      if (got.rules.length === 0) {
        await refused("trust", "name");
        continue;
      }
      const evidence = kept.map((p) => p.id);
      const result = await proposeLearnedRules(ctx, scope, { op: inUse.rules.length ? "replace" : "add", ...got }, evidence, { basedOn: pointer?.v ?? 0, now, db });
      if (!result.ok) {
        await refused(result.reason, result.code);
        continue;
      }
      outcomes.push({ scope, outcome: "learned", v: result.v });
      if (deps.tried?.[scope]) tried[scope] = "";
      await log({ outcome: "learned", via: "edits" }, scope, evidence.length);
    }
  } catch (err) {
    console.warn("[loops] the edits learner failed for a brand", err instanceof Error ? err.message.slice(0, 200) : "error");
    failed = true;
  }
  return { outcomes, rows, ...(failed ? { failed } : {}), ...(Object.keys(tried).length ? { tried } : {}) };
}
