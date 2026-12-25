import { describe, expect, it } from "vitest";
import { at, id, logged, notesApp, pr, SHIP_REPO, task } from "../testing/shipPath";
import { foldShipPath, foldTasks, oldestMerge, type ShipRepoRead } from "./fold";
import { shipPath, type ShipTaskRead } from "./path";
import { SHIP_LIMITS, type ShipPathDoc } from "./types";

/** One run's readings laid over a repo's document. Made up throughout. */

const DAY = "2026-11-24";
const NOW = "2026-11-25T12:10:00.000Z";
const LATER = "2026-11-26T12:10:00.000Z";
const reading = (n: number, over: Partial<ShipTaskRead> = {}): ShipTaskRead => ({ id: id(n), switches: false, delivery: pr(100 + n, "dev", at(n * 10)), rows: [], at: at(n * 10), ...over });
const { pulls } = notesApp();
const read = (over: Partial<ShipRepoRead> = {}): ShipRepoRead => ({
  organisationId: "org_ten_lumen",
  region: "us",
  repo: SHIP_REPO,
  tasks: [1, 2, 3, 4].map((n) => reading(n)),
  github: { ok: true, pulls, from: null, checks: [{ branch: "main", names: ["Release build"] }] },
  followed: true,
  day: DAY,
  now: NOW,
  ...over,
});
const kinds = (d: ShipPathDoc) => d.path?.steps.map((s) => s.kind);

describe("a run laid over a repo's document", () => {
  it("starts one, with the path worked out from its tasks", () => {
    const d = foldShipPath(null, read());
    expect(d).toMatchObject({ organisationId: "org_ten_lumen", region: "us", ...SHIP_REPO, foldedDay: DAY, pathAt: NOW, updatedAt: NOW, github: { readAt: NOW, why: null, triedAt: NOW } });
    expect(kinds(d)).toEqual(["pull_request", "merged", "promoted"]);
    expect(d.path!.steps[2]!.checks).toEqual(["Release build"]);
    expect(d.path).toEqual(shipPath(d.tasks, d.checks));
  });

  it("says the same laid over twice, so a write that runs again changes nothing", () => {
    const once = foldShipPath(null, read());
    expect(foldShipPath(once, read())).toEqual(once);
  });

  it("carries a merge on once GitHub shows the promotion, on a day the task itself did nothing", () => {
    const before = foldShipPath(null, read({ github: { ok: true, pulls: pulls.filter((p) => p.base === "dev"), from: null, checks: [] } }));
    expect(kinds(before)).toEqual(["pull_request", "merged"]);
    const after = foldShipPath(before, read({ tasks: [reading(5)], day: "2026-11-25", now: LATER }));
    expect(kinds(after)).toEqual(["pull_request", "merged", "promoted"]);
    expect(after.tasks).toHaveLength(5);
  });

  it("counts a promotion only among the merges GitHub's listing goes back to", () => {
    // It starts after tasks 1 and 2 merged: whether they were promoted isn't in it.
    const late = pulls.filter((p) => p.mergedAt! > at(25));
    const d = foldShipPath(null, read({ tasks: [1, 2, 3, 4, 5, 6].map((n) => reading(n)), github: { ok: true, pulls: late, from: at(25), checks: [] } }));
    const counted = (x: ShipPathDoc) => x.path!.steps.map((s) => `${s.kind} ${s.seen}/${s.of}`);
    expect(counted(d)).toEqual(["pull_request 6/6", "merged 6/6", "promoted 4/4"]);
    expect(d.github.from).toBe(at(25));
    // Nor when the repo can't be read any more: that listing is still all there is.
    const gone = foldShipPath(d, read({ tasks: [], github: { ok: false, why: "not_installed" }, day: "2026-11-25", now: LATER }));
    expect(counted(gone)).toEqual(counted(d));
    expect(gone).toMatchObject({ pathAt: LATER, github: { readAt: NOW, from: at(25), why: "not_installed" } });
  });

  it("keeps the last check names when they weren't read in full", () => {
    const first = foldShipPath(null, read());
    const d = foldShipPath(first, read({ github: { ok: true, pulls, from: null, checks: null }, now: LATER }));
    expect(d.checks).toEqual(first.checks);
    expect(d.pathAt).toBe(LATER);
  });

  it.each(["slow_down", "deadline", "error"] as const)("keeps the last path GitHub answered for when it can't this time (%s)", (why) => {
    const first = foldShipPath(null, read());
    const d = foldShipPath(first, read({ tasks: [reading(5)], github: { ok: false, why }, day: "2026-11-25", now: LATER }));
    expect(d).toMatchObject({ path: first.path, pathAt: NOW, foldedDay: "2026-11-25", updatedAt: LATER, github: { readAt: NOW, why, triedAt: LATER } });
    expect(d.tasks).toHaveLength(5);
  });

  it.each(["not_installed", "permission", "not_found", "gitlab"] as const)("works the path out from what there is when the repo can't be read at all (%s)", (why) => {
    const first = foldShipPath(null, read());
    const d = foldShipPath(first, read({ tasks: [reading(5)], github: { ok: false, why }, now: LATER }));
    expect(d).toMatchObject({ pathAt: LATER, github: { readAt: NOW, why, triedAt: LATER } });
    expect(d.path!.tasks).toBe(5);
  });

  it("leaves GitHub's last answer as it was when there was nothing to ask it", () => {
    const first = foldShipPath(null, read());
    const said = reading(9, { delivery: [], rows: [logged({ kind: "pushed", at: at(90) })] });
    expect(foldShipPath(first, read({ tasks: [said], github: null, now: LATER })).github).toEqual(first.github);
    expect(foldShipPath(null, read({ tasks: [said], github: null })).github).toEqual({ readAt: null, from: null, why: null, triedAt: null });
  });

  it("uses logged steps alone, and no check names, while this copy doesn't follow pull requests", () => {
    const first = foldShipPath(null, read());
    const said = [1, 2].map((n) => reading(n, { delivery: null, rows: [logged({ kind: "merged", where: "dev", at: at(n * 10) }), logged({ kind: "deployed", where: "production", by: "agent", at: at(n * 10 + 5) })] }));
    const d = foldShipPath(first, read({ tasks: said, github: { ok: false, why: "off" }, followed: false, now: LATER }));
    expect(d.path!.steps.map((s) => [s.kind, s.where, s.checks])).toEqual([
      ["merged", "dev", []],
      ["deployed", "production", []],
    ]);
    // What was read stays for when it does again.
    expect(d.tasks.flatMap((t) => t.facts).filter((f) => f.from === "github").length).toBeGreaterThan(0);
    expect(d.checks).toEqual(first.checks);
  });

  it("never moves its day back", () => {
    const first = foldShipPath(null, read({ day: "2026-11-25" }));
    expect(foldShipPath(first, read({ day: DAY })).foldedDay).toBe("2026-11-25");
  });
});

describe("the tasks a repo keeps", () => {
  it("are the 20 that moved last, and one with no step in it goes", () => {
    const many = Array.from({ length: 25 }, (_, i) => reading(i + 1));
    const kept = foldTasks([], many);
    expect(kept).toHaveLength(SHIP_LIMITS.tasks);
    expect(kept[0]!.id).toBe(id(25));
    expect(foldTasks([task(1, pr(101, "dev", at(10)))], [reading(1, { delivery: [] })])).toEqual([]);
  });

  it("say how far back GitHub is asked: their oldest merge, never a logged one", () => {
    expect(oldestMerge(foldTasks([], [reading(3), reading(2)]))).toBe(at(20));
    expect(oldestMerge([task(1, [logged({ kind: "merged", where: "dev", at: at(1) })])])).toBeNull();
    expect(oldestMerge([])).toBeNull();
  });
});
