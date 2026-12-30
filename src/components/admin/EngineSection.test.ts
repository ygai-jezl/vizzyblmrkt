// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

import { EngineSection } from "./EngineSection";

/** Switching a launch back to the original engine: what the question before it and the answer after it say about its welcome emails. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type As = "draft" | "active" | "paused" | null;
type StillThere = { people: number; paused: boolean } | null;
/** `original`: how the original journey is now; `comesBackAs`: how it would be once the launch has switched back. */
const statusOf = (engine: "legacy" | "lifecycle", o: { original: As; comesBackAs?: As; lifecycle: string; stillThere?: StillThere }) => ({
  engine,
  since: "2026-12-01T09:00:00.000Z",
  history: [],
  enabled: true,
  pilot: true,
  doubleSends: 0,
  originalRetired: false,
  comesBackAs: o.comesBackAs ?? null,
  stillThere: o.stillThere ?? null,
  preview: {
    original: { exists: o.original !== null, status: o.original, emails: 2, peopleInJourney: 0 },
    verifiedSignups: 3,
    lifecycle: { journeyId: "wl_c1", exists: true, status: o.lifecycle },
    conversion: null,
    converted: null,
  },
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

const show = async () => act(async () => root.render(createElement(EngineSection, { campaignId: "c1" })));

/** Press Switch back on a launch that is on the new engine, and read what it asked and what it says after. */
async function switchBack(comesBackAs: As, lifecycle: string, after: As = comesBackAs) {
  const original = comesBackAs === "active" ? "paused" : comesBackAs;
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) =>
    Response.json(init?.method === "POST" ? { ok: true, status: statusOf("legacy", { original: after, lifecycle }) } : statusOf("lifecycle", { original, comesBackAs, lifecycle })),
  );
  await show();
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Switch back")!.click());
  return host.textContent ?? "";
}

describe("switching back", () => {
  const FINISH = "People already on the new engine finish there.";
  const WAIT = "People already on the new engine wait until you turn its emails on.";

  it.each<[string, As, string, string, string]>([
    ["on", "active", "active", `Switch back? New signups go back to the original engine and get its welcome emails. ${FINISH}`, "Switched back. New signups get the original engine's emails again."],
    ["off", "paused", "paused", "Switch back? New signups go back to the original engine. The welcome emails stay off until you turn them on.", "Switched back. The welcome emails are off: turn them on when you're ready."],
    ["off on the original only", "paused", "active", `Switch back? New signups go back to the original engine. The welcome emails stay off until you turn them on. ${FINISH}`, "Switched back. The welcome emails are off: turn them on when you're ready."],
    ["never published on the original", "draft", "active", `Switch back? New signups go back to the original engine. Its welcome emails aren't published, so they get none until you publish them. ${FINISH}`, "Switched back. The original engine's welcome emails aren't published, so new signups get none until you publish them."],
    ["never published on the original, and paused on the new engine", "draft", "paused", `Switch back? New signups go back to the original engine. Its welcome emails aren't published, so they get none until you publish them. ${WAIT}`, "Switched back. The original engine's welcome emails aren't published, so new signups get none until you publish them."],
    ["only on the new engine", null, "active", `Switch back? New signups go back to the original engine. It has no welcome emails for this launch, so they get none. ${FINISH}`, "Switched back. The original engine has no welcome emails for this launch."],
    ["only on the new engine, and paused there", null, "paused", `Switch back? New signups go back to the original engine. It has no welcome emails for this launch, so they get none. ${WAIT}`, "Switched back. The original engine has no welcome emails for this launch."],
  ])("with the emails %s: says what new signups get, and what the people there do", async (_how, comesBackAs, lifecycle, ask, done) => {
    const said = await switchBack(comesBackAs, lifecycle);
    expect(asked).toEqual([ask]);
    expect(said).toContain(done);
  });

  it("goes by how they are once it is done, not when the page was opened", async () => {
    const said = await switchBack("active", "active", "paused");
    expect(said).toContain("Switched back. The welcome emails are off: turn them on when you're ready.");
  });
});

describe("the people still on the new engine once a launch has switched back", () => {
  it.each<[StillThere, string, string]>([
    [{ people: 1, paused: false }, "1 person is finishing on the new engine.", "Open their journey to pause it"],
    [{ people: 1240, paused: false }, "1,240 people are finishing on the new engine.", "Open their journey to pause it"],
    [{ people: 2, paused: true }, "2 people are waiting on the new engine, where the emails are paused.", "Open their journey to turn it on"],
  ])("are shown, with the way to their journey: %o", async (stillThere, words, link) => {
    vi.stubGlobal("fetch", async () => Response.json(statusOf("legacy", { original: null, lifecycle: "active", stillThere })));
    await show();
    expect(host.textContent).toContain(`${words} ${link}`);
    expect([...host.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([[link, "/admin/lifecycle/wl_c1"]]);
  });

  it("nobody left: nothing about them", async () => {
    vi.stubGlobal("fetch", async () => Response.json(statusOf("legacy", { original: "active", lifecycle: "active" })));
    await show();
    expect(host.textContent).toContain("The original engine");
    expect(host.querySelectorAll("a")).toHaveLength(0);
  });
});
