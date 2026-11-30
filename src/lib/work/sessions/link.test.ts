import { describe, expect, it } from "vitest";
import { workSessionId, workSessionNoteId } from "./ids";
import { linkPlan, refFromBranch, STREAM_NOTES, streamName, streamRow, unlinkPlan, withCommits, withPullRequest, type LinkTarget } from "./link";
import { WORK_SESSION_ID, WORK_SESSION_NOTE_ID, WorkSessionSchema, type WorkSession } from "./types";
import { WorkLogRowSchema } from "../types";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { commitsBetween } from "../../../../sdk/node/src/workHook/git";

// How a coding session learns its task and keeps its workstream (K's Work slice, decisions S1,
// S4 and S17), on made up Hearth Bakery tasks.

const KEY = `wk_${"tomstudiomac".padEnd(20, "a")}`;
const OTHER_KEY = `wk_${"ninalaptop".padEnd(20, "a")}`;
const AGENT_ID = "7f3c2a10-5b9d-4e1f-8c6a-2d4e6f8a0b1c";
const T0 = "2026-11-26T09:00:00.000Z";
const task = (n: number, over: Partial<LinkTarget> = {}): LinkTarget => ({ id: `wt_${"a".repeat(19)}${"abcdefghijklmnopqrstuvwxyz"[n]}`, ref: 40 + n, title: "Order cut-off time on the website", brandId: "ten_hearth", region: "asia", ...over });
const who = { kind: "coding_agent" as const, id: KEY };

describe("a session's id", () => {
  it("is the same for the same key and Claude Code id, so a resume finds its record, and another key's is another", () => {
    const a = workSessionId(KEY, AGENT_ID);
    expect(a).toMatch(WORK_SESSION_ID);
    expect(workSessionId(KEY, AGENT_ID)).toBe(a);
    expect(workSessionId(OTHER_KEY, AGENT_ID)).not.toBe(a);
    expect(workSessionId(KEY, "8a1b2c3d-0000-4000-8000-000000000000")).not.toBe(a);
  });

  it("numbers notes by the session and their place in it", () => {
    const s = workSessionId(KEY, AGENT_ID);
    expect(workSessionNoteId(s, 1)).toMatch(WORK_SESSION_NOTE_ID);
    expect(workSessionNoteId(s, 1)).toBe(workSessionNoteId(s, 1));
    expect(workSessionNoteId(s, 2)).not.toBe(workSessionNoteId(s, 1));
  });
});

describe("the branch rule", () => {
  it("links work-76 as a whole part of a branch's name, and nothing else", () => {
    expect(refFromBranch("feat/work-76-export-notes")).toBe(76);
    expect(refFromBranch("work-76")).toBe(76);
    expect(refFromBranch("feat/work-42-order-cutoff")).toBe(42);
    expect(refFromBranch("Work-9/cleanup")).toBe(9);
    for (const b of ["fix/issue-12", "homework-12", "feat/work-76x", "feat/work-076", "work-", "main", "", null, undefined]) expect(refFromBranch(b), String(b)).toBeNull();
    // Two tasks in one name is no answer.
    expect(refFromBranch("feat/work-12-and-work-13")).toBeNull();
    expect(refFromBranch("feat/work-12-redo-work-12")).toBe(12);
  });
});

describe("a workstream's name", () => {
  it("is the task's ref and title, with , session 2 when an open session on the task has that name", () => {
    const t = { ref: 42, title: "Order cut-off time on the website" };
    expect(streamName(t, [])).toBe("#42 Order cut-off time on the website");
    expect(streamName(t, ["#42 order CUT-OFF time   on the website"])).toBe("#42 Order cut-off time on the website, session 2");
    expect(streamName(t, ["#42 Order cut-off time on the website", "#42 Order cut-off time on the website, session 2"])).toBe("#42 Order cut-off time on the website, session 3");
  });

  it("fits the Log's 80 characters, suffix and all", () => {
    const long = { ref: 7, title: "A very long task title that goes on and on about the Christmas price list for every loaf" };
    const one = streamName(long, []);
    const two = streamName(long, [one]);
    expect(one.length).toBeLessThanOrEqual(80);
    expect(two.length).toBeLessThanOrEqual(80);
    expect(two.endsWith(", session 2")).toBe(true);
  });
});

describe("linking", () => {
  const empty: Pick<WorkSession, "taskIds" | "streams" | "linked" | "noTask" | "region"> = { taskIds: [], streams: [], linked: null, noTask: null, region: "asia" };

  it("adds the task and its workstream, says how it was first linked, and clears not task work", () => {
    const r = linkPlan({ ...empty, noTask: { by: who, at: T0 } }, task(1), { how: "branch", by: who, at: T0, taken: [] });
    expect(r).toMatchObject({ ok: true, already: false, next: { taskIds: [task(1).id], linked: { how: "branch", by: who }, noTask: null, linkedAny: true } });
    if (!r.ok || r.already) throw new Error("not linked");
    expect(r.stream).toEqual({ taskId: task(1).id, brandId: "ten_hearth", region: "asia", workstream: "#41 Order cut-off time on the website" });
    // A second link keeps how the first was made.
    const again = linkPlan({ ...r.next, region: "asia" }, task(2), { how: "link_session", by: who, at: T0, taken: [] });
    expect(again).toMatchObject({ ok: true, already: false, next: { linked: { how: "branch" } } });
  });

  it("names a task kept in another region by its ref and region only, so the session's region holds none of its words", () => {
    const r = linkPlan({ ...empty, region: "us" }, task(1, { region: "eu", title: "Berlin pricing page" }), { how: "link_session", by: who, at: T0, taken: [] });
    if (!r.ok || r.already) throw new Error("not linked");
    expect(r.stream).toEqual({ taskId: task(1).id, brandId: "ten_hearth", region: "eu", workstream: "#41, in Europe" });
    expect(JSON.stringify(r.next)).not.toContain("Berlin");
    expect(streamName({ ref: 88, title: "Sydney stall", region: "asia" }, ["#88, in Asia"], "us")).toBe("#88, in Asia, session 2");
    expect(streamName({ ref: 7, title: "Order van", region: "us" }, [], "eu")).toBe("#7, in the United States");
  });

  it("answers a task linked already as it is, and refuses an 11th", () => {
    let s = empty;
    for (let i = 0; i < 10; i++) {
      const r = linkPlan(s, task(i), { how: "tool", by: who, at: T0, taken: [] });
      if (!r.ok || r.already) throw new Error("not linked");
      s = { ...s, ...r.next };
    }
    expect(linkPlan(s, task(3), { how: "tool", by: who, at: T0, taken: [] })).toMatchObject({ ok: true, already: true });
    expect(linkPlan(s, task(10), { how: "tool", by: who, at: T0, taken: [] })).toEqual({ ok: false, why: "tasks_full" });
  });

  it("unlinks a task with its workstream, and says when there's nothing to unlink", () => {
    const r = linkPlan(empty, task(1), { how: "person", by: { kind: "person", id: "uid_priya" }, at: T0, taken: [] });
    if (!r.ok || r.already) throw new Error("not linked");
    const s = { ...empty, ...r.next };
    expect(unlinkPlan(s, task(1).id)).toMatchObject({ stream: r.stream, next: { taskIds: [], streams: [], linkedAny: false } });
    expect(unlinkPlan(s, task(2).id)).toBeNull();
    expect(unlinkPlan({ ...s, noTask: { by: who, at: T0 } }, task(1).id)!.next.linkedAny).toBe(true);
  });
});

describe("commits and pull requests", () => {
  it("keeps the hook's commits in the order they were made, so the newest is last across Stops", async () => {
    const sha = (n: number) => n.toString(16).padStart(40, "0");
    // git log from..to prints newest first, as a fake git answers here.
    const gitLog = (...ns: number[]) => async () => ({ code: 0, stdout: ns.map((n) => `${sha(n)}\x1fCommit ${n}`).join("\n") + "\n" });
    let had = withCommits({ n: 0, list: [] }, (await commitsBetween("/x", sha(9), sha(3), gitLog(3, 2, 1)))!);
    expect(had.list.at(-1)!.subject).toBe("Commit 3");
    // The next Stop sends every commit since the start again, with one more.
    had = withCommits(had, (await commitsBetween("/x", sha(9), sha(4), gitLog(4, 3, 2, 1)))!);
    expect(had.list.map((c) => c.subject)).toEqual(["Commit 1", "Commit 2", "Commit 3", "Commit 4"]);
    expect(had.n).toBe(4);
  });

  it("keeps the newest 50 commits, each once", () => {
    const c = (i: number) => ({ sha: i.toString(16).padStart(7, "0"), subject: `Step ${i}` });
    let had = { n: 0, list: [] as Array<{ sha: string; subject: string }> };
    had = withCommits(had, [c(1), c(2), c(2)]);
    expect(had).toEqual({ n: 2, list: [c(1), c(2)] });
    had = withCommits(had, Array.from({ length: 60 }, (_, i) => c(i + 1)));
    expect(had.n).toBe(60);
    expect(had.list).toHaveLength(50);
    expect(had.list.at(-1)).toEqual(c(60));
  });

  it("keeps each pull request once, at most 10", () => {
    const pr = (n: number) => ({ provider: "github" as const, repo: "hearth-example/orders-site", number: n });
    let prs = withPullRequest([], pr(18));
    expect(withPullRequest(prs, { ...pr(18), repo: "Hearth-Example/orders-site" })).toBe(prs);
    for (let i = 19; i < 40; i++) prs = withPullRequest(prs, pr(i));
    expect(prs).toHaveLength(10);
    expect(prs[0]!.number).toBe(18);
  });
});

describe("a workstream's row", () => {
  it("is an entry row on the task's brand and region, with the session's id and fixed words only", () => {
    const sessionId = workSessionId(KEY, AGENT_ID);
    const row = streamRow({
      organisationId: "org_ten_hearth",
      sessionId,
      stream: { taskId: task(1).id, brandId: "ten_hearth", region: "asia", workstream: "#41 Order cut-off time on the website" },
      state: "doing",
      note: STREAM_NOTES.started,
      day: "2026-11-26",
      at: T0,
      source: { who, tool: "work_hook", session: sessionId },
    });
    expect(WorkLogRowSchema.safeParse({ ...row, id: "wl_aaaaaaaaaaaaaaaaaaaaaaaa" }).success).toBe(true);
    expect(row).toMatchObject({ kind: "entry", taskId: task(1).id, brandId: "ten_hearth", region: "asia", sessionId, links: [] });
    for (const words of Object.values(STREAM_NOTES)) {
      expect(dashesIn(words)).toEqual([]);
      expect(aiTellsIn(words)).toEqual([]);
    }
  });
});

describe("a session's shape", () => {
  it("is checked whole: linkedAny follows its tasks, a cloud session names its id, a closed one who closed it", () => {
    const id = workSessionId(KEY, AGENT_ID);
    const base: WorkSession = {
      id,
      organisationId: "org_ten_hearth",
      brandId: "ten_hearth",
      region: "asia",
      keyId: KEY,
      userId: "uid_tom",
      app: "claude_code",
      agentSessionId: AGENT_ID,
      where: "local",
      cloudId: null,
      title: null,
      model: null,
      repo: { provider: "github", name: "hearth-example/orders-site" },
      branch: "feat/work-42-order-cutoff",
      folder: "orders-site",
      startHead: null,
      head: null,
      startedAt: T0,
      lastAt: T0,
      startDay: "2026-11-26",
      lastDay: "2026-11-26",
      endedAt: null,
      turns: 0,
      compactions: 0,
      state: "active",
      closed: null,
      taskIds: [],
      streams: [],
      linked: null,
      noTask: null,
      linkedAny: false,
      prs: [],
      commits: { n: 0, list: [] },
      notes: { n: 0, lastAt: null, closingId: null, summaryId: null },
      transcript: null,
      createdAt: T0,
      updatedAt: T0,
      source: { who, tool: "work_hook", session: id },
    };
    expect(WorkSessionSchema.safeParse(base).success).toBe(true);
    expect(WorkSessionSchema.safeParse({ ...base, linkedAny: true }).success).toBe(false);
    expect(WorkSessionSchema.safeParse({ ...base, where: "cloud" }).success).toBe(false);
    expect(WorkSessionSchema.safeParse({ ...base, where: "cloud", cloudId: "session_01AbC" }).success).toBe(true);
    expect(WorkSessionSchema.safeParse({ ...base, state: "closed" }).success).toBe(false);
    // Never a URL with a user or a password in it, and never a full path.
    expect(WorkSessionSchema.safeParse({ ...base, repo: { provider: "github", name: "https://tom:secret@github.com/hearth-example/orders-site" } }).success).toBe(false);
    expect(WorkSessionSchema.safeParse({ ...base, folder: "/Users/tom/code/orders-site" }).success).toBe(false);
    // Written by its key's coding agent.
    expect(WorkSessionSchema.safeParse({ ...base, source: { who: { kind: "person", id: "uid_tom" }, tool: "work_hook", session: null } }).success).toBe(false);
  });
});
