import { describe, expect, it } from "vitest";
import { nextWaveSize, pageState, startUrlOf } from "./states";

// What an idea's address shows, by its status.

const open = { archivedAt: null };
const closed = { archivedAt: "2026-12-10T00:00:00Z" };
const product = { status: "active", signupUrl: "https://app.fernhill.example/start" };

describe("pageState", () => {
  it("shows Join with no status and while testing", () => {
    expect(pageState({ campaign: open })).toEqual({ show: "block", action: "join" });
    expect(pageState({ campaign: { ...open, idea: { status: "testing" } } })).toEqual({ show: "block", action: "join" });
  });

  it("shows today's page while exploring", () => {
    expect(pageState({ campaign: { ...open, idea: { status: "exploring" } } }).show).toBe("today");
    expect(pageState({ campaign: { ...closed, idea: { status: "exploring" } } })).toEqual({ show: "today", action: "closed" });
  });

  it("adds the waves line once validated, with the next drafted wave's size", () => {
    const campaign = { ...open, idea: { status: "validated" as const } };
    expect(pageState({ campaign })).toEqual({ show: "block", action: "join", line: "validated" });
    const waves = [
      { status: "sent", size: 50, createdAt: "2026-12-01T00:00:00Z" },
      { status: "draft", size: 200, createdAt: "2026-12-12T00:00:00Z" },
      { status: "draft", size: 100, createdAt: "2026-12-05T00:00:00Z" },
      { status: "cancelled", size: 10, createdAt: "2026-12-02T00:00:00Z" },
    ];
    expect(pageState({ campaign, waves })).toEqual({ show: "block", action: "join", line: "validated", waveSize: 100 });
  });

  it("turns Join into Get started once launched with a product linked", () => {
    const campaign = { ...open, idea: { status: "launched" as const } };
    expect(pageState({ campaign, product })).toEqual({ show: "block", action: "get_started", startUrl: "https://app.fernhill.example/start", line: "launched" });
  });

  it("keeps Join when a launched idea has no product, a revoked one, or one with no sign-up address", () => {
    const campaign = { ...open, idea: { status: "launched" as const } };
    expect(pageState({ campaign })).toEqual({ show: "block", action: "join" });
    expect(pageState({ campaign, product: { ...product, status: "revoked" } })).toEqual({ show: "block", action: "join" });
    expect(pageState({ campaign, product: { status: "active", signupUrl: null } })).toEqual({ show: "block", action: "join" });
  });

  it("changes nothing by itself when parked or killed: the list stays open", () => {
    expect(pageState({ campaign: { ...open, idea: { status: "parked" } } })).toEqual({ show: "block", action: "join" });
    expect(pageState({ campaign: { ...open, idea: { status: "killed" } } })).toEqual({ show: "block", action: "join" });
  });

  it("shows the closed state on a closed list, whatever the status", () => {
    for (const status of [undefined, "testing", "validated", "launched", "parked", "killed"] as const) {
      expect(pageState({ campaign: { ...closed, ...(status ? { idea: { status } } : {}) }, product }), String(status)).toEqual({ show: "block", action: "closed" });
    }
  });
});

describe("startUrlOf and nextWaveSize", () => {
  it("take only an https address from a live connection", () => {
    expect(startUrlOf({ status: "active", signupUrl: "http://app.fernhill.example" })).toBeNull();
    expect(startUrlOf({ status: "active", signupUrl: "not a url" })).toBeNull();
    expect(startUrlOf(null)).toBeNull();
  });

  it("find no wave when none is drafted", () => {
    expect(nextWaveSize([{ status: "sent", size: 5, createdAt: "2026-12-01T00:00:00Z" }])).toBeNull();
    expect(nextWaveSize(undefined)).toBeNull();
  });
});
