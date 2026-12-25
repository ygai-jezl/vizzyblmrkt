import { shipPath } from "../shipPath/path";
import { readPulls, toRead, withPulls, type ShipListed, type ShipPull } from "../shipPath/promotions";
import type { ShipFact, ShipPath, ShipPathDoc, ShipTask } from "../shipPath/types";
import { ORG } from "./fixtures";

/**
 * Made-up steps for How you ship's tests (Work task 63): a notes app whose dev branch is carried on
 * to main, in this copy. No real people, repos or tasks.
 */

export const SHIP_REPO = { provider: "github" as const, repo: "Lumen-Example/notes-app" };
const START = Date.parse("2026-11-02T09:00:00.000Z");
const HOUR = 3_600_000;
/** An instant so many hours after the start. */
export const at = (h: number): string => new Date(START + Math.round(h * HOUR)).toISOString();
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
export const id = (n: number): string => `wt_${`${B32[n >> 5]}${B32[n & 31]}`.padStart(20, "a")}`;
export const row = (n: number): string => `wl_${String(n).padStart(24, "0")}`;

export type Logged = Pick<ShipFact, "kind"> & { where?: string; by?: "agent" | "person"; at: string };
let rows = 0;
export const logged = (l: Logged): ShipFact => ({ kind: l.kind, where: l.where ?? null, head: null, at: l.at, by: l.by ?? null, from: "log", row: row(++rows) });
export const pr = (n: number, base: string, mergedAt: string, by: "agent" | null = "agent"): ShipFact[] => [
  { kind: "pull_request", where: null, head: null, at: null, by, from: "delivery", pr: n },
  { kind: "merged", where: base, head: null, at: mergedAt, by: null, from: "delivery", pr: n },
];
export const here = (n: number, seen: string | null): ShipFact => ({ kind: "deployed", where: null, head: null, at: seen, by: null, from: "delivery", here: true, pr: n });
export const on = (seen: string | null): ShipFact => ({ kind: "switched_on", where: null, head: null, at: seen, by: null, from: "delivery", here: true });
export const task = (n: number, facts: ShipFact[], switches = false): ShipTask => ({ id: id(n), movedAt: [...facts.map((f) => f.at ?? ""), at(0)].sort().at(-1)!, switches, facts });
/** A closed pull request. `prs` are the ones whose merges its commits held, when a test has them read. */
export const pull = (number: number, headRef: string, base: string, mergedAt: string | null, createdAt: string | null = null, prs: number[] | null = null): ShipPull => ({
  number,
  headRef,
  base,
  createdAt,
  mergedAt,
  held: prs,
});

/**
 * A made-up repo: a small git, where each branch holds commits and a pull request lists the ones its
 * branch had and the other didn't, as GitHub does. An hour passes with each merge. `pulls` reads it
 * as the daily run does: only the pull requests worth reading have their commits.
 */
export class MadeUpRepo {
  readonly listed: ShipListed[] = [];
  private readonly commits = new Map<number, number[]>();
  private readonly branches = new Map<string, Set<number>>();
  private commit = 0;
  private hour = 0;

  private on = (branch: string): Set<number> => this.branches.get(branch) ?? this.branches.set(branch, new Set()).get(branch)!;
  /** When the last merge was. */
  get now(): string {
    return at(this.hour);
  }
  /** A branch cut from another as it is now, or started again from it. */
  cut(branch: string, from: string): this {
    this.branches.set(branch, new Set(this.on(from)));
    return this;
  }
  /** Commits pushed straight to a branch. */
  push(branch: string, times = 1): this {
    for (let i = 0; i < times; i++) this.on(branch).add(++this.commit);
    return this;
  }
  /** A branch merged by a pull request: its commits go with the merge's own or, squashed, only that one does. */
  merge(number: number, head: string, into: string, how: { squash?: boolean; fork?: boolean } = {}): this {
    this.hour += 1;
    const [from, to] = [this.on(head), this.on(into)];
    this.commits.set(number, [...from].filter((c) => !to.has(c)));
    const made = ++this.commit;
    if (!how.squash) for (const c of from) to.add(c);
    to.add(made);
    this.listed.push({ number, headRef: head, headInRepo: !how.fork, base: into, createdAt: at(this.hour - 0.5), mergedAt: at(this.hour), mergeCommit: sha(made) });
    return this;
  }
  /** One piece of work: a branch cut from another, a commit, and merged into it. */
  work(number: number, into: string, head = `feat/${number}`, how: { squash?: boolean; fork?: boolean } = {}): this {
    return this.cut(head, into).push(head).merge(number, head, into, how);
  }
  /** As the daily run reads it: at most `cap` commits of each, the newest, as GitHub lists 250. */
  pulls({ cap = 250, listed = this.listed }: { cap?: number; listed?: ShipListed[] } = {}): ShipPull[] {
    const ids = (n: number) => [...this.commits.get(n)!].sort((a, b) => a - b).slice(-cap).map(sha);
    return readPulls(listed, new Map(toRead(listed).map((p) => [p.number, { ids: ids(p.number), whole: ids(p.number).length < cap }])));
  }
}
/** A commit's id. */
export const sha = (n: number): string => n.toString(16).padStart(40, "0");

/** Each step in a few words: what, where from and to, who, seen, wait. */
export const say = (p: ShipPath | null) => (p?.steps ?? []).map((s) => [`${s.kind}${s.here ? "*" : ""}${s.heads.length ? ` ${s.heads.join("/")}` : ""}${s.where ? ` > ${s.where}` : ""}`, s.who, `${s.seen}/${s.of}`, s.waitHours]);

/**
 * The notes app's last 11 tasks: each pull request opened by an agent into dev and merged 0.7 hours
 * later; every second one carried to main 2 hours after that by a branch cut half an hour before;
 * its code in this copy 20 minutes later. Tasks 1, 3, 5 and 7 name a switch, and 1, 3 and 5's went
 * on the next day. An agent also deployed Vizzy for tasks 2, 5 and 8. Task 11 merged last, and
 * nothing has carried it on yet.
 */
export function notesApp(): { tasks: ShipTask[]; pulls: ShipPull[] } {
  const pulls: ShipPull[] = [];
  const tasks: ShipTask[] = [];
  for (let n = 1; n <= 11; n++) {
    const merged = n * 10;
    pulls.push(pull(100 + n, `feat/work-${n}-notes`, "dev", at(merged), at(merged - 0.7)));
    // One promotion for each pair, so the first of a pair waits longer.
    const carried = n === 11 ? null : (n % 2 ? n + 1 : n) * 10 + 2;
    if (carried !== null && n % 2 === 0) pulls.push(pull(200 + n, `promote/dev-2026-11-${String(n).padStart(2, "0")}`, "main", at(carried), at(carried - 0.5), [99 + n, 100 + n]));
    const facts = pr(100 + n, "dev", at(merged));
    if (carried !== null) facts.push(here(100 + n, at(carried + 1 / 3)));
    if (n === 1 || n === 3 || n === 5) facts.push(on(at(merged + 36)));
    if (n === 2 || n === 5 || n === 8) facts.push(logged({ kind: "deployed", where: "vizzy", by: "agent", at: at((carried ?? 0) + 1) }));
    tasks.push(task(n, facts, [1, 3, 5, 7].includes(n)));
  }
  return { tasks: tasks.map((t) => withPulls(t, pulls)), pulls };
}

/** The notes app's path as the daily run keeps it for Lumen, worked out just after its last merge. */
export function storedPath(over: Partial<ShipPathDoc> = {}): ShipPathDoc {
  const { tasks } = notesApp();
  const seen = at(130);
  return {
    organisationId: ORG,
    region: "us",
    provider: "github",
    repo: SHIP_REPO.repo.toLowerCase(),
    tasks,
    checks: [],
    path: shipPath(tasks),
    pathAt: seen,
    foldedDay: "2026-11-06",
    github: { readAt: seen, from: null, why: null, triedAt: seen },
    updatedAt: seen,
    ...over,
  };
}
