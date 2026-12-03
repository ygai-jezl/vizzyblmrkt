import { describe, expect, it } from "vitest";
import { aStoredTask, T1 } from "../testing/fixtures";
import type { TypedLink, WorkDelivery } from "../types";
import { deliverySummary } from "./view";

/** What a Work view says about the delivery line (ADR-0038). Made-up repos only. */

const SHA = "d".repeat(40);
const PR: TypedLink = { kind: "pull_request", provider: "github", repo: "Acme/YouGrow", number: 118 };
const PR2: TypedLink = { kind: "pull_request", provider: "github", repo: "acme/yougrow", number: 119 };
const entry = (over: Partial<WorkDelivery["prs"][number]> = {}): WorkDelivery["prs"][number] => ({
  key: "pr:github:acme/yougrow#118",
  read: { ok: true },
  title: "Shared notebooks",
  state: "open",
  base: "main",
  headSha: SHA,
  mergeCommit: null,
  mergedAt: null,
  checks: { on: "head", sha: SHA, state: "running", passed: 3, failed: 0, running: 2, total: 5, at: T1, settledAt: null },
  pushes: { checked: 2, failing: 0 },
  stamped: true,
  here: null,
  etag: { pr: 'W/"1"' },
  readAt: T1,
  ...over,
});
const line = (over: Partial<WorkDelivery> = {}): WorkDelivery => ({ prs: [entry()], switches: [], onForUsersAt: null, onForUsersObserved: false, offForUsersAt: null, forSomeBrands: false, step: "in_review", ...over });

describe("deliverySummary", () => {
  it("is null for a task with no pull request link", () => {
    expect(deliverySummary(aStoredTask(), { admin: true })).toBeNull();
    expect(deliverySummary(aStoredTask({ typedLinks: [{ kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }], delivery: line() }), { admin: true })).toBeNull();
  });

  it("says each pull request's number, repo as linked, step, state and check counts, and never an ETag, a commit or the push counter", () => {
    const s = deliverySummary(aStoredTask({ typedLinks: [PR], delivery: line() }), { admin: false })!;
    expect(s).toEqual({
      prs: [
        {
          number: 118,
          repo: "Acme/YouGrow",
          provider: "github",
          step: "in_review",
          state: "open",
          mergedAt: null,
          checks: { state: "running", passed: 3, failed: 0, running: 2, total: 5 },
          stamped: true,
          title: "Shared notebooks",
          here: null,
          waiting: null,
          checkedAt: T1,
        },
      ],
      step: "in_review",
      switches: [],
      forSomeBrands: false,
      onForUsersAt: null,
    });
    const text = JSON.stringify(s);
    for (const hidden of [SHA, "etag", "W/", "pushes", "headSha", "mergeCommit", "comparedWith"]) expect(text).not.toContain(hidden);
  });

  it("shows a pull request linked since the last read with nothing read yet", () => {
    const s = deliverySummary(aStoredTask({ typedLinks: [PR, PR2], delivery: line() }), { admin: true })!;
    expect(s.prs.map((p) => [p.number, p.step, p.checkedAt])).toEqual([
      [118, "in_review", T1],
      [119, null, null],
    ]);
    expect(deliverySummary(aStoredTask({ typedLinks: [PR] }), { admin: true })!.prs[0]).toMatchObject({ number: 118, step: null, state: null, title: null, checkedAt: null });
  });

  it("gives the GitHub account an access wait names to owners and admins only, and no step while it waits", () => {
    const waiting = line({ prs: [entry({ read: { ok: false, why: "permission", since: T1, account: "acme" } })] });
    const admin = deliverySummary(aStoredTask({ typedLinks: [PR], delivery: waiting }), { admin: true })!.prs[0]!;
    const member = deliverySummary(aStoredTask({ typedLinks: [PR], delivery: waiting }), { admin: false })!.prs[0]!;
    expect(admin).toMatchObject({ waiting: { why: "permission", until: null }, account: "acme", step: null });
    expect(member).toMatchObject({ waiting: { why: "permission", until: null }, step: null });
    expect(member).not.toHaveProperty("account");
  });

  it("keeps the last step while GitHub asks to slow down", () => {
    const slow = line({ prs: [entry({ read: { ok: false, why: "slow_down", since: T1, until: "2026-11-21T10:00:00.000Z" } })] });
    expect(deliverySummary(aStoredTask({ typedLinks: [PR], delivery: slow }), { admin: false })!.prs[0]).toMatchObject({ step: "in_review", waiting: { why: "slow_down", until: "2026-11-21T10:00:00.000Z" } });
  });

  it("reads a merged pull request on through In this copy to On for users", () => {
    const merged = entry({ state: "merged", mergeCommit: SHA, mergedAt: T1 });
    const at = (here: WorkDelivery["prs"][number]["here"], step: WorkDelivery["step"]) => deliverySummary(aStoredTask({ typedLinks: [PR], delivery: line({ prs: [{ ...merged, here }], step }) }), { admin: false })!.prs[0]!;
    expect(at(null, "merged").step).toBe("merged");
    expect(at({ state: "not_yet", since: null, comparedWith: SHA }, "merged").step).toBe("merged");
    expect(at({ state: "here", since: T1, comparedWith: SHA }, "in_this_copy")).toMatchObject({ step: "in_this_copy", here: { state: "here", since: T1, why: null } });
    expect(at({ state: "here", since: T1, comparedWith: SHA }, "on_for_users").step).toBe("on_for_users");
    expect(at({ state: "unknown", since: null, comparedWith: null, why: "compare_off" }, "merged").here).toEqual({ state: "unknown", since: null, why: "compare_off" });
  });

  it("carries the task's switches, its step and when it went On for users", () => {
    const s = deliverySummary(
      aStoredTask({
        typedLinks: [PR, { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
        delivery: line({ switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "on", heldBack: true, since: T1 }], forSomeBrands: true, onForUsersAt: T1, step: "on_for_users" }),
      }),
      { admin: false },
    )!;
    expect(s).toMatchObject({ step: "on_for_users", forSomeBrands: true, onForUsersAt: T1, switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "on", heldBack: true }] });
  });
});
