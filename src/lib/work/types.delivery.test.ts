import { describe, expect, it } from "vitest";
import { aStoredTask, T0, T1 } from "./testing/fixtures";
import { DeliverySchema, taskForCompare, typedLinkKey, WorkLogRowSchema, WorkTaskSchema, type WorkDelivery } from "./types";
import { typedLinkKey as fromValidate, taskForCompare as compareFromValidate } from "./validate";

/** The delivery line's shapes (ADR-0038). Made-up repos and switches only. */

const SHA = "c".repeat(40);
const line = (over: Partial<WorkDelivery> = {}): WorkDelivery => ({
  prs: [
    {
      key: "pr:github:acme/yougrow#118",
      read: { ok: true },
      title: "Shared notebooks",
      state: "merged",
      base: "main",
      headSha: SHA,
      mergeCommit: SHA,
      mergedAt: T1,
      checks: { on: "merge", sha: SHA, state: "passing", passed: 12, failed: 0, running: 0, total: 12, at: T1, settledAt: T1 },
      pushes: { checked: 3, failing: 1 },
      stamped: true,
      here: { state: "here", since: T1, comparedWith: SHA },
      etag: { pr: 'W/"1"', runs: 'W/"2"' },
      readAt: T1,
    },
  ],
  switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "on", heldBack: false, since: T1 }],
  onForUsersAt: T1,
  onForUsersObserved: true,
  offForUsersAt: null,
  forSomeBrands: false,
  step: "on_for_users",
  ...over,
});

describe("the delivery line on a task", () => {
  it("keeps a line it can read, and a task with no line reads as before", () => {
    expect(DeliverySchema.safeParse(line()).success).toBe(true);
    const t = WorkTaskSchema.parse({ ...aStoredTask(), delivery: line(), deliveryNextAt: T1 });
    expect(t.delivery?.step).toBe("on_for_users");
    expect(t.deliveryNextAt).toBe(T1);
    const before = WorkTaskSchema.parse(aStoredTask());
    expect(before).not.toHaveProperty("delivery");
    expect(WorkTaskSchema.parse({ ...aStoredTask(), delivery: null, deliveryNextAt: null })).toMatchObject({ delivery: null, deliveryNextAt: null });
  });

  it("drops a line or a next read it can't read, never the task", () => {
    const bad = WorkTaskSchema.safeParse({ ...aStoredTask(), delivery: { ...line(), step: "shipped" }, deliveryNextAt: "tomorrow" });
    expect(bad.success).toBe(true);
    expect(bad.data?.delivery).toBeUndefined();
    expect(bad.data?.deliveryNextAt).toBeUndefined();
  });

  it("refuses a title on two lines, a commit that isn't one, a key that isn't a pull request's, or one pull request twice", () => {
    const pr = line().prs[0]!;
    expect(DeliverySchema.safeParse(line({ prs: [{ ...pr, title: "a\nb" }] })).success).toBe(false);
    expect(DeliverySchema.safeParse(line({ prs: [{ ...pr, headSha: "abc" }] })).success).toBe(false);
    expect(DeliverySchema.safeParse(line({ prs: [{ ...pr, key: "switch:SHARED_NOTEBOOKS_ENABLED" }] })).success).toBe(false);
    expect(DeliverySchema.safeParse(line({ prs: [pr, pr] })).success).toBe(false);
    expect(DeliverySchema.safeParse(line({ switches: [line().switches[0]!, line().switches[0]!] })).success).toBe(false);
    expect(DeliverySchema.safeParse(line({ prs: [{ ...pr, read: { ok: false, why: "permission", since: T0, account: "acme" } }] })).success).toBe(true);
    expect(DeliverySchema.safeParse(line({ prs: [{ ...pr, read: { ok: false, why: "offline", since: T0 } as never }] })).success).toBe(false);
  });

  it("keys a pull request by its provider, repo in lower case and number, from types and from validate alike", () => {
    const pr = { kind: "pull_request", provider: "github", repo: "Acme/YouGrow", number: 118 } as const;
    expect(typedLinkKey(pr)).toBe("pr:github:acme/yougrow#118");
    expect(fromValidate).toBe(typedLinkKey);
    expect(compareFromValidate).toBe(taskForCompare);
  });

  it("compares a task without its delivery fields", () => {
    const t = { ...aStoredTask(), delivery: line(), deliveryNextAt: T1 };
    expect(taskForCompare(t)).not.toHaveProperty("delivery");
    expect(taskForCompare(t)).not.toHaveProperty("deliveryNextAt");
    expect(taskForCompare(t)).toEqual(taskForCompare(aStoredTask({ id: t.id })));
  });
});

describe("a delivery row", () => {
  const row = {
    id: "wl_0123456789abcdef01234567",
    organisationId: "org_ten_lumen",
    brandId: "ten_lumen",
    region: "us",
    day: "2026-11-21",
    at: T1,
    source: { who: { kind: "system", id: null }, tool: "delivery_lane", session: null },
    kind: "delivery",
    taskId: "wt_aaaaaaaaaaaaaaaaaaab",
    moment: "checks",
    before: null,
    after: "passing",
    detail: { pr: { provider: "github", repo: "acme/yougrow", number: 118 }, sha: SHA, passed: 12, failed: 0 },
  };

  it("is a log row of its own kind, with its moment and a detail with no title", () => {
    const r = WorkLogRowSchema.parse(row);
    expect(r).toMatchObject({ kind: "delivery", moment: "checks", after: "passing" });
    expect(WorkLogRowSchema.parse({ ...row, detail: { ...row.detail, title: "Shared notebooks" } })).not.toHaveProperty("detail.title");
  });

  it("refuses a moment it doesn't know, a long value, or a detail it can't read", () => {
    expect(WorkLogRowSchema.safeParse({ ...row, moment: "deployed" }).success).toBe(false);
    expect(WorkLogRowSchema.safeParse({ ...row, after: "x".repeat(41) }).success).toBe(false);
    expect(WorkLogRowSchema.safeParse({ ...row, detail: { pr: null, commit: "abc" } }).success).toBe(false);
  });
});
