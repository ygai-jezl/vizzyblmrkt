import { afterEach, describe, expect, it, vi } from "vitest";
import { TooSlowError, withinTime, withinTimeOr } from "./timeLimit";

/** Text that makes a pattern start again at every character: minutes of work at this size. */
const STUCK = "<".repeat(2_000_000);
const stuck = () => STUCK.replace(/<[^>]+>/g, " ");

describe("withinTime", () => {
  it("answers what the work answers, as it was", () => {
    const made = withinTime(() => ({ list: [1, 2], at: new Date(0) }));
    expect(made).toEqual({ list: [1, 2], at: new Date(0) });
    expect(made.list).toBeInstanceOf(Array);
    expect(withinTime(() => undefined)).toBeUndefined();
  });

  it("stops a stuck pattern at the limit, and the next piece of work runs as usual", () => {
    const began = performance.now();
    expect(() => withinTime(stuck, 100)).toThrow(TooSlowError);
    expect(performance.now() - began).toBeLessThan(2_000);
    expect(withinTime(() => "<p>Hello</p>".replace(/<[^>]+>/g, ""), 100)).toBe("Hello");
  });

  it("lets the work's own errors through, a stop inside it included", () => {
    class Mine extends Error {}
    expect(() =>
      withinTime(() => {
        throw new Mine("not a page");
      }),
    ).toThrow(Mine);
    expect(() => withinTime(() => withinTime(stuck, 50), 5_000)).toThrow(TooSlowError);
  });

  it("stops the outer work when it runs out first", () => {
    const began = performance.now();
    expect(() => withinTime(() => withinTime(stuck, 60_000), 100)).toThrow(TooSlowError);
    expect(performance.now() - began).toBeLessThan(5_000);
  });
});

describe("withinTimeOr", () => {
  afterEach(() => vi.restoreAllMocks());

  it("answers the work's own, or the answer given when it runs out of time, and says so in the log", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(withinTimeOr(() => ["a"], null, "a page")).toEqual(["a"]);
    expect(warn).not.toHaveBeenCalled();
    expect(withinTimeOr(stuck, null, "a page", 100)).toBeNull();
    expect(warn.mock.calls).toEqual([["[time limit] a page stopped after 100 ms"]]);
  });

  it("lets the work's own errors through", () => {
    expect(() => withinTimeOr(() => JSON.parse("{"), null, "a page")).toThrow(SyntaxError);
  });
});
