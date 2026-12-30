// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QUIET_WORDS } from "@/lib/raise/pipeline/words";
import type { BoardAnswer } from "./investorsApi";
import { QuietAfter } from "./QuietAfter";

// The board's Quiet after, as an admin changes it.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const board = (over: Partial<BoardAnswer> = {}) => ({ quietAfterDays: 14, quietChoices: [7, 14, 21, 30], ...over }) as BoardAnswer;
let container: HTMLDivElement;
let root: Root;
let sent: Array<[string, string | undefined, unknown]>;
let answer: { status: number; body: unknown };
const onChanged = vi.fn();
const text = () => container.textContent ?? "";
const picker = () => container.querySelector("select");
const draw = (b: BoardAnswer) => act(async () => root.render(createElement(QuietAfter, { board: b, onChanged })));
const pick = (days: number) =>
  act(async () => {
    const el = picker()!;
    el.value = String(days);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });

beforeEach(() => {
  sent = [];
  answer = { status: 200, body: { ok: true, quietAfterDays: 21, cleared: 3 } };
  onChanged.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push([url, init.method, JSON.parse(String(init.body))]);
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Quiet after", () => {
  it("shows the brand's number and the four it can be, by its label", async () => {
    await draw(board());
    expect(picker()!.value).toBe("14");
    expect(picker()!.labels![0]!.textContent).toContain("Quiet after");
    expect([...picker()!.options].map((o) => o.textContent)).toEqual(["7 days", "14 days", "21 days", "30 days"]);
  });

  it("isn't there for a member, or with the switch off", async () => {
    await draw(board({ quietChoices: undefined }));
    expect(text()).toBe("");
  });

  it("saves a pick from the number shown, says what it cleared and loads the board again", async () => {
    await draw(board());
    await pick(21);
    expect(sent).toEqual([["/api/admin/raise/pipeline/quiet-after", "PUT", { from: 14, to: 21 }]]);
    expect(text()).toContain("Quiet after 21 days, for your whole team. 3 follow-ups that came up sooner were cleared from Review.");
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(picker()!.value).toBe("21");
    // The board as it was loaded says what it is from then on.
    await draw(board({ quietAfterDays: 30 }));
    expect(picker()!.value).toBe("30");
  });

  it("changes it again from the new number before the board is loaded, and stays there when a card is moved", async () => {
    const b = board({ quietOffer: { dismissed: 8, of: 10, to: 21 } });
    await draw(b);
    await pick(21);
    await pick(14);
    expect(sent.map((s) => s[2])).toEqual([{ from: 14, to: 21 }, { from: 21, to: 14 }]);
    await pick(30);
    // A moved card is a new board with the same choices: neither the old number nor the answered offer comes back.
    await draw({ ...b });
    expect(picker()!.value).toBe("30");
    expect(container.querySelectorAll("button")).toHaveLength(0);
    // One that couldn't be saved goes back to the last that was.
    answer = { status: 503, body: { error: "not_saved", message: QUIET_WORDS.failed } };
    await pick(7);
    expect(picker()!.value).toBe("30");
  });

  it("shows the newest pick when an earlier load lands while it is being saved", async () => {
    await draw(board());
    await pick(21);
    let land = () => {};
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => new Promise((done) => {
      sent.push([url, init.method, JSON.parse(String(init.body))]);
      land = () => done(new Response(JSON.stringify({ ok: true, cleared: 0 }), { status: 200, headers: { "content-type": "application/json" } }));
    })));
    await pick(30);
    await draw(board({ quietAfterDays: 21 }));
    await act(async () => land());
    expect(text()).toContain("Quiet after 30 days");
    expect(picker()!.value).toBe("30");
    await pick(7);
    expect(sent.at(-1)![2]).toEqual({ from: 30, to: 7 });
    await act(async () => land());
  });

  it("offers the next number up with its count, takes it, and keeps it as it is", async () => {
    const offered = () => board({ quietOffer: { dismissed: 8, of: 10, to: 21 } });
    const labels = () => [...container.querySelectorAll("button")].map((b) => b.textContent);
    const press = (label: string) => act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
    await draw(offered());
    expect(text()).toContain("Your team dismissed 8 of the last 10 follow-ups for someone quiet. Use 21 days?");
    expect(labels()).toEqual(["Use 21 days", "Keep 14 days"]);
    await press("Use 21 days");
    expect(sent.at(-1)).toEqual(["/api/admin/raise/pipeline/quiet-after", "PUT", { from: 14, to: 21 }]);
    expect(labels()).toEqual([]);
    expect(picker()!.value).toBe("21");

    answer = { status: 200, body: { ok: true } };
    await draw(offered());
    await press("Keep 14 days");
    expect(sent.at(-1)).toEqual(["/api/admin/raise/pipeline/quiet-after", "POST", { from: 14, to: 21 }]);
    expect(text()).toContain("Still 14 days. YouGrow won't ask again until your team has answered 10 more.");
    expect(labels()).toEqual([]);
    expect(picker()!.value).toBe("14");
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("goes back to the number shown when it couldn't save, and loads the board when someone else changed it", async () => {
    await draw(board());
    answer = { status: 503, body: { error: "not_saved", message: QUIET_WORDS.failed } };
    await pick(30);
    expect(text()).toContain(QUIET_WORDS.failed);
    expect(picker()!.value).toBe("14");
    expect(onChanged).not.toHaveBeenCalled();
    answer = { status: 409, body: { error: "changed", message: QUIET_WORDS.changed } };
    await pick(30);
    expect(text()).toContain(QUIET_WORDS.changed);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});
