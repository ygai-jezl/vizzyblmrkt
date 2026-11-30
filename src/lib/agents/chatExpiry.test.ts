import { describe, expect, it } from "vitest";
import { chatExpireTime, chatTtl, DAY_MS, expiryMatches, isSessionName, timeMs } from "./chatExpiry";

// The chat expiry maths (ADR-0035).

const NAME = "projects/proj-test/locations/us-central1/reasoningEngines/4242/sessions/7001";

describe("the maths", () => {
  it("writes the ttl in whole seconds", () => {
    expect(chatTtl(180)).toBe("15552000s");
    expect(chatTtl(1)).toBe("86400s");
  });

  it("puts the expiry the days after the start", () => {
    expect(chatExpireTime(Date.parse("2026-12-01T10:00:00.000Z"), 180)).toBe("2027-05-30T10:00:00.000Z");
    expect(chatExpireTime(0, 1)).toBe(new Date(DAY_MS).toISOString());
  });

  it("reads Google's timestamps, with up to 9 fractional digits and an offset", () => {
    expect(timeMs("2014-10-02T15:01:23.045123456Z")).toBe(Date.parse("2014-10-02T15:01:23.045Z"));
    expect(timeMs("2014-10-02T15:01:23+05:30")).toBe(Date.parse("2014-10-02T09:31:23Z"));
    for (const bad of [undefined, null, "", "soon", 5]) expect(timeMs(bad)).toBeNull();
  });

  it("matches an expiry within an hour either way, and never a missing one", () => {
    const want = Date.parse("2027-05-30T10:00:00.000Z");
    expect(expiryMatches("2027-05-30T10:59:00Z", want)).toBe(true);
    expect(expiryMatches("2027-05-30T09:01:00Z", want)).toBe(true);
    expect(expiryMatches("2027-05-30T11:01:00Z", want)).toBe(false);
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
