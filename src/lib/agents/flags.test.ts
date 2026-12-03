import { afterEach, describe, expect, it, vi } from "vitest";
import { chatDaysWords, DEFAULT_VIZZY_CHAT_DAYS, isVizzyChatExpiryEnabled, isVizzyTraceEnabled, MAX_VIZZY_CHAT_DAYS, vizzyChatDays, vizzyChatExpiryDays } from "./flags";

// VIZZY_CHAT_EXPIRY_ENABLED (ADR-0035): on only at exactly "true", and the days a chat is kept.

afterEach(() => vi.unstubAllEnvs());

describe("the chat expiry switch", () => {
  it("is on only at exactly \"true\"", () => {
    vi.stubEnv("VIZZY_CHAT_EXPIRY_ENABLED", "true");
    expect(isVizzyChatExpiryEnabled()).toBe(true);
    for (const v of ["", "TRUE", "1", "yes"]) {
      vi.stubEnv("VIZZY_CHAT_EXPIRY_ENABLED", v);
      expect(isVizzyChatExpiryEnabled()).toBe(false);
    }
  });

  it("names no days while it is off", () => {
    vi.stubEnv("VIZZY_CHAT_DAYS", "30");
    expect(vizzyChatExpiryDays()).toBeNull();
    vi.stubEnv("VIZZY_CHAT_EXPIRY_ENABLED", "true");
    expect(vizzyChatExpiryDays()).toBe(30);
  });
});

describe("the Vizzy trace switch", () => {
  it("is on only at exactly \"true\", and off when unset", () => {
    expect(isVizzyTraceEnabled()).toBe(false);
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    expect(isVizzyTraceEnabled()).toBe(true);
    for (const v of ["", "TRUE", "1", "yes", "true "]) {
      vi.stubEnv("VIZZY_TRACE_ENABLED", v);
      expect(isVizzyTraceEnabled(), v).toBe(false);
    }
  });
});

describe("VIZZY_CHAT_DAYS", () => {
  it("is 180 when unset, empty or not a number", () => {
    expect(DEFAULT_VIZZY_CHAT_DAYS).toBe(180);
    for (const raw of [undefined, "", "  ", "soon", "NaN", "Infinity"]) expect(vizzyChatDays(raw), String(raw)).toBe(180);
  });

  it("takes whole days, never below 1", () => {
    expect(vizzyChatDays("90")).toBe(90);
    expect(vizzyChatDays(" 30 ")).toBe(30);
    expect(vizzyChatDays("7.9")).toBe(7);
    expect(vizzyChatDays("0")).toBe(1);
    expect(vizzyChatDays("-5")).toBe(1);
    expect(vizzyChatDays("0.5")).toBe(1);
  });

  it("is never more than Google's own 365 days, so huge values can't break the dates either", () => {
    expect(MAX_VIZZY_CHAT_DAYS).toBe(365);
    expect(vizzyChatDays("365")).toBe(365);
    expect(vizzyChatDays("366")).toBe(365);
    expect(vizzyChatDays("1e9")).toBe(365);
    expect(vizzyChatDays("99999999999999999999")).toBe(365);
    // The dates stay valid at the most it can be.
    expect(() => new Date(Date.now() + vizzyChatDays("1e300") * 86_400_000).toISOString()).not.toThrow();
  });

  it("says the days as the help pages do", () => {
    expect(chatDaysWords(180)).toBe("180 days");
    expect(chatDaysWords(1)).toBe("1 day");
  });
});
