import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkTask, eraseOrganisationWork } from "./work";
import { getWorkShipPath, listWorkShipPaths, WORK_SHIP_PATHS, workShipPathId, writeWorkShipPath } from "./workShipPaths";
import { LOOP_LANE, moveShipLane, readRetroLane, readShipLane, SHIP_LANE_DOC_ID } from "./loopLane";
import { TenantValidationError } from "./errors";
import { failingFirestore } from "./testing/failingFirestore";
import { FakeFirestore } from "./testing/fakeFirestore";
import { shipPath } from "@/lib/work/shipPath/path";
import type { ShipPathDoc, ShipTask } from "@/lib/work/shipPath/types";
import { aTask, aWrite, NINA, ORG, OTHER_ORG } from "@/lib/work/testing/fixtures";

/** `work_ship_paths` (Work task 63): one document per organisation and repo, beside the tasks it was learned from. */

const REPO = { provider: "github" as const, repo: "Lumen-Example/notes-app" };
const SITE = { provider: "github" as const, repo: "lumen-example/site" };
const DAY = "2026-11-24";
const NOW = "2026-11-25T12:10:00.000Z";
let us: FakeFirestore;
let eu: FakeFirestore;
let asia: FakeFirestore;
let control: FakeFirestore;
let stores: { regionDb: (r: string) => FakeFirestore; controlDb: FakeFirestore };

beforeEach(() => {
  [us, eu, asia, control] = [new FakeFirestore(), new FakeFirestore(), new FakeFirestore(), new FakeFirestore()];
  stores = { regionDb: (r) => (r === "eu" ? eu : r === "asia" ? asia : us), controlDb: control };
});
afterEach(() => vi.restoreAllMocks());

const tasks: ShipTask[] = ["a", "b"].map((c, i) => ({
  id: `wt_${c.repeat(20)}`,
  movedAt: `2026-11-2${i}T10:00:00.000Z`,
  switches: false,
  facts: [{ kind: "merged", where: "dev", head: null, at: `2026-11-2${i}T10:00:00.000Z`, by: null, from: "delivery", pr: 7 + i }],
}));
const doc = (over: Partial<ShipPathDoc> = {}): ShipPathDoc => ({
  organisationId: ORG,
  region: "us",
  ...REPO,
  tasks,
  checks: [{ branch: "main", names: ["Release build"] }],
  path: shipPath(tasks),
  pathAt: NOW,
  foldedDay: DAY,
  github: { readAt: NOW, from: null, why: null, triedAt: NOW },
  updatedAt: NOW,
  ...over,
});

describe("a repo's path", () => {
  it("is none until the run writes it, then reads back by its organisation and repo, whatever the repo's case", async () => {
    expect(await getWorkShipPath("us", ORG, REPO, stores)).toBeNull();
    const written = await writeWorkShipPath("us", ORG, REPO, (current) => (current ? null : doc()), stores);
    expect(written).toEqual(doc());
    expect(await getWorkShipPath("us", ORG, { ...REPO, repo: "lumen-example/NOTES-app" }, stores)).toEqual(doc());
    expect(us.dump(WORK_SHIP_PATHS)).toHaveLength(1);
    expect(us.raw(WORK_SHIP_PATHS, workShipPathId(ORG, REPO))).toMatchObject({ organisationId: ORG, foldedDay: DAY });
  });

  it("is each organisation's own: another reads nothing of it, even from a document under its id", async () => {
    await writeWorkShipPath("us", ORG, REPO, () => doc(), stores);
    expect(await getWorkShipPath("us", OTHER_ORG, REPO, stores)).toBeNull();
    expect(workShipPathId(ORG, REPO)).not.toBe(workShipPathId(OTHER_ORG, REPO));
    await us.collection(WORK_SHIP_PATHS).doc(workShipPathId(OTHER_ORG, REPO)).set({ ...doc() });
    expect(await getWorkShipPath("us", OTHER_ORG, REPO, stores)).toBeNull();
    await expect(writeWorkShipPath("us", OTHER_ORG, REPO, () => doc(), stores)).rejects.toThrow(TenantValidationError);
  });

  it("is each region's own, and each repo's", async () => {
    await writeWorkShipPath("us", ORG, REPO, () => doc(), stores);
    await expect(writeWorkShipPath("eu", ORG, REPO, () => doc(), stores)).rejects.toThrow(TenantValidationError);
    await expect(writeWorkShipPath("us", ORG, { ...REPO, repo: "lumen-example/site" }, () => doc(), stores)).rejects.toThrow(TenantValidationError);
    expect(workShipPathId(ORG, REPO)).not.toBe(workShipPathId(ORG, { ...REPO, provider: "gitlab" }));
  });

  it("gives the plan what is stored, and writes nothing when the plan says so", async () => {
    await writeWorkShipPath("us", ORG, REPO, () => doc(), stores);
    const kept = await writeWorkShipPath("us", ORG, REPO, (current) => (current?.foldedDay === DAY ? null : doc({ foldedDay: "2026-11-25" })), stores);
    expect(kept).toEqual(doc());
  });

  it("starts afresh from a document it can't read", async () => {
    await us.collection(WORK_SHIP_PATHS).doc(workShipPathId(ORG, REPO)).set({ organisationId: ORG, tasks: "many" });
    expect(await getWorkShipPath("us", ORG, REPO, stores)).toBeNull();
    expect(await writeWorkShipPath("us", ORG, REPO, (current) => (current === null ? doc() : null), stores)).toEqual(doc());
  });

  it("refuses a shape it can't keep, and an id that isn't an organisation's", async () => {
    await expect(writeWorkShipPath("us", ORG, REPO, () => ({ ...doc(), foldedDay: "yesterday" }), stores)).rejects.toThrow(TenantValidationError);
    expect(() => workShipPathId("ten_lumen", REPO)).toThrow(TenantValidationError);
    expect(() => workShipPathId(ORG, { ...REPO, repo: " " })).toThrow(TenantValidationError);
  });
});

describe("the paths of an organisation's repos", () => {
  it("are read in every region, without the tasks' own steps unless asked for, and never another organisation's", async () => {
    await writeWorkShipPath("us", ORG, REPO, () => doc(), stores);
    await writeWorkShipPath("eu", ORG, REPO, () => doc({ region: "eu" }), stores);
    await writeWorkShipPath("us", ORG, SITE, () => doc({ ...SITE, path: null }), stores);
    await writeWorkShipPath("us", OTHER_ORG, REPO, () => doc({ organisationId: OTHER_ORG }), stores);
    const { tasks: _tasks, ...lean } = doc();
    const { paths, unanswered } = await listWorkShipPaths(ORG, {}, stores);
    expect(paths.map((p) => [p.region, p.repo]).sort()).toEqual([["eu", REPO.repo], ["us", REPO.repo], ["us", SITE.repo]]);
    expect(paths.find((p) => p.region === "us" && p.repo === REPO.repo)).toEqual(lean);
    expect(unanswered).toEqual([]);
    expect((await listWorkShipPaths(ORG, { tasks: true }, stores)).paths).toContainEqual(doc());
    expect((await listWorkShipPaths(OTHER_ORG, {}, stores)).paths).toHaveLength(1);
    await expect(listWorkShipPaths("", {}, stores)).rejects.toThrow(TenantValidationError);
  });

  it("leave out one that can't be read, and name a region that didn't answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await writeWorkShipPath("us", ORG, REPO, () => doc(), stores);
    us.seed(WORK_SHIP_PATHS, "wsp_odd", { organisationId: ORG, path: "straight on" });
    const down = { regionDb: (r: string) => (r === "eu" ? failingFirestore(eu, { collections: [WORK_SHIP_PATHS] }) : stores.regionDb(r)) };
    const { paths, unanswered } = await listWorkShipPaths(ORG, {}, down);
    expect(paths).toHaveLength(1);
    expect(unanswered).toEqual(["eu"]);
  });

  it("go with the organisation's Work, in every region, and no one else's do", async () => {
    await createWorkTask(aTask(), aWrite(), stores);
    await writeWorkShipPath("us", ORG, REPO, () => doc(), stores);
    await writeWorkShipPath("eu", ORG, REPO, () => doc({ region: "eu" }), stores);
    await writeWorkShipPath("us", OTHER_ORG, REPO, () => doc({ organisationId: OTHER_ORG }), stores);
    expect(await eraseOrganisationWork(ORG, NINA, stores)).toMatchObject({ tasks: 1, shipPaths: 2 });
    expect(us.dump(WORK_SHIP_PATHS).map((d) => d.organisationId)).toEqual([OTHER_ORG]);
    expect(eu.dump(WORK_SHIP_PATHS)).toEqual([]);
  });
});

describe("the daily run's bookmark", () => {
  it("is none until a run, keeps a day for each region, and never moves back", async () => {
    expect(await readShipLane(control)).toEqual({ days: {} });
    await moveShipLane("us", DAY, control);
    await moveShipLane("eu", "2026-11-20", control);
    await moveShipLane("us", "2026-11-23", control);
    expect(await readShipLane(control)).toEqual({ days: { us: DAY, eu: "2026-11-20" } });
    // Under the one map d, which its index exemption covers, beside the lane's other documents.
    expect(control.raw(LOOP_LANE, SHIP_LANE_DOC_ID)).toEqual({ d: { days: { us: DAY, eu: "2026-11-20" } } });
    expect(await readRetroLane(control)).toMatchObject({ failedDays: 0 });
  });

  it("starts again from none when it can't be read", async () => {
    await control.collection(LOOP_LANE).doc(SHIP_LANE_DOC_ID).set({ d: { days: { us: "last week" } } });
    expect(await readShipLane(control)).toEqual({ days: {} });
    await moveShipLane("us", DAY, control);
    expect(await readShipLane(control)).toEqual({ days: { us: DAY } });
  });
});
