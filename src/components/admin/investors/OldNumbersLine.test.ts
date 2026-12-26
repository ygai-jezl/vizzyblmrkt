// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTRO_WORDS } from "@/lib/raise/said/words";
import type { BoardAnswer, BoardCard, BoardColumn } from "./investorsApi";

// Whose intro drafts say an old number, on the investor board. Made-up people.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { OldNumbersLine } = await import("./OldNumbersLine");

const card = (name: string): BoardCard => ({ id: `ct_${name.toLowerCase()}`, name, email: null, firm: null, tier: null, nextStepDate: null, lastTouch: null, stageOptionId: null, passReason: null, due: [], quietDays: null, followUp: false });
const column = (role: BoardColumn["role"], names: string[]): BoardColumn => ({ optionId: `opt_${role}`, label: role, preset: null, role, count: names.length, capped: false, cards: names.map(card) });
type Board = Pick<BoardAnswer, "columns" | "oldNumbers">;
const NAMES = ["Maya", "Tom", "Ana", "Kim", "Lee", "Priya", "Sam"];
const board = (people: string[], over: Partial<Board> = {}): Board => ({
  columns: [column("open", NAMES.slice(0, 3)), column("active", NAMES.slice(3)), column("passed", ["Zed"])],
  oldNumbers: { people: people.map((n) => `ct_${n.toLowerCase()}`), gone: [], unchecked: false },
  ...over,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const show = (b: Board) => act(async () => root.render(createElement(OldNumbersLine, { board: b, titleOf: (c: BoardCard) => c.name! })));

describe("the line", () => {
  it("names each person, linked to the Intro panel on their page", async () => {
    await show(board(["Maya", "Tom", "Kim"]));
    expect(host.textContent).toBe(`${INTRO_WORDS.oldNumbersBoard(3)} Maya, Tom and Kim.`);
    expect([...host.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/admin/crm/people/ct_maya#intro", "/admin/crm/people/ct_tom#intro", "/admin/crm/people/ct_kim#intro"]);
    await show(board(["Maya"]));
    expect(host.textContent).toBe(`${INTRO_WORDS.oldNumbersBoard(1)} Maya.`);
  });

  it("isn't there with none, for a member, or once the one named has moved to Passed", async () => {
    await show(board([]));
    expect(host.innerHTML).toBe("");
    await show(board([], { oldNumbers: undefined }));
    expect(host.innerHTML).toBe("");
    await show(board(["Zed"]));
    expect(host.innerHTML).toBe("");
  });

  it("shows five names, and the rest on Show more", async () => {
    await show(board(NAMES));
    expect(host.textContent).toBe(`${INTRO_WORDS.oldNumbersBoard(7)} Maya, Tom, Ana, Kim, Lee ${INTRO_WORDS.oldNumbersMore(2)}`);
    await act(async () => host.querySelector("button")!.click());
    expect(host.textContent).toBe(`${INTRO_WORDS.oldNumbersBoard(7)} Maya, Tom, Ana, Kim, Lee, Priya and Sam. ${INTRO_WORDS.oldNumbersFewer}`);
    // The same button, so whoever pressed it with the keyboard stays where they were.
    await act(async () => host.querySelector("button")!.click());
    expect(host.querySelectorAll("a")).toHaveLength(5);
  });

  it("names whose deck was deleted on a line of its own, and people in a stage no longer in use", async () => {
    await show(board(["Maya"], { columns: [column("open", ["Maya"]), column("archived", ["Tom"])], oldNumbers: { people: ["ct_maya"], gone: ["ct_tom"], unchecked: false } }));
    expect(host.textContent).toBe(`${INTRO_WORDS.oldNumbersBoard(1)} Maya.${INTRO_WORDS.goneBoard(1)} Tom.`);
  });

  it("says when the decks couldn't be read, beside whoever is known", async () => {
    await show(board([], { oldNumbers: { people: [], gone: [], unchecked: true } }));
    expect(host.textContent).toBe(INTRO_WORDS.boardUnchecked);
    await show(board([], { oldNumbers: { people: ["ct_maya"], gone: [], unchecked: true } }));
    expect(host.textContent).toBe(`${INTRO_WORDS.oldNumbersBoard(1)} Maya.${INTRO_WORDS.boardUnchecked}`);
  });
});
