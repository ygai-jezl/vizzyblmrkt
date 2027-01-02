// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_LIST } from "@/lib/crm/paste/publicLists";
import type { SheetPart } from "@/lib/crm/paste/sheet";
import { afterLine, partLine, SHEET_WORDS } from "@/lib/crm/paste/sheetWords";
import { PASTE_BOARD_WORDS, PASTE_MESSAGES, PASTE_WORDS } from "@/lib/crm/paste/words";
import { PasteListSheet } from "./PasteListSheet";
import { sheetSource } from "./pasteApi";

// Paste a list on a picked Google Sheet (isPickSheetEnabled): one card for each 50 rows, and the way on
// to the next ones. Every firm, file and account is made up.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHEET = { connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", fileId: "1MadeUpInvestorSheet00", name: "Investors to ask" };
const READ = "/api/admin/audience/paste/sheet";
const BOARD = { stages: [{ optionId: "opt_research", label: "Research" }, { optionId: "opt_contacts", label: "Contacted" }], first: "opt_research" };

/** What reading a part answers: a card with one firm for its first row, or nothing to add. */
const card = (part: SheetPart) => ({
  batch: {
    id: `aa_${String(part.first).padStart(32, "0")}`,
    rev: 1,
    expiresAt: "2026-12-11T10:00:00.000Z",
    source: SHEET.name,
    rows: [{ row: part.first, kind: "company", name: `Firm ${part.first}`, contact: `firm${part.first}.example`, fields: 1, here: false }],
    counts: { read: 1, people: 0, companies: 1, left: 0, already: 0 },
    columns: { read: [], left: [] },
    notes: [],
    keep: { items: [], budget: { person: { live: 0, adds: 0, limit: 100 }, company: { live: 0, adds: 0, limit: 100 } }, fills: { people: 0, companies: 0, values: 0 }, linkedinOnly: 0, cut: false, notes: [] },
  },
  skipped: [],
  warning: null,
  part,
});
const nothing = (part: SheetPart) => ({ batch: null, skipped: [{ row: part.first, reason: "in_companies" }], warning: null, part, error: "nothing_to_add" });
const FIRST = { first: 2, last: 51, left: 62 };
const SECOND = { first: 52, last: 101, left: 12 };
const THIRD = { first: 102, last: 113, left: 0 };
const ADDED = { added: { people: 0, companies: 1 }, already: { people: 0, companies: 0 }, fieldsNotSaved: 0 };

let root: Root;
let reads: Array<Record<string, unknown>>;
/** What each read answers in turn, and every add. */
let answers: Array<{ status?: number; body: unknown }>;
let add: { status?: number; body: unknown };
const onClose = vi.fn();
const onAdded = vi.fn();
beforeEach(() => {
  reads = [];
  answers = [];
  add = { body: ADDED };
  vi.clearAllMocks();
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const reading = path === READ;
    if (reading) reads.push(JSON.parse(String(init.body)));
    const a = reading ? answers.shift() : path.includes("/paste/aa_") ? add : null;
    if (!a) throw new Error(`nothing answers ${path}`);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const show = async (over: Partial<Parameters<typeof PasteListSheet>[0]> = {}) => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(PasteListSheet, { open: true, keepAll: true, sheet: SHEET, investors: true, board: BOARD, boardStart: BOARD.first, onClose, onAdded, ...over })));
};
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const text = () => dialog().textContent ?? "";
const buttons = () => [...dialog().querySelectorAll("button")].map((b) => b.textContent).filter((t) => t !== "✕");
const press = async (name: string) => {
  const b = [...dialog().querySelectorAll("button")].find((x) => x.textContent === name);
  if (!b) throw new Error(`no button ${name}: ${buttons().join(", ")}`);
  await act(async () => {
    b.focus();
    b.click();
  });
};
/** Someone on a keyboard is still in the sheet. */
const inside = () => dialog().contains(document.activeElement);

describe("a picked Google Sheet", () => {
  it("opens on its name in place of the box, with where it's from filled in, and the keyboard in it", async () => {
    await show();
    expect(dialog().getAttribute("aria-label")).toBe(SHEET_WORDS.title);
    for (const words of [SHEET_WORDS.lead, SHEET.name, PASTE_WORDS.sourceLabel, PASTE_BOARD_WORDS.label]) expect(text()).toContain(words);
    expect(document.querySelector<HTMLInputElement>("#paste-source")!.value).toBe(SHEET.name);
    expect([document.querySelector("#paste-rows"), text().includes(PUBLIC_LIST.summary), text().includes(PASTE_WORDS.rowsHint)]).toEqual([null, false, false]);
    expect(inside()).toBe(true);
    expect(reads).toEqual([]);
  });

  it("reads its rows part by part, a card for each, until there are none left", async () => {
    answers = [{ status: 201, body: card(FIRST) }, { status: 201, body: card(SECOND) }, { status: 201, body: card(THIRD) }];
    await show();
    const asked = (after: number) => ({ connectionId: SHEET.connectionId, fileId: SHEET.fileId, after, source: SHEET.name, board: { stage: BOARD.first }, investors: true });
    await press(PASTE_WORDS.read);
    expect(reads).toEqual([asked(0)]);
    expect(text()).toContain("Rows 2 to 51 of the sheet. 62 more after these.");
    expect(text()).toContain("Read 1 row");
    await press("Add 1 firm");
    expect(buttons()).toEqual(["Next 50 rows", PASTE_WORDS.done]);
    expect(inside()).toBe(true);
    await press("Next 50 rows");
    expect(reads[1]).toEqual(asked(51));
    expect(text()).toContain(partLine(SECOND));
    await press("Add 1 firm");
    await press("Last 12 rows");
    expect(reads[2]).toEqual(asked(101));
    expect(text()).toContain("Rows 102 to 113 of the sheet, the last ones.");
    await press("Add 1 firm");
    expect(buttons()).toEqual([PASTE_WORDS.done]);
    await press(PASTE_WORDS.done);
    // The lists behind it hear of the firms of every part, once.
    expect(onAdded.mock.calls).toEqual([[["firm2.example", "firm52.example", "firm102.example"]]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("goes on past rows that have nothing to add, saying which they were and why", async () => {
    answers = [{ body: nothing(FIRST) }, { body: nothing({ first: 52, last: 52, left: 0 }) }];
    await show();
    await press(PASTE_WORDS.read);
    expect(text()).toContain(PASTE_MESSAGES.nothing_to_add);
    expect(text()).toContain(partLine(FIRST));
    expect(text()).toContain("Row 2: Already in Companies");
    expect(buttons()).toEqual(["Next 50 rows", PASTE_WORDS.done]);
    await press("Next 50 rows");
    expect(reads.map((r) => r.after)).toEqual([0, 51]);
    expect(text()).toContain("Row 52 of the sheet, the last one.");
    expect(buttons()).toEqual([PASTE_WORDS.done]);
    await press(PASTE_WORDS.done);
    expect([onAdded.mock.calls.length, onClose.mock.calls.length]).toEqual([0, 1]);
  });

  it("passes over the rows of a card that is dismissed, and goes on to the ones after it", async () => {
    answers = [{ status: 201, body: card(FIRST) }, { status: 201, body: card(THIRD) }];
    add = { body: { dismissed: true } };
    await show();
    await press(PASTE_WORDS.read);
    await press("Dismiss");
    expect(text()).toContain(afterLine(51));
    expect(inside()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    await press(PASTE_WORDS.read);
    expect(reads.map((r) => r.after)).toEqual([0, 51]);
    // With none after it, there is nothing to go on to.
    await press("Dismiss");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says why the next rows can't be read, and tries them again from the same row", async () => {
    answers = [{ status: 201, body: card(FIRST) }, { status: 409, body: { error: "drive_signin_ended", message: "Google ended this sign in." } }, { status: 429, body: { error: "rate_limited" } }, { status: 201, body: card(SECOND) }];
    await show();
    await act(async () => {
      const from = document.querySelector<HTMLInputElement>("#paste-source")!;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(from), "value")!.set!.call(from, "A friend's sheet");
      from.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(PASTE_WORDS.read);
    await press("Add 1 firm");
    await press("Next 50 rows");
    expect(text()).toContain("Google ended this sign in.");
    expect(text()).toContain(afterLine(51));
    expect(inside()).toBe(true);
    await press(PASTE_WORDS.read);
    expect(text()).toContain(PASTE_MESSAGES.rate_limited);
    await press(PASTE_WORDS.read);
    expect(reads.map((r) => [r.after, r.source])).toEqual([[0, "A friend's sheet"], [51, "A friend's sheet"], [51, "A friend's sheet"], [51, "A friend's sheet"]]);
    expect(text()).toContain(partLine(SECOND));
  });

  it("reads the same rows again when their card is gone, so none are passed over", async () => {
    answers = [{ status: 201, body: card(FIRST) }, { status: 201, body: card(FIRST) }];
    add = { status: 404, body: { error: "paste_gone" } };
    await show();
    await press(PASTE_WORDS.read);
    await press("Add 1 firm");
    expect(text()).toContain(PASTE_MESSAGES.paste_gone);
    await press(PASTE_WORDS.read);
    expect(reads.map((r) => r.after)).toEqual([0, 0]);
  });

  it("needs to know where it's from, as a paste does", async () => {
    await show({ sheet: { ...SHEET, name: " " } });
    await press(PASTE_WORDS.read);
    expect(text()).toContain(PASTE_MESSAGES.source_needed);
    expect(reads).toEqual([]);
  });

  it("takes as much of a long name as where it's from can hold", () => {
    expect(sheetSource({ ...SHEET, name: "  Investors\n to ask " })).toBe("Investors to ask");
    expect(sheetSource({ ...SHEET, name: "a".repeat(100) })).toBe("a".repeat(80));
    // Never half of an emoji.
    expect(sheetSource({ ...SHEET, name: `${"a".repeat(79)}🌱` })).toBe("a".repeat(79));
  });
});
