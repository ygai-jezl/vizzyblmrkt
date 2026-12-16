import { readDeliveryCopy, writeDeliveryCopy } from "@/lib/tenant";
import { COPY_FROM, COPY_SWITCH_KEEP_MS, MAX_COPY_SWITCHES, type CopySwitch, type DeliveryCopy } from "@/lib/types/deliveryCopy";

/**
 * This copy of YouGrow, as Work's delivery line sees it (ADR-0038): the commit it was built from,
 * its own GitHub repo, and the switches it has on. Server only, and the only reader of the BUILD_*
 * values next.config.ts bakes in at build time and of K_SERVICE. Next inlines BUILD_* into any
 * bundle that reads them, so no client module may import this file (clientImports.test.ts walks
 * every "use client" module's imports to check).
 *
 * A switch is read by name only when the build's own switch list names it (BUILD_SWITCHES), so
 * a name a task gives, such as a secret's, is never looked up: it reads not_here. The copy keeps a
 * name its build doesn't list as not here (null), so a build that adds or drops a switch counts it
 * on two readings, as the commit it comes with. It keeps only names that tasks whose pull request in
 * this copy's own repo the line has read, and whose line follows its switches (line.ts
 * followsSwitches), ask about, each for 30 days from when one last did, never dropping one for a
 * name new to it.
 */

export type CopyFrom = (typeof COPY_FROM)[number];

export interface BuildFacts {
  commit: string | null;
  /** The build's GitHub repo as owner/name, lower cased. */
  repo: string | null;
  branch: string | null;
  from: CopyFrom;
  /** The switches the build's switch list names (src/lib/switches/switches.json). */
  switches: ReadonlySet<string>;
}

const SHA = /^[0-9a-f]{40}$/;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const SWITCH = /^[A-Z][A-Z0-9_]{0,99}$/;
const COPY_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DAY_MS = 24 * 60 * 60_000;

/** The lane stopped this long reads its next readings as a baseline (resumedAt). */
export const BASELINE_GAP_MS = DAY_MS;

/**
 * Whether the lane comes back with this read: the copy's document can't show the lane ran within
 * BASELINE_GAP_MS, because there is none (never written, lost, unreadable, another backend's id, or
 * a read that failed) or the lane last wrote it longer ago than that. The one rule for resumedAt.
 */
export function laneStopped(copy: Pick<DeliveryCopy, "laneRanAt"> | null, now: Date): boolean {
  const ranAt = copy?.laneRanAt ? Date.parse(copy.laneRanAt) : NaN;
  return !(Number.isFinite(ranAt) && now.getTime() - ranAt <= BASELINE_GAP_MS);
}
/**
 * The seed pass starts again when the lane last ran longer ago than this: about three runs, so a
 * pull request linked while the switch was off, even briefly, is found.
 */
export const SEED_RESTART_MS = 30 * 60_000;
/** A region's seed pass that finished longer ago than this runs again, for links made during a rollout. */
export const SEED_SWEEP_MS = DAY_MS;

/** A GitHub repo as owner/name, lower cased, or null. */
export function githubRepoName(value: string | null | undefined): string | null {
  const parts = (value ?? "").trim().split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts as [string, string];
  if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === "..") return null;
  return `${owner}/${name}`.toLowerCase();
}

let switchesCache: { raw: string; set: ReadonlySet<string> } | null = null;

function switchSet(raw: string): ReadonlySet<string> {
  if (switchesCache?.raw === raw) return switchesCache.set;
  const set = new Set(raw.split(",").filter((n) => SWITCH.test(n)));
  switchesCache = { raw, set };
  return set;
}

/** What the build baked in: empty values under Vitest, in a build that couldn't read them, or locally without git. */
export function buildFacts(): BuildFacts {
  const commit = (process.env.BUILD_COMMIT ?? "").trim().toLowerCase();
  const branch = (process.env.BUILD_BRANCH ?? "").trim();
  const from = (process.env.BUILD_FROM ?? "").trim();
  return {
    commit: SHA.test(commit) ? commit : null,
    repo: githubRepoName(process.env.BUILD_REPO),
    branch: branch && branch.length <= 200 ? branch : null,
    from: (COPY_FROM as readonly string[]).includes(from) ? (from as CopyFrom) : "none",
    switches: switchSet(process.env.BUILD_SWITCHES ?? ""),
  };
}

/** The copy's document id: its App Hosting backend (Cloud Run's K_SERVICE), or "local". */
export function copyDocId(): string {
  const id = (process.env.K_SERVICE ?? "").trim().toLowerCase();
  return COPY_ID.test(id) ? id : "local";
}

/**
 * This copy's own GitHub repo, lower cased: LOOPS_SOURCE_REPO when it is set (and null when that
 * names no GitHub repo, such as a GitLab group path), else the repo the build names.
 */
export function ownRepo(facts: BuildFacts = buildFacts()): string | null {
  const set = (process.env.LOOPS_SOURCE_REPO ?? "").trim();
  if (set) return githubRepoName(set);
  return facts.repo;
}

/** A pull request link's repo is this copy's own: GitHub only, ignoring case. */
export function isOwnRepoLink(link: { provider: string; repo: string }, facts: BuildFacts = buildFacts()): boolean {
  if (link.provider !== "github") return false;
  const own = ownRepo(facts);
  return own !== null && link.repo.trim().toLowerCase() === own;
}

export type SwitchState = "on" | "off" | "not_here";
export type EnvReader = (name: string) => string | undefined;

const processEnv: EnvReader = (name) => process.env[name];

/**
 * One switch here: on or off when the build's switch list names it, and not_here for any other
 * name, without reading it.
 */
export function switchReading(name: string, readEnv: EnvReader = processEnv, facts: BuildFacts = buildFacts()): SwitchState {
  if (!SWITCH.test(name) || !facts.switches.has(name)) return "not_here";
  return readEnv(name) === "true" ? "on" : "off";
}

/** One lane run's reading of the copy. */
export interface CopyReading {
  commit: string | null;
  repo: string | null;
  branch: string | null;
  from: CopyFrom;
  /** On or off for each switch to keep, or null for one the build doesn't list (not here). */
  switches: Readonly<Record<string, boolean | null>>;
  /** The names tasks asked about this run: kept 30 days from now (askedAt). */
  asked?: readonly string[];
  /** This run's reading of the App's delivery reads; undefined or null keeps the last one. */
  appReads?: boolean | null;
}

export interface CopyStep {
  copy: DeliveryCopy;
  /** The counted commit moved this run (its second reading, or the first run after a gap). */
  commitChanged: boolean;
  /** The seed pass starts again: the first run ever, or the lane hadn't run for half an hour. */
  seedRestarted: boolean;
  /** The lane comes back with this run (laneStopped): it is the copy's new resumedAt. */
  resumed: boolean;
}

/**
 * One switch after a reading: on, off, or null when the build doesn't list it. `withCommit` says the
 * reading's commit is the one counted after it, so a switch counts on only from a build of the
 * commit the copy counts, and so only from a build that lists it. A first reading is only ever one
 * of that commit (nextCopy), its own baseline.
 */
function nextSwitch(prev: CopySwitch | undefined, on: boolean | null, at: string, resumed: boolean, withCommit: boolean): CopySwitch {
  if (!prev) return { on, since: null };
  if (prev.on === on) return { on, since: prev.since };
  // Changed while the lane was stopped: counted at once, with no time it changed.
  if (resumed) return { on, since: null };
  if (prev.pending) {
    const same = prev.pending.on === on;
    // On leaves once two readings in a row aren't on (off, or a build that doesn't list it), the
    // latest counting; anything else counts on its second reading, and on only with its commit.
    const counts = prev.on === true ? on !== true && prev.pending.on !== true : same && (on !== true || withCommit);
    if (counts) return { on, since: same ? prev.pending.firstSeenAt : at };
    // Seen on twice, from a build of a commit not counted yet: it waits for that commit.
    if (same) return prev;
  }
  return { on: prev.on, since: prev.since, pending: { on, firstSeenAt: at } };
}

/**
 * The copy's next document from what it holds and one reading. Pure.
 *
 * - The lane comes back with a run whose copy can't show it ran within the day (laneStopped): no
 *   document (the first run ever, or one lost or unreadable), or one last written more than a day
 *   ago. That run is resumedAt, so pull requests not seen whole since read as a baseline, and its
 *   readings are a new baseline too: its commit and switch values count at once, since null, so
 *   what rolled out or was switched meanwhile is read with the pull requests' baseline and never as
 *   a move on a later run.
 * - Otherwise a different commit or switch value is held as pending; it counts when the next run
 *   sees it again, with since the first of the two. A value seen once and then not again is dropped.
 *   A switch's value may be not here (null, its build doesn't list it), so a build that adds or
 *   drops a switch moves it on two readings too, and an instance still on the build before never
 *   flips it. A switch counts on only on a reading of the commit counted with it, so on always
 *   comes from a build that lists it, and on leaves once two readings in a row aren't on.
 * - A switch read for the first time is its own baseline, since null, and is first kept only from a
 *   build of the commit counted with it: a build of another commit (a rollout's first reading, or an
 *   instance still on the build before) says nothing of that commit's switches, so a name it reads
 *   first waits, unkept, for a run of the counted commit.
 * - The seed pass starts again when the lane last ran more than half an hour ago, or never.
 */
export function nextCopy(current: DeliveryCopy | null, r: CopyReading, now: Date): CopyStep {
  const at = now.toISOString();
  const names = Object.keys(r.switches).filter((n) => SWITCH.test(n)).slice(0, MAX_COPY_SWITCHES);
  // When a task last asked about each name: now for those asked this run.
  const asked = (n: string, s: CopySwitch): CopySwitch => {
    const a = r.asked?.includes(n) ? at : current?.switches[n]?.askedAt;
    return a ? { ...s, askedAt: a } : s;
  };
  const appReads = r.appReads === undefined || r.appReads === null ? (current?.appReads ?? null) : { ok: r.appReads, at };
  const resumed = laneStopped(current, now);
  if (!current) {
    return {
      copy: {
        commit: r.commit,
        repo: r.repo,
        provider: "github",
        branch: r.branch,
        from: r.from,
        since: null,
        seenAt: at,
        pending: null,
        knownToGitHub: null,
        appReads,
        switches: Object.fromEntries(names.map((n) => [n, asked(n, { on: r.switches[n] ?? null, since: null })])),
        seed: {},
        laneRanAt: at,
        resumedAt: at,
        updatedAt: at,
      },
      commitChanged: false,
      seedRestarted: true,
      resumed,
    };
  }

  const ranAt = current.laneRanAt ? Date.parse(current.laneRanAt) : NaN;
  const seedRestarted = !Number.isFinite(ranAt) || now.getTime() - ranAt > SEED_RESTART_MS;

  let { commit, repo, branch, from, since, pending, knownToGitHub } = current;
  let commitChanged = false;
  if (r.commit === current.commit) {
    pending = null;
    repo = r.repo;
    branch = r.branch;
    from = r.from;
  } else if (resumed) {
    // Rolled out while the lane was stopped: counted at once, with no time it arrived.
    commit = r.commit;
    repo = r.repo;
    branch = r.branch;
    from = r.from;
    since = null;
    pending = null;
    knownToGitHub = null;
    commitChanged = true;
  } else if (current.pending && current.pending.commit === r.commit) {
    commit = r.commit;
    repo = r.repo;
    branch = r.branch;
    from = r.from;
    since = current.pending.firstSeenAt;
    pending = null;
    knownToGitHub = null;
    commitChanged = true;
  } else {
    pending = { commit: r.commit, repo: r.repo, branch: r.branch, firstSeenAt: at };
  }

  return {
    copy: {
      ...current,
      commit,
      repo,
      provider: "github",
      branch,
      from,
      since,
      seenAt: at,
      pending,
      knownToGitHub,
      appReads,
      switches: Object.fromEntries(
        names
          .filter((n) => current.switches[n] !== undefined || commit === r.commit)
          .map((n) => [n, asked(n, nextSwitch(current.switches[n], r.switches[n] ?? null, at, resumed, commit === r.commit))]),
      ),
      seed: seedRestarted ? {} : current.seed,
      laneRanAt: at,
      resumedAt: resumed ? at : current.resumedAt,
      updatedAt: at,
    },
    commitChanged,
    seedRestarted,
    resumed,
  };
}

export interface ObserveDeps {
  facts?: BuildFacts;
  id?: string;
  readEnv?: EnvReader;
  /** Switch names the tasks being read ask about. Names the copy already keeps are read too. */
  switchNames?: readonly string[];
  /** This run's reading of the App's delivery reads (appDeliveryReads), when the lane made one. */
  appReads?: boolean | null;
  write?: typeof writeDeliveryCopy;
}

/**
 * Read the copy once for a lane run and record it, in one transaction: the commit, the switches
 * tasks ask about and those it keeps (a name the build doesn't list is kept as not here, never
 * read), the App's delivery reads, and when the lane ran. A name is kept 30 days from the last run
 * a task asked about it, and at most 200 are: those it keeps that this run asks about first, then
 * the rest it keeps by when last asked, then names new to it, so a name a line still reads is never
 * dropped for one no task needs, nor for a new one (which reads live until there is room).
 */
export async function observeCopy(now: Date, deps: ObserveDeps = {}): Promise<CopyStep> {
  const facts = deps.facts ?? buildFacts();
  const readEnv = deps.readEnv ?? processEnv;
  const write = deps.write ?? writeDeliveryCopy;
  const out: { step?: CopyStep } = {};
  await write(deps.id ?? copyDocId(), (current) => {
    const asked = [...new Set(deps.switchNames ?? [])].filter((n) => SWITCH.test(n));
    const since = new Date(now.getTime() - COPY_SWITCH_KEEP_MS).toISOString();
    const keeps = (n: string) => current?.switches[n] !== undefined;
    const kept = Object.entries(current?.switches ?? {})
      .filter(([n, s]) => SWITCH.test(n) && !asked.includes(n) && (s.askedAt === undefined || s.askedAt >= since))
      .sort(([, a], [, b]) => (b.askedAt ?? "").localeCompare(a.askedAt ?? ""))
      .map(([n]) => n);
    const names = [...asked.filter(keeps), ...kept, ...asked.filter((n) => !keeps(n))].slice(0, MAX_COPY_SWITCHES);
    const switches = Object.fromEntries(names.map((n) => [n, facts.switches.has(n) ? readEnv(n) === "true" : null]));
    out.step = nextCopy(current, { commit: facts.commit, repo: facts.repo, branch: facts.branch, from: facts.from, switches, asked, appReads: deps.appReads }, now);
    return out.step.copy;
  });
  if (!out.step) throw new Error("delivery_copy_not_written");
  return out.step;
}

/** The copy's document as the lane last wrote it, or null before its first run. */
export function readThisCopy(read: typeof readDeliveryCopy = readDeliveryCopy): Promise<DeliveryCopy | null> {
  return read(copyDocId());
}
