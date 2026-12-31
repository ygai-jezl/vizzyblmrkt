// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WAITLIST_HOLD_MAX_AGE_DAYS } from "@/lib/lifecycle/waitlist/enrol";
import type { ContentPool } from "@/lib/types/lifecycle";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
// The canvas draws with a library that measures the page, and no test here looks at it.
vi.mock("./LifecycleCanvas", () => ({ LifecycleCanvas: () => createElement("p", null, "The canvas") }));
const refresh = vi.fn();
const { JourneyEditor } = await import("./JourneyEditor");
const { TurnedDownNotNow } = await import("../review/TurnedDownNotNow");

/**
 * The way from Review's card to the setting it asks about (Work task 54): the journey's editor opens
 * on Content at that email, with its AI line in focus, and changes nothing by itself.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, label: string) => ({ id, label, subject: `${label} subject`, body: "Hi", format: "letter", messageClass: "marketing", personalization: "ai_line" });
const POOLS = [
  { id: "p_first", label: "First", items: [item("i_one", "Day one"), item("i_two", "Week one")] },
  { id: "p_later", label: "Later", items: [item("i_one", "Month one"), item("i_two", "Month two")] },
] as unknown as ContentPool[];
const JOURNEY = {
  id: "lj_1",
  name: "Welcome",
  connectionId: "pc_1",
  status: "active",
  deliveryMode: "test",
  publishedVersion: 1,
  authoredBy: "human",
  draft: { graph: { nodes: [], edges: [] }, pools: POOLS, settings: { trigger: { event: "user.signed_up" }, sender: {} } },
};
const DETAIL = { journey: JOURNEY, issues: [], features: {}, connection: null, launch: null, version: null, emailStyle: null, postalAddress: null, footerBrand: "Lumen", audience: "product" };

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; method: string; body: unknown }>;
let status: number;

/** The emails whose settings are shown, by the name typed for each. */
const opened = () => [...container.querySelectorAll("label")].filter((l) => l.textContent?.startsWith("Name (internal)")).map((l) => l.querySelector("input")!.value);
const lineOf = (el: Element | null) => (el?.tagName === "SELECT" && el.closest("label")?.textContent?.startsWith("AI line") ? el.closest("li")?.querySelector("input")?.value : null);
const press = (text: string) => act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text))!.click());
const draw = (el: ReturnType<typeof createElement>) => act(async () => root.render(el));

beforeEach(() => {
  refresh.mockClear();
  calls = [];
  status = 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify(status === 200 ? DETAIL : { error: "not_saved" }), { status, headers: { "content-type": "application/json" } });
    }),
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("a journey opened at one email", () => {
  it("shows that email alone open, with its AI line in focus, and nothing changed", async () => {
    await draw(createElement(JourneyEditor, { journeyId: "lj_1", canEdit: true, openAt: { poolId: "p_later", itemId: "i_two" } }));
    expect(opened()).toEqual(["Month two"]);
    expect(lineOf(document.activeElement)).toBe("Month two");
    expect(container.textContent).not.toContain("unsaved changes");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    // Asked for once: another pool opens at its first email, and so does this one on the way back.
    await press("First");
    expect(opened()).toEqual(["Day one"]);
    await press("Later");
    expect(opened()).toEqual(["Month one"]);
  });

  it("is asked for once: another tab and back opens the pool at its first email", async () => {
    await draw(createElement(JourneyEditor, { journeyId: "lj_1", canEdit: true, openAt: { poolId: "p_later", itemId: "i_two" } }));
    await press("Canvas");
    expect(container.textContent).toContain("The canvas");
    await press("Content");
    expect(opened()).toEqual(["Month one"]);
    expect(lineOf(document.activeElement)).toBeNull();
  });

  it("shows it to a person who can't edit too, with its AI line to read and nothing to change", async () => {
    await draw(createElement(JourneyEditor, { journeyId: "lj_1", canEdit: false, openAt: { poolId: "p_later", itemId: "i_two" } }));
    expect(opened()).toEqual(["Month two"]);
    const line = [...container.querySelectorAll("label")].find((l) => l.textContent?.startsWith("AI line"))!.querySelector("select")!;
    expect([line.value, line.disabled]).toEqual(["ai_line", true]);
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  it("opens at the first email when that one is gone, and at the canvas with no email asked for", async () => {
    await draw(createElement(JourneyEditor, { journeyId: "lj_1", canEdit: true, openAt: { poolId: "p_gone", itemId: "i_two" } }));
    // Its pool is gone: the first pool shows, and the email of the same id there isn't the one asked for.
    expect(opened()).toEqual(["Day one"]);
    await draw(createElement(JourneyEditor, { key: "again", journeyId: "lj_1", canEdit: true }));
    expect(container.textContent).toContain("The canvas");
    await press("Content");
    expect(opened()).toEqual(["Day one"]);
    expect(lineOf(document.activeElement)).toBeNull();
  });
});

describe("a paused journey", () => {
  const paused = async (over: Record<string, unknown>) => {
    vi.stubGlobal("fetch", async () => Response.json({ ...DETAIL, journey: { ...JOURNEY, status: "paused" }, ...over }));
    await draw(createElement(JourneyEditor, { key: JSON.stringify(over), journeyId: "lj_1", canEdit: true }));
    return container.textContent;
  };

  it("says who joins when it is resumed, and who leaves", async () => {
    expect(await paused({ resume: { start: "signup", hours: 72, perDay: 1500 } })).toContain(
      "While this is paused, its emails wait and nobody new joins. When you resume it, whoever signed up in the last 72 hours can still join, up to 1,500 a day. " +
        "People already in it carry on, or leave if they are past the last day it had when they joined.",
    );
    expect(await paused({ resume: { start: "signup", hours: 1, perDay: 500 } })).toContain("in the last hour can still join, up to 500 a day.");
    expect(await paused({ resume: { start: "signup", hours: 288, perDay: 500 } })).toContain("in the last 12 days can still join");
    expect(await paused({ resume: { start: "signup", hours: 100, perDay: 500 } })).toContain("in the last 100 hours can");
    // Where this copy doesn't look for them (LIFECYCLE_GO_LIVE_SWEEP).
    expect(await paused({ resume: { start: "signup", hours: null, perDay: 500 } })).toContain("nobody new joins. Whoever signs up meanwhile doesn't join by themselves when you resume it. People already in it");
    expect(await paused({})).not.toContain("nobody new joins");
  });

  it("says who misses it for good when it starts with something else, and who can still join late", async () => {
    const leaves = "People already in it carry on, or leave if they are past the last day it had when they joined.";
    expect(await paused({ resume: { start: "journey", name: "First week" } })).toContain(
      `While this is paused, its emails wait and nobody new joins. Whoever finishes First week meanwhile doesn't join by themselves when you resume it. ${leaves}`,
    );
    expect(await paused({ resume: { start: "journey", name: null } })).toContain("Whoever finishes the journey before it meanwhile doesn't join by themselves");
    expect(await paused({ resume: { start: "event" } })).toContain(`Whoever does what starts it meanwhile doesn't join by themselves when you resume it. ${leaves}`);
    expect(await paused({ resume: { start: "date", days: 7 } })).toContain(`When you resume it, anyone whose date passed meanwhile can still join, up to 7 days late. ${leaves}`);
    expect(await paused({ resume: { start: "date", days: 1 } })).toContain("can still join, up to a day late.");
  });

  it("says what becomes of the people waiting in a launch's welcome emails", async () => {
    const waitlist = { audience: "waitlist", connection: null, launch: { id: "c1", name: "Kiln", archived: false } };
    expect(await paused({ ...waitlist, held: 3 })).toContain(
      `3 people are waiting while this is paused. When you resume it they carry on, or leave if they have waited over ${WAITLIST_HOLD_MAX_AGE_DAYS} days.`,
    );
    expect(await paused({ ...waitlist, held: 1, mayEnd: true })).toContain(
      "1 person is waiting while this is paused. When you resume it they carry on, or leave if they are past the last day it had when they joined, or have waited over 90 days.",
    );
    expect(await paused({ ...waitlist, held: 0 })).not.toContain("waiting while");
  });
});

describe("Not now on the card", () => {
  const EMAIL = { journeyId: "lj_1", poolId: "p_later", itemId: "i_two" };

  it("says so to the brand's own record and shows the list again", async () => {
    await draw(createElement(TurnedDownNotNow, { email: EMAIL }));
    await press("Not now");
    expect(calls).toEqual([{ url: "/api/admin/approvals/turned-down", method: "DELETE", body: EMAIL }]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("stays, and says so, when it couldn't be saved", async () => {
    status = 503;
    await draw(createElement(TurnedDownNotNow, { email: EMAIL }));
    await press("Not now");
    expect(container.textContent).toContain("Couldn't save that. Try again.");
    expect(refresh).not.toHaveBeenCalled();
  });
});
