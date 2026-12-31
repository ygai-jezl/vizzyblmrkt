// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChannelSteeringState } from "@/lib/distribute/feedback/steeringState";
import { ContentSteering } from "./ContentSteering";

const evidence = (support: number, meanLift?: number) => ({ clusterId: "c", support, meanLift, samplePostIds: [] });
const channel: ChannelSteeringState = {
  channel: "linkedin",
  directive: "Open with what went wrong, then the fix.",
  perform: [
    { text: "What went wrong first", support: 4, meanLift: 0.38 },
    { text: "One number in the first line", support: 3 },
  ],
  avoid: [],
  sampleCount: 7,
  activeVersion: 2,
  latestVersion: 2,
  pinnedVersion: null,
  frozen: false,
  versions: [
    { id: "v2", tenantId: "ten_kiln", channel: "linkedin", version: 2, perform: [], avoid: [], judgeRationale: "", evidence: [evidence(4, 2.5), evidence(3), evidence(1)], createdBy: "auto", createdAt: "2026-12-30T12:00:00.000Z" },
    { id: "v1", tenantId: "ten_kiln", channel: "linkedin", version: 1, perform: [], avoid: [], judgeRationale: "", evidence: [], createdBy: "auto", createdAt: "2026-12-20T12:00:00.000Z" },
  ],
};
/** The panel's words. */
const shown = (initialChannels: ChannelSteeringState[] | null, inUse = true) =>
  renderToStaticMarkup(createElement(ContentSteering, { initialChannels, inUse })).replace(/<[^>]*>/g, "|").replace(/\|+/g, "|").replace(/&#x27;/g, "'");

const NOT_FOLLOWED = "New posts don't follow this yet. YouGrow is only learning for now.";

describe("what a learned pattern has to show for itself", () => {
  it("is how many posts there are of its kind, and how much more engagement for each view they typically got", () => {
    const words = shown([channel]);
    for (const proof of ["|4 posts · 38% above your other posts|", "4 posts · 250% above your other posts"]) expect(words).toContain(proof);
    // Not all seven are proof of it: some of them may have done no better than usual.
    expect(words).toContain("v2 · from 7 posts");
    // With nothing to measure against (its usual post gets none), only how many.
    expect(words.match(/\|3 posts\|/g)).toHaveLength(2);
    expect(words).toContain("|1 post|");
  });
});

describe("whether new posts follow it", () => {
  it("is said, and nothing is called live while they don't", () => {
    expect(shown([channel])).toContain("|Live|");
    expect(shown([channel])).not.toContain(NOT_FOLLOWED);
    const learning = shown([channel], false);
    expect(learning).toContain(`|${NOT_FOLLOWED}|`);
    expect(learning).toContain("|Current|");
    expect(learning).not.toContain("Live");
  });

  it("is said before anything is learned too, with what it takes to learn something", () => {
    const takes = "once it has done better than your other posts again and again, in at least three different weeks and by more than luck would explain.";
    for (const inUse of [true, false]) expect(shown([], inUse)).toContain(takes);
    expect(shown([])).toContain("It then writes guidance that new posts follow, and shows it here, with its reasons and the posts behind it.");
    expect(shown([])).not.toContain("don't follow");
    expect(shown([], false)).toContain("It then writes guidance and shows it here, with its reasons and the posts behind it. New posts don't follow it yet.");
  });
});

it("what couldn't be read is said to be, and never that there is none", () => {
  const unread = "What YouGrow learned from your posts couldn't be read just now. Reload the page to try again.";
  expect(shown(null)).toContain(unread);
  expect(shown(null)).not.toContain("Nothing learned yet");
  const noVersions = shown([{ ...channel, versions: null }]);
  expect(noVersions).toContain("Its versions couldn't be read just now. Reload the page to try again.");
  expect(noVersions).toContain(channel.directive);
  expect(shown([{ ...channel, versions: [] }])).not.toContain("couldn't be read");
});

describe("going back to an earlier version", () => {
  let root: Root | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const FAILED = "That didn't go through. Reload the page and try again.";
  const UNSEEN = "That's done. Reload the page to see it.";

  /** Go back to v1, where the app answers the change with `change` and the read after it with `read`. */
  async function goBack(change: () => Promise<Response>, read: () => Promise<Response>) {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => (init?.method === "POST" ? change() : read())));
    const box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
    await act(async () => root!.render(createElement(ContentSteering, { initialChannels: [channel], inUse: true })));
    const button = [...box.querySelectorAll("button")].find((b) => b.textContent?.includes("Revert here"));
    expect(Boolean(button)).toBe(true);
    await act(async () => button!.click());
    return box.textContent!;
  }
  const done = async () => json({ ok: true });
  const offline = async () => Promise.reject(new Error("offline"));

  it("shows it once it is done", async () => {
    const words = await goBack(done, async () => json({ channels: [{ ...channel, directive: "Open with a question.", frozen: true, pinnedVersion: 1 }] }));
    expect(words).toContain("Open with a question.");
    expect(words).toContain("Pinned to v1.");
    for (const not of [FAILED, UNSEEN]) expect(words).not.toContain(not);
  });

  it.each([
    ["the app says no", async () => json({ error: "version_conflict" }, 409)],
    ["it can't be reached", offline],
  ])("says in words that it didn't happen when %s", async (_when, change) => {
    const words = await goBack(change, offline);
    expect(words).toContain(FAILED);
    expect(words).not.toMatch(/version_conflict|network_error|action_failed/);
  });

  it.each([
    ["the app says no", async () => json({ error: "error" }, 500)],
    ["it can't be reached", offline],
  ])("never says it failed when it was done and only couldn't be shown, as when %s", async (_when, read) => {
    const words = await goBack(done, read);
    expect(words).toContain(UNSEEN);
    expect(words).not.toContain(FAILED);
  });
});
