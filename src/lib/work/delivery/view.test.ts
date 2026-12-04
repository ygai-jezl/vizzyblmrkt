import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { aStoredTask, T1 } from "../testing/fixtures";
import type { TypedLink, WorkDelivery, WorkLogRowOf } from "../types";
import { checksWords, deliveryRowWords, deliverySummary, deliveryView, deliveryWords, deliveryWorkFacts, type DeliverySummary, type DeliveryWorkFacts } from "./view";
import { checkedLine, copyLine, DELIVERY_WORDS, permissionLine, slowDownLine, stampLine } from "./words";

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

// --- The task page's line ----------------------------------------------------------------------

const NOW = new Date("2026-11-21T09:14:00.000Z");
const TZ = "Europe/London";
const OWN = "acme/yougrow";
const NO_WORK: DeliveryWorkFacts = { planned: { state: "none", at: null }, measured: { state: "none", at: null } };
const COPY = { repo: OWN, commit: "1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d", branch: "main", from: "file" as const };
const summaryOf = (d: WorkDelivery, links: TypedLink[] = [PR], admin = true): DeliverySummary => deliverySummary(aStoredTask({ typedLinks: links, delivery: d }), { admin })!;
const view = (s: DeliverySummary, o: Partial<Parameters<typeof deliveryView>[2]> = {}, copy: Parameters<typeof deliveryView>[1] = COPY) =>
  deliveryView(s, copy, { timeZone: TZ, admin: true, now: NOW, ref: 41, ownRepo: OWN, work: NO_WORK, ...o });
const states = (v: ReturnType<typeof view>) => v.prs[0]!.rungs.map((r) => `${r.key}:${r.state}`);

describe("deliveryView", () => {
  it("draws an open pull request on In review, with its checks and when it was read", () => {
    const v = view(summaryOf(line()));
    expect(v.step).toBe("In review");
    expect(states(v)).toEqual(["planned:skip", "building:done", "in_review:now", "merged:next", "in_this_copy:next", "on_for_users:next", "measured:skip"]);
    expect(v.prs[0]).toMatchObject({ label: "#118 in Acme/YouGrow", title: "Shared notebooks" });
    expect(v.prs[0]!.notes).toEqual([{ text: "3 of 5 checks passed, 2 running.", tone: "info" }]);
    expect(v.checked).toBe("Checked on GitHub 14 minutes ago.");
    expect(v.measureFrom).toBe("on_for_users");
  });

  it("follows a merged pull request in this copy's own repo through In this copy to On for users", () => {
    const merged = entry({ state: "merged", mergeCommit: SHA, mergedAt: T1 });
    const at = (here: WorkDelivery["prs"][number]["here"], step: WorkDelivery["step"], over: Partial<WorkDelivery> = {}) => view(summaryOf(line({ prs: [{ ...merged, here }], step, ...over })));
    expect(states(at({ state: "not_yet", since: T1, comparedWith: SHA }, "merged"))).toEqual(["planned:skip", "building:done", "in_review:done", "merged:done", "in_this_copy:now", "on_for_users:next", "measured:skip"]);
    expect(at({ state: "not_yet", since: T1, comparedWith: SHA }, "merged").prs[0]!.rungs[4]!.note).toBe(DELIVERY_WORDS.notYet);
    expect(at({ state: "here", since: T1, comparedWith: SHA }, "in_this_copy").prs[0]!.rungs.slice(3, 6).map((r) => [r.state, r.note])).toEqual([
      ["done", "21 Nov"],
      ["done", "21 Nov"],
      ["now", null],
    ]);
    const on = at({ state: "here", since: T1, comparedWith: SHA }, "on_for_users", { onForUsersAt: T1, onForUsersObserved: true });
    expect(on.step).toBe("On for users");
    expect(on.prs[0]!.rungs[5]).toMatchObject({ state: "done", note: "21 Nov" });
    const left = at({ state: "left", since: T1, comparedWith: SHA }, "merged");
    expect(left.prs[0]!.rungs[4]!.state).toBe("waiting");
    expect(left.prs[0]!.notes).toContainEqual({ text: DELIVERY_WORDS.left, tone: "warn" });
    expect(at({ state: "unknown", since: null, comparedWith: null, why: "compare_off" }, "merged").prs[0]!.notes).toContainEqual({ text: DELIVERY_WORDS.compareOff, tone: "info" });
    // A refusal for code a compare placed before keeps where it was: the line doesn't stop at Merged, so the note doesn't say it does.
    const kept = at({ state: "here", since: T1, comparedWith: SHA, why: "compare_off" }, "on_for_users", { onForUsersAt: T1, onForUsersObserved: true });
    expect(kept.step).toBe("On for users");
    expect(kept.prs[0]!.notes).not.toContainEqual({ text: DELIVERY_WORDS.compareOff, tone: "info" });
    // Nor for code a compare placed as not yet: a public repository GitHub only rate limited still waits for this copy.
    const waiting = at({ state: "not_yet", since: T1, comparedWith: SHA, why: "compare_off", triedWith: SHA, retryAt: T1 }, "merged");
    expect(waiting.prs[0]!.notes).not.toContainEqual({ text: DELIVERY_WORDS.compareOff, tone: "info" });
    expect(waiting.prs[0]!.rungs[4]).toMatchObject({ state: "now", note: DELIVERY_WORDS.notYet });
  });

  it("ends another repo's line at Merged, and says why once it merges", () => {
    const other: TypedLink = { kind: "pull_request", provider: "github", repo: "hearth-bakery/site", number: 7 };
    const merged = entry({ key: "pr:github:hearth-bakery/site#7", state: "merged", mergeCommit: SHA, mergedAt: T1 });
    const v = view(summaryOf(line({ prs: [merged], step: "merged" }), [other]));
    expect(states(v).slice(3, 6)).toEqual(["merged:done", "in_this_copy:skip", "on_for_users:skip"]);
    expect(v.prs[0]!.notes).toContainEqual({ text: DELIVERY_WORDS.otherRepo, tone: "info" });
    expect(v.copyLine).toBeNull();
    expect(v.measureFrom).toBe("done");
  });

  it("holds rungs 2 to 4 while GitHub access waits, with words an admin can act on and a member's plain line", () => {
    const why = (w: "app_missing" | "permission" | "not_installed" | "classic" | "no_app" | "gitlab" | "not_found") =>
      line({ prs: [entry({ read: { ok: false, why: w, since: T1, account: "acme" } })] });
    const admin = view(summaryOf(why("permission")));
    expect(states(admin).slice(1, 4)).toEqual(["building:waiting", "in_review:waiting", "merged:waiting"]);
    expect(admin.prs[0]!.notes[0]).toEqual({ text: permissionLine("acme"), tone: "warn" });
    expect(view(summaryOf(why("app_missing"))).prs[0]!.notes[0]!.text).toBe(DELIVERY_WORDS.appMissing);
    expect(view(summaryOf(why("not_installed"))).prs[0]!.notes[0]!.text).toBe(DELIVERY_WORDS.notInstalled);
    expect(view(summaryOf(why("classic"))).prs[0]!.notes[0]!.text).toBe(DELIVERY_WORDS.classic);
    expect(view(summaryOf(why("gitlab"))).prs[0]!.notes[0]!.text).toBe(DELIVERY_WORDS.gitlab);
    for (const w of ["app_missing", "permission", "not_installed", "classic", "no_app"] as const) {
      const member = view(summaryOf(why(w), [PR], false), { admin: false }, null);
      expect(member.prs[0]!.notes[0]!.text).toBe(DELIVERY_WORDS.waitingForGitHub);
      expect(JSON.stringify(member)).not.toContain("acme\"");
    }
    expect(view(summaryOf(why("not_found")), { admin: false }).prs[0]!.notes[0]!.text).toBe(DELIVERY_WORDS.notFound);
  });

  it("keeps what was read while GitHub asks to slow down, and says until when in the brand's time", () => {
    const v = view(summaryOf(line({ prs: [entry({ read: { ok: false, why: "slow_down", since: T1, until: "2026-11-21T10:20:00.000Z" } })] })));
    expect(states(v)[2]).toBe("in_review:now");
    expect(v.prs[0]!.notes[0]).toEqual({ text: slowDownLine("10:20"), tone: "warn" });
  });

  it("says a pull request isn't read yet, one closed without merging, waiting checks and a missing stamp", () => {
    const fresh = view(deliverySummary(aStoredTask({ typedLinks: [PR] }), { admin: true })!);
    expect(states(fresh).slice(1, 4)).toEqual(["building:next", "in_review:next", "merged:next"]);
    expect(fresh.prs[0]!.notes).toEqual([{ text: DELIVERY_WORDS.notReadYet, tone: "info" }]);
    expect(fresh.checked).toBeNull();
    const closed = view(summaryOf(line({ prs: [entry({ state: "closed" })], step: null })));
    expect(states(closed).slice(1, 6)).toEqual(["building:skip", "in_review:skip", "merged:skip", "in_this_copy:skip", "on_for_users:skip"]);
    expect(closed.prs[0]!.notes).toEqual([{ text: DELIVERY_WORDS.closed, tone: "info" }]);
    const waiting = view(summaryOf(line({ prs: [entry({ stamped: false, checks: { on: "head", sha: SHA, state: "waiting", passed: 0, failed: 0, running: 0, total: 2, at: T1, settledAt: null } })] })));
    expect(waiting.prs[0]!.notes.map((n) => n.text)).toEqual([DELIVERY_WORDS.checksWaiting, "0 of 2 checks passed.", stampLine(41)]);
  });

  it("reads the switches the task names, and a name this copy lacks is a wrong name only once the code is here", () => {
    const sw = (state: "on" | "off" | "not_here", heldBack = false) => ({ name: "SHARED_NOTEBOOKS_ENABLED", state, heldBack, since: null });
    const links: TypedLink[] = [PR, { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }];
    const merged = entry({ state: "merged", mergeCommit: SHA, mergedAt: T1 });
    const words = (d: Partial<WorkDelivery>) => view(summaryOf(line(d), links)).switches;
    expect(words({ switches: [sw("on")] })).toEqual([{ name: "SHARED_NOTEBOOKS_ENABLED", words: DELIVERY_WORDS.onHere, tone: "on" }]);
    expect(words({ switches: [sw("on", true)] })[0]!.words).toBe(DELIVERY_WORDS.onForSome);
    expect(words({ switches: [sw("off")] })[0]!.words).toBe(DELIVERY_WORDS.offHere);
    expect(words({ switches: [sw("not_here")] })[0]).toMatchObject({ words: DELIVERY_WORDS.notYet, tone: "off" });
    expect(words({ switches: [sw("not_here")], prs: [{ ...merged, here: { state: "here", since: T1, comparedWith: SHA } }], step: "in_this_copy" })[0]).toMatchObject({ words: DELIVERY_WORDS.notASwitch, tone: "warn" });
  });

  it("names this copy's repo and commit to owners and admins only, on a task in this copy's own repo", () => {
    const s = summaryOf(line());
    expect(view(s).copyLine).toBe(copyLine(COPY));
    expect(view(s).copyLine).toBe("This copy runs acme/yougrow at commit 1a2b3c4 on main. It reads that from .build-commit.");
    expect(view(s, {}, { ...COPY, commit: null }).copyLine).toBe(DELIVERY_WORDS.commitUnknown);
    expect(view(s, { admin: false }, null).copyLine).toBeNull();
    // No own repo: an admin learns how to name it; the merged pull request's In this copy waits on it.
    expect(view(s, { ownRepo: null }, { ...COPY, repo: null }).copyLine).toBe(DELIVERY_WORDS.noOwnRepo);
    const merged = summaryOf(line({ prs: [entry({ state: "merged", mergeCommit: SHA, mergedAt: T1, here: { state: "unknown", since: null, comparedWith: null, why: "no_own_repo" } })], step: "merged" }));
    const unnamed = view(merged, { ownRepo: null }, { ...COPY, repo: null });
    expect(unnamed.copyLine).toBe(DELIVERY_WORDS.noOwnRepo);
    expect(states(unnamed)[4]).toBe("in_this_copy:waiting");
    const member = view(merged, { ownRepo: null, admin: false }, null);
    expect(member.copyLine).toBeNull();
    expect(member.prs[0]!.notes).toEqual([{ text: "3 of 5 checks passed, 2 running.", tone: "info" }]);
    // Another repo's task never names this copy's repo or commit.
    const other: TypedLink = { kind: "pull_request", provider: "github", repo: "hearth-bakery/site", number: 7 };
    expect(view(summaryOf(line({ prs: [entry({ key: "pr:github:hearth-bakery/site#7" })] }), [other])).copyLine).toBeNull();
    // A link to this copy's repo that the brand's own App never read (not on its install) names nothing either.
    const unread = summaryOf(line({ prs: [entry({ state: null, read: { ok: false, why: "not_installed", since: T1 } })], step: null }));
    expect(view(unread).copyLine).toBeNull();
    expect(view(unread).measureFrom).toBe("done");
    expect(view(summaryOf(line({ prs: [], step: null }))).copyLine).toBeNull();
  });

  it("says where the measure looks from: On for users, or On here when some brands have it", () => {
    expect(view(summaryOf(line())).measureFrom).toBe("on_for_users");
    expect(view(summaryOf(line({ forSomeBrands: true }))).measureFrom).toBe("on_here");
    expect(view(summaryOf(line()), { ownRepo: "acme/other" }).measureFrom).toBe("done");
  });

  it("says On for users, for brands that have it, while a switch the task names is held for some brands", () => {
    const here = entry({ state: "merged", mergeCommit: SHA, mergedAt: T1, here: { state: "here", since: T1, comparedWith: SHA } });
    expect(view(summaryOf(line({ prs: [here], step: "on_for_users", onForUsersAt: T1, forSomeBrands: true }))).step).toBe("On for users, for brands that have it");
    expect(view(summaryOf(line({ prs: [here], step: "on_for_users", onForUsersAt: T1 }))).step).toBe("On for users");
    expect(view(summaryOf(line({ forSomeBrands: true }))).step).toBe("In review");
  });

  it("puts Work's own rungs at either end: an approved plan, and the measure's read or its day", () => {
    const work: DeliveryWorkFacts = { planned: { state: "approved", at: "2026-11-18T10:00:00.000Z" }, measured: { state: "set", at: "2026-12-05T08:00:00.000Z" } };
    const v = view(summaryOf(line()), { work });
    expect(v.prs[0]!.rungs[0]).toEqual({ key: "planned", label: "Planned", state: "done", note: "18 Nov" });
    expect(v.prs[0]!.rungs[6]).toEqual({ key: "measured", label: "Measured", state: "next", note: "5 Dec" });
    expect(view(summaryOf(line()), { work: { ...work, planned: { state: "asked", at: null } } }).prs[0]!.rungs[0]).toMatchObject({ state: "now", note: DELIVERY_WORDS.planAsked });
  });
});

describe("deliveryWorkFacts", () => {
  const measure = { kind: "used" as const, counts: { none: "" }, look: { days: 14 }, setBy: "uid_nina", setAt: T1, then: null, proposed: null };
  it("reads Planned from the newest approval, and a plan waiting for its OK", () => {
    const approved = { state: "approved" as const, step: "plan" as const, asked: null, decided: { option: "a" as const, by: "uid_nina", at: "2026-11-18T10:00:00.000Z", why: null } };
    expect(deliveryWorkFacts(aStoredTask(), [approved, { ...approved, decided: { ...approved.decided, at: "2026-11-19T10:00:00.000Z" } }]).planned).toEqual({ state: "approved", at: "2026-11-19T10:00:00.000Z" });
    expect(deliveryWorkFacts(aStoredTask(), [{ state: "not_approved_yet", step: "plan", asked: null, decided: null }]).planned).toEqual({ state: "asked", at: null });
    expect(deliveryWorkFacts(aStoredTask(), []).planned).toEqual({ state: "none", at: null });
  });

  it("reads Measured from a read since Done, else the measure's check day", () => {
    const check = { kind: "date" as const, at: "2026-12-05T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T1, which: "first" as const, counted: null };
    const done = aStoredTask({ status: "done", closedAt: T1, measure: measure as never, check: check as never });
    expect(deliveryWorkFacts(done, []).measured).toEqual({ state: "set", at: "2026-12-05T08:00:00.000Z" });
    const read = { ...done, recent: [{ at: "2026-12-05T09:00:00.000Z", field: "check" as const, who: { kind: "person" as const, id: "uid_nina" }, after: "better" }] };
    expect(deliveryWorkFacts(read, []).measured).toEqual({ state: "read", at: "2026-12-05T09:00:00.000Z" });
    expect(deliveryWorkFacts(aStoredTask(), []).measured).toEqual({ state: "none", at: null });
  });
});

describe("deliveryWords", () => {
  it("gives get_work and K the step, each pull request and each switch, never a title", () => {
    const s = summaryOf(
      line({ switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "on", heldBack: true, since: null }], prs: [entry({ read: { ok: false, why: "permission", since: T1, account: "acme" } })] }),
      [PR, { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
    );
    const lines = deliveryWords(s, TZ);
    expect(lines).toEqual([
      "Delivery: In review.",
      "Pull request 118 in Acme/YouGrow: open, 3 of 5 checks passed, 2 running; waiting: a GitHub owner hasn't accepted the pull request reads yet.",
      "Switch SHARED_NOTEBOOKS_ENABLED: on here, for brands that have it.",
    ]);
    expect(lines.join(" ")).not.toContain("Shared notebooks");
    const on = summaryOf(line({ step: "on_for_users", onForUsersAt: T1, onForUsersObserved: true, prs: [entry({ state: "merged", mergeCommit: SHA, mergedAt: T1, here: { state: "here", since: T1, comparedWith: SHA } })] }));
    expect(deliveryWords(on, TZ)[0]).toBe("Delivery: On for users since 21 Nov.");
  });
});

describe("the Log's delivery rows", () => {
  const row = (moment: WorkLogRowOf<"delivery">["moment"], after: string, detail: Partial<WorkLogRowOf<"delivery">["detail"]> = {}) => ({ moment, after, detail: { pr: { provider: "github" as const, repo: OWN, number: 118 }, ...detail } });
  it("name the pull request by number, never its title", () => {
    expect(deliveryRowWords(row("merged", "merged"))).toBe("saw pull request 118 merged");
    expect(deliveryRowWords(row("closed", "closed"))).toBe("saw pull request 118 closed without merging");
    expect(deliveryRowWords(row("checks", "passing"))).toBe("saw the checks on pull request 118's merge pass");
    expect(deliveryRowWords(row("checks", "failing"))).toBe("saw the checks on pull request 118's merge fail");
    expect(deliveryRowWords(row("in_this_copy", "1a2b3c4d5e6f"))).toBe("saw pull request 118 in this copy");
    expect(deliveryRowWords(row("left_this_copy", "1a2b3c4d5e6f"))).toBe("saw pull request 118 leave this copy");
    expect(deliveryRowWords(row("on_for_users", "on", { pr: null, forSomeBrands: true }))).toBe("saw it go on for users, for brands that have it");
    expect(deliveryRowWords(row("off_for_users", "off", { pr: null }))).toBe("saw it go off for users");
  });
});

describe("the delivery line's words", () => {
  it("keep the house style: no dashes as punctuation and no AI tells", () => {
    const s = summaryOf(line());
    const all = [
      ...Object.values(DELIVERY_WORDS),
      permissionLine("acme"),
      permissionLine(null),
      stampLine(41),
      slowDownLine("10:20"),
      checkedLine(T1, NOW, () => "21 Nov"),
      checkedLine("2026-11-21T07:00:00.000Z", NOW, () => "21 Nov"),
      checkedLine("2026-11-19T07:00:00.000Z", NOW, () => "19 Nov"),
      copyLine(COPY),
      copyLine({ ...COPY, from: "git", branch: null }),
      checksWords({ state: "failing", passed: 1, failed: 2, running: 0, total: 3 })!,
      ...deliveryWords(s, TZ),
    ];
    for (const text of all) {
      expect(dashesIn(text), text).toEqual([]);
      expect(aiTellsIn(text), text).toEqual([]);
    }
    expect(checkedLine("2026-11-21T07:00:00.000Z", NOW, () => "21 Nov")).toBe("Checked on GitHub 2 hours ago.");
    expect(checkedLine("2026-11-19T07:00:00.000Z", NOW, () => "19 Nov")).toBe("Checked on GitHub on 19 Nov.");
  });
});
