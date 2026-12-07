import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { aStoredTask, LUMEN_EU, LUMEN_US, ORG } from "@/lib/work/testing/fixtures";
import { WorkLogRowSchema, type DeliveryMoment, type WorkDelivery, type WorkLogRow, type WorkTask } from "@/lib/work/types";
import { deliveryLine, deliveryWeek, followedTask, heldOffSignals, nextWatching, passingMerges, type FollowedTask } from "./delivery";
import { RETRO_KEY, RETRO_LIMITS, RetroDeliverySchema, RetroWatchSchema } from "./types";

/**
 * The weekly retro's reading of Work's delivery line (learning loops step 6), with no GitHub call.
 * Made up: Lumen runs this copy from acme/app; #118 Export orders as CSV is in this copy with its
 * switch off.
 */

const NOW = new Date("2027-05-11T08:00:00.000Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const OWN = "acme/app";
let seq = 0;
/** A task id from a counter: its hex digits as the letters a to p, padded with q, so each is new. */
const tid = () => `wt_${[...(++seq).toString(16)].map((c) => "abcdefghijklmnop"[parseInt(c, 16)]).join("").padStart(20, "q")}`;

function pr(number: number, over: Record<string, unknown> = {}, repo = OWN) {
  return {
    key: `pr:github:${repo}#${number}`,
    read: { ok: true },
    title: null,
    state: "merged",
    base: "main",
    headSha: null,
    mergeCommit: null,
    mergedAt: ago(25),
    checks: null,
    pushes: { checked: 4, failing: 2 },
    stamped: true,
    here: { state: "here", since: ago(15), comparedWith: null },
    etag: {},
    readAt: ago(1),
    ...over,
  };
}

function held(ref: number, opts: { step?: WorkDelivery["step"]; prs?: Array<ReturnType<typeof pr>>; switches?: WorkDelivery["switches"]; over?: Partial<WorkTask> } = {}): WorkTask {
  const prs = opts.prs ?? [pr(ref)];
  return aStoredTask({
    id: tid(),
    ref,
    title: `Export orders as CSV ${ref}`,
    typedLinks: prs.map((p) => {
      const [, repo, n] = /^pr:github:(.+)#(\d+)$/.exec(p.key)!;
      return { kind: "pull_request" as const, provider: "github" as const, repo: repo!, number: Number(n) };
    }),
    delivery: {
      prs: prs as WorkDelivery["prs"],
      switches: opts.switches ?? [{ name: "EXPORT_CSV_ENABLED", state: "off", heldBack: false, since: null }],
      onForUsersAt: null,
      onForUsersObserved: false,
      offForUsersAt: null,
      forSomeBrands: false,
      step: opts.step ?? "in_this_copy",
    },
    ...opts.over,
  });
}

function row(t: Pick<WorkTask, "id" | "region">, moment: DeliveryMoment, detail: Record<string, unknown> = {}, at = "2027-05-05T10:00:00.000Z"): WorkLogRow {
  return WorkLogRowSchema.parse({
    id: `wl_${(++seq).toString(16).padStart(24, "0")}`,
    organisationId: ORG,
    brandId: t.region === "eu" ? LUMEN_EU : LUMEN_US,
    region: t.region,
    day: at.slice(0, 10),
    at,
    source: { who: { kind: "system", id: null }, tool: "delivery_lane", session: null },
    kind: "delivery",
    taskId: t.id,
    moment,
    before: null,
    after: moment,
    detail: { pr: { provider: "github", repo: OWN, number: 118 }, ...detail },
  });
}

const followed = (...ts: WorkTask[]) => new Map<string, FollowedTask | null>(ts.map((t) => [t.id, followedTask(t)]));
const signals = (ts: WorkTask[], homeRegion: "us" | "eu" = "us", now = NOW) =>
  heldOffSignals({
    watching: ts.map((t) => ({ taskId: t.id, ref: t.ref, since: "2027-04-19" })),
    tasks: followed(...ts),
    homeRegion,
    ownRepo: OWN,
    brandNames: new Map([
      [LUMEN_US, "Lumen"],
      [LUMEN_EU, "Lumen Europe"],
    ]),
    now,
  });

describe("a task held off", () => {
  it("fires at 15 days in this copy with its switch off, not at 14", () => {
    const t = held(118, { prs: [pr(118, { here: { state: "here", since: ago(15), comparedWith: null } })] });
    const [s] = signals([t]);
    expect(s).toMatchObject({ signal: "held_off", family: "work", key: `held_off:${t.id}`, fires: true, value: 1 });
    expect(s!.words).toBe("Turn on #118 Export orders as CSV 118 for users, or drop it. In this copy since 26 Apr; its switch EXPORT_CSV_ENABLED is off here.");
    expect(s!.refs).toEqual([
      { kind: "work_task", ref: t.id },
      { kind: "repo_pull", ref: "github:118" },
    ]);
    expect(RETRO_KEY.test(s!.key)).toBe(true);
    const fourteen = held(119, { prs: [pr(119, { here: { state: "here", since: ago(14), comparedWith: null } })] });
    expect(signals([fourteen])).toEqual([]);
  });

  it("fires when merged in this copy's repo and not here for more than 14 days", () => {
    const t = held(120, { step: "merged", prs: [pr(120, { mergedAt: ago(16), here: { state: "not_yet", since: ago(16), comparedWith: null } })] });
    expect(signals([t])[0]!.words).toBe("Roll out #120 Export orders as CSV 120 here, or drop it. Merged on 25 Apr, and not in this copy yet.");
  });

  it("never fires when the line can't say: a compare that couldn't, or another repo's pull request", () => {
    const why = held(121, { prs: [pr(121, { here: { state: "here", since: ago(30), comparedWith: null, why: "compare_off" } })] });
    const other = held(122, { prs: [pr(122, { here: null }, "acme/other")] });
    const mixed = held(123, { prs: [pr(123), pr(124, { here: null }, "acme/other")] });
    expect(signals([why, other, mixed])).toEqual([]);
  });

  it("never fires on for users, dropped, or with every switch on", () => {
    expect(signals([held(125, { step: "on_for_users" })])).toEqual([]);
    expect(signals([held(126, { over: { status: "dropped", closedAt: ago(1), open: false } })])).toEqual([]);
    expect(signals([held(127, { switches: [{ name: "EXPORT_CSV_ENABLED", state: "on", heldBack: false, since: null }] })])).toEqual([]);
  });

  it("in another region is listed by ref and region, never a card and never its title", () => {
    const eu = held(88, { over: { region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU, title: "Secret European title" } });
    const [s] = signals([eu]);
    expect(s).toMatchObject({ fires: false, words: "#88, in Europe, has been in this copy since 26 Apr with a switch off. Open it in Lumen Europe to follow it up." });
    expect(JSON.stringify(s)).not.toContain("Secret");
  });

  it("words its lines in house style", () => {
    for (const s of signals([held(118), held(120, { step: "merged", prs: [pr(120, { here: { state: "not_yet", since: ago(16), comparedWith: null } })] })])) {
      expect([...dashesIn(s.words), ...aiTellsIn(s.words)], s.words).toEqual([]);
    }
  });
});

describe("the tasks held_off follows", () => {
  it("adds tasks the week says merged or in this copy, and drops those on for users, dropped or gone", () => {
    const a = held(1);
    const b = held(2);
    const on = held(3, { step: "on_for_users" });
    const dropped = held(4, { over: { status: "dropped", closedAt: ago(1), open: false } });
    const unread = { taskId: tid(), ref: 5, since: "2027-04-01" };
    const gone = { taskId: tid(), ref: 6, since: "2027-04-01" };
    const prev = [
      { taskId: a.id, ref: 1, since: "2027-04-12" },
      { taskId: on.id, ref: 3, since: "2027-04-12" },
      { taskId: dropped.id, ref: 4, since: "2027-04-12" },
      unread,
      gone,
    ];
    const tasks = followed(a, b, on, dropped);
    tasks.set(gone.taskId, null);
    const next = nextWatching(prev, [row(b, "merged"), row(b, "in_this_copy"), row(a, "in_this_copy"), row(on, "merged")], tasks);
    // Each task read keeps its region, so next week reads it there by id, once.
    expect(next).toEqual([{ taskId: a.id, ref: 1, since: "2027-04-12", region: "us" }, unread, { taskId: b.id, ref: 2, since: "2027-05-05", region: "us" }]);
    for (const w of next) expect(RetroWatchSchema.safeParse(w).success).toBe(true);
  });

  it("follows at most 30", () => {
    const ts = Array.from({ length: 35 }, (_, i) => held(200 + i));
    const next = nextWatching([], ts.map((t) => row(t, "merged")), followed(...ts));
    expect(next).toHaveLength(RETRO_LIMITS.watching);
  });
});

describe("the delivery line's week", () => {
  it("counts the moves, names refs, and adds up pushes that failed before merging", () => {
    const a = held(118);
    const b = held(121);
    const c = held(512);
    const rows = [
      row(a, "merged"),
      row(b, "merged", { pr: { provider: "github", repo: OWN, number: 121 } }),
      row(a, "in_this_copy"),
      row(a, "on_for_users"),
      row(b, "off_for_users"),
      row(c, "checks", { failed: 2, passed: 5, pr: { provider: "github", repo: OWN, number: 512 } }),
      row(a, "checks", { failed: 0, passed: 7 }),
      row(b, "closed"),
    ];
    const d = deliveryWeek(rows, followed(a, b, c));
    expect(d).toEqual({ merged: 2, closed: 1, inThisCopy: 1, onForUsers: 1, offForUsers: { n: 1, refs: [121] }, leftThisCopy: { n: 0, refs: [] }, mergeChecksFailing: { n: 1, refs: [512] }, pushesFailing: 4 });
    expect(RetroDeliverySchema.safeParse(d).success).toBe(true);
    const line = deliveryLine(d, "Lumen");
    expect(line.words).toBe("Delivery at Lumen: 2 pull requests merged, 1 reached this copy, 1 on for users, 1 turned off again (#121) and none left this copy. Merge checks failed on #512. 4 pushes failed their checks before merging.");
    expect([...dashesIn(line.words), ...aiTellsIn(line.words)]).toEqual([]);
  });

  it("knows the merges whose checks the line read as passing, in this copy's repo only", () => {
    const a = held(118);
    const rows = [
      row(a, "checks", { failed: 0, passed: 7 }),
      row(a, "checks", { failed: 0, passed: 3, pr: { provider: "github", repo: OWN, number: 130 } }),
      row(a, "checks", { failed: 1, passed: 3, pr: { provider: "github", repo: OWN, number: 130 } }, "2027-05-06T10:00:00.000Z"),
      row(a, "checks", { failed: 0, passed: 3, pr: { provider: "github", repo: "acme/other", number: 131 } }),
    ];
    expect([...passingMerges(rows, OWN)]).toEqual([118]);
    expect([...passingMerges(rows, null)]).toEqual([]);
  });
});
