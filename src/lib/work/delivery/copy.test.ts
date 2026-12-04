import { afterEach, describe, expect, it, vi } from "vitest";
import { DELIVERY_COPY, readDeliveryCopy, writeDeliveryCopy } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { MAX_COPY_SWITCHES } from "@/lib/types/deliveryCopy";
import { buildFacts, copyDocId, isOwnRepoLink, nextCopy, observeCopy, ownRepo, readThisCopy, switchReading, type BuildFacts, type CopyReading } from "./copy";
import { lineCopyOf } from "./lane";

const A = "a".repeat(40);
const B = "b".repeat(40);
const T0 = new Date("2026-12-03T10:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

const facts = (over: Partial<BuildFacts> = {}): BuildFacts => ({
  commit: A,
  repo: "acme/yougrow",
  branch: "main",
  from: "file",
  switches: new Set(["WORK_DELIVERY_ENABLED", "WORK_ENABLED", "LIFECYCLE_PERSON_BRIEF"]),
  ...over,
});

const reading = (over: Partial<CopyReading> = {}): CopyReading => ({ commit: A, repo: "acme/yougrow", branch: "main", from: "file", switches: {}, ...over });

afterEach(() => vi.unstubAllEnvs());

describe("the build's values", () => {
  it("are read from BUILD_*, strictly, and empty without them", () => {
    vi.stubEnv("BUILD_COMMIT", A.toUpperCase());
    vi.stubEnv("BUILD_REPO", "Acme/YouGrow");
    vi.stubEnv("BUILD_BRANCH", "main");
    vi.stubEnv("BUILD_FROM", "git");
    vi.stubEnv("BUILD_SWITCHES", "WORK_ENABLED,not a switch,LIFECYCLE_PERSON_BRIEF");
    const f = buildFacts();
    expect(f).toMatchObject({ commit: A, repo: "acme/yougrow", branch: "main", from: "git" });
    expect([...f.switches]).toEqual(["WORK_ENABLED", "LIFECYCLE_PERSON_BRIEF"]);
    vi.stubEnv("BUILD_COMMIT", "abc");
    vi.stubEnv("BUILD_REPO", "https://github.com/acme/yougrow");
    vi.stubEnv("BUILD_FROM", "somewhere");
    expect(buildFacts()).toMatchObject({ commit: null, repo: null, from: "none" });
  });

  it("keep the document under the backend's K_SERVICE, else local", () => {
    vi.stubEnv("K_SERVICE", "acme-prod");
    expect(copyDocId()).toBe("acme-prod");
    vi.stubEnv("K_SERVICE", "");
    expect(copyDocId()).toBe("local");
    vi.stubEnv("K_SERVICE", "../other");
    expect(copyDocId()).toBe("local");
  });
});

describe("this copy's own repo", () => {
  it("prefers LOOPS_SOURCE_REPO, lower cased, then the build's repo", () => {
    vi.stubEnv("LOOPS_SOURCE_REPO", " Acme/Platform ");
    expect(ownRepo(facts())).toBe("acme/platform");
    vi.stubEnv("LOOPS_SOURCE_REPO", "");
    expect(ownRepo(facts())).toBe("acme/yougrow");
    expect(ownRepo(facts({ repo: null }))).toBeNull();
    // A GitLab group path names no GitHub repo: the build's repo isn't used instead.
    vi.stubEnv("LOOPS_SOURCE_REPO", "acme/group/yougrow");
    expect(ownRepo(facts())).toBeNull();
  });

  it("matches GitHub links only, so a GitLab link at the same path never does", () => {
    vi.stubEnv("LOOPS_SOURCE_REPO", "");
    expect(isOwnRepoLink({ provider: "github", repo: "Acme/YouGrow" }, facts())).toBe(true);
    expect(isOwnRepoLink({ provider: "gitlab", repo: "acme/yougrow" }, facts())).toBe(false);
    expect(isOwnRepoLink({ provider: "github", repo: "acme/other" }, facts())).toBe(false);
    expect(isOwnRepoLink({ provider: "github", repo: "acme/yougrow" }, facts({ repo: null }))).toBe(false);
  });
});

describe("a switch here", () => {
  it("reads on or off only when the build lists it", () => {
    const env: Record<string, string> = { WORK_ENABLED: "true", WORK_DELIVERY_ENABLED: "false" };
    const readEnv = vi.fn((n: string) => env[n]);
    expect(switchReading("WORK_ENABLED", readEnv, facts())).toBe("on");
    expect(switchReading("WORK_DELIVERY_ENABLED", readEnv, facts())).toBe("off");
    expect(switchReading("LIFECYCLE_PERSON_BRIEF", readEnv, facts())).toBe("off");
    expect(switchReading("WORK_DELIVERY_ENABLD", readEnv, facts())).toBe("not_here");
    expect(readEnv.mock.calls.map((c) => c[0])).toEqual(["WORK_ENABLED", "WORK_DELIVERY_ENABLED", "LIFECYCLE_PERSON_BRIEF"]);
  });

  it("never reads a secret's value: GEMINI_API_KEY, LIFECYCLE_WORKER_SECRET and GITHUB_APP_PRIVATE_KEY are not here", () => {
    const readEnv = vi.fn(() => "true");
    for (const name of ["GEMINI_API_KEY", "LIFECYCLE_WORKER_SECRET", "GITHUB_APP_PRIVATE_KEY", "gemini_api_key", ""]) {
      expect(switchReading(name, readEnv, facts()), name).toBe("not_here");
    }
    expect(readEnv).not.toHaveBeenCalled();
  });
});

describe("the copy's commit and switches over lane runs", () => {
  it("takes the first values ever as a baseline, since null, and restarts the seed", () => {
    const s = nextCopy(null, reading({ switches: { WORK_ENABLED: true } }), T0);
    expect(s).toMatchObject({ commitChanged: false, seedRestarted: true });
    expect(s.copy).toMatchObject({ commit: A, since: null, pending: null, switches: { WORK_ENABLED: { on: true, since: null } }, laneRanAt: T0.toISOString() });
  });

  it("counts a new commit after two runs see it, since the first", () => {
    let c = nextCopy(null, reading(), T0).copy;
    const once = nextCopy(c, reading({ commit: B, branch: "main" }), at(10));
    expect(once.commitChanged).toBe(false);
    expect(once.copy).toMatchObject({ commit: A, since: null, pending: { commit: B, firstSeenAt: at(10).toISOString() } });
    c = once.copy;
    const twice = nextCopy(c, reading({ commit: B }), at(20));
    expect(twice.commitChanged).toBe(true);
    expect(twice.copy).toMatchObject({ commit: B, since: at(10).toISOString(), pending: null, knownToGitHub: null });
  });

  it("drops a commit seen once between two readings of the counted one, as an old instance in a rollout gives", () => {
    const c = nextCopy(null, reading(), T0).copy;
    const flick = nextCopy(c, reading({ commit: B }), at(10)).copy;
    const back = nextCopy(flick, reading({ commit: A }), at(20));
    expect(back.copy).toMatchObject({ commit: A, since: null, pending: null });
    expect(back.commitChanged).toBe(false);
  });

  it("counts a switch change after two runs, keeps a new name's first reading as its baseline, and drops names no longer read", () => {
    let c = nextCopy(null, reading({ switches: { WORK_ENABLED: false } }), T0).copy;
    c = nextCopy(c, reading({ switches: { WORK_ENABLED: true, WORK_DELIVERY_ENABLED: true } }), at(10)).copy;
    expect(c.switches).toEqual({
      WORK_ENABLED: { on: false, since: null, pending: { on: true, firstSeenAt: at(10).toISOString() } },
      WORK_DELIVERY_ENABLED: { on: true, since: null },
    });
    c = nextCopy(c, reading({ switches: { WORK_ENABLED: true } }), at(20)).copy;
    expect(c.switches).toEqual({ WORK_ENABLED: { on: true, since: at(10).toISOString() } });
  });

  it("counts a switch the build stops or starts listing on two readings, as the commit it comes with", () => {
    const S = "SHARED_NOTEBOOKS_ENABLED";
    const C = "c".repeat(40);
    const D = "d".repeat(40);
    const env = () => "true";
    const listing = (commit: string, listed: boolean) => ({ facts: facts({ commit, switches: new Set(listed ? [S] : []) }), reading: reading({ commit, switches: { [S]: listed ? true : null } }) });
    const view = (doc: ReturnType<typeof nextCopy>["copy"], commit: string, listed: boolean, t: Date) => {
      const c = lineCopyOf(doc, listing(commit, listed).facts, t, env, () => false);
      return `${({ [A]: "A", [B]: "B", [C]: "C", [D]: "D" } as Record<string, string>)[c.commit ?? ""] ?? "none"} ${c.switchOf(S)?.state ?? "can't say"}`;
    };
    // A lists S, on, counted on two readings.
    let c = nextCopy(null, listing(A, true).reading, T0).copy;
    c = nextCopy(c, listing(A, true).reading, at(10)).copy;
    // One run on an instance whose build (B) doesn't list S, as during a rollout: S stays on, pending.
    const blip = nextCopy(c, listing(B, false).reading, at(20)).copy;
    expect(blip.switches[S]).toEqual({ on: true, since: null, pending: { on: null, firstSeenAt: at(20).toISOString() } });
    expect(view(blip, B, false, at(20))).toBe("A on");
    // Back on A: nothing moved.
    expect(nextCopy(blip, listing(A, true).reading, at(30)).copy.switches[S]).toEqual({ on: true, since: null });
    // B rolled out for good (S retired or renamed): it counts with B, on B's second reading.
    const gone = nextCopy(blip, listing(B, false).reading, at(30)).copy;
    expect(gone.switches[S]).toEqual({ on: null, since: at(20).toISOString() });
    expect(view(gone, B, false, at(30))).toBe("B not_here");
    // C lists S again: not here until C counts, then on with it, never paired with B.
    const back = nextCopy(gone, listing(C, true).reading, at(40)).copy;
    expect(view(back, C, true, at(40))).toBe("B not_here");
    expect(view(nextCopy(back, listing(C, true).reading, at(50)).copy, C, true, at(50))).toBe("C on");
    // Two rollouts that both list S before either counts: S waits for the commit it comes with.
    const onC = nextCopy(back, listing(D, true).reading, at(50)).copy;
    expect(view(onC, D, true, at(50))).toBe("B not_here");
    expect(view(nextCopy(onC, listing(D, true).reading, at(60)).copy, D, true, at(60))).toBe("D on");
    // On leaves once two readings in a row aren't on, whatever each says: an old instance, then the switch turned off.
    const offRead = { ...listing(A, true).reading, switches: { [S]: false } };
    const left = nextCopy(blip, offRead, at(30)).copy;
    expect(left.switches[S]).toEqual({ on: false, since: at(30).toISOString() });
    expect(lineCopyOf(left, listing(A, true).facts, at(30), () => "false", () => false).switchOf(S)?.state).toBe("off");
  });

  it("keeps a name first read on a build of a commit it doesn't count only once a run of that commit reads it, and can't say meanwhile", () => {
    const S2 = "SHARED_NOTEBOOKS_ENABLED";
    // A counted, and its build doesn't list S2. B adds S2, on: its first run leaves B pending.
    const a = nextCopy(nextCopy(null, reading(), T0).copy, reading(), at(10)).copy;
    const onB = { ...reading({ commit: B }), switches: { [S2]: true }, asked: [S2] };
    const first = nextCopy(a, onB, at(20)).copy;
    expect(first.commit).toBe(A);
    expect(first.switches[S2]).toBeUndefined();
    // B's build says nothing of A's switches: an instance on B can't say, and one on A reads its own.
    const bFacts = facts({ commit: B, switches: new Set([S2]) });
    expect(lineCopyOf(first, bFacts, at(20), () => "true", () => false).switchOf(S2)).toBeNull();
    expect(lineCopyOf(first, facts(), at(20), () => "true", () => false).switchOf(S2)).toEqual({ state: "not_here", since: null });
    // B's second reading counts B, and S2 with it: on, as B's own baseline.
    const counted = nextCopy(first, onB, at(30)).copy;
    expect(counted.commit).toBe(B);
    expect(counted.switches[S2]).toEqual({ on: true, since: null, askedAt: at(30).toISOString() });
    // An instance still on B after a rollback to A that has counted: a name first read there isn't kept either.
    const back = nextCopy(nextCopy(counted, reading(), at(40)).copy, reading(), at(50)).copy;
    expect(back.commit).toBe(A);
    const S3 = "LIFECYCLE_PERSON_BRIEF";
    expect(nextCopy(back, { ...reading({ commit: B }), switches: { [S3]: true }, asked: [S3] }, at(60)).copy.switches[S3]).toBeUndefined();
  });

  it("restarts the seed when the lane last ran more than half an hour ago", () => {
    const c = { ...nextCopy(null, reading(), T0).copy, seed: { us: { after: "task_9", doneAt: null } } };
    expect(nextCopy(c, reading(), at(20)).seedRestarted).toBe(false);
    expect(nextCopy(c, reading(), at(20)).copy.seed).toEqual({ us: { after: "task_9", doneAt: null } });
    const late = nextCopy(c, reading(), at(31));
    expect(late.seedRestarted).toBe(true);
    expect(late.copy.seed).toEqual({});
    expect(nextCopy({ ...c, laneRanAt: null }, reading(), at(1)).seedRestarted).toBe(true);
  });

  it("marks the run after a gap of more than a day as resumed, and keeps that time through later runs", () => {
    // A run with no document can't show the lane ran within the day: the lane comes back with it.
    const c = nextCopy(null, reading(), T0);
    expect(c).toMatchObject({ resumed: true, copy: { resumedAt: T0.toISOString() } });
    const soon = nextCopy(c.copy, reading(), at(23 * 60));
    expect(soon).toMatchObject({ resumed: false, copy: { resumedAt: T0.toISOString() } });
    const back = nextCopy(soon.copy, reading(), at(23 * 60 + 25 * 60));
    expect(back).toMatchObject({ resumed: true, copy: { resumedAt: at(23 * 60 + 25 * 60).toISOString() } });
    const next = nextCopy(back.copy, reading(), at(23 * 60 + 25 * 60 + 10));
    expect(next).toMatchObject({ resumed: false, copy: { resumedAt: at(23 * 60 + 25 * 60).toISOString() } });
  });

  it("counts the commit and switch values the first run after a gap reads at once, since null, as a new baseline", () => {
    let c = nextCopy(null, reading({ switches: { WORK_ENABLED: false, WORK_DELIVERY_ENABLED: true } }), T0).copy;
    // A value seen once just before the gap is dropped with the rest of what was pending.
    c = nextCopy(c, reading({ commit: B, switches: { WORK_ENABLED: true, WORK_DELIVERY_ENABLED: true } }), at(10)).copy;
    const C = "f".repeat(40);
    const back = nextCopy(c, reading({ commit: C, branch: "release", switches: { WORK_ENABLED: true, WORK_DELIVERY_ENABLED: false } }), at(10 + 25 * 60));
    expect(back).toMatchObject({ resumed: true, commitChanged: true });
    expect(back.copy).toMatchObject({ commit: C, branch: "release", since: null, pending: null, knownToGitHub: null, resumedAt: at(10 + 25 * 60).toISOString() });
    expect(back.copy.switches).toEqual({ WORK_ENABLED: { on: true, since: null }, WORK_DELIVERY_ENABLED: { on: false, since: null } });
    // Unchanged values keep their since; later runs count changes on two readings again.
    const same = nextCopy(c, reading({ commit: A, switches: { WORK_ENABLED: false, WORK_DELIVERY_ENABLED: true } }), at(10 + 25 * 60));
    expect(same).toMatchObject({ resumed: true, commitChanged: false, copy: { commit: A, pending: null } });
    expect(same.copy.switches).toEqual({ WORK_ENABLED: { on: false, since: null }, WORK_DELIVERY_ENABLED: { on: true, since: null } });
    const next = nextCopy(back.copy, reading({ commit: A, switches: { WORK_ENABLED: false } }), at(10 + 25 * 60 + 10));
    expect(next).toMatchObject({ resumed: false, commitChanged: false, copy: { commit: C, pending: { commit: A } } });
    expect(next.copy.switches.WORK_ENABLED).toMatchObject({ on: true, pending: { on: false } });
  });

  it("starts afresh as the lane's first run back when the document was lost, whenever the lane last ran", () => {
    const before = nextCopy(nextCopy(null, reading(), T0).copy, reading(), at(10)).copy;
    // Deleted, unreadable or another backend's id: the next run reads no document.
    const afresh = nextCopy(null, reading({ commit: B, switches: { WORK_ENABLED: true } }), at(20));
    expect(afresh).toMatchObject({ resumed: true, commitChanged: false });
    expect(afresh.copy).toMatchObject({ commit: B, since: null, pending: null, resumedAt: at(20).toISOString(), laneRanAt: at(20).toISOString() });
    expect(afresh.copy.switches).toEqual({ WORK_ENABLED: { on: true, since: null } });
    expect(before.resumedAt).toBe(T0.toISOString());
    // A document that never recorded a run can't show one either.
    expect(nextCopy({ ...before, laneRanAt: null }, reading(), at(20))).toMatchObject({ resumed: true, copy: { resumedAt: at(20).toISOString() } });
  });

  it("keeps the App's reading until a run reads it again", () => {
    const c = nextCopy(null, reading({ appReads: false }), T0).copy;
    expect(c.appReads).toEqual({ ok: false, at: T0.toISOString() });
    expect(nextCopy(c, reading({ appReads: null }), at(10)).copy.appReads).toEqual({ ok: false, at: T0.toISOString() });
    expect(nextCopy(c, reading({ appReads: true }), at(20)).copy.appReads).toEqual({ ok: true, at: at(20).toISOString() });
  });
});

describe("observing the copy", () => {
  it("writes the reading in one transaction, keyed by the backend, reading only switches the build lists", async () => {
    const db = new FakeFirestore();
    const write: typeof writeDeliveryCopy = (id, plan) => writeDeliveryCopy(id, plan, db);
    const readEnv = vi.fn((n: string) => (n === "WORK_ENABLED" ? "true" : "false"));
    vi.stubEnv("K_SERVICE", "acme-dev");
    const first = await observeCopy(T0, { facts: facts(), readEnv, write, switchNames: ["WORK_ENABLED", "GEMINI_API_KEY", "WORK_ENABLD", "not a switch"], appReads: true });
    // A name the build doesn't list is kept as not here, never read, so a build that lists it later counts it on two readings.
    const askedAt = T0.toISOString();
    expect(first.copy.switches).toEqual({ WORK_ENABLED: { on: true, since: null, askedAt }, GEMINI_API_KEY: { on: null, since: null, askedAt }, WORK_ENABLD: { on: null, since: null, askedAt } });
    expect(readEnv.mock.calls.map((c) => c[0])).toEqual(["WORK_ENABLED"]);
    expect(db.raw(DELIVERY_COPY, "acme-dev")).toMatchObject({ commit: A, repo: "acme/yougrow", appReads: { ok: true }, laneRanAt: T0.toISOString() });
    expect(db.raw(DELIVERY_COPY, "local")).toBeUndefined();

    // A later run that names no switches still reads the ones the copy keeps.
    const second = await observeCopy(at(10), { facts: facts({ commit: B }), readEnv, write });
    expect(second.copy).toMatchObject({ commit: A, pending: { commit: B }, switches: { WORK_ENABLED: { on: true } } });
    const third = await observeCopy(at(20), { facts: facts({ commit: B }), readEnv, write });
    expect(third).toMatchObject({ commitChanged: true, copy: { commit: B, since: at(10).toISOString() } });
    expect(await readThisCopy((id) => readDeliveryCopy(id, db))).toMatchObject({ commit: B });
  });

  it("keeps a switch name while a task asked about it within 30 days, and drops those asked longest ago first", async () => {
    const db = new FakeFirestore();
    const write: typeof writeDeliveryCopy = (id, plan) => writeDeliveryCopy(id, plan, db);
    const readEnv = () => "true";
    const day = (n: number) => new Date(T0.getTime() + n * 24 * 60 * 60_000);
    await observeCopy(T0, { facts: facts(), readEnv, write, switchNames: ["WORK_ENABLED", "WORK_DELIVERY_ENABLED"] });
    // Ten days on, no task asks: both are kept, read as before.
    const kept = await observeCopy(day(10), { facts: facts(), readEnv, write, switchNames: ["WORK_ENABLED"] });
    expect(Object.keys(kept.copy.switches).sort()).toEqual(["WORK_DELIVERY_ENABLED", "WORK_ENABLED"]);
    expect(kept.copy.switches.WORK_ENABLED).toMatchObject({ on: true, askedAt: day(10).toISOString() });
    expect(kept.copy.switches.WORK_DELIVERY_ENABLED).toMatchObject({ on: true, askedAt: T0.toISOString() });
    // Thirty one days after a task last asked about it: dropped.
    const later = await observeCopy(day(31), { facts: facts(), readEnv, write, switchNames: ["WORK_ENABLED"] });
    expect(Object.keys(later.copy.switches)).toEqual(["WORK_ENABLED"]);

    // Full: a name new to the copy never pushes out one a task asked about within 30 days, so one
    // organisation's new names can't drop another's. It is kept once the name asked longest ago leaves.
    const many = Array.from({ length: MAX_COPY_SWITCHES }, (_, i) => `FEATURE_${i}_ENABLED`);
    const full = new FakeFirestore();
    const fullWrite: typeof writeDeliveryCopy = (id, plan) => writeDeliveryCopy(id, plan, full);
    await observeCopy(T0, { facts: facts(), readEnv, write: fullWrite, switchNames: many.slice(0, 1) });
    await observeCopy(day(5), { facts: facts(), readEnv, write: fullWrite, switchNames: many.slice(1) });
    const one = await observeCopy(day(6), { facts: facts(), readEnv, write: fullWrite, switchNames: ["WORK_ENABLED"] });
    expect(Object.keys(one.copy.switches)).toHaveLength(MAX_COPY_SWITCHES);
    expect(one.copy.switches.WORK_ENABLED).toBeUndefined();
    expect(many.every((n) => one.copy.switches[n])).toBe(true);
    // A name kept and asked again stays ahead of the rest, and a new one takes the place of one aged out.
    const aged = await observeCopy(day(31), { facts: facts(), readEnv, write: fullWrite, switchNames: ["WORK_ENABLED", many[1]!] });
    expect(aged.copy.switches[many[0]!]).toBeUndefined();
    expect(aged.copy.switches.WORK_ENABLED).toMatchObject({ on: true, askedAt: day(31).toISOString() });
    expect(aged.copy.switches[many[1]!]).toMatchObject({ askedAt: day(31).toISOString() });
  });
});
