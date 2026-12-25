import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendRetroRow, createWorkTask, RETRO_LOG_TOOL, retroRowId, WORK_LOG, WORK_TASKS, writeWorkShipPath } from "@/lib/tenant";
import { LOOP_LANE, readRetroLane, setRetroHome, updateRetroLane } from "@/lib/tenant/loopLane";
import { aTask, aWrite, LUMEN_EU, LUMEN_US, NINA, ORG, OTHER_ORG } from "@/lib/work/testing/fixtures";
import { failingDocReads } from "@/lib/tenant/testing/failingFirestore";
import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Region } from "@/lib/types/tenant";
import type { ReadSourceRepo } from "@/lib/work/delivery/sourceRepo";
import * as waiting from "@/lib/work/waiting";
import { SHIP_REPO, storedPath } from "@/lib/work/testing/shipPath";
import { FERNHILL, makeWorld, PRIYA, type World } from "@/lib/work/testing/world";
import { MeasureSchema, type WorkLogRowOf, type WorkTask } from "@/lib/work/types";
import { LOOP_RULES } from "../registry";
import { retroActionId } from "./pick";
import { cardsAfterOf, notDueWhy, retroReadyAt, runRetro, taskReads, type RetroRunDeps } from "./run";
import { RETRO_READS, RETRO_TASK_SHARES } from "./sources";
import { retroEntry } from "./testing/entry";
import { RETRO_LIMITS, RETRO_SUGGEST_ACTION, type RetroLaneDoc } from "./types";

/**
 * The weekly retro's run (learning loops step 6) against fake databases: when it is due, the home
 * checked every run, one entry and one set of cards per week across a run that was cut off, and
 * nothing at all with the switch off. Made up: Lumen (Lumen Notes in New York, the home) and
 * Fernhill Plants; the week of 16 Nov 2026 (2026-W47), read on Tuesday 24 Nov.
 */

const tenant = vi.hoisted(() => ({ failEntry: false, failBrandReads: 0, refuseCards: false }));
vi.mock("@/lib/tenant", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tenant")>();
  return {
    ...real,
    appendRetroRow: (...a: Parameters<typeof real.appendRetroRow>) => (tenant.failEntry ? Promise.reject(new Error("write failed")) : real.appendRetroRow(...a)),
    getTenantById: (...a: Parameters<typeof real.getTenantById>) => (tenant.failBrandReads > 0 ? (tenant.failBrandReads--, Promise.reject(new Error("read failed"))) : real.getTenantById(...a)),
  };
});
vi.mock("@/lib/work/suggestions", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/work/suggestions")>();
  return {
    ...real,
    // Work's own checks refusing a card, as a measure check that changed between two tries would.
    proposeRetroSuggestion: (...a: Parameters<typeof real.proposeRetroSuggestion>) =>
      tenant.refuseCards ? Promise.resolve({ ok: false as const, status: 400, error: "invalid_input" as const, message: "Refused." }) : real.proposeRetroSuggestion(...a),
  };
});

const WEEK = "2026-W47";
/** Tuesday 24 Nov 2026, 14:00 UTC: 09:00 in New York, after the week is ready there at 13:00 UTC. */
const READY = "2026-11-24T14:00:00.000Z";
const SET_AT = "2026-11-01T09:00:00.000Z";
const ADDRESSES: Record<string, string> = { [NINA]: "nina@lumen.example", [PRIYA]: "priya@fernhill.example" };

let w: World;
let original: WorkTask;

beforeEach(async () => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
  vi.stubEnv("LOOPS_OPERATOR_EMAILS", "nina@lumen.example, priya@fernhill.example");
  tenant.failEntry = false;
  tenant.failBrandReads = 0;
  tenant.refuseCards = false;
  w = makeWorld(READY);
  // #104, done on 9 Nov with a measure, read Worse on 18 Nov by Nina.
  original = (
    await createWorkTask(
      aTask({
        ref: 104,
        title: "Shorter first questions in onboarding",
        status: "done",
        closedAt: "2026-11-09T15:00:00.000Z",
        measure: MeasureSchema.parse({ kind: "runs_better", what: "errors", look: { days: 7 }, setBy: NINA, setAt: "2026-11-01T09:00:00.000Z", proposed: null, then: null }),
      }),
      aWrite(),
      w.deps,
    )
  ).task;
  const read: WorkLogRowOf<"check"> = {
    id: `wl_${"a".repeat(24)}`,
    organisationId: ORG,
    brandId: LUMEN_US,
    region: "us",
    day: "2026-11-18",
    at: "2026-11-18T15:00:00.000Z",
    source: { who: { kind: "person", id: NINA }, tool: "work_page", session: null },
    kind: "check",
    taskId: original.id,
    check: { action: "read", kind: "date", at: "2026-11-16T13:00:00.000Z", next: null, measureKind: "runs_better", which: "first", counted: null, read: "worse" },
  };
  const { id, ...doc } = read;
  w.us.seed(WORK_LOG, id, doc);
  await setRetroHome({ organisationId: ORG, brandId: LUMEN_US, setBy: NINA, setAt: SET_AT }, w.control);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const deps = (over: Partial<RetroRunDeps> = {}): RetroRunDeps => ({
  controlDb: w.control,
  regionDb: w.dbOf,
  now: () => w.deps.now!(),
  operatorLookup: async (uid) => ADDRESSES[uid] ?? null,
  ...over,
});
const run = (over: Partial<RetroRunDeps> = {}) => runRetro({ deadlineMs: Date.now() + 60_000 }, deps(over));

/** A region's database whose reads of these Log rows by id fail, as a region that doesn't answer. */
const failingRows = (db: FakeFirestore, ids: readonly string[]): FakeFirestore => failingDocReads(db, WORK_LOG, ids);
const retroCards = () => w.us.dump("agent_actions").filter((a) => a.action === RETRO_SUGGEST_ACTION);
const entryOf = (org: string = ORG, db = w.us) => db.raw(WORK_LOG, retroRowId(org, WEEK)) as { retro?: { week: string; suggested: Array<{ agentActionId: string; key: string }>; lines: Array<{ signal: string; state: string }> } } | undefined;

const sourcesOf = () => (w.us.raw(WORK_LOG, retroRowId(ORG, WEEK)) as { retro: { read: { sources: Record<string, unknown> } } }).retro.read.sources;

describe("when it is due", () => {
  it("waits for Tuesday 08:00 in the home brand's time zone, and never runs before Tuesday 00:00 UTC", () => {
    expect(retroReadyAt(WEEK, "America/New_York")).toBe("2026-11-24T13:00:00.000Z");
    // Ahead of UTC, the local 08:00 comes first: the UTC floor holds.
    expect(retroReadyAt(WEEK, "Pacific/Auckland")).toBe("2026-11-24T00:00:00.000Z");
    expect(retroReadyAt(WEEK, "Europe/London")).toBe("2026-11-24T08:00:00.000Z");
  });

  it("is not due once the week is written, before the floor, past 6 tries a day, or within an hour of the last", () => {
    const laneDoc = (over: Partial<RetroLaneDoc> = {}): RetroLaneDoc => ({ failedDays: 0, ...over });
    const now = new Date(READY);
    expect(notDueWhy(laneDoc(), WEEK, now)).toBeNull();
    expect(notDueWhy(laneDoc({ lastWeek: WEEK }), WEEK, now)).toBe("written");
    expect(notDueWhy(laneDoc(), WEEK, new Date("2026-11-23T23:59:00.000Z"))).toBe("early");
    expect(notDueWhy(laneDoc({ tries: { day: "2026-11-24", count: 6, nextAt: "2026-11-25T00:00:00.000Z" } }), WEEK, now)).toBe("tries");
    expect(notDueWhy(laneDoc({ tries: { day: "2026-11-24", count: 1, nextAt: "2026-11-24T14:30:00.000Z" } }), WEEK, now)).toBe("retry");
    // Run it now skips the hour, never the 6 a day.
    expect(notDueWhy(laneDoc({ due: { at: READY }, tries: { day: "2026-11-24", count: 1, nextAt: "2026-11-24T14:30:00.000Z" } }), WEEK, now)).toBeNull();
  });

  it("reads one document and stops before the week is ready where the home brand is", async () => {
    w.at("2026-11-24T12:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "not_due", week: WEEK });
    expect(retroCards()).toEqual([]);
    expect(entryOf()).toBeUndefined();
    expect((await readRetroLane(w.control)).tries).toBeUndefined();
  });
});

describe("one run per week", () => {
  it("writes the week's entry and its card once, and the next run finds nothing due", async () => {
    const first = await run();
    expect(first).toMatchObject({ outcome: "written", week: WEEK, suggested: 1 });
    const key = `read_worse:${original.id}`;
    const id = retroActionId(LUMEN_US, key, 0);
    expect(retroCards()).toHaveLength(1);
    expect(w.us.raw("agent_actions", id)).toMatchObject({ agent: "retro", review: { kind: "work_retro" }, requestedBy: { type: "agent", id: "retro" } });
    const entry = entryOf()!.retro!;
    expect(entry.week).toBe(WEEK);
    expect(entry.suggested).toEqual([expect.objectContaining({ agentActionId: id, key })]);
    expect(entry.lines.find((l) => l.signal === "read_worse")?.state).toBe("suggested");
    // The entry is the system's, about no brand, and names no person by name.
    expect(w.us.raw(WORK_LOG, retroRowId(ORG, WEEK))).toMatchObject({ brandId: null, source: { who: { kind: "system", id: null }, tool: "loops_retro" } });
    expect(JSON.stringify(entryOf())).not.toMatch(/Nina/);
    // The scope the cards are checked with carries the user id "retro", which no stored row names as a person.
    for (const db of [w.us, w.eu, w.control]) for (const c of ["work_log", "work_tasks", "agent_actions"]) expect(JSON.stringify(db.dump(c))).not.toMatch(/"kind":"person","id":"retro"|"type":"member","id":"retro"/);
    const doc = await readRetroLane(w.control);
    expect(doc).toMatchObject({ lastWeek: WEEK, failedDays: 0 });
    expect(doc.pending).toBeUndefined();
    expect(doc.tries).toBeUndefined();

    w.at("2026-11-24T18:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "not_due" });
    expect(retroCards()).toHaveLength(1);
  });

  it("across a run cut off after its picks, reuses them for the same week: one card, one entry", async () => {
    tenant.failEntry = true;
    expect(await run()).toMatchObject({ outcome: "failed", week: WEEK });
    expect(entryOf()).toBeUndefined();
    const cut = await readRetroLane(w.control);
    expect(cut.pending).toMatchObject({ organisationId: ORG, week: WEEK, picks: [{ signal: "read_worse", key: `read_worse:${original.id}` }] });
    expect(cut.tries).toEqual({ day: "2026-11-24", count: 1, nextAt: "2026-11-24T15:00:00.000Z" });
    expect(cut.failedDays).toBe(1);
    expect(cut.lastWeek).toBeUndefined();
    expect(retroCards()).toHaveLength(1);

    // Ten minutes on, the next lane run waits for the hour.
    tenant.failEntry = false;
    w.at("2026-11-24T14:10:00.000Z");
    expect(await run()).toMatchObject({ outcome: "not_due" });

    w.at("2026-11-24T15:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "written", week: WEEK });
    expect(retroCards()).toHaveLength(1);
    const id = retroActionId(LUMEN_US, `read_worse:${original.id}`, 0);
    expect(entryOf()!.retro!.suggested.map((x) => x.agentActionId)).toEqual([id]);
    expect(w.us.raw("agent_actions", id)).toBeDefined();
    const doc = await readRetroLane(w.control);
    expect(doc).toMatchObject({ lastWeek: WEEK, failedDays: 0 });
    expect(doc.pending).toBeUndefined();
    expect(doc.lastFailure).toBeUndefined();
  });

  it("a card a cut off try wrote stays the week's suggestion even when its signal is gone on the retry", async () => {
    tenant.failEntry = true;
    expect(await run()).toMatchObject({ outcome: "failed" });
    const id = retroActionId(LUMEN_US, `read_worse:${original.id}`, 0);
    expect(w.us.raw("agent_actions", id)).toBeDefined();
    // An hour on, the Worse read that gave the signal can't be read: the signal doesn't fire.
    tenant.failEntry = false;
    const readId = `wl_${"a".repeat(24)}`;
    const readRow = w.us.raw(WORK_LOG, readId) as { check: Record<string, unknown> };
    w.us.seed(WORK_LOG, readId, { ...readRow, check: { ...readRow.check, read: "better" } });
    w.at("2026-11-24T15:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "written", week: WEEK, suggested: 1 });
    expect(entryOf()!.retro!.suggested).toEqual([{ agentActionId: id, key: `read_worse:${original.id}`, title: (w.us.raw("agent_actions", id) as { proposal: { task: { title: string } } }).proposal.task.title }]);
    expect(retroCards()).toHaveLength(1);
  });

  it("a card a cut off try wrote stays the week's suggestion when Work's checks refuse it on the retry", async () => {
    tenant.failEntry = true;
    expect(await run()).toMatchObject({ outcome: "failed" });
    const id = retroActionId(LUMEN_US, `read_worse:${original.id}`, 0);
    const title = (w.us.raw("agent_actions", id) as { proposal: { task: { title: string } } }).proposal.task.title;
    // An hour on, the signal still fires, but Work's own checks would refuse the card now.
    tenant.failEntry = false;
    tenant.refuseCards = true;
    w.at("2026-11-24T15:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "written", week: WEEK, suggested: 1 });
    expect(entryOf()!.retro!.suggested).toEqual([{ agentActionId: id, key: `read_worse:${original.id}`, title }]);
    expect(entryOf()!.retro!.lines.find((l) => l.signal === "read_worse")?.state).toBe("suggested");
    expect(retroCards()).toHaveLength(1);
  });

  it("a card a cut off try wrote keeps its own title in the entry, though the retry would word it otherwise", async () => {
    tenant.failEntry = true;
    expect(await run()).toMatchObject({ outcome: "failed" });
    const id = retroActionId(LUMEN_US, `read_worse:${original.id}`, 0);
    const title = (w.us.raw("agent_actions", id) as { proposal: { task: { title: string } } }).proposal.task.title;
    expect(title).toContain("Shorter first questions in onboarding");
    // Within the hour, #104 is renamed: a card built again would carry the new title.
    w.us.seed(WORK_TASKS, original.id, { ...(w.us.raw(WORK_TASKS, original.id) as object), title: "Fewer first questions in onboarding" });
    tenant.failEntry = false;
    w.at("2026-11-24T15:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "written", week: WEEK, suggested: 1 });
    expect(entryOf()!.retro!.suggested).toEqual([{ agentActionId: id, key: `read_worse:${original.id}`, title }]);
    expect(retroCards()).toHaveLength(1);
  });

  it("a retry that can't read the cards while it holds picks fails the try, so the entry names a card the cut off try wrote", async () => {
    tenant.failEntry = true;
    expect(await run()).toMatchObject({ outcome: "failed" });
    const key = `read_worse:${original.id}`;
    const id = retroActionId(LUMEN_US, key, 0);
    const title = (w.us.raw("agent_actions", id) as { proposal: { task: { title: string } } }).proposal.task.title;
    // An hour on, the card can't be read, and Work's own checks would refuse it now.
    tenant.failEntry = false;
    tenant.refuseCards = true;
    w.at("2026-11-24T15:00:00.000Z");
    const down = failingDocReads(w.us, "agent_actions", [id]);
    expect(await run({ regionDb: (r: Region) => (r === "us" ? down : w.dbOf(r)) })).toMatchObject({ outcome: "failed", week: WEEK, reason: "cards" });
    expect(entryOf()).toBeUndefined();
    const doc = await readRetroLane(w.control);
    expect(doc.pending).toMatchObject({ organisationId: ORG, week: WEEK, picks: [{ key }] });
    expect(doc.lastWeek).toBeUndefined();
    // An hour on again, the card is read: the entry names it by its own title, and nothing is proposed again.
    w.at("2026-11-24T16:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "written", week: WEEK, suggested: 1 });
    expect(entryOf()!.retro!.suggested).toEqual([{ agentActionId: id, key, title }]);
    expect(entryOf()!.retro!.lines.find((l) => l.signal === "read_worse")?.state).toBe("suggested");
    expect(retroCards()).toHaveLength(1);
  });

  it("a store that fails before the read counts as a try: it never throws, keeps why, and waits an hour", async () => {
    tenant.failBrandReads = 1;
    expect(await run()).toMatchObject({ outcome: "failed", week: WEEK, reason: "error" });
    const doc = await readRetroLane(w.control);
    expect(doc.tries).toEqual({ day: "2026-11-24", count: 1, nextAt: "2026-11-24T15:00:00.000Z" });
    expect(doc.lastFailure).toEqual({ reason: "error", at: READY });
    expect(doc.failedDays).toBe(1);
    w.at("2026-11-24T14:10:00.000Z");
    expect(await run()).toMatchObject({ outcome: "not_due" });
  });

  it("finds an entry written before the document moved on, and moves it on without writing again", async () => {
    await run();
    await updateRetroLane((d) => {
      const { lastWeek: _w, ...rest } = d;
      return rest;
    }, w.control);
    w.at("2026-11-24T16:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "found", week: WEEK });
    expect((await readRetroLane(w.control)).lastWeek).toBe(WEEK);
    expect(w.us.dump(WORK_LOG).filter((r) => r.kind === "retro")).toHaveLength(1);
    expect(await run()).toMatchObject({ outcome: "not_due" });
  });
});

describe("the tasks a run reads by id", () => {
  const t = (n: number) => `wt_${String.fromCharCode(97 + n).repeat(20)}`;
  /** A task id from a number, 20 base32 characters. */
  const tn = (n: number) => `wt_${[...String(n).padStart(4, "0")].map((d) => "abcdefghij"[Number(d)]).join("").padStart(20, "z")}`;
  type Rows = Parameters<typeof taskReads>[0]["rows"];
  type Cards = Parameters<typeof taskReads>[0]["cards"];
  const readRow = (taskId: string, read: "worse" | "better", region: Region = "us") => ({ kind: "check", taskId, region, check: { action: "read", read } });
  type Input = Omit<Parameters<typeof taskReads>[0], "cardsAfter">;
  /** The ids a run reads, the first RETRO_READS.tasks of the list. */
  const readIds = (i: Input, cardsAfter: string | null = null) =>
    taskReads({ cardsAfter, ...i })
      .reads.slice(0, RETRO_READS.tasks)
      .map((x) => x.id);
  /** Runs week after week, each reading the cards on from where the last stopped, as the entries carry it. */
  const weekly = () => {
    let after: string | null = null;
    return (i: Input): Set<string> => {
      const r = taskReads({ cardsAfter: after, ...i });
      const read = new Set(r.reads.slice(0, RETRO_READS.tasks).map((x) => x.id));
      after = cardsAfterOf(after, r.cards, (id) => read.has(id));
      return read;
    };
  };

  it("come in the order they matter: the week's Worse reads, those it watches, its own cards' and the originals they hold off, then the week's other rows", () => {
    const rows = [
      { kind: "check", taskId: t(5), region: "eu", check: { action: "set", read: null } },
      { kind: "delivery", taskId: t(6), region: "us" },
      { kind: "entry", taskId: t(7), region: "us" },
      readRow(t(8), "worse", "eu"),
    ] as unknown as Rows;
    const cards = [
      { signal: "held_off", key: `held_off:${t(3)}`, taskId: t(2) },
      { signal: "plan_stall", key: "plan_stall:edit_mode:pro:signalled", taskId: t(4) },
    ] as unknown as Cards;
    const watching = [{ taskId: t(1), ref: 1, since: "2026-11-01", region: "eu" as const }, { taskId: t(0), ref: 2, since: "2026-11-01" }];
    expect(taskReads({ cardsAfter: null, watching, cards, rows, homeRegion: "us" }).reads).toEqual([
      { id: t(8), region: "eu" },
      { id: t(1), region: "eu" },
      { id: t(0) },
      { id: t(2), region: "us" },
      { id: t(3), region: "us" },
      { id: t(4), region: "us" },
      { id: t(5), region: "eu" },
      { id: t(6), region: "us" },
    ]);
  });

  it("give each kind its share of the reads, so months of cards never leave the week's own rows unread", () => {
    expect(Object.values(RETRO_TASK_SHARES).reduce((a, b) => a + b, 0)).toBe(RETRO_READS.tasks);
    // 30 tasks watched and 100 cards added over months, against a week with one Worse read, one win and one merge.
    const watching = Array.from({ length: 30 }, (_, n) => ({ taskId: tn(n), ref: n + 1, since: "2026-11-01", region: "us" as const }));
    const cards = Array.from({ length: 100 }, (_, n) => ({ signal: "plan_stall", key: `plan_stall:k${n}`, taskId: tn(100 + n) })) as unknown as Cards;
    const worse = tn(500);
    const win = tn(501);
    const merged = tn(502);
    const rows = [readRow(worse, "worse"), readRow(win, "better"), { kind: "delivery", taskId: merged, region: "us" }] as unknown as Rows;
    const read = readIds({ watching, cards, rows, homeRegion: "us" });
    expect(read).toEqual(expect.arrayContaining([worse, win, merged]));
    // What the week's rows leave unused goes to the cards.
    expect(read.filter((id) => watching.some((x) => x.taskId === id))).toHaveLength(30);
    expect(read.filter((id) => cards.some((c) => c.taskId === id))).toHaveLength(RETRO_READS.tasks - 33);
    // And a busy week can't use up the reads of the tasks watched or the cards.
    const busyIds = Array.from({ length: 80 }, (_, n) => tn(600 + n));
    const busy = busyIds.map((id, n) => readRow(id, n < 40 ? "worse" : "better")) as unknown as Rows;
    const shared = readIds({ watching, cards, rows: busy, homeRegion: "us" });
    expect(shared.filter((id) => watching.some((x) => x.taskId === id))).toHaveLength(RETRO_TASK_SHARES.watching);
    expect(shared.filter((id) => cards.some((c) => c.taskId === id))).toHaveLength(RETRO_TASK_SHARES.cards);
    expect(shared.filter((id) => busyIds.slice(0, 40).includes(id))).toHaveLength(RETRO_TASK_SHARES.worse);
    expect(shared.filter((id) => busyIds.slice(40).includes(id))).toHaveLength(RETRO_TASK_SHARES.week);
  });

  it("read every task held_off watches every run, and each card's task within a few weeks, however busy the week", () => {
    // held_off watches at most RETRO_LIMITS.watching tasks, so its share reads them all.
    expect(RETRO_TASK_SHARES.watching).toBeGreaterThanOrEqual(RETRO_LIMITS.watching);
    // 30 tasks watched and 40 cards whose tasks are followed, against a busy week: 40 Worse reads and
    // 40 other reads. The last 10 Worse reads are on tasks watched and on cards' tasks.
    const watching = Array.from({ length: RETRO_LIMITS.watching }, (_, n) => ({ taskId: tn(n), ref: n + 1, since: "2026-11-01", region: "us" as const }));
    const cards = Array.from({ length: 40 }, (_, n) => ({ signal: "plan_stall", key: `plan_stall:k${n}`, taskId: tn(100 + n) })) as unknown as Cards;
    const cardTasks = Array.from({ length: 40 }, (_, n) => tn(100 + n));
    const fresh = Array.from({ length: 30 }, (_, n) => tn(600 + n));
    const others = Array.from({ length: 40 }, (_, n) => tn(700 + n));
    const worse = [...fresh, ...watching.slice(25).map((x) => x.taskId), ...cardTasks.slice(35)];
    const rows = [...worse.map((id) => readRow(id, "worse")), ...others.map((id) => readRow(id, "better"))] as unknown as Rows;
    const weeks = Math.ceil(cardTasks.length / RETRO_TASK_SHARES.cards);
    const seen = new Set<string>();
    const next = weekly();
    for (let n = 0; n < weeks; n++) {
      const read = [...next({ watching, cards, rows, homeRegion: "us" })];
      expect(read).toHaveLength(RETRO_READS.tasks);
      // Every task watched, every run, its own Worse read or not.
      expect(watching.map((x) => x.taskId).filter((id) => !read.includes(id))).toEqual([]);
      // The week's own rows keep their shares.
      expect(read.filter((id) => fresh.includes(id)).length).toBeGreaterThanOrEqual(RETRO_TASK_SHARES.worse);
      expect(read.filter((id) => others.includes(id)).length).toBeGreaterThanOrEqual(RETRO_TASK_SHARES.week);
      for (const id of read) seen.add(id);
    }
    // Each card's task is read within those weeks: each run reads on from where the last stopped.
    expect(cardTasks.filter((id) => !seen.has(id))).toEqual([]);
    // The same entry gives the same reads, so a try an hour on reads what the first did.
    const after = cardTasks[12]!;
    expect(taskReads({ cardsAfter: after, watching, cards, rows, homeRegion: "us" })).toEqual(taskReads({ cardsAfter: after, watching, cards, rows, homeRegion: "us" }));
  });

  it("read each card's task within a sweep of the cards, though cards come and go every week", () => {
    // Made up ids from a fixed seed, so the run is the same every time.
    let seed = 11;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const rid = () => `wt_${Array.from({ length: 20 }, () => "abcdefghijklmnopqrstuvwxyz234567"[Math.floor(rnd() * 32)]).join("")}`;
    // Every share used: 30 tasks watched, and each week 10 Worse reads and 10 other rows on new tasks.
    const watching = Array.from({ length: RETRO_LIMITS.watching }, (_, n) => ({ taskId: rid(), ref: n + 1, since: "2026-11-01", region: "us" as const }));
    // 3 cards added a week (the pick's most), each followed for 34 weeks, as RETRO_LIMITS.following holds.
    const FOLLOWED = 34;
    const WARM = 40;
    const WEEKS = 160;
    type Followed = { taskId: string; born: number; reads: number[] };
    const live: Followed[] = [];
    const done: Followed[] = [];
    let most = 0;
    const next = weekly();
    for (let n = 0; n < WEEKS; n++) {
      for (let k = 0; k < 3; k++) live.push({ taskId: rid(), born: n, reads: [] });
      for (let k = live.length - 1; k >= 0; k--) if (n - live[k]!.born >= FOLLOWED) done.push(...live.splice(k, 1));
      const rows = [...Array.from({ length: 10 }, () => readRow(rid(), "worse")), ...Array.from({ length: 10 }, () => readRow(rid(), "better"))] as unknown as Rows;
      const cards = live.map((c) => ({ signal: "plan_stall", key: "plan_stall:k", taskId: c.taskId })) as unknown as Cards;
      const read = next({ watching, cards, rows, homeRegion: "us" });
      if (n >= WARM) most = Math.max(most, live.length);
      for (const c of live) if (read.has(c.taskId)) c.reads.push(n);
    }
    // The runs between two reads of a card's task, from the week it came to the week it went.
    const gaps = done.filter((c) => c.born >= WARM).flatMap((c) => [c.born - 1, ...c.reads, c.born + FOLLOWED].slice(1).map((at, k, all) => at - (k ? all[k - 1]! : c.born - 1)));
    expect(gaps.length).toBeGreaterThan(1000);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(Math.ceil(most / RETRO_TASK_SHARES.cards) + 1);
  });

  it("read a held_off card's task and the original it holds off in the same run, every time", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const rid = () => `wt_${Array.from({ length: 20 }, () => "abcdefghijklmnopqrstuvwxyz234567"[Math.floor(rnd() * 32)]).join("")}`;
    // Every share used: 30 tasks watched, and each week 12 Worse reads and 12 other rows on new tasks.
    const watching = Array.from({ length: RETRO_LIMITS.watching }, (_, n) => ({ taskId: rid(), ref: n + 1, since: "2026-11-01", region: "us" as const }));
    // Only held_off cards, 3 a week, each a task added from the card and the original it holds off,
    // with ids far apart: twice the tasks of any other kind of card.
    const FOLLOWED = 34;
    const WARM = 40;
    type Held = { taskId: string; original: string; born: number; reads: number[] };
    const live: Held[] = [];
    const done: Held[] = [];
    const next = weekly();
    for (let n = 0; n < 120; n++) {
      for (let k = 0; k < 3; k++) live.push({ taskId: rid(), original: rid(), born: n, reads: [] });
      for (let k = live.length - 1; k >= 0; k--) if (n - live[k]!.born >= FOLLOWED) done.push(...live.splice(k, 1));
      const rows = [...Array.from({ length: 12 }, () => readRow(rid(), "worse")), ...Array.from({ length: 12 }, () => ({ kind: "delivery", taskId: rid(), region: "us" }))] as unknown as Rows;
      const cards = live.map((h) => ({ signal: "held_off", key: `held_off:${h.original}`, taskId: h.taskId })) as unknown as Cards;
      const read = next({ watching, cards, rows, homeRegion: "us" });
      expect(read.size).toBe(RETRO_READS.tasks);
      for (const h of live.filter((x) => read.has(x.taskId))) {
        // The follow up says what became of the original only when it was read too.
        expect(read.has(h.original), h.taskId).toBe(true);
        h.reads.push(n);
      }
    }
    const followed = done.filter((h) => h.born >= WARM);
    expect(followed.length).toBeGreaterThan(100);
    // Each is read within its follow window, and again before the window's length has passed.
    expect(followed.filter((h) => !h.reads.some((at) => at - h.born < LOOP_RULES.followWeeks))).toEqual([]);
    const gaps = followed.flatMap((h) => h.reads.slice(1).map((at, k) => at - h.reads[k]!));
    expect(Math.max(...gaps)).toBeLessThan(LOOP_RULES.followWeeks);
  });
  it("read every task the week merged or brought into this copy that held_off can start watching, in a busy week", () => {
    // 5 tasks watched, 60 cards, 15 Worse reads, and other rows, newest first as the Log lists them:
    // 12 tasks with checks set late in the week, then the week's merges and arrivals from Monday.
    const watching = Array.from({ length: 5 }, (_, n) => ({ taskId: tn(n), ref: n + 1, since: "2026-11-01", region: "us" as const }));
    const cards = Array.from({ length: 60 }, (_, n) => ({ signal: "plan_stall", key: `plan_stall:k${n}`, taskId: tn(100 + n) })) as unknown as Cards;
    const worse = Array.from({ length: 15 }, (_, n) => readRow(tn(500 + n), "worse"));
    const later = Array.from({ length: 12 }, (_, n) => ({ kind: "check", taskId: tn(600 + n), region: "us", check: { action: "set", read: null } }));
    const move = (n: number, moment: "merged" | "in_this_copy") => ({ id: `wl_${String(n).padStart(24, "0")}`, kind: "delivery", moment, taskId: tn(700 + n), region: "us", at: `2026-11-16T1${n % 10}:00:00.000Z` });
    const merges = [move(0, "merged"), move(1, "in_this_copy"), move(2, "merged")];
    const read = readIds({ watching, cards, rows: [...worse, ...later, ...merges] as unknown as Rows, homeRegion: "us" });
    // A task not read the week it merges is never watched, so held_off could never follow it.
    expect(merges.map((m) => m.taskId).filter((id) => !read.includes(id))).toEqual([]);
    expect(watching.map((x) => x.taskId).filter((id) => !read.includes(id))).toEqual([]);
    // The week's own rows come before the cards in what the shares leave: the cards are read on next week.
    expect(later.map((x) => x.taskId).filter((id) => !read.includes(id))).toEqual([]);
    expect(read.filter((id) => cards.some((c) => c.taskId === id))).toHaveLength(RETRO_READS.tasks - 5 - 15 - 12 - 3);

    // As many arrivals as held_off has room for, after a full week of rows: every one is read.
    const many = Array.from({ length: RETRO_LIMITS.watching - 5 }, (_, n) => move(n + 10, n % 2 ? "merged" : "in_this_copy"));
    const full = readIds({ watching, cards, rows: [...worse, ...later, ...Array.from({ length: 20 }, (_, n) => readRow(tn(800 + n), "better")), ...many] as unknown as Rows, homeRegion: "us" });
    expect(many.map((m) => m.taskId).filter((id) => !full.includes(id))).toEqual([]);
    // And with held_off full, every task it watches is still read first.
    const thirty = Array.from({ length: RETRO_LIMITS.watching }, (_, n) => ({ taskId: tn(n), ref: n + 1, since: "2026-11-01", region: "us" as const }));
    const busy = readIds({ watching: thirty, cards, rows: [...worse, ...later, ...many] as unknown as Rows, homeRegion: "us" });
    expect(thirty.map((x) => x.taskId).filter((id) => !busy.includes(id))).toEqual([]);
  });
});

describe("a week with no entry", () => {
  it("carries the rests and the tasks it watches from the newest earlier entry, not only last week's", async () => {
    // W46 has no entry (the switch was off that week); W45's rests Worse reads until W48, and watches #40.
    const watched = "wt_aaaaaaaaaaaaaaaaaaaz";
    await appendRetroRow(
      {
        id: retroRowId(ORG, "2026-W45"),
        organisationId: ORG,
        brandId: null,
        region: "us",
        day: "2026-11-10",
        at: "2026-11-10T14:00:00.000Z",
        source: { who: { kind: "system", id: null }, tool: RETRO_LOG_TOOL, session: null },
        kind: "retro",
        retro: retroEntry({ week: "2026-W45", weekEnds: "2026-11-08", lines: [], suggested: [], resting: [{ signal: "read_worse", since: "2026-W44", until: "2026-W48", n: 5 }], watching: [{ taskId: watched, ref: 40, since: "2026-11-02" }] }),
      },
      w.deps,
    );
    await updateRetroLane((d) => ({ ...d, lastWeek: "2026-W45" }), w.control);
    expect(await run()).toMatchObject({ outcome: "written", week: WEEK, suggested: 0 });
    const entry = (w.us.raw(WORK_LOG, retroRowId(ORG, WEEK)) as { retro: { lines: Array<{ signal: string; state: string }>; resting: Array<{ signal: string }>; watching: Array<{ taskId: string }> } }).retro;
    expect(entry.lines.find((l) => l.signal === "read_worse")?.state).toBe("resting");
    expect(entry.resting.map((r) => r.signal)).toEqual(["read_worse"]);
    expect(entry.watching.map((x) => x.taskId)).toEqual([watched]);
    expect(retroCards()).toEqual([]);
  });

  it("an earlier entry whose region doesn't answer fails the try, so nothing it carries is dropped for good", async () => {
    const watched = "wt_aaaaaaaaaaaaaaaaaaaz";
    await appendRetroRow(
      {
        id: retroRowId(ORG, "2026-W46"),
        organisationId: ORG,
        brandId: null,
        region: "us",
        day: "2026-11-17",
        at: "2026-11-17T14:00:00.000Z",
        source: { who: { kind: "system", id: null }, tool: RETRO_LOG_TOOL, session: null },
        kind: "retro",
        retro: retroEntry({ week: "2026-W46", weekEnds: "2026-11-15", lines: [], suggested: [], watching: [{ taskId: watched, ref: 40, since: "2026-11-09" }] }),
      },
      w.deps,
    );
    await updateRetroLane((d) => ({ ...d, lastWeek: "2026-W46" }), w.control);
    const down = failingRows(w.us, [retroRowId(ORG, "2026-W46")]);
    expect(await run({ regionDb: (r: Region) => (r === "us" ? down : w.dbOf(r)) })).toMatchObject({ outcome: "failed", week: WEEK, reason: "entries" });
    expect(entryOf()).toBeUndefined();
    // An hour on, W46 is read: the task it watches carries into W47.
    w.at("2026-11-24T15:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "written", week: WEEK });
    const entry = (w.us.raw(WORK_LOG, retroRowId(ORG, WEEK)) as { retro: { watching: Array<{ taskId: string }> } }).retro;
    expect(entry.watching.map((x) => x.taskId)).toEqual([watched]);
  });
});

describe("a task the retro led to, followed for its whole window", () => {
  it("is followed up while inside followWeeks of its look start, though its card left the outcomes", async () => {
    await run();
    const id = retroActionId(LUMEN_US, `read_worse:${original.id}`, 0);
    w.at("2026-11-25T10:00:00.000Z");
    const { addSuggestion } = await import("@/lib/work/suggestions");
    const { PEOPLE } = await import("@/lib/work/testing/world");
    const added = await addSuggestion(await w.scope(PEOPLE.nina), { actionId: id, rev: 1 }, w.deps);
    if (!added.ok) throw new Error(added.error);
    const taskId = added.value.task.task.id;
    // Done on 1 Feb 2027: its window runs 26 weeks from then.
    w.at("2027-02-01T10:00:00.000Z");
    const { editTask } = await import("@/lib/work/service");
    const done = await editTask(await w.scope(PEOPLE.nina), added.value.task.task.ref, { status: "done" }, w.deps);
    if (!done.ok) throw new Error(done.error);
    // 2027-W09's entry no longer lists W47's card among its outcomes, only among the cards it follows.
    await appendRetroRow(
      {
        id: retroRowId(ORG, "2027-W09"),
        organisationId: ORG,
        brandId: null,
        region: "us",
        day: "2027-03-09",
        at: "2027-03-09T14:00:00.000Z",
        source: { who: { kind: "system", id: null }, tool: RETRO_LOG_TOOL, session: null },
        kind: "retro",
        retro: retroEntry({ week: "2027-W09", weekEnds: "2027-03-07", lines: [], suggested: [], outcomes: [], following: [id] }),
      },
      w.deps,
    );
    await updateRetroLane((d) => ({ ...d, lastWeek: "2027-W09" }), w.control);
    w.at("2027-03-16T14:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "written", week: "2027-W10" });
    const entry = (w.us.raw(WORK_LOG, retroRowId(ORG, "2027-W10")) as { retro: { followUps: Array<{ taskId: string }>; following?: string[]; cardsAfter?: string } }).retro;
    expect(entry.followUps.map((f) => f.taskId)).toEqual([taskId]);
    expect(entry.following).toEqual([id]);
    // Next week reads the cards' tasks on from the one after it.
    expect(entry.cardsAfter).toBe(taskId);
  });
});

describe("a card the carried history no longer names", () => {
  /** 2027-W04, nine weeks after W47: no entry the run reads by id carries W47's card. */
  const LATER = "2027-W04";
  const LATER_READY = "2027-02-02T14:00:00.000Z";

  /** W47's card, written and then dismissed by Nina; then a new Worse read of #104 in 2027-W04. */
  async function dismissedThenReadAgain(why: "not_for_us" | "not_now") {
    await run();
    const id = retroActionId(LUMEN_US, `read_worse:${original.id}`, 0);
    w.at("2026-11-25T10:00:00.000Z");
    const { dismissSuggestion } = await import("@/lib/work/suggestions");
    const { PEOPLE } = await import("@/lib/work/testing/world");
    const done = await dismissSuggestion(await w.scope(PEOPLE.nina), { actionId: id, rev: 1, why }, w.deps);
    expect(done.ok).toBe(true);
    const again: WorkLogRowOf<"check"> = {
      id: `wl_${"b".repeat(24)}`,
      organisationId: ORG,
      brandId: LUMEN_US,
      region: "us",
      day: "2027-01-27",
      at: "2027-01-27T15:00:00.000Z",
      source: { who: { kind: "person", id: NINA }, tool: "work_page", session: null },
      kind: "check",
      taskId: original.id,
      check: { action: "read", kind: "date", at: "2027-01-25T13:00:00.000Z", next: null, measureKind: "runs_better", which: "first", counted: null, read: "worse" },
    };
    const { id: rowId, ...doc } = again;
    w.us.seed(WORK_LOG, rowId, doc);
    w.at(LATER_READY);
    return id;
  }

  it("dismissed for good: the store holds it back, so it is listed and no card is counted as suggested", async () => {
    const id = await dismissedThenReadAgain("not_for_us");
    expect(await run()).toMatchObject({ outcome: "written", week: LATER, suggested: 0 });
    expect(retroCards()).toHaveLength(1);
    expect(w.us.raw("agent_actions", id)).toMatchObject({ state: "declined" });
    const entry = (w.us.raw(WORK_LOG, retroRowId(ORG, LATER)) as { retro: { suggested: unknown[]; lines: Array<{ signal: string; state: string }> } }).retro;
    expect(entry.suggested).toEqual([]);
    expect(entry.lines.find((l) => l.signal === "read_worse")?.state).toBe("dismissed");
  });

  it("Not now more than 30 days ago: the store gives the next round, so a new card is made", async () => {
    await dismissedThenReadAgain("not_now");
    const next = retroActionId(LUMEN_US, `read_worse:${original.id}`, 1);
    expect(await run()).toMatchObject({ outcome: "written", week: LATER, suggested: 1 });
    expect(retroCards()).toHaveLength(2);
    expect(w.us.raw("agent_actions", next)).toMatchObject({ state: "proposed", agent: "retro" });
    const entry = (w.us.raw(WORK_LOG, retroRowId(ORG, LATER)) as { retro: { suggested: Array<{ agentActionId: string }> } }).retro;
    expect(entry.suggested.map((s) => s.agentActionId)).toEqual([next]);
  });
});

describe("the home", () => {
  async function inFlight() {
    await updateRetroLane(
      (d) => ({
        ...d,
        lastWeek: "2026-W46",
        due: { at: READY },
        pending: { organisationId: ORG, week: WEEK, picks: [{ signal: "read_worse", key: `read_worse:${original.id}`, actionId: retroActionId(LUMEN_US, `read_worse:${original.id}`, 0) }] },
        tries: { day: "2026-11-24", count: 1, nextAt: "2026-11-24T13:00:00.000Z" },
      }),
      w.control,
    );
  }

  it("lost: the setter no longer owns the organisation, so nothing is written and the home and what it carried go", async () => {
    // With plans on, only an owner of the organisation may hold the home.
    vi.stubEnv("PLANS_ENABLED", "true");
    await inFlight();
    w.control.seed("organisations", ORG, { ...(w.control.raw("organisations", ORG) as object), ownerIds: [] });
    expect(await run()).toMatchObject({ outcome: "home_lost", reason: "not_owner" });
    const doc = await readRetroLane(w.control);
    expect(doc.home).toBeUndefined();
    expect(doc.homeLost).toEqual({ reason: "not_owner", at: READY, organisationId: ORG, setBy: NINA });
    for (const k of ["pending", "lastWeek", "due", "tries"] as const) expect(doc[k], k).toBeUndefined();
    expect(retroCards()).toEqual([]);
    expect(entryOf()).toBeUndefined();
  });

  it("lost: the setter no longer runs the copy, read live", async () => {
    expect(await run({ operatorLookup: async () => null })).toMatchObject({ outcome: "home_lost", reason: "not_operator" });
    expect((await readRetroLane(w.control)).homeLost?.reason).toBe("not_operator");
  });

  it("lost: the brand moved to another organisation", async () => {
    w.control.seed("tenants", LUMEN_US, { ...(w.control.raw("tenants", LUMEN_US) as object), organisationId: OTHER_ORG });
    expect(await run()).toMatchObject({ outcome: "home_lost", reason: "brand_moved" });
  });

  it("moved to another brand of the same organisation, in another region: the week stays written once", async () => {
    await run();
    // Nina moves the home to Lumen Europe the same week: the week written stays written.
    await setRetroHome({ organisationId: ORG, brandId: LUMEN_EU, setBy: NINA, setAt: "2026-11-24T14:05:00.000Z" }, w.control);
    expect((await readRetroLane(w.control)).lastWeek).toBe(WEEK);
    w.at("2026-11-24T14:10:00.000Z");
    expect(await run()).toMatchObject({ outcome: "not_due" });
    // Even with the week forgotten (the home lost and picked again), the entry is found where it was written.
    await updateRetroLane((d) => {
      const { lastWeek: _w, ...rest } = d;
      return rest;
    }, w.control);
    expect(await run()).toMatchObject({ outcome: "found", week: WEEK });
    expect(entryOf(ORG, w.eu)).toBeUndefined();
    expect(w.eu.dump("agent_actions").filter((a) => a.action === RETRO_SUGGEST_ACTION)).toEqual([]);
    expect(w.us.dump(WORK_LOG).filter((r) => r.kind === "retro")).toHaveLength(1);
  });

  it("moved within its organisation, with the old region not answering: the try fails and the week is never written twice", async () => {
    await run();
    await setRetroHome({ organisationId: ORG, brandId: LUMEN_EU, setBy: NINA, setAt: "2026-11-24T14:05:00.000Z" }, w.control);
    await updateRetroLane((d) => {
      const { lastWeek: _w, ...rest } = d;
      return rest;
    }, w.control);
    w.at("2026-11-24T14:10:00.000Z");
    // The US, where the week's entry was written, doesn't answer its read by id.
    const down = failingRows(w.us, [retroRowId(ORG, WEEK)]);
    const regionDb = (r: Region) => (r === "us" ? down : w.dbOf(r));
    expect(await run({ regionDb })).toMatchObject({ outcome: "failed", week: WEEK, reason: "entry_read" });
    expect(entryOf(ORG, w.eu)).toBeUndefined();
    expect(w.eu.dump("agent_actions").filter((a) => a.action === RETRO_SUGGEST_ACTION)).toEqual([]);
    expect((await readRetroLane(w.control)).tries?.count).toBe(1);
    // An hour on, the US answers: the entry is found where it was written.
    w.at("2026-11-24T15:10:00.000Z");
    expect(await run()).toMatchObject({ outcome: "found", week: WEEK });
    expect(entryOf(ORG, w.eu)).toBeUndefined();
  });

  it("moved within its organisation: next week reads the earlier entries where they were written", async () => {
    await run();
    const watched = "wt_aaaaaaaaaaaaaaaaaaaz";
    // W47's entry, in the US, watches a task; the home then moves to Lumen Europe.
    const id = retroRowId(ORG, WEEK);
    const row = w.us.raw(WORK_LOG, id) as { retro: { watching: unknown[] } };
    w.us.seed(WORK_LOG, id, { ...row, retro: { ...row.retro, watching: [{ taskId: watched, ref: 40, since: "2026-11-16" }] } });
    await setRetroHome({ organisationId: ORG, brandId: LUMEN_EU, setBy: NINA, setAt: "2026-11-25T09:00:00.000Z" }, w.control);
    w.at("2026-12-01T14:00:00.000Z");
    expect(await run()).toMatchObject({ outcome: "written", week: "2026-W48" });
    const next = w.eu.raw(WORK_LOG, retroRowId(ORG, "2026-W48")) as { retro: { watching: Array<{ taskId: string }> } };
    expect(next.retro.watching.map((x) => x.taskId)).toEqual([watched]);
  });

  it("moved to another organisation and picked again: the old organisation's cards hold nothing there, and a key takes the next free round", async () => {
    // acme/app's unit tests check fails on 3 merges into main in each week read.
    const readSourceRepo: ReadSourceRepo = async (input) => {
      const at = new Date(Date.parse(input.window.from) + 2 * 86_400_000).toISOString();
      const merges = [501, 502, 503].map((n) => ({ number: n, title: `Change ${n}`, headRef: `feat/${n}`, headInRepo: true, base: "main", mergedAt: at }));
      return {
        state: "read",
        why: null,
        repo: "acme/app",
        pulls: merges,
        branch: "main",
        week: { branch: "main", merges, promotions: 0, fromForks: 0, fixes: 0, reverts: [] },
        checks: { failed: new Map(merges.map((p) => [p.number, ["unit tests"]])), skipped: 0, statuses: null },
        counted: { merges: 3, of: 3 },
        statusesRead: null,
        calls: 2,
      };
    };
    expect(await run({ readSourceRepo })).toMatchObject({ outcome: "written", week: WEEK });
    const key = (entryOf()!.retro!.suggested.find((s) => s.key.startsWith("checks_failing:")) ?? { key: "" }).key;
    expect(key).toMatch(/^checks_failing:/);
    const old = retroActionId(LUMEN_US, key, 0);
    expect(w.us.raw("agent_actions", old)).toMatchObject({ state: "proposed", proposal: { retro: { organisationId: ORG } } });

    // Lumen Notes moves to Fernhill's organisation, which Nina owns, and she picks it again as the home there.
    w.control.seed("tenants", LUMEN_US, { ...(w.control.raw("tenants", LUMEN_US) as object), organisationId: OTHER_ORG });
    w.control.seed("organisations", ORG, { ...(w.control.raw("organisations", ORG) as object), brandIds: [LUMEN_EU] });
    w.control.seed("organisations", OTHER_ORG, { ...(w.control.raw("organisations", OTHER_ORG) as object), brandIds: [FERNHILL, LUMEN_US], ownerIds: [NINA] });
    await setRetroHome({ organisationId: OTHER_ORG, brandId: LUMEN_US, setBy: NINA, setAt: "2026-11-25T09:00:00.000Z" }, w.control);
    w.at("2026-12-01T14:00:00.000Z");
    expect(await run({ readSourceRepo })).toMatchObject({ outcome: "written", week: "2026-W48", suggested: 1 });
    const entry = (w.us.raw(WORK_LOG, retroRowId(OTHER_ORG, "2026-W48")) as { retro: { suggested: Array<{ agentActionId: string }>; outcomes: unknown[]; lines: Array<{ key: string; state: string }> } }).retro;
    // The old card, still open in Acme's Review, neither holds the key nor shows in this organisation's entry.
    const next = retroActionId(LUMEN_US, key, 1);
    expect(entry.suggested.map((s) => s.agentActionId)).toEqual([next]);
    expect(entry.lines.find((l) => l.key === key)?.state).toBe("suggested");
    expect(JSON.stringify(entry)).not.toContain(old);
    expect(w.us.raw("agent_actions", next)).toMatchObject({ state: "proposed", proposal: { retro: { organisationId: OTHER_ORG, week: "2026-W48" } } });
    expect(w.us.raw("agent_actions", old)).toMatchObject({ state: "proposed", proposal: { retro: { organisationId: ORG, week: WEEK } } });
  });

  it("changed: the new home never reuses the old home's picks or reads its entries", async () => {
    await run();
    await inFlight();
    // Fernhill's admin, who runs the copy, picks Fernhill (plans are off on this copy).
    await setRetroHome({ organisationId: OTHER_ORG, brandId: FERNHILL, setBy: PRIYA, setAt: "2026-11-24T14:05:00.000Z" }, w.control);
    const doc = await readRetroLane(w.control);
    for (const k of ["pending", "lastWeek", "due", "tries"] as const) expect(doc[k], k).toBeUndefined();
    w.at("2026-11-24T14:10:00.000Z");
    expect(await run()).toMatchObject({ outcome: "written", week: WEEK, suggested: 0 });
    // Fernhill's own entry, in its own region; Lumen's stays as it was.
    expect(entryOf(OTHER_ORG, w.eu)?.retro?.week).toBe(WEEK);
    expect(entryOf(OTHER_ORG, w.eu)?.retro?.suggested).toEqual([]);
    expect(w.eu.dump("agent_actions").filter((a) => a.action === RETRO_SUGGEST_ACTION)).toEqual([]);
  });
});

describe("the switch off", () => {
  it("runs nothing and writes nothing, even with a home picked and a week due", async () => {
    vi.stubEnv("LOOPS_RETRO_ENABLED", "");
    const before = JSON.stringify(w.control.raw(LOOP_LANE, "retro"));
    expect(await run()).toMatchObject({ outcome: "off" });
    expect(JSON.stringify(w.control.raw(LOOP_LANE, "retro"))).toBe(before);
    expect(retroCards()).toEqual([]);
    expect(entryOf()).toBeUndefined();
  });

  it("says a read of coding agents' waiting decisions that fails, only with WORK_SIGNALS_ENABLED on", async () => {
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    const fails = vi.spyOn(waiting, "waitingAgentDrafts").mockRejectedValue(new Error("no answer"));
    await run();
    expect(fails).not.toHaveBeenCalled();
    expect(sourcesOf().suggestions).toEqual({ state: "read" });

    w = makeWorld(READY);
    await setRetroHome({ organisationId: ORG, brandId: LUMEN_US, setBy: NINA, setAt: SET_AT }, w.control);
    vi.stubEnv("WORK_SIGNALS_ENABLED", "true");
    await run();
    expect(fails).toHaveBeenCalled();
    expect(sourcesOf().suggestions).toEqual({ state: "partial" });
  });

  it("says how this copy's own code ships, only with WORK_SHIP_PATH_ENABLED on", async () => {
    vi.stubEnv("LOOPS_SOURCE_REPO", SHIP_REPO.repo);
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    const shipLines = async () => {
      await writeWorkShipPath("us", ORG, SHIP_REPO, () => storedPath(), w.deps);
      expect(await run()).toMatchObject({ outcome: "written" });
      return entryOf()!.retro!.lines.filter((l) => l.signal === "merge_to_users");
    };
    expect(await shipLines()).toEqual([]);

    w = makeWorld(READY);
    await setRetroHome({ organisationId: ORG, brandId: LUMEN_US, setBy: NINA, setAt: SET_AT }, w.control);
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    expect(await shipLines()).toMatchObject([{ words: "From merge to users: median 2 hours, people take 3 of 6 steps.", state: "listed" }]);
  });

  it("needs Work: with WORK_ENABLED off it runs nothing", async () => {
    vi.stubEnv("WORK_ENABLED", "");
    expect(await run()).toMatchObject({ outcome: "off" });
    expect(entryOf()).toBeUndefined();
  });
});
