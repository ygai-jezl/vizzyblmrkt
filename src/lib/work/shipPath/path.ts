import { typedLinkKey, type ShipBy, type ShipStep, type WorkLogRow, type WorkTask } from "../types";
import { SHIP_LIMITS, shipRepoKey, type ShipBranchChecks, type ShipFact, type ShipPath, type ShipPathStep, type ShipRepo, type ShipRow, type ShipTask } from "./types";

/**
 * How one repo ships, worked out from the steps its last tasks took (Work task 63). Pure: no clock,
 * no network and no store.
 *
 * - What a task did (facts): its pull requests merged and their code in this copy, from its delivery
 *   line; the promotions that carried its merge on to other branches, from GitHub (./promotions.ts);
 *   and the steps its Log entries say. A logged step that says again what Work read is that step,
 *   and only adds who took it.
 * - The path: every step at least 2 of the last 20 delivered tasks took, and for a promotion, in at
 *   least 2 of them: one carries many tasks at once. In the order most tasks took it, with how many
 *   of the tasks that got that far took it, who usually does, and the middle wait since the step
 *   before. A step teams stop taking drops off as its tasks do.
 * - What's next for one task: the first step after the last it took that at least half of the tasks
 *   that got that far took.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The order steps usually come in, for steps no task has both times of. */
const USUAL_ORDER: readonly ShipStep[] = ["pushed", "pull_request", "merged", "promoted", "deployed", "switched_on", "published", "released", "checked"];
/** Steps whose place says nothing more: every task pushes a branch and opens its pull request somewhere. */
const NO_PLACE: ReadonlySet<ShipStep> = new Set(["pushed", "pull_request"]);
/** Steps that carry work on past its merge. */
const CARRIES: ReadonlySet<ShipStep> = new Set(["promoted", "deployed", "switched_on", "published", "released"]);
/** Work's own rule for coding agents: they never merge, promote or turn a switch on, so a person does unless a Log entry says otherwise. */
const PEOPLE_TAKE: ReadonlySet<ShipStep> = new Set(["merged", "promoted", "switched_on"]);
/** Places that aren't the people who use the work, as teams name them, alone or in a longer name ("eu staging"). */
const NOT_USERS = /(?:^|[\s./_-])(?:dev|develop|development|integration|test|testing|qa|uat|sit|stg|stage|staging|acceptance|pre[\s_-]?prod(?:uction)?|preview|sandbox|local|localhost)(?=$|[\s./_-])/i;
/** Whether a place is one of those. An address that ends in .dev can be anyone's ("notes.pages.dev"), and dev.to is where people read posts. */
const isTestPlace = (where: string): boolean => NOT_USERS.test(where.replace(/\.dev(?=$|\/)|^dev\.to(?=$|\/)/i, ""));
/** Two spellings of one place. */
const SAME_PLACE: Readonly<Record<string, string>> = { prd: "production", prod: "production", stage: "staging", stg: "staging" };

const ms = (at: string | null): number | null => (at === null ? null : Date.parse(at));
const placeKey = (where: string): string => SAME_PLACE[where.toLowerCase()] ?? where.toLowerCase();

/** One step in one place: a merge into dev and one into main are two steps, and so are two deploys to two places. */
function stepKey(s: { kind: ShipStep; where: string | null; here?: boolean }): string {
  if (NO_PLACE.has(s.kind)) return s.kind;
  if (s.here) return `${s.kind}*`;
  return `${s.kind}:${s.where === null ? "" : placeKey(s.where)}`;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}
const hours = (msAmount: number): number => Math.round((msAmount / HOUR_MS) * 10) / 10;

/** The value most of them give; on a tie, the one given first. Null for none. */
function most<T>(values: readonly T[]): T | null {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: T | null = null;
  let n = 0;
  for (const [v, c] of counts) if (c > n) [best, n] = [v, c];
  return best;
}

// --- What a task did ---------------------------------------------------------------------------

/** Whether a task names a feature switch, so its code reaches no one before the switch is on. */
export function namesSwitch(task: Pick<WorkTask, "typedLinks">): boolean {
  return task.typedLinks.some((l) => l.kind === "switch" && Boolean(l.name));
}

/**
 * The steps a task's delivery line shows in one repo: each merged pull request (opened by an agent
 * when a person said an agent can build the task and the description names it, as Work's agent steps
 * ask; people write that line too, so it says nothing alone), its code in this copy, and its
 * switches on for users. When the code arrived is null: the line's own time is when it first
 * looked, and only a Log row says it saw the code arrive (rowFact).
 */
export function deliveryFacts(task: Pick<WorkTask, "delivery" | "typedLinks" | "agentCanBuild">, repo: ShipRepo): ShipFact[] {
  const d = task.delivery;
  if (!d) return [];
  const key = shipRepoKey(repo);
  const linked = new Map<string, number>();
  for (const l of task.typedLinks) if (l.kind === "pull_request" && shipRepoKey(l) === key) linked.set(typedLinkKey(l), l.number);
  const out: ShipFact[] = [];
  for (const p of d.prs) {
    const pr = linked.get(p.key);
    if (pr === undefined || p.state !== "merged" || p.mergedAt === null || !p.base) continue;
    out.push({ kind: "pull_request", where: null, head: null, at: null, by: p.stamped && task.agentCanBuild ? "agent" : null, from: "delivery", pr });
    out.push({ kind: "merged", where: p.base, head: null, at: p.mergedAt, by: null, from: "delivery", pr });
    if (p.here?.state === "here") out.push({ kind: "deployed", where: null, head: null, at: null, by: null, from: "delivery", here: true, pr });
  }
  if (d.step === "on_for_users" && namesSwitch(task) && out.some((f) => f.here)) {
    out.push({ kind: "switched_on", where: null, head: null, at: d.onForUsersObserved ? d.onForUsersAt : null, by: null, from: "delivery", here: true });
  }
  return out;
}

/** What one Log row says a task did: a coding agent's step, or the delivery line seeing a pull request's code arrive in this copy. */
export function rowFact(row: WorkLogRow | ShipRow): ShipFact | null {
  if (row.kind === "entry") {
    if (!row.ship) return null;
    return { kind: row.ship.step, where: row.ship.where ?? null, head: null, at: row.at, by: row.ship.by ?? null, from: "log", row: row.id };
  }
  if (row.kind === "delivery" && row.moment === "in_this_copy" && row.detail.pr) {
    return { kind: "deployed", where: null, head: null, at: row.at, by: null, from: "delivery", here: true, pr: row.detail.pr.number };
  }
  return null;
}

/** A step's own key on its task: a day read twice, or a line read again, keeps each once. */
export const factKey = (f: ShipFact): string => (f.row ? f.row : `${f.kind}${f.here ? "*" : ""}#${f.pr ?? ""}`);

/** A task with a merge, or something past one: one a path can be worked out from. A preview or a test deploy is part of building it. */
export const isDelivered = (t: Pick<ShipTask, "facts">): boolean => t.facts.some((f) => f.kind === "merged" || (CARRIES.has(f.kind) && !(f.where !== null && isTestPlace(f.where))));

/** The newest steps, up to what a task keeps; ones with no time go first of all. */
export function newestFacts(facts: ShipFact[]): ShipFact[] {
  if (facts.length <= SHIP_LIMITS.facts) return facts;
  return [...facts].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")).slice(0, SHIP_LIMITS.facts);
}

/** What one run read for one task. */
export interface ShipTaskRead {
  id: string;
  switches: boolean;
  /** Its delivery line's steps now, or null when Work doesn't follow pull requests in this copy. */
  delivery: ShipFact[] | null;
  /** What the day's Log rows say. */
  rows: ShipFact[];
  /** The newest of those rows. */
  at: string;
}

/**
 * A task with what a run read laid over what it had. Its delivery line is taken as it reads now (a
 * pull request unlinked since is gone), but a time once known is kept. Logged steps add up, each
 * row once.
 */
export function foldTask(was: ShipTask | undefined, read: ShipTaskRead): ShipTask {
  const before = new Map((was?.facts ?? []).map((f) => [factKey(f), f]));
  const arrived = new Map(read.rows.filter((f) => f.from === "delivery").map((f) => [factKey(f), f]));
  const facts = new Map<string, ShipFact>();
  for (const f of read.delivery ?? []) {
    const k = factKey(f);
    facts.set(k, { ...f, at: f.at ?? arrived.get(k)?.at ?? before.get(k)?.at ?? null });
  }
  for (const [k, f] of before) if (f.from !== "delivery" || read.delivery === null) facts.set(k, f);
  for (const f of read.rows) if (f.from === "log") facts.set(factKey(f), f);
  const kept = newestFacts([...facts.values()]);
  // Its own moves only: a promotion carries every task on the branch at once.
  const movedAt = [was?.movedAt ?? "", read.at, ...kept.flatMap((f) => (f.from === "github" || f.at === null ? [] : [f.at]))].sort().at(-1)!;
  return { id: read.id, movedAt, switches: read.switches, facts: kept };
}

/** The tasks a repo keeps: the 20 delivered ones that moved last, and the newest with no merge yet. */
export function keepTasks(tasks: readonly ShipTask[]): ShipTask[] {
  const newest = [...tasks].sort((a, b) => b.movedAt.localeCompare(a.movedAt) || a.id.localeCompare(b.id));
  return [...newest.filter(isDelivered).slice(0, SHIP_LIMITS.tasks), ...newest.filter((t) => !isDelivered(t)).slice(0, SHIP_LIMITS.waiting)];
}

/** The steps a copy that doesn't follow pull requests may show: the ones its Log entries say. */
export const loggedOnly = (t: ShipTask): ShipTask => ({ ...t, facts: t.facts.filter((f) => f.from === "log") });

// --- The path ----------------------------------------------------------------------------------

/** A step as a task took it, once a logged one is laid over the one Work read. */
interface Took {
  key: string;
  kind: ShipStep;
  where: string | null;
  head: string | null;
  here: boolean;
  at: number | null;
  by: ShipBy | null;
  pr: number | null;
}

const tookOf = (f: ShipFact): Took => ({ key: stepKey(f), kind: f.kind, where: NO_PLACE.has(f.kind) ? null : f.where, head: f.head, here: f.here === true, at: ms(f.at), by: f.by, pr: f.pr ?? null });

/** A merge into main and a promotion into main are one thing when a Log entry says either. */
const alike = (a: ShipStep, b: ShipStep): boolean => a === b || (a === "merged" && b === "promoted") || (a === "promoted" && b === "merged");

/**
 * What a task did, each step once. A Log entry says again what Work read when it is the same step in
 * the same place, or names no place, or is the closest entry within a day of it: then it only adds
 * who took it. A deploy that names a place is always its own step: a task can have several in a day.
 */
function taken(facts: readonly ShipFact[]): Took[] {
  // A promotion's own pull request, linked to the task, is the promotion and not one more merge.
  const promoted = new Set(facts.filter((f) => f.kind === "promoted" && f.from === "github").map((f) => f.pr));
  const read = facts.filter((f) => f.from !== "log" && !((f.kind === "pull_request" || f.kind === "merged") && promoted.has(f.pr))).map(tookOf);
  const logged = facts.filter((f) => f.from === "log").map(tookOf);
  const gap = (a: Took, b: Took): number => (a.at === null || b.at === null ? Number.MAX_SAFE_INTEGER : Math.abs(a.at - b.at));
  const own: Took[] = [];
  const unsure: Took[] = [];
  for (const l of logged) {
    const same = read
      .filter((r) => (l.where !== null && r.where !== null ? alike(l.kind, r.kind) && placeKey(l.where) === placeKey(r.where) : l.where === null && l.kind === r.kind))
      .sort((a, b) => gap(l, a) - gap(l, b))[0];
    if (same) same.by = l.by ?? same.by;
    else (l.kind === "deployed" ? own : unsure).push(l);
  }
  const close = unsure
    .flatMap((l) => read.filter((r) => r.kind === l.kind && gap(l, r) <= DAY_MS).map((r) => ({ l, r, gap: gap(l, r) })))
    .sort((a, b) => a.gap - b.gap);
  const paired = new Set<Took>();
  for (const { l, r } of close) {
    if (paired.has(l) || paired.has(r)) continue;
    paired.add(l).add(r);
    r.by = l.by ?? r.by;
  }
  return [...read, ...own, ...unsure.filter((l) => !paired.has(l))];
}

/** One step across tasks. */
interface Group {
  key: string;
  kind: ShipStep;
  here: boolean;
  /** Each task's own times of it, by the task's place in the list. */
  tasks: Map<number, Took[]>;
}

function groupsOf(tasks: ReadonlyArray<readonly Took[]>): Group[] {
  const groups = new Map<string, Group>();
  tasks.forEach((steps, i) => {
    for (const s of steps) {
      const g = groups.get(s.key) ?? { key: s.key, kind: s.kind, here: s.here, tasks: new Map<number, Took[]>() };
      groups.set(s.key, g);
      g.tasks.set(i, [...(g.tasks.get(i) ?? []), s]);
    }
  });
  // A logged step that names no place is the only place its kind goes to, when there is just one.
  for (const g of [...groups.values()]) {
    if (g.key !== `${g.kind}:`) continue;
    const others = [...groups.values()].filter((o) => o.kind === g.kind && o !== g);
    if (others.length !== 1) continue;
    for (const [i, steps] of g.tasks) others[0]!.tasks.set(i, [...(others[0]!.tasks.get(i) ?? []), ...steps]);
    groups.delete(g.key);
  }
  return [...groups.values()];
}

/** Whether enough tasks took a step to say it is how the team ships. One promotion carries every task on its branch, so that takes two of them: two pull requests or, as Log entries name none, two days. */
function isHabit(g: Group): boolean {
  if (g.tasks.size < SHIP_LIMITS.minTasks) return false;
  if (g.kind !== "promoted") return true;
  const all = [...g.tasks.values()].flat();
  const prs = new Set(all.flatMap((s) => s.pr ?? []));
  const days = new Set(all.flatMap((s) => (s.at === null ? [] : [Math.floor(s.at / DAY_MS)])));
  return Math.max(prs.size, days.size) >= SHIP_LIMITS.minTasks;
}

/** The branches a promotion carries on, the most usual first. One that a single task came from, such as a release's own, is left out as a step only one took is. */
function headsOf(g: Group): string[] {
  const from = new Map<string, number>();
  for (const own of g.tasks.values()) for (const head of new Set(own.flatMap((s) => s.head ?? []))) from.set(head, (from.get(head) ?? 0) + 1);
  return [...from]
    .filter(([, tasks]) => tasks >= SHIP_LIMITS.minTasks)
    .sort((a, b) => b[1] - a[1])
    .slice(0, SHIP_LIMITS.heads)
    .map(([head]) => head);
}

const times = (steps: readonly Took[] | undefined): number[] => (steps ?? []).flatMap((s) => (s.at === null ? [] : [s.at])).sort((a, b) => a - b);

/** The groups in the order most tasks took them: each pair decided by the tasks with both times, else by the order steps usually come in. */
function inOrder(groups: readonly Group[]): Group[] {
  const before = (a: Group, b: Group): boolean => {
    let votes = 0;
    for (const [i, steps] of a.tasks) {
      const [ta] = times(steps);
      const [tb] = times(b.tasks.get(i));
      if (ta !== undefined && tb !== undefined && ta !== tb) votes += ta < tb ? 1 : -1;
    }
    if (votes !== 0) return votes > 0;
    const usual = USUAL_ORDER.indexOf(a.kind) - USUAL_ORDER.indexOf(b.kind);
    return usual !== 0 ? usual < 0 : a.tasks.size !== b.tasks.size ? a.tasks.size > b.tasks.size : a.key < b.key;
  };
  const wins = new Map(groups.map((a) => [a, groups.filter((b) => b !== a && before(a, b)).length]));
  // Two with as many wins are in a loop of three or more: the usual order settles it.
  return [...groups].sort((a, b) => wins.get(b)! - wins.get(a)! || USUAL_ORDER.indexOf(a.kind) - USUAL_ORDER.indexOf(b.kind) || a.key.localeCompare(b.key));
}

/** A switch is a step only for the tasks that name one, or say they turned one on. */
const applies = (s: { kind: ShipStep }, task: Pick<ShipTask, "switches" | "facts">): boolean => s.kind !== "switched_on" || task.switches || task.facts.some((f) => f.kind === "switched_on");

/** Whether a task like this one usually takes the step: half of the tasks that got that far did, or it is the switch it waits for. */
const usual = (s: Pick<ShipPathStep, "kind" | "here" | "seen" | "of">, task: Pick<ShipTask, "switches" | "facts">): boolean =>
  applies(s, task) && ((s.kind === "switched_on" && s.here) || s.seen * 2 >= s.of);

/** A step that puts work in front of the people who use it. A logged deploy or switch that names no place may be anywhere, so it says nothing of them. */
const reachesUsers = (s: Pick<ShipPathStep, "kind" | "where" | "here">): boolean =>
  CARRIES.has(s.kind) && s.kind !== "promoted" && (s.where === null ? s.here || s.kind === "published" || s.kind === "released" : !isTestPlace(s.where));

/**
 * Who usually takes a step. A merge, a promotion or a switch is a person's on every task that
 * doesn't say otherwise; for the rest, no one is named until half of the tasks that took it say who.
 */
function whoTakes(g: Group): ShipBy | null {
  const said = [...g.tasks.values()].map((own) => own.filter((s) => s.by !== null).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0]?.by ?? (PEOPLE_TAKE.has(g.kind) ? "person" : null));
  const agents = said.filter((by) => by === "agent").length;
  const people = said.filter((by) => by === "person").length;
  return (agents + people) * 2 < said.length ? null : agents > people ? "agent" : "person";
}

/**
 * The path of one repo's kept tasks, or null while no step was taken by 2 of them. `checks` are the
 * ones seen on one branch's merges alone, shown on the step into it. `from` is how far back
 * GitHub's pull requests say what went on, null for all of them: whether an older merge was promoted
 * isn't known, so it isn't counted.
 */
export function shipPath(kept: readonly ShipTask[], checks: readonly ShipBranchChecks[] = [], from: string | null = null): ShipPath | null {
  const tasks = kept.filter(isDelivered).slice(0, SHIP_LIMITS.tasks);
  if (tasks.length < SHIP_LIMITS.minTasks) return null;
  const took = tasks.map((t) => taken(t.facts));
  const merges = took.map((steps) => times(steps.filter((s) => s.kind === "merged")));
  /** When a task's work was in: its last merge (by a time, when given), or its first step for one with none. */
  const inBy = (i: number, by: number = Infinity): number => merges[i]!.filter((m) => m <= by).at(-1) ?? merges[i]![0] ?? times(took[i])[0] ?? Date.parse(tasks[i]!.movedAt);

  const groups = inOrder(
    groupsOf(took)
      .filter(isHabit)
      .sort((a, b) => b.tasks.size - a.tasks.size)
      .slice(0, SHIP_LIMITS.steps),
  );
  if (groups.length === 0) return null;

  const steps = groups.map((g, at): ShipPathStep => {
    const all = [...g.tasks.values()].flat();
    const where = most(all.flatMap((s) => (s.where === null ? [] : [s.where])));
    // The tasks that got far enough to: the ones that took it, and the ones whose work was in before
    // the last that did. One merged since is still on its way, and says nothing about the step.
    const lastIn = Math.max(...[...g.tasks].map(([i, own]) => inBy(i, times(own).at(-1))));
    const unknown = (i: number): boolean => g.kind === "promoted" && from !== null && inBy(i) < Date.parse(from);
    const of = tasks.filter((t, i) => g.tasks.has(i) || (applies(g, t) && inBy(i) < lastIn && !unknown(i))).length;
    const waits = [...g.tasks].flatMap(([i, own]) => {
      const mine = times(own).at(-1);
      if (mine === undefined) return [];
      for (let j = at - 1; j >= 0; j--) {
        const last = times(groups[j]!.tasks.get(i)).filter((t) => t <= mine).at(-1);
        if (last !== undefined) return [mine - last];
      }
      return [];
    });
    const wait = median(waits);
    return {
      kind: g.kind,
      where,
      heads: headsOf(g),
      here: g.here,
      seen: g.tasks.size,
      of,
      who: whoTakes(g),
      waitHours: wait === null ? null : hours(wait),
      checks: g.kind === "merged" || g.kind === "promoted" ? (checks.find((c) => c.branch === where)?.names ?? []) : [],
    };
  });

  /** Each task's hours from its last merge to its end, by whether that end is its users or a branch. */
  const ends = { users: [] as number[], branch: [] as number[], into: [] as string[] };
  tasks.forEach((t, i) => {
    const end = steps.findLastIndex((s) => (reachesUsers(s) || s.kind === "promoted") && usual(s, t));
    const reached = end < 0 ? undefined : times(groups[end]!.tasks.get(i)).at(-1);
    // Code here behind a switch that isn't on yet is with no one.
    if (reached === undefined || (t.switches && steps[end]!.here && steps[end]!.kind !== "switched_on")) return;
    const merge = merges[i]!.filter((m) => m <= reached).at(-1);
    if (merge === undefined) return;
    if (steps[end]!.kind !== "promoted") ends.users.push(reached - merge);
    else if (steps[end]!.where !== null) {
      ends.branch.push(reached - merge);
      ends.into.push(steps[end]!.where!);
    }
  });
  const toUsers = ends.users.length > 0;
  const middle = median(toUsers ? ends.users : ends.branch);
  return {
    steps,
    tasks: tasks.length,
    toEnd: middle === null ? null : { hours: hours(middle), tasks: toUsers ? ends.users.length : ends.branch.length, branch: toUsers ? null : most(ends.into) },
  };
}

/**
 * The step that comes next for one task whose newest pull request merged: the first after the last
 * it took since that merge which tasks like it usually take. Null when its merge isn't on the path,
 * nothing usually comes after, or its work may be further on already.
 */
export function nextShipStep(path: ShipPath, task: Pick<ShipTask, "switches" | "facts">): ShipPathStep | null {
  const steps = taken(task.facts);
  const merge = steps.filter((s) => s.kind === "merged" && s.at !== null).sort((a, b) => b.at! - a.at!)[0];
  if (!merge) return null;
  // What came with or after that merge: an earlier pull request's steps were its own.
  const since = steps.filter((s) => s === merge || (s.here ? s.pr === null || s.pr === merge.pr : s.at !== null && s.at >= merge.at!));
  const at = (t: Took): number => {
    const same = path.steps.findIndex((s) => stepKey(s) === t.key);
    if (same >= 0 || t.here || t.where !== null) return same;
    const kind = path.steps.filter((s) => s.kind === t.kind);
    return kind.length === 1 ? path.steps.indexOf(kind[0]!) : -1;
  };
  if (at(merge) < 0) return null;
  const left = path.steps.slice(Math.max(...since.map(at)) + 1);
  const branches = (own: readonly Took[]): Set<string> => new Set(own.flatMap((s) => (s.where === null ? [] : [placeKey(s.where)])));
  const on = branches(since.filter((s) => s.kind === "merged" || s.kind === "promoted"));
  const direct = branches(steps.filter((s) => s.kind === "merged"));
  // A hotfix merged into main by itself, and then into dev, is on main already: dev's next promotion isn't its own.
  if (left.some((s) => s.kind === "promoted" && s.where !== null && direct.has(placeKey(s.where)) && !on.has(placeKey(s.where)))) return null;
  const next = left.find((s) => {
    if (NO_PLACE.has(s.kind) || s.kind === "merged" || !usual(s, task)) return false;
    // A promotion is next only for work that is on a branch it carries, and not yet on the one it goes to.
    return s.kind !== "promoted" || (s.where !== null && !on.has(placeKey(s.where)) && (s.heads.length === 0 || s.heads.some((h) => on.has(placeKey(h)))));
  });
  return next ?? null;
}
