import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { createWorkTask, WORK_LOG, WORK_SHIP_PATHS, WORK_TASKS, writeWorkShipPath } from "@/lib/tenant";
import type { Region } from "@/lib/types/tenant";
import { aTask, aWrite, LUMEN_EU, LUMEN_US, NINA } from "../testing/fixtures";
import { at, logged, notesApp, pr, SHIP_REPO, storedPath, task as shipTask } from "../testing/shipPath";
import { FERNHILL, makeWorld, PEOPLE, type World } from "../testing/world";
import { typedLinkKey, type DeliveryPr, type EntryShip, type TypedLink, type WorkDelivery, type WorkTask } from "../types";
import { shipPath } from "./path";
import { mergedNextFor, mergedPull, mergeLogged, pathsShown, shipCardFor, shipPathsFor } from "./read";
import type { ShipPathDoc, ShipRepo } from "./types";

/**
 * Who reads which path, and what comes next for one merged task, on the made-up world
 * (src/lib/work/testing/world.ts): Lumen Notes has the notes app's repo, Lumen Europe none.
 */

const NOW = at(130);
const SITE: ShipRepo = { provider: "github", repo: "lumen-example/site" };
const { tasks } = notesApp();
const brands = (...repos: string[][]) => repos.map((r) => ({ repos: r.map((fullPath) => ({ provider: "github" as const, fullPath })) }));
let w: World;
const put = (d: ShipPathDoc) => writeWorkShipPath(d.region, d.organisationId, d, () => d, w.deps);

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
  vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
  w = makeWorld(NOW);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("which paths a reader gets", () => {
  it("are the ones of repos their brands have, under the name the brand connected", () => {
    const [mine, ...rest] = pathsShown([storedPath(), storedPath({ repo: SITE.repo })], brands([SHIP_REPO.repo]), true);
    expect(rest).toEqual([]);
    expect(mine).toEqual({ provider: "github", repo: "Lumen-Example/notes-app", path: shipPath(tasks), at: NOW, followed: true, github: storedPath().github });
    expect(pathsShown([storedPath()], brands([], ["other/repo"]), true)).toEqual([]);
    expect(pathsShown([storedPath({ provider: "gitlab" })], brands([SHIP_REPO.repo]), true)).toEqual([]);
  });

  it("come with the reader's own brand's first, then the ones most tasks ship from", () => {
    const few = tasks.slice(0, 4);
    const docs = [storedPath({ repo: "l/a", tasks: few, path: shipPath(few) }), storedPath({ repo: "l/b" }), storedPath({ repo: "l/c", tasks: few, path: shipPath(few) })];
    expect(pathsShown(docs, brands(["l/c"], ["l/a", "l/b", "l/c"]), true).map((s) => s.repo)).toEqual(["l/c", "l/b", "l/a"]);
  });

  it("show a repo once: the region more tasks made it in, else the newer", () => {
    const few = tasks.slice(0, 4);
    const eu = storedPath({ region: "eu", tasks: few, path: shipPath(few), pathAt: at(140) });
    expect(pathsShown([eu, storedPath()], brands([SHIP_REPO.repo]), true)[0]!.path.tasks).toBe(11);
    expect(pathsShown([storedPath(), eu], brands([SHIP_REPO.repo]), true)[0]!.path.tasks).toBe(11);
    expect(pathsShown([storedPath(), storedPath({ region: "eu", pathAt: at(140) })], brands([SHIP_REPO.repo]), true)[0]!.at).toBe(at(140));
    expect(pathsShown([storedPath({ path: null, pathAt: NOW }), eu], brands([SHIP_REPO.repo]), true)[0]!.path.tasks).toBe(4);
  });

  it("leave out a repo with no path yet", () => {
    expect(pathsShown([storedPath({ path: null })], brands([SHIP_REPO.repo]), true)).toEqual([]);
  });

  it("rest on logged steps alone while this copy doesn't follow pull requests", () => {
    const said = [1, 2, 3].map((n) => shipTask(n, [...pr(100 + n, "dev", at(n)), logged({ kind: "deployed", where: "production", by: "agent", at: at(n + 1) })]));
    const [ships] = pathsShown([storedPath({ tasks: said, path: shipPath(said) })], brands([SHIP_REPO.repo]), false);
    expect(ships!.path.steps.map((s) => [s.kind, s.where])).toEqual([["deployed", "production"]]);
    expect(ships!.followed).toBe(false);
    expect(pathsShown([storedPath()], brands([SHIP_REPO.repo]), false).flatMap((s) => s.path.steps.map((x) => x.kind))).toEqual(["deployed"]);
    // Read without its tasks, there is nothing to work it out from, so nothing shows.
    expect(pathsShown([{ ...storedPath(), tasks: undefined }], brands([SHIP_REPO.repo]), false)).toEqual([]);
  });

  it("are read for the organisation, for its people only, and never with the switch off", async () => {
    await put(storedPath());
    const nina = await w.scope(PEOPLE.nina);
    expect((await shipPathsFor(nina, w.deps)).ships.map((s) => s.repo)).toEqual(["Lumen-Example/notes-app"]);
    expect((await shipPathsFor(await w.scope(PEOPLE.sam), w.deps)).ships).toHaveLength(1);
    // Leo sees Lumen Europe alone, which has no repo; the other organisation has none of it.
    expect((await shipPathsFor(await w.scope(PEOPLE.leo), w.deps)).ships).toEqual([]);
    const fernhill = w.control.raw("tenants", FERNHILL)!;
    w.control.seed("tenants", FERNHILL, { ...fernhill, gitConnections: w.control.raw("tenants", LUMEN_US)!.gitConnections });
    expect((await shipPathsFor(await w.scope(PEOPLE.priya), w.deps)).ships).toEqual([]);
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "false");
    expect(await shipPathsFor(nina, w.deps)).toEqual({ ships: [], unanswered: [] });
  });

  it("say on the card that coding agents read them too, only where agents work from Work", async () => {
    await put(storedPath());
    const nina = await w.scope(PEOPLE.nina);
    expect(await shipCardFor(nina, w.deps)).toMatchObject({ repos: [{ repo: "Lumen-Example/notes-app" }], more: 0, agents: true });
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    expect(await shipCardFor(nina, w.deps)).toMatchObject({ agents: false });
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "false");
    expect(await shipCardFor(nina, w.deps)).toBeNull();
  });

  it("name a region that didn't answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await put(storedPath());
    const deps = { ...w.deps, regionDb: (r: Region) => (r === "eu" ? failingFirestore(w.eu, { collections: [WORK_SHIP_PATHS] }) : w.dbOf(r)) };
    const read = await shipPathsFor(await w.scope(PEOPLE.nina), deps);
    expect([read.ships.length, read.unanswered]).toEqual([1, ["eu"]]);
  });
});

const link = (n: number, repo: ShipRepo = SHIP_REPO): Extract<TypedLink, { kind: "pull_request" }> => ({ kind: "pull_request", provider: repo.provider, repo: repo.repo, number: n });
const line = (l: TypedLink, over: Partial<DeliveryPr> = {}): DeliveryPr => ({
  key: typedLinkKey(l),
  read: { ok: true },
  title: "Secret title",
  state: "merged",
  base: "dev",
  headSha: null,
  mergeCommit: "a".repeat(40),
  mergedAt: at(120),
  checks: null,
  pushes: { checked: 0, failing: 0 },
  stamped: true,
  here: null,
  etag: {},
  readAt: at(120),
  ...over,
});
const delivery = (prs: DeliveryPr[], over: Partial<WorkDelivery> = {}): WorkDelivery => ({ prs, switches: [], onForUsersAt: null, onForUsersObserved: false, offForUsersAt: null, forSomeBrands: false, step: "merged", ...over });

let ref = 0;
async function add(over: Partial<WorkTask> = {}): Promise<WorkTask> {
  const { delivery: d, ...rest } = over;
  const { task } = await createWorkTask(aTask({ ref: ++ref, ...rest }), aWrite({ at: at(100) }), w.deps);
  if (d) w.dbOf(task.region).seed(WORK_TASKS, task.id, { ...w.dbOf(task.region).raw(WORK_TASKS, task.id)!, delivery: d });
  return { ...task, ...(d ? { delivery: d } : {}) };
}
/** A task with these pull requests, each as its line last read it (merged into dev, unless said). */
const withPulls = (...prs: Array<[number, Partial<DeliveryPr>?]>) => add({ typedLinks: prs.map(([n]) => link(n)), delivery: delivery(prs.map(([n, over]) => line(link(n), over))) });
let rows = 0;
const say = (task: WorkTask, when: string, ship: EntryShip) =>
  w.dbOf(task.region).seed(WORK_LOG, `wl_${String(++rows).padStart(24, "0")}`, {
    organisationId: task.organisationId,
    brandId: task.brandId,
    region: task.region,
    day: when.slice(0, 10),
    at: when,
    source: { who: { kind: "person", id: NINA }, tool: "work_log", session: null },
    kind: "entry",
    taskId: task.id,
    workstream: "Notes",
    state: "done",
    note: "",
    links: [],
    ship,
  });

describe("where a task's pull requests are", () => {
  it("is merged once each is merged or closed, by the one that merged last", async () => {
    expect(mergedPull(await withPulls([5]), true)).toEqual(link(5));
    expect(mergedPull(await withPulls([5, { mergedAt: at(121) }], [6], [7, { state: "closed", mergedAt: null }]), true)).toEqual(link(5));
  });

  it("is still in review while one is open, a draft, or not read yet, and with none linked or none merged", async () => {
    for (const over of [{ state: "open" }, { state: "draft" }, { state: null }] as const) expect(mergedPull(await withPulls([5], [6, { ...over, mergedAt: null }]), true)).toBeNull();
    expect(mergedPull(await add({ typedLinks: [link(5)] }), true)).toBeNull();
    expect(mergedPull(await withPulls([5, { state: null, mergedAt: null, read: { ok: false, why: "slow_down", since: at(1) } }]), true)).toBeNull();
    expect(mergedPull(await add(), true)).toBeNull();
    expect(mergedPull(await withPulls([5, { state: "closed", mergedAt: null }]), true)).toBeNull();
  });

  it("is for the Log to say where Work can't read them: not followed here, on GitLab, or a connection someone has to fix", async () => {
    expect(mergedPull(await withPulls([5]), false)).toBe("log");
    expect(mergedPull(await add({ typedLinks: [link(5, { provider: "gitlab", repo: "l/notes" })] }), true)).toBe("log");
    expect(mergedPull(await withPulls([5], [6, { state: null, mergedAt: null, read: { ok: false, why: "permission", since: at(1) } }]), true)).toBe("log");
    // One Work saw merge stays merged when the connection goes later.
    expect(mergedPull(await withPulls([5, { read: { ok: false, why: "permission", since: at(125) } }]), true)).toEqual(link(5));
  });

  it("goes by the Log's last word on them there", () => {
    const merge = logged({ kind: "merged", at: at(2) });
    expect(mergeLogged([merge])).toBe(true);
    expect(mergeLogged([merge, logged({ kind: "deployed", at: at(3) })])).toBe(true);
    expect(mergeLogged([merge, logged({ kind: "pull_request", at: at(3) })])).toBe(false);
    expect(mergeLogged([])).toBe(false);
  });
});

describe("what comes next for a merged task", () => {
  const next = async (task: WorkTask, deps = w.deps, timeZone = "Europe/London") => mergedNextFor(await w.scope(PEOPLE.nina), task, timeZone, deps);
  const PROMOTE = "This team's next step, seen on 10 of 10 tasks: a promotion from dev to main. A person merges it. Check it hasn't happened yet";
  /** Merged, with nothing to name after it. */
  const MERGED = { pullRequest: 5, words: null };

  it("is the step its team usually takes after a merge, and for a promotion the day Work last looked for one", async () => {
    await put(storedPath());
    expect(await next(await withPulls([5]))).toEqual({ pullRequest: 5, words: `${PROMOTE}: Work last looked for promotions on 7 Nov.` });
    // 19:00 in London is the next morning in Tokyo: the day is the task's own.
    expect((await next(await withPulls([5]), w.deps, "Asia/Tokyo"))!.words).toBe(`${PROMOTE}: Work last looked for promotions on 8 Nov.`);
    await put(storedPath({ github: { readAt: null, from: null, why: "error", triedAt: at(130) } }));
    expect(await next(await withPulls([5]))).toEqual({ pullRequest: 5, words: `${PROMOTE}.` });
  });

  it("moves on as the task does: its code here, its switch, then only that it merged", async () => {
    await put(storedPath());
    const arrived: Partial<DeliveryPr> = { here: { state: "here", since: at(125), comparedWith: "b".repeat(40) } };
    const links: TypedLink[] = [link(5), { kind: "switch", name: "EXPORT_ENABLED" }];
    const withSwitch = await add({ typedLinks: links, delivery: delivery([line(link(5), arrived)], { step: "in_this_copy" }) });
    expect((await next(withSwitch))!.words).toContain("its switch on in this copy of YouGrow. A person turns it on.");
    const done = await add({ typedLinks: links, delivery: delivery([line(link(5), arrived)], { step: "on_for_users" }) });
    expect(await next(done)).toEqual(MERGED);
  });

  it("counts what the Log says since, read live, and the promotions GitHub showed in its last read", async () => {
    const task = await withPulls([5]);
    say(task, at(121), { step: "promoted", where: "main", by: "person" });
    await put(storedPath());
    expect((await next(task))!.words).toContain("the code in this copy of YouGrow. Work sees when it gets here.");
    const quiet = await withPulls([6]);
    const promoted = { kind: "promoted" as const, where: "main", head: "dev", at: at(122), by: null, from: "github" as const, pr: 300 };
    await put(storedPath({ tasks: [...tasks, { id: quiet.id, movedAt: at(120), switches: false, facts: [...pr(6, "dev", at(120)), promoted] }] }));
    expect((await next(quiet))!.words).toContain("the code in this copy of YouGrow");
  });

  it("is learned from the Log where pull requests aren't followed: a logged merge, and no newer one opened", async () => {
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    const said = [1, 2, 3].map((n) => shipTask(n, [logged({ kind: "merged", where: "main", by: "person", at: at(n * 10) }), logged({ kind: "deployed", where: "production", by: "agent", at: at(n * 10 + 1) })]));
    await put(storedPath({ tasks: said, path: shipPath(said) }));
    const task = await add({ typedLinks: [link(5)] });
    expect(await next(task)).toBeNull();
    say(task, at(120), { step: "merged", where: "main", by: "person" });
    expect(await next(task)).toEqual({ pullRequest: null, words: "This team's next step, seen on 3 of 3 tasks: a deploy to production. An agent usually takes it: ask your person first." });
    say(task, at(121), { step: "pull_request" });
    expect(await next(task)).toBeNull();
  });

  it("is only that it merged with no path, another repo's path or a brand without the repo, and nothing with the switch off", async () => {
    const task = await withPulls([5]);
    expect(await next(task)).toEqual(MERGED);
    await put(storedPath({ repo: SITE.repo }));
    expect(await next(task)).toEqual(MERGED);
    await put(storedPath());
    expect(await mergedNextFor(await w.scope(PEOPLE.leo), { ...task, brandId: LUMEN_EU }, "Europe/London", w.deps)).toEqual(MERGED);
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "false");
    expect(await next(task)).toBeNull();
  });

  it("reads nothing for a task still in review, and names no step when the Log doesn't answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await put(storedPath());
    const task = await withPulls([5]);
    const down = { ...w.deps, regionDb: () => failingFirestore(w.us, { collections: [WORK_LOG] }) };
    expect(await next(task, down)).toEqual(MERGED);
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    expect(await next(task, down)).toBeNull();
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    const none = { ...w.deps, regionDb: () => failingFirestore(w.us, { collections: [WORK_LOG, WORK_SHIP_PATHS] }) };
    expect(await next(await withPulls([6, { state: "open", mergedAt: null }]), none)).toBeNull();
    expect(console.warn).toHaveBeenCalledTimes(2);
  });

  it("reads the path in every region, and one that doesn't answer says nothing", async () => {
    await put(storedPath({ region: "eu" }));
    const deps = { ...w.deps, regionDb: (r: Region) => (r === "asia" ? failingFirestore(w.asia, { collections: [WORK_SHIP_PATHS] }) : w.dbOf(r)) };
    expect((await next(await withPulls([5]), deps))!.words).toBe(`${PROMOTE}.`);
  });
});
