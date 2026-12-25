import type { Region } from "@/lib/types/tenant";
import type { ShipGithubRead } from "./github";
import { foldTask, keepTasks, loggedOnly, shipPath, type ShipTaskRead } from "./path";
import { carriedOn, withPulls } from "./promotions";
import type { ShipGithubWhy, ShipPathDoc, ShipRepo, ShipTask } from "./types";

/**
 * What one run read of a repo, laid over what is kept of it (Work task 63). Pure, and the same
 * whichever copy of the document it is given, so the write can plan on the freshest one.
 */

/** What one run read of a repo. */
export interface ShipRepoRead {
  organisationId: string;
  region: Region;
  repo: ShipRepo;
  /** The tasks the Log says moved. */
  tasks: ShipTaskRead[];
  /** What GitHub answered, or null when there was no merge to ask about. */
  github: ShipGithubRead | null;
  /** Whether this copy follows pull requests (WORK_DELIVERY_ENABLED): without it only logged steps count. */
  followed: boolean;
  /** The last day of the Log it holds. */
  day: string;
  now: string;
}

/** Answers that say nothing about the repo, only about that moment. */
const PASSING: ReadonlySet<ShipGithubWhy> = new Set(["slow_down", "deadline", "error"]);

/** The tasks a repo keeps once these are laid over them: a task with no step in it is let go. */
export function foldTasks(kept: readonly ShipTask[], reads: readonly ShipTaskRead[]): ShipTask[] {
  const tasks = new Map(kept.map((t) => [t.id, t]));
  for (const r of reads) tasks.set(r.id, foldTask(tasks.get(r.id), r));
  return keepTasks([...tasks.values()].filter((t) => t.facts.length > 0));
}

/** The oldest merge of the tasks a repo keeps: how far back GitHub is asked. Null when none merged. */
export function oldestMerge(tasks: readonly ShipTask[]): string | null {
  return tasks.flatMap((t) => t.facts.flatMap((f) => (f.kind === "merged" && f.from === "delivery" && f.at !== null ? [f.at] : []))).sort()[0] ?? null;
}

/**
 * The repo's document after this run. The path is worked out again from its tasks, with one
 * exception: when GitHub couldn't answer this time (a slow down, the deadline or an error), the last
 * path it did answer for stays, with the day it is from, rather than one with its promotions missing.
 */
export function foldShipPath(was: ShipPathDoc | null, read: ShipRepoRead): ShipPathDoc {
  const { github } = read;
  let tasks = foldTasks(was?.tasks ?? [], read.tasks);
  if (github?.ok) {
    const carried = carriedOn(github.pulls);
    tasks = tasks.map((t) => withPulls(t, github.pulls, github.from, carried));
  }
  const checks = (github?.ok ? github.checks : null) ?? was?.checks ?? [];
  const from = github?.ok ? github.from : (was?.github.from ?? null);
  const stays = github !== null && !github.ok && PASSING.has(github.why) && was !== null && was.path !== null && was.github.readAt !== null;
  return {
    organisationId: read.organisationId,
    region: read.region,
    provider: read.repo.provider,
    repo: read.repo.repo.trim(),
    tasks,
    checks,
    path: stays ? was.path : read.followed ? shipPath(tasks, checks, from) : shipPath(tasks.map(loggedOnly)),
    pathAt: stays ? was.pathAt : read.now,
    foldedDay: was !== null && was.foldedDay > read.day ? was.foldedDay : read.day,
    github:
      github === null
        ? (was?.github ?? { readAt: null, from: null, why: null, triedAt: null })
        : github.ok
          ? { readAt: read.now, from, why: null, triedAt: read.now }
          : { readAt: was?.github.readAt ?? null, from, why: github.why, triedAt: read.now },
    updatedAt: read.now,
  };
}
