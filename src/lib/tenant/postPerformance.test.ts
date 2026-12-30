import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listBaselineCohort, listPostPerformance, listScoredForChannel, listSettledForReward, POST_PERFORMANCE } from "./postPerformance";
import { FakeFirestore } from "./testing/fakeFirestore";
import { indexCheckingFirestore, withNoIndex, type QueryRun } from "./testing/queryIndex";
import type { TenantContext } from "./types";

// A brand's scored posts, newest first. Their index has the oldest first, and only a deployed
// Firestore refuses a query that wants it the other way round, so each query is checked against
// firestore.indexes.json here.
const A: TenantContext = { tenantId: "ten_kiln", region: "us", source: "system" };
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-30T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();

const post = (publishedAt: string, over: Record<string, unknown> = {}) => ({
  tenantId: "ten_kiln",
  channel: "linkedin",
  sourcePostId: "s",
  workspaceId: "w",
  contentPlanId: "p",
  nodeId: "n",
  rewardStatus: "scored",
  publishedAt,
  createdAt: publishedAt,
  updatedAt: publishedAt,
  ...over,
});

let fake: FakeFirestore;
let db: FakeFirestore;
let runs: QueryRun[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  fake = new FakeFirestore();
  runs = [];
  db = indexCheckingFirestore(fake, runs);
});
afterEach(() => {
  expect(withNoIndex(runs)).toEqual([]);
  vi.useRealTimers();
});

/** One scored post for each age in days, with its age as its id. */
const seed = (...ages: number[]) => ages.forEach((age) => fake.seed(POST_PERFORMANCE, String(age), post(daysAgo(age))));
const ids = async (posts: Promise<Array<{ id: string }>>) => (await posts).map((p) => p.id);

describe("a channel's newest scored posts", () => {
  it("come newest first however far back they go, with nothing published for months between them", async () => {
    seed(1200, 3, 91, 400, 1, 89, 29, 31);
    expect(await ids(listScoredForChannel(A, "linkedin", 50, db))).toEqual(["1", "3", "29", "31", "89", "91", "400", "1200"]);
  });

  it("stop at the number asked for, and look no further back than that takes", async () => {
    seed(1200, 3, 91, 400, 1, 89, 29, 31);
    expect(await ids(listScoredForChannel(A, "linkedin", 3, db))).toEqual(["1", "3", "29"]);
    // The oldest there is, then the last 30 days.
    expect(runs).toHaveLength(2);
    expect(await ids(listScoredForChannel(A, "linkedin", 4, db))).toEqual(["1", "3", "29", "31"]);
  });

  it("have a post once when it was published just where one look ends and the next begins", async () => {
    // The first look goes back 30 days, the second 60 more.
    seed(30, 90, 91);
    expect(await ids(listScoredForChannel(A, "linkedin", 50, db))).toEqual(["30", "90", "91"]);
  });

  it("take a few looks for a post from years ago, not one for each month since", async () => {
    seed(3650);
    expect(await ids(listScoredForChannel(A, "linkedin", 50, db))).toEqual(["3650"]);
    expect(runs.length).toBeLessThanOrEqual(8);
  });

  it("are this brand's, on this channel, and scored", async () => {
    seed(1);
    fake.seed(POST_PERFORMANCE, "other brand", post(daysAgo(1), { tenantId: "ten_loom" }));
    fake.seed(POST_PERFORMANCE, "other channel", post(daysAgo(1), { channel: "x" }));
    for (const rewardStatus of ["collecting", "settled", "late"]) fake.seed(POST_PERFORMANCE, rewardStatus, post(daysAgo(1), { rewardStatus }));
    expect(await ids(listScoredForChannel(A, "linkedin", 50, db))).toEqual(["1"]);
    expect(await ids(listBaselineCohort(A, "linkedin", daysAgo(90), 50, db))).toEqual(["1"]);
  });

  it("are none, in one look, before anything was scored", async () => {
    fake.seed(POST_PERFORMANCE, "waiting", post(daysAgo(1), { rewardStatus: "settled" }));
    expect(await listScoredForChannel(A, "linkedin", 50, db)).toEqual([]);
    expect(runs).toHaveLength(1);
  });

  it("leave out a record that can't be read, and it takes nobody's place", async () => {
    seed(2, 3, 4);
    fake.seed(POST_PERFORMANCE, "damaged", { ...post(daysAgo(1)), snapshots: "none" });
    expect(await ids(listScoredForChannel(A, "linkedin", 2, db))).toEqual(["2", "3"]);
  });
});

describe("the posts a new one is scored against", () => {
  it("go back as far as asked and no further", async () => {
    seed(1, 45, 90, 91);
    expect(await ids(listBaselineCohort(A, "linkedin", daysAgo(90), 50, db))).toEqual(["1", "45", "90"]);
  });

  it("are the newest of a busy channel, never its oldest", async () => {
    seed(1, 2, 40, 41, 42);
    expect(await ids(listBaselineCohort(A, "linkedin", daysAgo(90), 3, db))).toEqual(["1", "2", "40"]);
  });
});

it("the other lists of post records are ones the index has too", async () => {
  seed(1);
  fake.seed(POST_PERFORMANCE, "waiting", post(daysAgo(2), { rewardStatus: "settled" }));
  expect(await ids(listSettledForReward(A, "linkedin", 20, db))).toEqual(["waiting"]);
  expect(await ids(listPostPerformance(A, { channel: "linkedin", sinceIso: daysAgo(90), limit: 100 }, db))).toEqual(["1", "waiting"]);
});
