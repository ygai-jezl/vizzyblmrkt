// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditLearnedView, EditScopeView } from "@/lib/loops/editLoops/view";
import { WHATS_NEW_PICKS_CARD_WORDS as TICKS } from "@/lib/loops/editLoops/whatsNewPicksWords";
import { WHATS_NEW_CARD_WORDS as LINES } from "@/lib/loops/editLoops/whatsNewWords";
import { WhatsNewLearnedCards } from "./WhatsNewLearnedCard";

/**
 * The two cards under What's new on a product's Settings (Work task 54): one for lines, one for
 * ticks, each reading its own loop and acting only on it, so nobody pauses or forgets the other.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A card whose rules are in use. */
const view = (loop: "whats_new" | "whats_new_pulls", over: Pick<EditScopeView, "scope" | "name" | "rules">): EditLearnedView => ({
  loop,
  role: "admin",
  paused: false,
  channels: [{ state: "in_use", v: 1, versionLine: "Version 1", seen: [], checkLine: null, pendingLine: null, notice: null, canUndo: true, canForget: true, history: [], ...over }],
});

const LINES_VIEW = view("whats_new", { scope: "whats_new.line", name: "Lines", rules: ["Say what it saves people."] });
const TICKS_VIEW = view("whats_new_pulls", { scope: "whats_new.pulls", name: "Pull requests", rules: ["Leave out what only staff see."] });

let container: HTMLDivElement;
let root: Root;
/** What each loop's route answers: a card, or null for its switches being off. */
let answers: Record<string, EditLearnedView | null>;
let posts: Array<{ loop: string | null; body: unknown }>;

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const cardOf = (id: string) => container.querySelector<HTMLElement>(`#${id}`);
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
const press = (el: HTMLElement) => act(async () => el.click());
async function draw() {
  await act(async () => root.render(createElement(WhatsNewLearnedCards)));
  await flush();
}

beforeEach(() => {
  answers = { whats_new: LINES_VIEW, whats_new_pulls: TICKS_VIEW };
  posts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const loop = new URL(url, "https://app.example.com").searchParams.get("loop");
      if (init.method === "POST") {
        posts.push({ loop, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      const found = loop ? answers[loop] : null;
      return found ? new Response(JSON.stringify(found), { status: 200 }) : new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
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

describe("what Vizzy learned about What's new, on a product's Settings", () => {
  it("shows a card for lines, then one for ticks, each with its own rules and words", async () => {
    await draw();
    expect([...container.querySelectorAll("section")].map((s) => s.id)).toEqual(["learned-whats-new", "learned-whats-new-ticks"]);
    const [lines, ticks] = [cardOf("learned-whats-new")!, cardOf("learned-whats-new-ticks")!];
    for (const shown of [LINES.title, LINES.lead, "Lines", "Say what it saves people."]) expect(lines.textContent).toContain(shown);
    for (const shown of [TICKS.title, TICKS.lead, "Pull requests", "Leave out what only staff see."]) expect(ticks.textContent).toContain(shown);
    expect(lines.textContent).not.toContain("Leave out what only staff see.");
    expect(ticks.textContent).not.toContain("Say what it saves people.");
  });

  it("shows only the card whose switches are on, and nothing with neither", async () => {
    answers = { whats_new: null, whats_new_pulls: TICKS_VIEW };
    await draw();
    expect(cardOf("learned-whats-new")).toBeNull();
    expect(cardOf("learned-whats-new-ticks")).not.toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    answers = { whats_new: null, whats_new_pulls: null };
    await draw();
    expect(container.textContent).toBe("");
  });

  it("forgets and pauses only the loop its card is about, and asks in that card's words", async () => {
    await draw();
    const ticks = cardOf("learned-whats-new-ticks")!;
    await press(button(ticks, "More"));
    await press(button(ticks, "Forget"));
    expect(ticks.textContent).toContain(TICKS.forgetAsk("whats_new.pulls"));
    expect(cardOf("learned-whats-new")!.textContent).not.toContain(LINES.forgetAsk("whats_new.line"));
    await press([...ticks.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Forget").at(-1)!);
    await flush();
    expect(posts).toEqual([{ loop: "whats_new_pulls", body: expect.objectContaining({ op: "forget", scope: "whats_new.pulls" }) }]);
    expect(ticks.textContent).toContain(TICKS.forgotten);
    // The menu of the card above pauses learning from edits, and says so.
    const lines = cardOf("learned-whats-new")!;
    await press(lines.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!);
    await press(button(lines, LINES.pause));
    await flush();
    expect(posts.at(-1)).toEqual({ loop: "whats_new", body: { op: "pause" } });
  });

  it("gives a member the rules and no controls", async () => {
    answers = { whats_new: { ...LINES_VIEW, role: "member" }, whats_new_pulls: { ...TICKS_VIEW, role: "member" } };
    await draw();
    for (const [id, words, rule] of [
      ["learned-whats-new", LINES, "Say what it saves people."],
      ["learned-whats-new-ticks", TICKS, "Leave out what only staff see."],
    ] as const) {
      const el = cardOf(id)!;
      expect(el.textContent).toContain(rule);
      expect(el.textContent).toContain(words.memberLine);
      expect(el.querySelectorAll("button")).toHaveLength(0);
    }
  });
});
