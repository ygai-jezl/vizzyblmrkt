import { describe, expect, it, vi } from "vitest";
import { backfillChatExpiry, chatExpireMs, chatTtl, DAY_MS, expiryMatches, expiryPlan, isSessionName, MIN_EXPIRY_MARGIN_MS, timeMs, type SessionTimes } from "./chatExpiry";

// The chat expiry maths, and the backfill for chats made before the switch (ADR-0035).

const NAME = "projects/proj-test/locations/us-central1/reasoningEngines/4242/sessions/7001";

describe("the maths", () => {
  it("writes the ttl in whole seconds", () => {
    expect(chatTtl(180)).toBe("15552000s");
    expect(chatTtl(1)).toBe("86400s");
  });

  it("puts the expiry the days after the start", () => {
    const start = Date.parse("2026-12-01T10:00:00.000Z");
    expect(new Date(chatExpireMs(start, 180, start + 3000)).toISOString()).toBe("2027-05-30T10:00:00.000Z");
    expect(chatExpireMs(0, 2, 60_000)).toBe(2 * DAY_MS);
  });

  it("keeps a one day chat past Google's 24 hour minimum, counted from when the create came back", () => {
    expect(MIN_EXPIRY_MARGIN_MS).toBe(5 * 60 * 1000);
    expect(chatExpireMs(0, 1, 3000)).toBe(3000 + DAY_MS + MIN_EXPIRY_MARGIN_MS);
    expect(chatExpireMs(0, 1, 0)).toBeGreaterThan(DAY_MS);
  });

  it("reads Google's timestamps, with up to 9 fractional digits and an offset", () => {
    expect(timeMs("2014-10-02T15:01:23.045123456Z")).toBe(Date.parse("2014-10-02T15:01:23.045Z"));
    expect(timeMs("2014-10-02T15:01:23+05:30")).toBe(Date.parse("2014-10-02T09:31:23Z"));
    for (const bad of [undefined, null, "", "soon", 5]) expect(timeMs(bad)).toBeNull();
  });

  it("matches an expiry up to an hour sooner, never a later one, and never a missing one", () => {
    const want = Date.parse("2027-05-30T10:00:00.000Z");
    expect(expiryMatches("2027-05-30T10:00:00Z", want)).toBe(true);
    expect(expiryMatches("2027-05-30T09:01:00Z", want)).toBe(true);
    // Later than wanted, by a second or by an hour: the chat would outlive its days.
    expect(expiryMatches("2027-05-30T10:00:01Z", want)).toBe(false);
    expect(expiryMatches("2027-05-30T10:59:00Z", want)).toBe(false);
    expect(expiryMatches("2027-05-30T08:59:00Z", want)).toBe(false);
    expect(expiryMatches("2027-12-01T10:00:00Z", want)).toBe(false);
    expect(expiryMatches(undefined, want)).toBe(false);
  });
});

describe("session names", () => {
  it("knows one, so it is safe in a URL path", () => {
    expect(isSessionName(NAME)).toBe(true);
    expect(isSessionName(`${NAME}?x=1`)).toBe(false);
    expect(isSessionName(`${NAME}/../../other`)).toBe(false);
    expect(isSessionName(NAME.replace("us-central1", "evil.example.test/x"))).toBe(false);
    expect(isSessionName(undefined)).toBe(false);
  });
});

describe("the backfill's maths", () => {
  const NOW = Date.parse("2026-12-01T10:00:00.000Z");
  const at = (ms: number) => new Date(ms).toISOString();
  const day = (n: number) => n * DAY_MS;

  it("sets a chat that would go later to go its days after its start", () => {
    // Made 10 days ago with Google's 365 day default.
    const created = NOW - day(10);
    expect(expiryPlan({ createTime: at(created), expireTime: at(created + day(365)) }, 180, NOW)).toEqual({
      kind: "set",
      expireTime: at(created + day(180)),
    });
  });

  it("sets a chat already older than its days to go 24 hours from now, never in the past", () => {
    const created = NOW - day(200);
    const plan = expiryPlan({ createTime: at(created), expireTime: at(created + day(365)) }, 180, NOW);
    expect(plan).toEqual({ kind: "next_day", expireTime: at(NOW + DAY_MS) });
    // Past Google's own minimum too: at least 24 hours after the chat was made.
    expect(Date.parse((plan as { expireTime: string }).expireTime) - created).toBeGreaterThanOrEqual(DAY_MS);
  });

  it("uses the 24 hour floor for a chat whose days end within the next day", () => {
    const created = NOW - day(180) + 60 * 60 * 1000; // its 180 days end in an hour
    expect(expiryPlan({ createTime: at(created), expireTime: at(created + day(365)) }, 180, NOW)).toEqual({
      kind: "next_day",
      expireTime: at(NOW + DAY_MS),
    });
  });

  it("leaves alone a chat that already goes in time, or within the day anyway", () => {
    const created = NOW - day(10);
    expect(expiryPlan({ createTime: at(created), expireTime: at(created + day(180)) }, 180, NOW)).toEqual({ kind: "in_time" });
    expect(expiryPlan({ createTime: at(created), expireTime: at(created + day(30)) }, 180, NOW)).toEqual({ kind: "in_time" });
    // Older than 180 days, but already due in 12 hours: setting it would make it later.
    const old = NOW - day(364.5);
    expect(expiryPlan({ createTime: at(old), expireTime: at(old + day(365)) }, 180, NOW)).toEqual({ kind: "in_time" });
  });

  it("follows the days it is given", () => {
    const created = NOW - day(10);
    expect(expiryPlan({ createTime: at(created), expireTime: at(created + day(365)) }, 30, NOW)).toEqual({ kind: "set", expireTime: at(created + day(30)) });
  });

  it("counts a chat with no start or end to read, and leaves it alone", () => {
    expect(expiryPlan({ expireTime: at(NOW) }, 180, NOW)).toEqual({ kind: "unreadable" });
    expect(expiryPlan({ createTime: at(NOW), expireTime: "soon" }, 180, NOW)).toEqual({ kind: "unreadable" });
  });
});

describe("the backfill", () => {
  const NOW = Date.parse("2026-12-01T10:00:00.000Z");
  const at = (ms: number) => new Date(ms).toISOString();
  const name = (id: number) => `projects/proj-test/locations/us-central1/reasoningEngines/4242/sessions/${id}`;
  const SESSIONS: SessionTimes[] = [
    { name: name(1), createTime: at(NOW - 10 * DAY_MS), expireTime: at(NOW + 355 * DAY_MS) }, // set
    { name: name(2), createTime: at(NOW - 200 * DAY_MS), expireTime: at(NOW + 165 * DAY_MS) }, // next day
    { name: name(3), createTime: at(NOW - 5 * DAY_MS), expireTime: at(NOW + 175 * DAY_MS) }, // in time
    { name: name(4), expireTime: at(NOW) }, // unreadable
    { name: "not a session", createTime: at(NOW - 10 * DAY_MS), expireTime: at(NOW + 355 * DAY_MS) }, // unreadable name
  ];

  it("counts and writes nothing on a dry run", async () => {
    const set = vi.fn(async () => undefined);
    const counts = await backfillChatExpiry({ list: async () => SESSIONS, set, days: 180, nowMs: NOW, apply: false });
    expect(counts).toEqual({ read: 5, inTime: 1, toSet: 1, nextDay: 1, unreadable: 2, set: 0, failed: {} });
    expect(set).not.toHaveBeenCalled();
  });

  it("sets each chat that would go late, with --apply", async () => {
    const set = vi.fn(async () => undefined);
    const counts = await backfillChatExpiry({ list: async () => SESSIONS, set, days: 180, nowMs: NOW, apply: true });
    expect(counts.set).toBe(2);
    expect(set.mock.calls.sort()).toEqual([
      [name(1), at(NOW - 10 * DAY_MS + 180 * DAY_MS)],
      [name(2), at(NOW + DAY_MS)],
    ]);
  });

  it("counts refusals by status and goes on with the rest", async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ name: name(100 + i), createTime: at(NOW - 10 * DAY_MS), expireTime: at(NOW + 355 * DAY_MS) }));
    const set = vi.fn(async (n: string) => {
      if (n.endsWith("101")) throw new Error("chat_expiry_403");
      if (n.endsWith("102")) throw new Error("fetch failed");
    });
    const counts = await backfillChatExpiry({ list: async () => many, set, days: 180, nowMs: NOW, apply: true });
    expect(set).toHaveBeenCalledTimes(9);
    expect(counts.set).toBe(7);
    expect(counts.failed).toEqual({ "403": 1, error: 1 });
  });
});
