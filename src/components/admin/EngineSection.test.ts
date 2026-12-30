// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

import { EngineSection } from "./EngineSection";

/** Switching a launch back to the original engine: what the question before it and the answer after it say about its welcome emails. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Emails = { exists: boolean; status: string | null };
const statusOf = (engine: "legacy" | "lifecycle", original: Emails, lifecycle: string) => ({
  engine,
  since: "2026-12-01T09:00:00.000Z",
  history: [],
  enabled: true,
  pilot: true,
  doubleSends: 0,
  originalRetired: false,
  preview: { original: { ...original, emails: 2, peopleInJourney: 0 }, verifiedSignups: 3, lifecycle: { journeyId: "wl_c1", exists: true, status: lifecycle }, conversion: null, converted: null },
});

let root: Root;
let host: HTMLDivElement;
let asked: string[];

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  asked = [];
  vi.stubGlobal("confirm", (words: string) => (asked.push(words), true));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** Press Switch back on a launch that is on the new engine, and read what it asked and what it says after. */
async function switchBack(original: Emails, lifecycle: string, after: { original: Emails; lifecycle: string }) {
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) =>
    Response.json(init?.method === "POST" ? { ok: true, status: statusOf("legacy", after.original, after.lifecycle) } : statusOf("lifecycle", original, lifecycle)),
  );
  await act(async () => root.render(createElement(EngineSection, { campaignId: "c1" })));
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Switch back")!.click());
  return host.textContent ?? "";
}

describe("switching back", () => {
  const RETIRED = { exists: true, status: "paused" };

  it("with the emails on: new signups get the original engine's again", async () => {
    const said = await switchBack(RETIRED, "active", { original: { exists: true, status: "active" }, lifecycle: "active" });
    expect(asked).toEqual(["Switch back? New signups go back to the original engine. People already on the new engine finish there."]);
    expect(said).toContain("Switched back. New signups get the original engine's emails again.");
  });

  it.each(["paused", "draft"])("with the emails off (%s): says they stay off until somebody turns them on", async (off) => {
    const said = await switchBack(RETIRED, off, { original: { exists: true, status: off }, lifecycle: off });
    expect(asked).toEqual(["Switch back? New signups go back to the original engine. The welcome emails stay off until you turn them on."]);
    expect(said).toContain("Switched back. The welcome emails are off: turn them on when you're ready.");
  });

  it("goes by how they are now, not when the page was opened", async () => {
    const said = await switchBack(RETIRED, "active", { original: RETIRED, lifecycle: "paused" });
    expect(said).toContain("Switched back. The welcome emails are off: turn them on when you're ready.");
  });

  it("on a launch the original engine never had emails for: says new signups get none", async () => {
    const none = { exists: false, status: null };
    const said = await switchBack(none, "active", { original: none, lifecycle: "active" });
    expect(asked).toEqual(["Switch back? New signups go back to the original engine. It has no welcome emails for this launch, so they get none. People already on the new engine finish there."]);
    expect(said).toContain("Switched back. The original engine has no welcome emails for this launch.");
  });
});
