// @vitest-environment jsdom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditLearnedView, EditScopeView } from "@/lib/loops/editLoops/view";
import { WORK_DECISION_CARD_WORDS as DECISIONS } from "@/lib/loops/editLoops/workDecisionWords";
import { WORK_CARD_WORDS as EDITS } from "@/lib/loops/editLoops/workWords";
import { WorkDecisionsLearnedCard, WorkLearnedCard } from "./WorkLearnedCard";

/**
 * The two cards at the foot of Work's Tasks page: one for the drafts a team changes, one for the
 * decisions where it overruled Vizzy (Work task 54). Each acts only on its own loop, so nobody
 * pauses or forgets the other. The rules are made up.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A card whose rules are in use. */
const view = (loop: "work" | "work_decisions", role: "admin" | "member", over: Pick<EditScopeView, "scope" | "name" | "rules">): EditLearnedView => ({
  loop,
  role,
  paused: false,
  channels: [{ state: "in_use", v: 1, versionLine: "Version 1", seen: [], checkLine: null, pendingLine: null, notice: null, canUndo: true, canForget: true, history: [], ...over }],
});
const edits = (role: "admin" | "member") => view("work", role, { scope: "work_task", name: "Tasks", rules: ["Start a title with what to do."] });
const decisions = (role: "admin" | "member") => view("work_decisions", role, { scope: "work_decision", name: "Decisions", rules: ["Pick what can be undone first."] });

let container: HTMLDivElement;
let root: Root;
let posts: Array<{ loop: string | null; body: unknown }>;

const cardOf = (id: string) => container.querySelector<HTMLElement>(`#${id}`)!;
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
const press = (el: HTMLElement) => act(async () => el.click());
const draw = (role: "admin" | "member") =>
  act(async () => root.render(createElement(Fragment, null, createElement(WorkLearnedCard, { initial: edits(role) }), createElement(WorkDecisionsLearnedCard, { initial: decisions(role) }))));

beforeEach(() => {
  posts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const loop = new URL(url, "https://app.example.com").searchParams.get("loop");
      if (init.method === "POST") posts.push({ loop, body: JSON.parse(String(init.body)) });
      const body = init.method === "POST" ? { ok: true } : loop === "work" ? edits("admin") : decisions("admin");
      return new Response(JSON.stringify(body), { status: 200 });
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

describe("what Vizzy learned, on Work's Tasks page", () => {
  it("shows each card's own rules and words", async () => {
    await draw("admin");
    for (const shown of [EDITS.title, EDITS.lead, "Start a title with what to do."]) expect(cardOf("learned-work").textContent).toContain(shown);
    for (const shown of [DECISIONS.title, DECISIONS.lead, "Pick what can be undone first."]) expect(cardOf("learned-decisions").textContent).toContain(shown);
    expect(cardOf("learned-work").textContent).not.toContain("Pick what can be undone first.");
  });

  it("forgets and pauses only the loop its card is about, and asks in that card's words", async () => {
    await draw("admin");
    const card = cardOf("learned-decisions");
    await press(button(card, "More"));
    await press(button(card, "Forget"));
    expect(card.textContent).toContain(DECISIONS.forgetAsk("work_decision"));
    await press([...card.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Forget").at(-1)!);
    expect(posts).toEqual([{ loop: "work_decisions", body: expect.objectContaining({ op: "forget", scope: "work_decision" }) }]);
    expect(card.textContent).toContain(DECISIONS.forgotten);
    // The menu of the card above it pauses learning from edits, and says so.
    const above = cardOf("learned-work");
    await press(above.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!);
    await press(button(above, EDITS.pause));
    expect(posts.at(-1)).toEqual({ loop: "work", body: { op: "pause" } });
  });

  it("gives a member the rules and no controls", async () => {
    await draw("member");
    const card = cardOf("learned-decisions");
    expect(card.textContent).toContain("Pick what can be undone first.");
    expect(card.textContent).toContain(DECISIONS.memberLine);
    expect(card.querySelectorAll("button")).toHaveLength(0);
  });
});
