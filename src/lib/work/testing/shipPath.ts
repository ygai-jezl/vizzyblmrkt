import { shipPath } from "../shipPath/path";
import { withPulls, type ShipPull } from "../shipPath/promotions";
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
export const pull = (number: number, headRef: string, base: string, mergedAt: string | null, createdAt: string | null = null, headInRepo = true): ShipPull => ({ number, headRef, base, mergedAt, createdAt, headInRepo });
/** Each step in a few words: what, where from and to, who, seen, wait. */
export const say = (p: ShipPath | null) => (p?.steps ?? []).map((s) => [`${s.kind}${s.here ? "*" : ""}${s.head ? ` ${s.head}` : ""}${s.where ? ` > ${s.where}` : ""}`, s.who, `${s.seen}/${s.of}`, s.waitHours]);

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
    if (carried !== null && n % 2 === 0) pulls.push(pull(200 + n, `promote/dev-2026-11-${String(n).padStart(2, "0")}`, "main", at(carried), at(carried - 0.5)));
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
    github: { readAt: seen, why: null, triedAt: seen },
    updatedAt: seen,
    ...over,
  };
}
