// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

import type { EngineStatus, StillThere } from "@/lib/lifecycle/waitlist/engineSwitch";
import type { JourneyStatus } from "@/lib/types/journey";
import { EngineSection } from "./EngineSection";
import { stillThereShort } from "./engineWords";

/** Moving a launch between engines: what its Email engine panel asks, says and offers, by the state each side is in. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Newer = EngineStatus["newer"];
const ON: Newer = { published: true, waiting: null };
const DRAFT: Newer = { published: false, waiting: "paused" };
const waits = (waiting: NonNullable<Newer>["waiting"]): Newer => ({ published: true, waiting });

/** `original`: how the original journey is now, or null with none. `emails`, `problem`: how it converts. */
const statusOf = (engine: EngineStatus["engine"], o: { original: JourneyStatus | null; newer: Newer; emails?: number; problem?: string } & Partial<EngineStatus>): EngineStatus => {
  const { original, newer, emails = 2, problem, ...over } = o;
  return {
    engine,
    since: "2026-12-01T09:00:00.000Z",
    history: [],
    enabled: true,
    pilot: true,
    doubleSends: 0,
    originalRetired: false,
    originalClosed: false,
    comesBackAs: null,
    newer,
    brings: engine === "lifecycle" ? null : newer ? "its_own" : "originals",
    stillThere: null,
    preview: {
      launch: { id: "c1", name: "Fernlight", archived: false },
      original: { exists: original !== null, status: original, emails, peopleInJourney: 1200 },
      verifiedSignups: 3,
      lifecycle: { journeyId: "wl_c1", exists: newer !== null, status: null },
      conversion: original && { ok: !problem, blocking: problem ? [{ code: "x", message: problem }] : [], notes: [{ code: "n", message: "A note" }], stats: { emails, abTests: 0, conditions: 0, waits: 0, exits: 0 } },
      converted: original && !problem ? { nodes: 5, emails, abTests: 1 } : null,
    },
    ...over,
  };
};

let root: Root;
let host: HTMLDivElement;
let asked: string[];
let sent: unknown[];

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  asked = [];
  sent = [];
  vi.stubGlobal("confirm", (words: string) => (asked.push(words), true));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** Open the panel at `now`; each press is answered with the next of `answers`. */
const show = async (now: EngineStatus, ...answers: Array<EngineStatus | { error: string; detail?: unknown }>) => {
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(now);
    sent.push(JSON.parse(String(init.body)));
    const answer = answers.shift()!;
    return "error" in answer ? Response.json(answer, { status: 409 }) : Response.json({ ok: true, status: answer });
  });
  await act(async () => root.render(createElement(EngineSection, { campaignId: "c1" })));
};
const page = () => host.textContent ?? "";
const buttons = () => [...host.querySelectorAll("button")].map((b) => b.textContent);
const press = (label: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
const SWITCH = "Switch to the new engine";

describe("switching back", () => {
  const FINISH = " People already on the new engine finish there.";
  const back = "Switch back? New signups go back to the original engine";

  it.each<[string, JourneyStatus | null, Newer, string, string]>([
    ["on", "active", ON, ` and get its welcome emails.${FINISH}`, "New signups get the original engine's emails again."],
    ["off", "paused", waits("paused"), ". The welcome emails stay off until you turn them on.", "The welcome emails are off: turn them on when you're ready."],
    ["off on the original only", "paused", ON, `. The welcome emails stay off until you turn them on.${FINISH}`, "The welcome emails are off: turn them on when you're ready."],
    ["never published on the original", "draft", ON, `. Its welcome emails aren't published, so they get none until you publish them.${FINISH}`, "The original engine's welcome emails aren't published, so new signups get none until you publish them."],
    ["never published on either", "draft", DRAFT, ". Its welcome emails aren't published, so they get none until you publish them.", "The original engine's welcome emails aren't published, so new signups get none until you publish them."],
    ["only on the new engine", null, ON, `. It has no welcome emails for this launch, so they get none.${FINISH}`, "The original engine has no welcome emails for this launch."],
  ])("with the emails %s: says what new signups get, and what the people there do", async (_how, as, newer, ask, done) => {
    const original = as === "active" ? "paused" : as;
    await show(statusOf("lifecycle", { original, comesBackAs: as, newer }), statusOf("legacy", { original: as, newer }));
    await press("Switch back");
    expect(asked).toEqual([back + ask]);
    expect(page()).toContain(`Switched back. ${done}`);
  });

  it.each<[NonNullable<Newer>["waiting"], string]>([
    ["paused", "wait until you turn its emails on."],
    ["engine_off", "wait while it is switched off in this environment."],
    ["test", "wait while their journey is in test mode."],
    ["shadow", "stay in shadow mode: their emails go to your shadow inbox, not to them."],
  ])("says that the people there get nothing at the moment: %s", async (waiting, words) => {
    await show(statusOf("lifecycle", { original: "active", comesBackAs: "active", newer: waits(waiting) }), statusOf("legacy", { original: "active", newer: ON }));
    await press("Switch back");
    expect(asked).toEqual([`${back} and get its welcome emails. People already on the new engine ${words}`]);
  });

  it("where nobody can publish on the original engine any more, only switching again brings emails", async () => {
    const o = { original: "draft", originalClosed: true, newer: DRAFT } as const;
    await show(statusOf("lifecycle", { ...o, comesBackAs: "draft" }), statusOf("legacy", o));
    await press("Switch back");
    expect(asked).toEqual([`${back}. Its welcome emails aren't published, so they get none until you switch to the new engine again.`]);
    expect(page()).toContain("Switched back. The original engine's welcome emails aren't published, so new signups get none until you switch to the new engine again.");
  });

  it("goes by how they are once it is done, not when the page was opened", async () => {
    await show(statusOf("lifecycle", { original: "paused", comesBackAs: "active", newer: ON }), statusOf("legacy", { original: "paused", newer: ON }));
    await press("Switch back");
    expect(page()).toContain("Switched back. The welcome emails are off: turn them on when you're ready.");
  });
});

describe("switching", () => {
  it.each<[string, JourneyStatus | null, Newer, Newer, string, string]>([
    ["on", "active", null, ON, "New signups get only the new engine's emails from now on. People part-way through finish on the original.", "New signups now get the new engine's emails."],
    ["a draft", "draft", null, DRAFT, "Its welcome emails aren't published, so new signups get none until you publish them there.", "New signups get no emails until you publish them: open the welcome journey."],
    ["not written yet", null, null, DRAFT, "Its welcome emails aren't published, so new signups get none until you publish them there.", "New signups get no emails until you publish them: open the welcome journey."],
    ["published on the new engine", "draft", ON, ON, "New signups get the emails published there from now on.", "New signups now get the new engine's emails."],
    ["paused there", "draft", waits("paused"), waits("paused"), "The emails there are paused, so new signups wait until you turn them on.", "The emails there are paused, so new signups wait until you turn them on."],
    ["in test there", null, waits("test"), waits("test"), "The journey there is in test mode, so new signups get no emails until you set it to live.", "The journey there is in test mode, so new signups get no emails until you set it to live."],
    ["in shadow there", null, waits("shadow"), waits("shadow"), "The journey there is in shadow mode, so new signups' emails go to your shadow inbox until you set it to live.", "The journey there is in shadow mode, so new signups' emails go to your shadow inbox until you set it to live."],
  ])("with the emails %s: says what new signups get, before and after", async (_how, original, newer, after, ask, done) => {
    await show(statusOf("legacy", { original, newer }), statusOf("lifecycle", { original, newer: after }));
    await press(SWITCH);
    expect(asked).toEqual([`Switch to the new engine? ${ask}`]);
    expect(page()).toContain(`Switched. ${done}`);
  });

  it.each([
    ["Send to them too", "include"],
    ["Only people who join from now", "skip"],
  ])("asks what to do about whoever joined and got no emails: %s", async (label, existingSignups) => {
    const now = statusOf("legacy", { original: "draft", newer: ON });
    await show(now, { error: "confirm_existing_signups", detail: { existing: 1240 } }, statusOf("lifecycle", { original: "draft", newer: ON }));
    await press(SWITCH);
    expect(page()).toContain("1,240 people joined this launch and got no welcome emails.");
    expect(buttons()).toEqual(["Send to them too", "Only people who join from now", "Cancel"]);
    await press(label);
    expect(sent).toEqual([{ action: "switch" }, { action: "switch", existingSignups }]);
    expect(page()).toContain("Switched. New signups now get the new engine's emails.");
    expect(host.querySelector("[role=alertdialog]")).toBeNull();
  });

  it("Cancel leaves the launch where it is, and a press that is refused says why", async () => {
    const ask = { error: "confirm_existing_signups", detail: { existing: 1 } };
    await show(statusOf("legacy", { original: "draft", newer: ON }), ask, ask, { error: "engine_off" });
    await press(SWITCH);
    expect(page()).toContain("1 person joined this launch and got no welcome emails.");
    await press("Cancel");
    expect(sent).toHaveLength(1);
    expect(buttons()).toEqual([SWITCH]);
    await press(SWITCH);
    await press("Send to them too");
    expect(page()).toContain("The new engine is switched off in this environment.");
    expect(buttons()).toEqual([SWITCH]);
  });
});

describe("what it says it would bring, and what it offers", () => {
  const PEOPLE = "People part-way through (1,200) finish on the original engine; new signups get the new one.";

  it.each<[string, Parameters<typeof statusOf>[1], string, string[]]>([
    ["live emails", { original: "active", newer: null }, `Its welcome journey moves cleanly: 2 emails, 1 A/B test. ${PEOPLE}`, ["Rehearse first", SWITCH]],
    ["live emails that can't move", { original: "active", newer: null, problem: "The journey loops back on itself." }, "It can’t move yet:The journey loops back on itself.", []],
    ["live emails, reworded since it came back", { original: "active", newer: ON, brings: "originals_again" }, `Its welcome journey moves cleanly: 2 emails, 1 A/B test. They replace the emails on the new engine. ${PEOPLE}`, ["Rehearse first", SWITCH]],
    ["live emails, as they were when it came back", { original: "active", newer: ON, problem: "The journey loops back on itself." }, `Nothing here has changed since you switched back, so its emails on the new engine stay as you left them. ${PEOPLE}`, ["Rehearse first", SWITCH]],
    ["a draft", { original: "draft", newer: null, emails: 1 }, "Its welcome journey moves as a draft: 1 email, 1 A/B test. Nobody gets them until you publish it there.", [SWITCH]],
    ["a draft that can't move", { original: "draft", newer: null, problem: "The journey has no starting point." }, "It can’t move yet:The journey has no starting point.", []],
    ["a draft, reworded since it came back", { original: "draft", newer: DRAFT, brings: "originals_again" }, "Nobody gets them until you publish it there. It replaces the draft there.", [SWITCH]],
    ["a draft, reworded since, with others published there", { original: "draft", newer: ON, brings: "originals_again" }, "It replaces the draft there; the emails published there go on until then.", [SWITCH]],
    ["a draft, as it was when it came back", { original: "draft", newer: ON }, "Nothing here has changed since you switched back, so its emails on the new engine stay as you left them.", [SWITCH]],
    ["nothing written yet", { original: null, newer: null }, "It has no welcome journey yet: after the switch you build it in the new editor.", [SWITCH]],
    ["nothing here, and its own there", { original: null, newer: ON }, "Nothing here has changed since you switched back, so its emails on the new engine stay as you left them.", [SWITCH]],
  ])("%s", async (_what, o, words, offers) => {
    await show(statusOf("legacy", o));
    expect(page()).toContain(words);
    expect(page().includes("It can’t move yet")).toBe(offers.length === 0);
    expect(buttons()).toEqual(offers);
    // What it notes about converting them is only true of emails that would be converted.
    expect(page().includes("A note")).toBe(o.original !== null && !words.startsWith("Nothing here"));
  });
});

describe("the people still on the new engine once a launch has switched back", () => {
  it.each<[StillThere, string, string, string]>([
    [{ people: 1, waiting: null }, "1 person is finishing on the new engine.", "Open their journey to pause it", "1 person finishing on the new engine"],
    [{ people: 1240, waiting: null }, "1,240 people are finishing on the new engine.", "Open their journey to pause it", "1,240 people finishing on the new engine"],
    [{ people: 2, waiting: "paused" }, "2 people are waiting on the new engine, where the emails are paused.", "Open their journey to turn it on", "2 people waiting on the new engine"],
    [{ people: 2, waiting: "engine_off" }, "2 people are waiting on the new engine, which is switched off in this environment.", "Open their journey", "2 people waiting on the new engine"],
    [{ people: 2, waiting: "test" }, "2 people are waiting on the new engine, where their journey is in test mode.", "Open their journey", "2 people waiting on the new engine"],
    [{ people: 1, waiting: "shadow" }, "1 person is on the new engine in shadow mode: their emails go to your shadow inbox, not to them.", "Open their journey", "1 person in shadow mode on the new engine"],
  ])("are shown, with the way to their journey: %o", async (stillThere, words, link, short) => {
    await show(statusOf("legacy", { original: null, newer: ON, stillThere }));
    expect(page()).toContain(`${words} ${link}`);
    expect([...host.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([[link, "/admin/lifecycle/wl_c1"]]);
    // The Emails tab's one line.
    expect(stillThereShort(stillThere)).toBe(short);
  });

  it("nobody left: nothing about them", async () => {
    await show(statusOf("legacy", { original: "active", newer: ON }));
    expect(page()).toContain("The original engine");
    expect(host.querySelectorAll("a")).toHaveLength(0);
  });
});
