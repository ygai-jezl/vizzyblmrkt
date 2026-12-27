import { changeWorkRule, forTenant, getOrganisation, getTenantById, listWorkRules } from "@/lib/tenant";
import { readBrandPointers, readLaneState, setLearningPaused } from "@/lib/tenant/loops";
import type { TenantContext } from "@/lib/tenant/types";
import type { LaneState } from "@/lib/types/loopDay";
import { firebaseLookup } from "@/lib/team/names";
import { namesFor } from "../agentApi";
import { isWorkSessionLearningEnabled } from "../flags";
import { keyWhoOf } from "../keys/names";
import { ok, refuse, type WorkRefused, type WorkResult } from "../result";
import { nowOf, type WorkDeps, type WorkScope } from "../scope";
import { peopleOnly } from "../service";
import { WORK_SESSION_ID } from "../sessions/types";
import { actNames, letsAgentsAct, ruleRefusalOf, stillLetsAct, type RuleRefusal } from "./check";
import { sameWords, workRuleId } from "./ids";
import { RULE_LIMITS, type WorkRule } from "./types";
import { confirmLine, heldLongEnough, readWords, ruleAbout } from "./words";

/**
 * Rules for a brand's coding agents (Work task 68, WORK_RULES_ENABLED): what people do with them on
 * Work's Log, what a coding agent offers, and what agents read. Every rule is the brand's the person
 * or the key is in, and never another's.
 *
 * - People: an admin of the brand or an owner of its organisation keeps, edits, drops and puts back
 *   (the check Work uses for deleting a task). Each carries the rule as the person saw it (`rev`), so
 *   nobody keeps words that changed under them. Keeping a rule that lets agents act without asking
 *   needs `confirm`, and without it is refused with what they would stop asking about. While rules
 *   are learned from recorded chats too (WORK_SESSION_LEARNING_ENABLED), they also pause that, and
 *   mark a rule that has held as in the repo, so Work stops sending it.
 * - Coding agents: they offer a rule and never keep one. The callers read the switch.
 */

const db = (scope: Pick<WorkScope, "ctx">, deps: WorkDeps) => deps.regionDb?.(scope.ctx.region);

// --- What a person sees --------------------------------------------------------------------------

/** One rule as the card draws it. */
export interface RuleRow {
  id: string;
  words: string;
  state: WorkRule["state"];
  /** What agents would stop asking about, on a rule that lets them act without asking; else null. */
  asks: string | null;
  /** Where it came from, who kept it, and how often it was said again since. */
  about: string;
  /** It has held for 4 weeks (./words.ts), so the card offers a task to put it in the repo. */
  toRepo: boolean;
  /** The rule as this row shows it: a change sends it back. */
  rev: string;
}

export interface RulesView {
  suggested: RuleRow[];
  kept: RuleRow[];
  /** The person may keep, edit and drop. */
  decides: boolean;
  /** The rules couldn't be read just now, so an empty card never reads as none. */
  unread: boolean;
  /** Rules learned from recorded chats: whether that is paused, and what its newest look came to. Null while WORK_SESSION_LEARNING_ENABLED is off, and the card is as without it. */
  learned: { paused: boolean; read: string } | null;
}

/** When the learner last counted this brand's chats, while that count is no older than the days it covers; else null. */
const freshCount = (lane: LaneState, now: Date): string | null => {
  const at = lane.sessionRules?.at;
  return at && now.getTime() - Date.parse(at) <= RULE_LIMITS.days * 86_400_000 ? at : null;
};

/** The learner's state for the brand, or none while its switch is off. */
const laneOf = async (scope: WorkScope, deps: WorkDeps): Promise<LaneState> => (isWorkSessionLearningEnabled() ? readLaneState(scope.ctx, db(scope, deps)) : {});

async function rowsOf(scope: WorkScope, rules: readonly WorkRule[], lane: LaneState, deps: WorkDeps): Promise<RuleRow[]> {
  const now = nowOf(deps);
  const countedAt = freshCount(lane, now);
  const keys = await keyWhoOf(rules.map((r) => r.keyId), deps.controlDb);
  const names = await namesFor(scope, [...rules.map((r) => r.kept?.by), ...Object.values(keys).map((k) => k.userId)], deps);
  return rules.map((r) => ({
    id: r.id,
    words: r.words,
    state: r.state,
    asks: r.acts ? confirmLine(actNames(r.words)) : null,
    about: ruleAbout(r, { me: scope.userId, names, keys, timeZone: scope.session.timeZone, countedAt }),
    toRepo: heldLongEnough(r, countedAt, now),
    rev: r.updatedAt,
  }));
}

const byKept = (a: WorkRule, b: WorkRule): number => (a.kept?.at ?? "").localeCompare(b.kept?.at ?? "") || a.id.localeCompare(b.id);

/** The brand's rules for the card on Work's Log, for everyone who sees its Work. */
export async function rulesView(scope: WorkScope, deps: WorkDeps = {}): Promise<RulesView> {
  const decides = scope.canDelete;
  try {
    const learns = isWorkSessionLearningEnabled();
    const [suggested, kept, lane, pointers] = await Promise.all([
      listWorkRules(scope.ctx, "suggested", db(scope, deps)),
      listWorkRules(scope.ctx, "kept", db(scope, deps)),
      laneOf(scope, deps),
      learns ? readBrandPointers(scope.ctx, db(scope, deps)) : null,
    ]);
    const rows = await rowsOf(scope, [...suggested, ...kept.sort(byKept)], lane, deps);
    return {
      suggested: rows.filter((r) => r.state === "suggested"),
      kept: rows.filter((r) => r.state === "kept"),
      decides,
      unread: false,
      learned: learns ? { paused: Boolean(pointers?.pause?.session_rules), read: readWords(lane.sessionRules, scope.session.timeZone) } : null,
    };
  } catch (err) {
    console.warn(`[work] reading rules for ${scope.ctx.tenantId} failed:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return { suggested: [], kept: [], decides, unread: true, learned: null };
  }
}

/** How many rules wait for a person in this brand. */
export async function rulesWaiting(ctx: TenantContext, regional?: ReturnType<NonNullable<WorkDeps["regionDb"]>>): Promise<number> {
  return (await listWorkRules(ctx, "suggested", regional)).length;
}

// --- What may be said ----------------------------------------------------------------------------

const REFUSED: Record<RuleRefusal, "rule_shape" | "rule_hidden" | "rule_contact" | "rule_secret" | "rule_name"> = { shape: "rule_shape", hidden: "rule_hidden", contact: "rule_contact", secret: "rule_secret", name: "rule_name" };
/** The most team members whose names one check reads: Firebase Auth answers for 100 at once. */
const TEAM_MAX = 100;

/**
 * The names a rule may not hold: `people` (who acts, or whose chats a rule comes from), everyone
 * with a row on the brand's team, the brand's first admin and the owners of its organisation, who
 * may have no row on it. Throws when any of them can't be read.
 */
export async function namesHere(o: { ctx: TenantContext; organisationId: string | null; people: readonly string[] }, deps: WorkDeps): Promise<string[]> {
  const [rows, tenant, organisation] = await Promise.all([
    forTenant(o.ctx, deps.controlDb).members.find({ limit: TEAM_MAX }),
    getTenantById(o.ctx.tenantId, deps.controlDb),
    o.organisationId ? getOrganisation(o.organisationId, deps.controlDb) : null,
  ]);
  const known = [...o.people, tenant?.ownerId, ...(organisation?.ownerIds ?? []), ...rows.map((r) => r.userId)];
  const ids = [...new Set(known.filter((id): id is string => typeof id === "string" && id !== "" && !id.includes("@")))].slice(0, TEAM_MAX);
  const users = await (deps.lookup ?? firebaseLookup)(ids);
  return users.flatMap((u) => u.displayName?.trim() || []);
}

/** Why these words can't be this brand's rule, or null. A team that can't be read refuses the rule: it is never saved unchecked. */
async function refusedWords(scope: WorkScope, words: string, deps: WorkDeps): Promise<WorkRefused | null> {
  let team: string[];
  try {
    team = await namesHere({ ctx: scope.ctx, organisationId: scope.standalone ? null : scope.organisationId, people: [scope.userId] }, deps);
  } catch {
    return refuse("rule_names_unread");
  }
  const why = ruleRefusalOf(words, { team, own: scope.brands.map((b) => b.name) });
  return why ? refuse(REFUSED[why]) : null;
}

/** The brand's rule with these words now, whatever words it was first offered in, looking at `states` in order. */
async function ruleWith(scope: WorkScope, words: string, states: readonly WorkRule["state"][], deps: WorkDeps): Promise<WorkRule | null> {
  const same = sameWords(words);
  const lists = await Promise.all(states.map((s) => listWorkRules(scope.ctx, s, db(scope, deps))));
  return lists.flat().find((r) => sameWords(r.words) === same) ?? null;
}

// --- What a person does --------------------------------------------------------------------------

type Body = Omit<WorkRule, "id" | "tenantId">;
type Step = { ok: true; rule: Partial<Body> } | WorkRefused;

/** A time after the rule's last change, so two changes in one millisecond never share a `rev`. */
const after = (now: Date, rule: WorkRule): string => new Date(Math.max(now.getTime(), Date.parse(rule.updatedAt) + 1)).toISOString();

/** One change by a person: who may, the rule as they saw it, then `step`. The rule comes back as the card draws it. */
async function decide(scope: WorkScope, id: string, rev: string, deps: WorkDeps, step: (rule: WorkRule, at: string) => Step): Promise<WorkResult<{ rule: RuleRow }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  if (!scope.canDelete) return refuse("rule_admins");
  const now = nowOf(deps);
  const done = await changeWorkRule<WorkRefused | { ok: true; rule: WorkRule }>(
    scope.ctx,
    id,
    (rule) => {
      if (!rule) return { result: refuse("rule_missing") };
      if (rule.updatedAt !== rev) return { result: refuse("rule_changed") };
      const at = after(now, rule);
      const next = step(rule, at);
      if (!next.ok) return { result: next };
      const { id: _id, tenantId: _tenantId, ...was } = rule;
      const body: Body = { ...was, ...next.rule, updatedAt: at };
      return { result: { ok: true, rule: { ...body, id: rule.id, tenantId: rule.tenantId } }, rule: body };
    },
    db(scope, deps),
  );
  if (!done.ok) return done;
  // The change is saved: a count that can't be read only leaves its words out of this row.
  const [row] = await rowsOf(scope, [done.rule], await laneOf(scope, deps).catch(() => ({})), deps);
  return row ? ok({ rule: row }) : refuse("rule_missing");
}

const confirmFirst = (words: string): WorkRefused => refuse("rule_confirm", confirmLine(actNames(words)));

/** Whether the brand keeps as many rules as agents read. Counted just before a keep, so two people keeping the last one at once can go one over. */
const isFull = async (scope: WorkScope, deps: WorkDeps): Promise<boolean> => (await listWorkRules(scope.ctx, "kept", db(scope, deps))).length >= RULE_LIMITS.kept;

/** Keep a waiting rule: from now on every coding agent on the brand's Work keys reads it. */
export async function keepRule(scope: WorkScope, id: string, o: { rev: string; confirm: boolean }, deps: WorkDeps = {}): Promise<WorkResult<{ rule: RuleRow }>> {
  const full = scope.canDelete && (await isFull(scope, deps));
  return decide(scope, id, o.rev, deps, (rule, at) => {
    if (rule.state !== "suggested") return refuse("rule_changed");
    if (full) return refuse("rules_full");
    if (rule.acts && !o.confirm) return confirmFirst(rule.words);
    return { ok: true, rule: { state: "kept", kept: { by: scope.userId, at } } };
  });
}

/** Change a rule's words, waiting or kept, checked as a new one is. A kept one whose new words let agents act asks again. */
export async function editRule(scope: WorkScope, id: string, o: { rev: string; words: string; confirm: boolean }, deps: WorkDeps = {}): Promise<WorkResult<{ rule: RuleRow }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  if (!scope.canDelete) return refuse("rule_admins");
  const words = o.words.trim();
  const bad = await refusedWords(scope, words, deps);
  if (bad) return bad;
  const same = await ruleWith(scope, words, ["kept", "suggested", "in_repo"], deps);
  if (same && same.id !== id) return refuse("rule_same");
  return decide(scope, id, o.rev, deps, (rule, at) => {
    if (rule.state !== "suggested" && rule.state !== "kept") return refuse("rule_changed");
    if (rule.words === words) return { ok: true, rule: {} };
    const acts = stillLetsAct(words, rule.saidActs);
    if (rule.state === "kept" && acts && !o.confirm) return confirmFirst(words);
    return { ok: true, rule: { words, acts, edited: { by: scope.userId, at } } };
  });
}

/** Say no to a waiting rule, or stop using a kept one. It is never suggested again, and Undo puts it back as it was. */
export async function dropRule(scope: WorkScope, id: string, o: { rev: string }, deps: WorkDeps = {}): Promise<WorkResult<{ rule: RuleRow }>> {
  return decide(scope, id, o.rev, deps, (rule, at) => (rule.state === "suggested" || rule.state === "kept" ? { ok: true, rule: { state: "dropped", dropped: { by: scope.userId, at } } } : refuse("rule_changed")));
}

/** A kept rule is in the repo's own guide now, or in a test there, so Work stops sending it. It is never suggested again, and Undo keeps it here again. */
export async function markInRepo(scope: WorkScope, id: string, o: { rev: string }, deps: WorkDeps = {}): Promise<WorkResult<{ rule: RuleRow }>> {
  return decide(scope, id, o.rev, deps, (rule, at) => (rule.state === "kept" ? { ok: true, rule: { state: "in_repo", repo: { by: scope.userId, at } } } : refuse("rule_changed")));
}

/** Undo a drop, or In the repo: a rule that was kept is kept again, as the person who kept it left it, and one that waited waits again. */
export async function undoRule(scope: WorkScope, id: string, o: { rev: string }, deps: WorkDeps = {}): Promise<WorkResult<{ rule: RuleRow }>> {
  const full = scope.canDelete && (await isFull(scope, deps));
  return decide(scope, id, o.rev, deps, (rule) => {
    if (rule.state !== "dropped" && rule.state !== "in_repo") return refuse("rule_changed");
    if (rule.kept && full) return refuse("rules_full");
    return { ok: true, rule: { state: rule.kept ? "kept" : "suggested", dropped: null, repo: null } };
  });
}

/** Pause or resume learning rules from the brand's recorded chats. Kept rules stay in use, and what waits stays. */
export async function pauseRules(scope: WorkScope, paused: boolean, deps: WorkDeps = {}): Promise<WorkResult<{ paused: boolean }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  if (!scope.canDelete) return refuse("rules_pause_admins");
  await setLearningPaused(scope.ctx, "session_rules", paused, { db: db(scope, deps), now: nowOf(deps) });
  return ok({ paused });
}

/** One kept rule, for the task that puts it in the repo; null when it isn't kept in this brand now. */
export async function keptRule(scope: WorkScope, id: string, deps: WorkDeps = {}): Promise<WorkRule | null> {
  const rule = await changeWorkRule(scope.ctx, id, (r) => ({ result: r }), db(scope, deps));
  return rule?.state === "kept" ? rule : null;
}

// --- What a coding agent does ----------------------------------------------------------------------

/** What the brand has done with a rule offered before. */
export type Known = "waiting" | "kept" | "dropped" | "in_repo";
const HAS: Record<WorkRule["state"], Known> = { suggested: "waiting", kept: "kept", dropped: "dropped", in_repo: "in_repo" };

/**
 * Whether a coding agent's rule is new here, before anything is written: its words are checked, then
 * looked for among the brand's rules by the words they have now and by the words they were first
 * offered in. `now`: the words it has now, when a person has changed them since they were offered.
 * `full`: 20 wait already.
 */
export async function checkOffer(scope: WorkScope, words: string, deps: WorkDeps = {}): Promise<WorkResult<{ has: Known | "full" | null; now?: string }>> {
  const bad = await refusedWords(scope, words, deps);
  if (bad) return bad;
  // A dropped rule counts too, by the words a person left it in: no one is asked about it again.
  const same = await ruleWith(scope, words, ["kept", "suggested", "in_repo", "dropped"], deps);
  if (same) return ok({ has: HAS[same.state] });
  const before = await changeWorkRule(scope.ctx, workRuleId(scope.ctx.tenantId, words), (r) => ({ result: r }), db(scope, deps));
  if (before) return ok({ has: HAS[before.state], ...(sameWords(before.words) === sameWords(words) ? {} : { now: before.words }) });
  const waiting = await listWorkRules(scope.ctx, "suggested", db(scope, deps));
  return ok({ has: waiting.length >= RULE_LIMITS.waiting ? "full" : null });
}

/** What an offer came to: a new waiting rule, or what the brand had already done with it, with its words now when they differ. */
type Offered = { offered: "suggested" | Known; acts: boolean; now?: string };

/** Keep a checked offer as a waiting rule. No agent reads it until a person keeps it. */
export async function offerRule(scope: WorkScope, o: { words: string; acts: boolean }, deps: WorkDeps = {}): Promise<Offered> {
  const at = nowOf(deps).toISOString();
  const actor = scope.actor.kind === "coding_agent" ? scope.actor : null;
  const words = o.words.trim();
  const acts = letsAgentsAct(words, o.acts);
  return changeWorkRule<Offered>(
    scope.ctx,
    workRuleId(scope.ctx.tenantId, words),
    (r) =>
      r
        ? { result: { offered: HAS[r.state], acts: r.acts, ...(sameWords(r.words) === sameWords(words) ? {} : { now: r.words }) } }
        : {
            result: { offered: "suggested", acts },
            rule: {
              words,
              acts,
              saidActs: o.acts,
              state: "suggested",
              from: "agent",
              keyId: actor?.keyId ?? null,
              sessions: actor?.session && WORK_SESSION_ID.test(actor.session) ? [actor.session] : [],
              seen: null,
              again: null,
              offeredAt: at,
              edited: null,
              kept: null,
              dropped: null,
              repo: null,
              updatedAt: at,
            },
          },
    db(scope, deps),
  );
}

/** The rules every coding agent on this brand's Work keys follows, the first kept first. Throws when they can't be read. */
export async function keptRules(scope: Pick<WorkScope, "ctx">, deps: WorkDeps = {}): Promise<WorkRule[]> {
  return (await listWorkRules(scope.ctx, "kept", db(scope, deps))).sort(byKept);
}
