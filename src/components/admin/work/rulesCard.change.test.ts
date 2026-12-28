// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuleRow, RulesView } from "@/lib/work/rules/service";
import { WORK_MESSAGES } from "@/lib/work/words";
import { typedAgain } from "@/lib/work/rules/words";

/** Pressing the rules card's buttons: what is sent, what is said, and where the keyboard goes. Made-up rules. */
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }), usePathname: () => "/admin/work/log" }));
const { RulesCard } = await import("./RulesCard");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASKS = "Your coding agents would stop asking before they push.";
const row = (n: number, over: Partial<RuleRow> = {}): RuleRow => ({ id: `wr_${"abcdefgh"[n]!.repeat(20)}`, words: `Rule ${n}.`, state: "suggested", asks: null, about: "Offered on 27 Dec by a coding agent.", toRepo: false, rev: "rev-1", ...over });
const view = (over: Partial<RulesView> = {}): RulesView => ({ suggested: [], kept: [], decides: true, unread: false, learned: null, ...over });

let container: HTMLDivElement;
let root: Root;
let sent: Array<{ id: string; body: Record<string, unknown> }>;
let answers: Array<{ status: number; body: unknown }>;
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  sent = [];
  answers = [];
  refresh.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ id: decodeURIComponent(String(url).split("/").pop()!), body: JSON.parse(String(init.body)) as Record<string, unknown> });
      const a = answers.shift()!;
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const draw = (v: RulesView) => act(async () => root.render(createElement(RulesCard, { view: v })));
const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent === name)!;
/** Press it from the keyboard's place, and let a closing dialog hand the focus on. */
const press = async (name: string, within?: ParentNode) => {
  await act(async () => {
    const b = button(name, within);
    b.focus();
    b.click();
  });
  await act(async () => new Promise((r) => setTimeout(r, 20)));
};
const type = (words: string) =>
  act(async () => {
    const box = container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
const line = () => container.querySelector<HTMLElement>('[role="status"]')!;

describe("a change on the rules card", () => {
  it("says what happened and takes the keyboard there, the first time too", async () => {
    await draw(view({ suggested: [row(1), row(2)] }));
    expect(line().className).toBe("sr-only");
    answers.push({ status: 200, body: { rule: row(1, { state: "kept", rev: "rev-2" }) } });
    await press("Keep");
    expect(sent).toEqual([{ id: row(1).id, body: { op: "keep", rev: "rev-1" } }]);
    expect(line().textContent).toBe("Kept. Your coding agents read it from their next chat.");
    expect(document.activeElement).toBe(line());
    answers.push({ status: 200, body: { rule: row(2, { state: "dropped", rev: "rev-2" }) } });
    await press("Drop");
    expect(line().textContent).toBe("Dropped. Undo puts it back.");
    expect(document.activeElement).toBe(line());
  });

  it("keeps a labelled rule only after the confirm, and the keyboard ends on what happened", async () => {
    await draw(view({ suggested: [row(1, { asks: ASKS })] }));
    await press("Keep…");
    expect(sent).toEqual([]);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(ASKS);
    answers.push({ status: 200, body: { rule: row(1, { asks: ASKS, state: "kept", rev: "rev-2" }) } });
    await press("Keep this rule", dialog);
    expect(sent).toEqual([{ id: row(1).id, body: { op: "keep", rev: "rev-1", confirm: true } }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(line());
  });

  it("goes back to Edit after an edit", async () => {
    await draw(view({ kept: [row(1, { state: "kept" })] }));
    await press("Edit");
    expect(document.activeElement).toBe(container.querySelector("textarea"));
    await type("Rule 1, better.");
    answers.push({ status: 200, body: { rule: row(1, { state: "kept", words: "Rule 1, better.", rev: "rev-2" }) } });
    await press("Save");
    expect(line().textContent).toBe("Saved.");
    expect(document.activeElement).toBe(button("Edit"));
  });

  it("never saves over a change made while the form was open: it says so, and Edit still has what was typed", async () => {
    await draw(view({ kept: [row(1, { state: "kept" })] }));
    await press("Edit");
    await type("My words.");
    // The page is read again under the open form, with someone else's words.
    const theirs = row(1, { state: "kept", words: "Their words.", rev: "rev-2" });
    await draw(view({ kept: [theirs] }));
    answers.push({ status: 409, body: { error: "rule_changed", message: WORK_MESSAGES.rule_changed } });
    await press("Save");
    expect(sent[0]!.body).toEqual({ op: "edit", rev: "rev-1", words: "My words." });
    expect(line().textContent).toBe(WORK_MESSAGES.rule_changed);
    expect(document.activeElement).toBe(line());
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.textContent).toContain("Their words.");
    await press("Edit");
    expect(container.querySelector("textarea")!.value).toBe("My words.");
    expect(container.textContent).toContain(typedAgain("Their words."));
    answers.push({ status: 200, body: { rule: row(1, { state: "kept", words: "My words.", rev: "rev-3" }) } });
    await press("Save");
    expect(sent[1]!.body).toEqual({ op: "edit", rev: "rev-2", words: "My words." });
  });

  it("lets the typed words go on Cancel", async () => {
    await draw(view({ kept: [row(1, { state: "kept" })] }));
    await press("Edit");
    await type("My words.");
    answers.push({ status: 409, body: { error: "rule_changed", message: WORK_MESSAGES.rule_changed } });
    await press("Save");
    await press("Edit");
    await press("Cancel");
    await press("Edit");
    expect(container.querySelector("textarea")!.value).toBe("Rule 1.");
  });

  it("still says a rule is gone once its row has left", async () => {
    await draw(view({ suggested: [row(1)] }));
    answers.push({ status: 404, body: { error: "rule_missing", message: WORK_MESSAGES.rule_missing } });
    await press("Keep");
    await draw(view());
    expect(container.textContent).not.toContain("Rule 1.");
    expect(line().textContent).toBe(WORK_MESSAGES.rule_missing);
    expect(document.activeElement).toBe(line());
  });

  it("puts a rule that held in the repo, and Undo keeps it here again", async () => {
    await draw(view({ learned: { paused: false, read: "Read 9 chats on 4 Jan." }, kept: [row(1, { state: "kept", toRepo: true })] }));
    answers.push({ status: 200, body: { rule: row(1, { state: "in_repo", rev: "rev-2" }) } });
    await press("In the repo");
    expect(sent).toEqual([{ id: row(1).id, body: { op: "in_repo", rev: "rev-1" } }]);
    expect(line().textContent).toBe("Work stops sending it. Undo puts it back.");
    expect(document.activeElement).toBe(line());
    expect(container.textContent).toContain("In the repo. Work stops sending it.");
    answers.push({ status: 200, body: { rule: row(1, { state: "kept", rev: "rev-3" }) } });
    await press("Undo");
    expect(sent[1]!.body).toEqual({ op: "undo", rev: "rev-2" });
    expect(button("Edit")).toBeTruthy();
  });

  it("closes the menu on Escape and gives the keyboard back to its button", async () => {
    await draw(view({ learned: { paused: false, read: "Read 9 chats on 4 Jan." } }));
    const more = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    await act(async () => more.click());
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.focus();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("pauses from the menu and resumes from the line that says so", async () => {
    const learned = { paused: false, read: "Read 9 chats on 4 Jan." };
    await draw(view({ learned, kept: [row(1, { state: "kept" })] }));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click());
    answers.push({ status: 200, body: { paused: true } });
    await press(" Pause learning from sessions");
    expect(sent).toEqual([{ id: "learning", body: { op: "pause" } }]);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(line().textContent).toBe("Paused.");
    expect(document.activeElement).toBe(line());
    expect(refresh).toHaveBeenCalledTimes(1);
    await draw(view({ learned: { ...learned, paused: true }, kept: [row(1, { state: "kept" })] }));
    expect(container.textContent).toContain("Learning is paused.");
    answers.push({ status: 403, body: { error: "rules_pause_admins", message: WORK_MESSAGES.rules_pause_admins } });
    await press("Resume");
    expect(sent[1]).toEqual({ id: "learning", body: { op: "resume" } });
    expect(line().textContent).toBe(WORK_MESSAGES.rules_pause_admins);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
