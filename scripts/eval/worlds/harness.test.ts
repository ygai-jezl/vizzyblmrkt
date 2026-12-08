import { afterEach, describe, expect, it, vi } from "vitest";
import { randomBytes, reseed, seedOf } from "./bridge";
import { routeKey, worldText } from "./build";
import { guardNetwork, makeBridge, worldSettings } from "./harness";

// The world builder's own parts: the route keys the runner matches (agents/evals/yg_eval/worlds.py
// parses them), the network guard, the settings it builds with, the seeded ids and the file text.

afterEach(() => vi.unstubAllEnvs());

describe("route keys", () => {
  it("sort the query, encode spaces as the clients do, and add the body fields that tell writes apart", () => {
    expect(routeKey({ method: "GET", route: "/api/agent/work", query: { brand: "Hearth and Crumb" } })).toBe("GET /api/agent/work?brand=Hearth+and+Crumb");
    expect(routeKey({ method: "GET", route: "/api/agent/results/posts", query: { days: "30", channel: "x" } })).toBe("GET /api/agent/results/posts?channel=x&days=30");
    expect(routeKey({ method: "POST", route: "/api/agent/work", body: { tool: "suggest_work_task", title: "A task" }, keyBody: ["tool"] })).toBe("POST /api/agent/work #tool=suggest_work_task");
    expect(routeKey({ method: "GET", route: "/api/agent/lifecycle/journeys/[journeyId]", params: { journeyId: "lcj_1" } })).toBe("GET /api/agent/lifecycle/journeys/lcj_1");
  });

  it("refuse a body field whose value a key can't hold, or one the body lacks", () => {
    expect(() => routeKey({ method: "POST", route: "/api/agent/canvas", body: { kind: "a kind" }, keyBody: ["kind"] })).toThrow("can't be in a key");
    expect(() => routeKey({ method: "POST", route: "/api/agent/canvas", body: {}, keyBody: ["kind"] })).toThrow("which the body lacks");
  });
});

describe("the network guard", () => {
  it("refuses a call at once and records it, so one the app swallows still fails the build", async () => {
    const b = makeBridge();
    const undo = guardNetwork(b);
    try {
      await expect(fetch("https://example.com/")).rejects.toThrow("no network call");
    } finally {
      undo();
    }
    expect(b.network).toEqual(["fetch https://example.com/"]);
  });
});

describe("the settings a world is built with", () => {
  it("drop the shell's own settings, turn the switches on, and put everything back", () => {
    vi.stubEnv("GEMINI_API_KEY", "not-a-real-key");
    const undo = worldSettings();
    try {
      expect(process.env.GEMINI_API_KEY).toBeUndefined();
      expect(process.env.WORK_ENABLED).toBe("true");
      expect(process.env.LIFECYCLE_PERSON_BRIEF).toBe("true");
    } finally {
      undo();
    }
    expect(process.env.GEMINI_API_KEY).toBe("not-a-real-key");
  });
});

describe("seeded ids and the file text", () => {
  it("give the same bytes for the same name, whatever ran before", () => {
    reseed("a reply");
    const first = randomBytes(8).toString("hex");
    randomBytes(32);
    reseed("a reply");
    expect(randomBytes(8).toString("hex")).toBe(first);
    expect(seedOf("a reply")).not.toBe(seedOf("another reply"));
  });

  it("write every character past ASCII as a JSON escape that reads back the same", () => {
    const file = { s: 1 as const, routes: { "GET /api/agent/usage": { body: { value: "\u2014", hint: "\u22121 on the week before" } } } };
    const text = worldText(file);
    expect(/^[\x00-\x7f]*$/.test(text)).toBe(true);
    expect(text.endsWith("}\n")).toBe(true);
    expect(JSON.parse(text)).toEqual(file);
  });
});
