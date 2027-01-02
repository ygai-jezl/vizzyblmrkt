// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withNobody } from "@/lib/raise/find/onBoard";
import { FIND_MESSAGES, FIND_WORDS, elsewhereLine, nobodyLine, placedLine, showingFirms, startLine, worksThere } from "@/lib/raise/find/words";
import { BOARD_WORDS } from "@/lib/raise/pipeline/words";
import { BOARD_IDS, linkedinSearch, type FoundFirm } from "./findApi";
import { boardErrorText, type BoardAnswer, type BoardCard } from "./investorsApi";

// A person at each firm found, on the board: the line, the list and what each press does. Every firm
// and person here is made up.
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { InvestorBoard } = await import("./InvestorBoard");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOARD = "GET /api/admin/raise/pipeline/board";
const MOVE = "POST /api/admin/raise/pipeline/move";
const FIRMS = "GET /api/admin/raise/investors/people";
const ADD = "POST /api/admin/raise/investors/people";
const FIND = "GET /api/admin/raise/investors";

const card = (id: string, name: string, firm: string | null, stage = "opt_research"): BoardCard => ({
  id,
  name,
  email: null,
  firm,
  tier: null,
  nextStepDate: null,
  lastTouch: null,
  stageOptionId: stage,
  passReason: null,
  due: [],
  quietDays: null,
  followUp: false,
});
const column = (optionId: string, label: string, all: BoardCard[]): BoardAnswer["columns"][number] => {
  const cards = all.filter((c) => c.stageOptionId === optionId);
  return { optionId, label, preset: null, role: "open", count: cards.length, capped: false, cards };
};
const board = (cards: BoardCard[] = [], over: Partial<BoardAnswer> = {}): BoardAnswer => ({
  setUp: true,
  kinds: ["raising"],
  kind: "raising",
  tab: "Investors",
  noun: { one: "investor", many: "investors" },
  today: "2026-12-25",
  quietAfterDays: 14,
  canMove: true,
  followUps: true,
  fields: { stage: { id: "fld_stage", label: "Stage" } },
  reasonOptions: [],
  columns: [column("opt_research", "Research", cards), column("opt_contacted", "Contacted", cards)],
  totals: { people: cards.length, quiet: 0, nextStepPast: 0, capped: false },
  ...over,
});
const firm = (name: string, over: Partial<FoundFirm> = {}): FoundFirm => ({
  companyId: `co_${name.toLowerCase().replace(/[^a-z]+/g, "_")}`,
  name,
  place: "Prague, Czechia",
  investsAt: "Seed, Series A",
  profile: `https://finder.example/${name.split(" ")[0]!.toLowerCase()}`,
  people: [],
  more: 0,
  ...over,
});
const LARCH = firm("Larch Capital");
const TEAL = firm("Teal Ventures");
const MOSS = firm("Moss Partners", { people: [{ id: "ct_jo", name: "Jo Example" }], profile: null });
const many = (n: number) => Array.from({ length: n }, (_, i) => firm(`Fund ${String.fromCharCode(65 + i)}`));
const list = (firms: FoundFirm[], total = firms.length) => ({ show: true, firms, total, added: total, stage: "Research" });
const added = (id: string, name: string, over: Record<string, unknown> = {}) => ({ outcome: "added", person: { id, name }, stage: "Research", intro: true, ...over });
const refused = (error: keyof typeof FIND_MESSAGES, personId?: string) => ({ error, message: FIND_MESSAGES[error], ...(personId ? { personId } : {}) });
const DOWN = { status: 500, body: { error: "failed" } };

let root: Root | null = null;
let host: HTMLElement;
let calls: Array<{ key: string; body: unknown }>;
let answers: Record<string, { status?: number; body: unknown }>;
/** Requests that wait for their answer, by what they ask for, in the order they were sent. */
let held: Record<string, Array<(body: unknown, status?: number) => Promise<void>>>;
const hold = (key: string): (typeof held)[string] => (held[key] = []);

beforeEach(() => {
  calls = [];
  held = {};
  answers = { [BOARD]: { body: board() }, [FIRMS]: { body: list([LARCH, TEAL, MOSS]) }, [FIND]: { body: { show: "nothing" } } };
  vi.stubGlobal("fetch", (path: string, init: RequestInit = {}) => {
    const key = `${init.method ?? "GET"} ${path}`;
    calls.push({ key, body: init.body ? JSON.parse(init.body as string) : null });
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const waits = held[key];
    if (waits) return new Promise<Response>((done) => waits.push((body, status) => act(async () => done(reply(body, status)))));
    const a = answers[key] ?? { status: 404, body: { error: "not_found" } };
    return Promise.resolve(reply(a.body, a.status));
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

type Props = Parameters<typeof InvestorBoard>[0];
const draw = (over: Props = {}) => act(async () => root!.render(createElement(InvestorBoard, { onPaste: () => {}, onFound: () => {}, atFirms: true, ...over })));
const show = async (over: Props = {}) => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await draw(over);
};
/** The board, with the list open on it. */
const open = async (over: Props = {}) => {
  await show(over);
  await press(FIND_WORDS.addPeople);
};
const text = () => host.textContent ?? "";
const asked = (key: string) => calls.filter((c) => c.key === key);
const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string, within: ParentNode = host) => {
  const b = button(name, within);
  if (!b) throw new Error(`no button ${name}`);
  await act(async () => {
    b.focus();
    b.click();
  });
};
const panel = () => host.querySelector<HTMLElement>(`section[aria-label="${FIND_WORDS.atEach}"]`);
const rows = () => [...host.querySelectorAll<HTMLElement>(`section[aria-label="${FIND_WORDS.atEach}"] > ul > li`)];
const names = () => rows().map((li) => li.querySelector("p > span")?.textContent);
/** A firm's own row in the list. */
const row = (name: string) => {
  const li = rows().find((x) => x.querySelector("p > span")?.textContent === name);
  if (!li) throw new Error(`no row for ${name}`);
  return li;
};
const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
/** As someone at the keyboard does it. */
const type = (name: string, values: Record<string, string>) =>
  act(async () => {
    for (const [field, value] of Object.entries(values)) {
      const el = row(name).querySelector<HTMLInputElement>(`input[name="${field}"]`)!;
      el.focus();
      setValue.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
/** What is typed at a firm. */
const typed = (name: string) => Object.fromEntries([...row(name).querySelectorAll("input")].map((el) => [el.name, el.value]));
const ANA = { firstName: "Ana", lastName: "Example", reach: "linkedin.com/in/ana-example" };
const links = (within: ParentNode = host) => Object.fromEntries([...within.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]));
/** What is read out as it changes. */
const live = (within: ParentNode) => [...within.querySelectorAll('[aria-live="polite"]')].map((x) => x.textContent).join("");
/** Move a card with its Move to menu, as the keyboard does. */
const moveTo = (name: string, stage: string) => press(stage, host.querySelector(`summary[aria-label="${BOARD_WORDS.moveTo}: ${name}"]`)!.closest("li")!);
/** The people in each column. */
const columns = () => Object.fromEntries([...host.querySelectorAll("h3")].filter((h) => !panel()?.contains(h)).map((h) => [h.textContent, [...h.closest("section, div:has(> ul)")!.querySelectorAll("a")].map((a) => a.textContent)]));

describe("the line on the board", () => {
  it("counts the firms that wait, but not one someone on the board already names", async () => {
    await show();
    expect(text()).toContain(nobodyLine(3));
    act(() => root?.unmount());
    answers[BOARD] = { body: board([card("ct_1", "Sam Example", " larch capital ")]) };
    await show();
    expect(text()).toContain(nobodyLine(2));
  });

  it("asks for nothing while it is off, and isn't there with no firm waiting, a board not set up for raising or a funding board", async () => {
    await show({ atFirms: false });
    expect(asked(FIRMS)).toEqual([]);
    expect(button(FIND_WORDS.addPeople)).toBeUndefined();
    for (const [key, answer] of [
      [FIRMS, { body: list([]) }],
      [FIRMS, { body: { show: false } }],
      [BOARD, { body: board([], { kinds: ["funding"], kind: "funding" }) }],
    ] as const) {
      act(() => root?.unmount());
      const before = answers[key]!;
      answers[key] = answer;
      await show();
      expect(button(FIND_WORDS.addPeople)).toBeUndefined();
      expect(button(FIND_WORDS.tryAgain)).toBeUndefined();
      answers[key] = before;
    }
  });

  it("says when the firms couldn't be read, never that none waits, and reads them again on Try again", async () => {
    answers[FIRMS] = DOWN;
    await show();
    expect(live(host)).toBe(FIND_MESSAGES.firms_not_loaded);
    hold(FIRMS);
    await press(FIND_WORDS.tryAgain);
    expect(live(host)).toBe(FIND_WORDS.loading);
    await press(FIND_WORDS.tryAgain);
    expect(held[FIRMS]).toHaveLength(1);
    await held[FIRMS]![0]!(DOWN.body, 500);
    expect(live(host)).toBe(FIND_MESSAGES.firms_not_loaded);
    await press(FIND_WORDS.tryAgain);
    await held[FIRMS]![1]!(list([LARCH]));
    // The same button, with what it does now.
    expect(live(host)).toBe(nobodyLine(1));
    expect(document.activeElement).toBe(button(FIND_WORDS.addPeople));
  });

  it("goes when none waits after all, and the board's own button has the focus", async () => {
    answers[FIRMS] = DOWN;
    await show();
    answers[FIRMS] = { body: list([]) };
    await press(FIND_WORDS.tryAgain);
    expect(live(host)).toBe("");
    expect(document.activeElement?.id).toBe(BOARD_IDS.paste);
  });

  it("keeps to the firms it knows of when they can't be read again", async () => {
    await show({ addedFirms: [] });
    answers[FIRMS] = DOWN;
    await draw({ addedFirms: ["fern-fund.example"] });
    expect(live(host)).toBe(nobodyLine(3));
  });
});

describe("the list", () => {
  it("opens in the line's place, loaded again, with each firm's facts and its links out", async () => {
    await open();
    expect(text()).not.toContain(nobodyLine(3));
    expect(asked(FIRMS)).toHaveLength(2);
    expect(text()).toContain(startLine("Research"));
    expect(row("Larch Capital").textContent).toContain("Prague, Czechia · Seed, Series A");
    expect(links(row("Larch Capital"))).toEqual({ [FIND_WORDS.profile]: LARCH.profile, [FIND_WORDS.lookOnLinkedIn]: linkedinSearch("Larch Capital") });
    for (const a of row("Larch Capital").querySelectorAll("a")) expect([a.target, a.rel]).toEqual(["_blank", "noopener noreferrer"]);
  });

  it("looks on LinkedIn's own site, for the whole name, whatever is in it", () => {
    for (const name of ["Fern & Co", "L'Été Capital #1", "Ärger+Söhne 100% / Fonds?x=1&y=2", "صندوق الأرز", "https://elsewhere.example/?a=b"]) {
      const u = new URL(linkedinSearch(name));
      expect([u.origin, u.pathname, [...u.searchParams.entries()]]).toEqual(["https://www.linkedin.com", "/search/results/people/", [["keywords", name]]]);
    }
  });

  it("shows ten firms at first and more on Show more, and says how many wait", async () => {
    answers[FIRMS] = { body: list(many(12), 20) };
    await show();
    expect(text()).toContain(nobodyLine(20));
    await press(FIND_WORDS.addPeople);
    expect(rows()).toHaveLength(10);
    expect(text()).toContain(showingFirms(10, 20));
    expect(text()).not.toContain(FIND_WORDS.restLater);
    await press(FIND_WORDS.showMore);
    expect(rows()).toHaveLength(12);
    // The rest weren't sent, so there is nothing more to press for.
    expect(text()).toContain(`${showingFirms(12, 20)} ${FIND_WORDS.restLater}`);
    expect(button(FIND_WORDS.showMore)).toBeUndefined();
    // Its button has gone, so the next Tab is in the first of the firms it brought.
    expect(document.activeElement).toBe(row("Fund K"));
  });

  it("draws the newest answer when an older one comes in after it", async () => {
    await show();
    hold(FIRMS);
    await press(FIND_WORDS.addPeople);
    await draw({ addedFirms: ["fern-fund.example"] });
    const [older, newer] = held[FIRMS]!;
    await newer!(list([firm("Fern Fund"), TEAL]));
    await older!(list([LARCH, TEAL, MOSS]));
    expect(names()).toEqual(["Fern Fund", "Teal Ventures"]);
  });

  it("says every firm has someone only when none waits, however many weren't sent", async () => {
    // Both of those sent are named on the board, and 5 more were too many to send.
    answers[BOARD] = { body: board([card("ct_1", "Sam Example", "Larch Capital"), card("ct_2", "Lee Example", "Teal Ventures")]) };
    answers[FIRMS] = { body: list([LARCH, TEAL], 7) };
    await show();
    expect(text()).toContain(nobodyLine(5));
    await press(FIND_WORDS.addPeople);
    expect(text()).toContain(showingFirms(0, 5));
    expect(text()).not.toContain(FIND_WORDS.allDone);
    answers[FIRMS] = { body: list([]) };
    await draw({ addedFirms: [] });
    expect(live(panel()!)).toBe(FIND_WORDS.allDone);
  });

  it("says when it can't load, keeps its firms, and loads again on Try again", async () => {
    await show();
    answers[FIRMS] = DOWN;
    await press(FIND_WORDS.addPeople);
    expect(live(panel()!)).toBe(FIND_MESSAGES.firms_not_loaded);
    expect(names()).toEqual(["Larch Capital", "Teal Ventures", "Moss Partners"]);
    answers[FIRMS] = { body: list([LARCH]) };
    await press(FIND_WORDS.tryAgain);
    expect(live(panel()!)).toBe(startLine("Research"));
    expect(names()).toEqual(["Larch Capital"]);
    // Its button has gone.
    expect(document.activeElement).toBe(panel());
  });

  it("says when the board isn't set up for raising any more", async () => {
    await show();
    answers[FIRMS] = { body: { show: false } };
    await press(FIND_WORDS.addPeople);
    expect(live(panel()!)).toBe(FIND_MESSAGES.not_set_up);
    expect(rows()).toEqual([]);
    await press(FIND_WORDS.close);
    expect(button(FIND_WORDS.addPeople)).toBeUndefined();
    expect(button(FIND_WORDS.tryAgain)).toBeUndefined();
  });

  it("never says where people start without a stage to name", async () => {
    await show();
    hold(FIRMS);
    await press(FIND_WORDS.addPeople);
    await type("Larch Capital", ANA);
    await held[FIRMS]![0]!({ show: false });
    expect(live(panel()!)).toBe(FIND_MESSAGES.not_set_up);
    await press(FIND_WORDS.tryAgain);
    expect(typed("Larch Capital")).toEqual(ANA);
    expect(live(panel()!)).toBe(FIND_WORDS.loading);
    await held[FIRMS]![1]!(list([LARCH]));
    expect(live(panel()!)).toBe(startLine("Research"));
  });
});

describe("what someone typed, and the row they are in", () => {
  it("stays when the firms can't load again", async () => {
    await show();
    // The list opens at once, from the first answer, and loads again behind.
    hold(FIRMS);
    await press(FIND_WORDS.addPeople);
    await type("Larch Capital", ANA);
    await held[FIRMS]![0]!({ error: "failed" }, 500);
    expect(typed("Larch Capital")).toEqual(ANA);
    expect(document.activeElement).toBe(row("Larch Capital").querySelector('input[name="reach"]'));
  });

  it("stays when somebody is in People at that firm now, who is offered over it", async () => {
    await show();
    hold(FIRMS);
    await press(FIND_WORDS.addPeople);
    // In the form, with nothing typed yet.
    await act(async () => row("Teal Ventures").querySelector("input")!.focus());
    await type("Larch Capital", ANA);
    const sam = { people: [{ id: "ct_sam", name: "Sam Example" }] };
    await held[FIRMS]![0]!(list([{ ...LARCH, ...sam }, { ...TEAL, ...sam }, { ...MOSS, people: [] }]));
    expect(typed("Larch Capital")).toEqual(ANA);
    for (const name of ["Larch Capital", "Teal Ventures"]) {
      expect(row(name).textContent).toContain(worksThere("Sam Example"));
      expect(row(name).querySelector("form")).not.toBeNull();
    }
  });

  it("stays when someone on the board names the firm now, or it has left the list", async () => {
    answers[ADD] = { body: added("ct_jo", "Jo Example", { outcome: "placed" }) };
    await open({ addedFirms: [] });
    await type("Larch Capital", ANA);
    answers[BOARD] = { body: board([card("ct_jo", "Jo Example", "Moss Partners"), card("ct_sam", "Sam Example", "Larch Capital")]) };
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    expect(typed("Larch Capital")).toEqual(ANA);
    answers[FIRMS] = { body: list([TEAL]) };
    await draw({ addedFirms: ["fern-fund.example"] });
    expect(typed("Larch Capital")).toEqual(ANA);
    expect(names()).toEqual(["Larch Capital", "Teal Ventures", "Moss Partners"]);
  });

  it("stays, with the cursor where it was, when more firms come in above than are shown at first", async () => {
    const listed = [LARCH, ...many(22).slice(10)];
    answers[FIRMS] = { body: list(listed) };
    await open({ addedFirms: [] });
    await type("Larch Capital", ANA);
    const box = row("Larch Capital").querySelector<HTMLInputElement>('input[name="reach"]')!;
    box.setSelectionRange(3, 3);
    answers[FIRMS] = { body: list([...many(10), ...listed]) };
    await draw({ addedFirms: ["fund-a.example"] });
    expect(names()).toEqual([...many(10).map((f) => f.name), "Larch Capital"]);
    expect(typed("Larch Capital")).toEqual(ANA);
    expect([document.activeElement, box.selectionStart]).toEqual([box, 3]);
    // Ten more, with the one that was drawn already where it is.
    await press(FIND_WORDS.showMore);
    expect(names()).toEqual([...many(10), LARCH, ...many(20).slice(10)].map((f) => f.name));
  });

  it("stays from the moment someone goes to it, before they press or type", async () => {
    await open({ addedFirms: [] });
    await act(async () => button(FIND_WORDS.putOnBoard, row("Moss Partners"))!.focus());
    answers[FIRMS] = { body: list([LARCH]) };
    await draw({ addedFirms: ["fern-fund.example"] });
    // Nobody went to Teal Ventures, and it has someone now.
    expect(names()).toEqual(["Larch Capital", "Moss Partners"]);
    expect(document.activeElement).toBe(button(FIND_WORDS.putOnBoard, row("Moss Partners")));
  });

  it("stays past the first ten when the list is asked for again from the last screen", async () => {
    answers[FIRMS] = { body: list(many(12)) };
    await open({ addedFirms: [] });
    await press(FIND_WORDS.showMore);
    await type("Fund L", ANA);
    answers[FIRMS] = { body: list([LARCH, ...many(12)]) };
    await draw({ addedFirms: ["larch-capital.example"], opens: "people" });
    expect(names()).toEqual(["Larch Capital", ...many(12).map((f) => f.name)]);
    expect(typed("Fund L")).toEqual(ANA);
  });

  it("stays when the board can't load again, which then says so", async () => {
    answers[BOARD] = { body: board([card("ct_sam", "Sam Example", null)]) };
    await open({ addedFirms: [] });
    await type("Larch Capital", ANA);
    answers[BOARD] = DOWN;
    await draw({ addedFirms: ["fern-fund.example"] });
    expect(typed("Larch Capital")).toEqual(ANA);
    expect(text()).toContain(BOARD_WORDS.errors.load_failed);
    // The same after a move that someone else's change got in the way of.
    answers[MOVE] = { status: 409, body: { error: "stale" } };
    await moveTo("Sam Example", "Contacted");
    expect(typed("Larch Capital")).toEqual(ANA);
    expect(text()).toContain(BOARD_WORDS.errors.load_failed);
    expect(text()).not.toContain(BOARD_WORDS.errors.stale);
    answers[BOARD] = { body: board([card("ct_sam", "Sam Example", null)]) };
    await draw({ addedFirms: ["moss-fund.example"] });
    expect(text()).not.toContain(BOARD_WORDS.errors.load_failed);
  });
});

describe("adding someone", () => {
  const ana = added("ct_ana", "Ana Example");

  it("sends what was typed, says where they start, and leads to their intro while the board loads again", async () => {
    answers[ADD] = { status: 201, body: ana };
    await open();
    await type("Larch Capital", ANA);
    const loads = asked(BOARD).length;
    answers[BOARD] = { body: board([card("ct_ana", "Ana Example", "Larch Capital")]) };
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    expect(asked(ADD).map((c) => c.body)).toEqual([{ companyId: LARCH.companyId, ...ANA }]);
    expect(asked(BOARD)).toHaveLength(loads + 1);
    // Still listed where it was, though someone on the board names the firm now.
    expect(names()).toEqual(["Larch Capital", "Teal Ventures", "Moss Partners"]);
    expect(live(row("Larch Capital"))).toBe(`${FIND_WORDS.onBoard}${placedLine("added", "Ana Example", "Research")}`);
    expect(links(row("Larch Capital"))).toEqual({ [FIND_WORDS.draftIntro]: "/admin/crm/people/ct_ana#intro" });
    // It takes focus, so it isn't read out a second time as a change.
    expect(document.activeElement?.textContent).toBe(FIND_WORDS.draftIntro);
    await press(FIND_WORDS.close);
    expect(text()).toContain(nobodyLine(2));
    // Done, so the list opened again has only the ones that wait.
    answers[FIRMS] = { body: list([TEAL, MOSS]) };
    await press(FIND_WORDS.addPeople);
    expect(names()).toEqual(["Teal Ventures", "Moss Partners"]);
  });

  it("counts a firm as done where the board has no Firm to name it by, and when an answer from before comes in after", async () => {
    answers[ADD] = { status: 201, body: ana };
    await show();
    hold(FIRMS);
    await press(FIND_WORDS.addPeople);
    answers[BOARD] = { body: board([card("ct_ana", "Ana Example", null)]) };
    await type("Larch Capital", ANA);
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    await press(FIND_WORDS.close);
    expect(text()).toContain(nobodyLine(2));
    await held[FIRMS]![0]!(list([LARCH, TEAL, MOSS]));
    expect(text()).toContain(nobodyLine(2));
  });

  it("leaves anyone typing at another firm where they are", async () => {
    await open();
    hold(ADD);
    await type("Larch Capital", ANA);
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    expect(button(FIND_WORDS.adding, row("Larch Capital"))?.getAttribute("aria-disabled")).toBe("true");
    await type("Teal Ventures", { firstName: "Noor" });
    await held[ADD]![0]!(ana, 201);
    expect(row("Larch Capital").textContent).toContain(FIND_WORDS.onBoard);
    expect(document.activeElement).toBe(row("Teal Ventures").querySelector('input[name="firstName"]'));
  });

  it("sends one add for two presses", async () => {
    await open();
    hold(ADD);
    await type("Larch Capital", ANA);
    // Two in one go, before the row is drawn busy, then one more.
    await act(async () => {
      button(FIND_WORDS.addToBoard, row("Larch Capital"))!.click();
      button(FIND_WORDS.addToBoard, row("Larch Capital"))!.click();
    });
    await press(FIND_WORDS.adding, row("Larch Capital"));
    expect(asked(ADD)).toHaveLength(1);
    await held[ADD]![0]!(refused("name_needed"), 400);
    expect(live(row("Larch Capital"))).toBe(FIND_MESSAGES.name_needed);
    // Answered, so the next press is a new try, and what it said last time goes while it is on its way.
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    expect(asked(ADD)).toHaveLength(2);
    expect(live(row("Larch Capital"))).toBe("");
  });

  it("goes on through Close: opened again, the row is as it was sent, and gets its answer", async () => {
    await open();
    hold(ADD);
    await type("Larch Capital", { ...ANA, reach: "ana" });
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    await press(FIND_WORDS.close);
    await press(FIND_WORDS.addPeople);
    expect(typed("Larch Capital")).toEqual({ ...ANA, reach: "ana" });
    await press(FIND_WORDS.adding, row("Larch Capital"));
    expect(asked(ADD)).toHaveLength(1);
    await press(FIND_WORDS.close);
    await held[ADD]![0]!(refused("bad_reach"), 400);
    await press(FIND_WORDS.addPeople);
    expect(row("Larch Capital").textContent).toContain(FIND_MESSAGES.bad_reach);
    expect(typed("Larch Capital")).toEqual({ ...ANA, reach: "ana" });
    // The same, and this time they are added.
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    await press(FIND_WORDS.close);
    expect(text()).toContain(nobodyLine(3));
    await held[ADD]![1]!(ana, 201);
    expect(text()).toContain(nobodyLine(2));
    // An answer asked for since still has the firm: nobody is there again, so its row starts afresh.
    await press(FIND_WORDS.addPeople);
    expect(typed("Larch Capital")).toEqual({ firstName: "", lastName: "", reach: "" });
  });

  it("says why it didn't work, keeps what was typed, and forgets the message on the next try", async () => {
    answers[ADD] = { status: 400, body: refused("bad_reach") };
    await open();
    await type("Teal Ventures", { firstName: "Noor", reach: "noor" });
    await press(FIND_WORDS.addToBoard, row("Teal Ventures"));
    expect(live(row("Teal Ventures"))).toBe(FIND_MESSAGES.bad_reach);
    expect(typed("Teal Ventures")).toEqual({ firstName: "Noor", lastName: "", reach: "noor" });
    expect(row("Larch Capital").textContent).not.toContain(FIND_MESSAGES.bad_reach);
    expect(links(row("Teal Ventures"))[FIND_WORDS.openPage]).toBeUndefined();
    answers[ADD] = { status: 409, body: { error: "elsewhere", message: elsewhereLine("Noor Example", "Harbour Seed", "Stage"), personId: "ct_noor" } };
    await press(FIND_WORDS.addToBoard, row("Teal Ventures"));
    expect(row("Teal Ventures").textContent).not.toContain(FIND_MESSAGES.bad_reach);
    expect(row("Teal Ventures").textContent).toContain("Noor Example is already in People, at Harbour Seed.");
    expect(links(row("Teal Ventures"))[FIND_WORDS.openPage]).toBe("/admin/crm/people/ct_noor");
    // Closed and opened again, it starts afresh.
    await press(FIND_WORDS.close);
    await press(FIND_WORDS.addPeople);
    expect(row("Teal Ventures").textContent).not.toContain("Harbour Seed");
    expect(typed("Teal Ventures")).toEqual({ firstName: "", lastName: "", reach: "" });
  });

  it("says a firm has left Companies in its own row, as the list loads again", async () => {
    answers[ADD] = { status: 404, body: refused("firm_gone") };
    await open();
    await type("Larch Capital", ANA);
    answers[FIRMS] = { body: list([TEAL, MOSS]) };
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    expect(live(row("Larch Capital"))).toBe(FIND_MESSAGES.firm_gone);
    await press(FIND_WORDS.close);
    expect(text()).toContain(nobodyLine(2));
  });

  it("offers someone who went into People but not onto the board, by one press, ahead of anyone there", async () => {
    answers[ADD] = { status: 409, body: refused("not_placed", "ct_ana") };
    await open();
    await press(FIND_WORDS.someoneElse, row("Moss Partners"));
    await type("Moss Partners", ANA);
    await press(FIND_WORDS.addToBoard, row("Moss Partners"));
    expect(live(row("Moss Partners"))).toBe(FIND_MESSAGES.not_placed);
    expect(row("Moss Partners").querySelector("form")).toBeNull();
    const offers = [...row("Moss Partners").querySelectorAll("ul > li > span")].map((x) => x.textContent);
    expect(offers).toEqual([worksThere("Ana Example"), worksThere("Jo Example")]);
    // The form's button has gone, and the one the message names has focus.
    expect(document.activeElement).toBe(button(FIND_WORDS.putOnBoard, row("Moss Partners")));
    answers[ADD] = { body: added("ct_ana", "Ana Example", { outcome: "placed" }) };
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    expect(asked(ADD).at(-1)?.body).toEqual({ companyId: MOSS.companyId, personId: "ct_ana" });
    expect(row("Moss Partners").textContent).toContain(placedLine("placed", "Ana Example", "Research"));
  });
});

describe("someone in People there already", () => {
  it("comes first, one press from the board, with no search on LinkedIn until someone else is wanted", async () => {
    answers[ADD] = { body: added("ct_jo", "Jo Example", { outcome: "placed", intro: false }) };
    await open();
    expect(row("Moss Partners").textContent).toContain(worksThere("Jo Example"));
    expect(row("Moss Partners").querySelector("form")).toBeNull();
    expect(links(row("Moss Partners"))).toEqual({});
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    expect(asked(ADD).map((c) => c.body)).toEqual([{ companyId: MOSS.companyId, personId: "ct_jo" }]);
    // Only a phone number for them: their page, as no intro can go to it.
    expect(links(row("Moss Partners"))).toEqual({ [FIND_WORDS.openPage]: "/admin/crm/people/ct_jo" });
  });

  it("stays offered over the form for someone else, which takes focus", async () => {
    await open();
    await press(FIND_WORDS.someoneElse, row("Moss Partners"));
    expect(document.activeElement).toBe(row("Moss Partners").querySelector('input[name="firstName"]'));
    expect(row("Moss Partners").textContent).toContain(worksThere("Jo Example"));
    expect(Object.keys(links(row("Moss Partners")))).toEqual([FIND_WORDS.lookOnLinkedIn]);
    expect(button(FIND_WORDS.someoneElse, row("Moss Partners"))).toBeUndefined();
  });

  it("has no form for someone else while they are on their way to the board", async () => {
    await open();
    hold(ADD);
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    await press(FIND_WORDS.someoneElse, row("Moss Partners"));
    expect(row("Moss Partners").querySelector("form")).toBeNull();
    await held[ADD]![0]!(DOWN.body, 500);
    await press(FIND_WORDS.someoneElse, row("Moss Partners"));
    expect(row("Moss Partners").querySelector("form")).not.toBeNull();
  });

  it("stays there, once, with what is typed under them, when they don't go on the board", async () => {
    answers[ADD] = { status: 409, body: refused("not_placed", "ct_jo") };
    await open();
    await press(FIND_WORDS.someoneElse, row("Moss Partners"));
    await type("Moss Partners", ANA);
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    expect(live(row("Moss Partners"))).toBe(FIND_MESSAGES.not_placed);
    expect([...row("Moss Partners").querySelectorAll("ul > li > span")].map((x) => x.textContent)).toEqual([worksThere("Jo Example")]);
    expect(typed("Moss Partners")).toEqual(ANA);
  });

  it("leaves the row once they aren't in People any more, as the list loads again", async () => {
    answers[ADD] = { status: 404, body: refused("person_gone") };
    await open();
    answers[FIRMS] = { body: list([LARCH, TEAL, { ...MOSS, people: [] }]) };
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    expect(live(row("Moss Partners"))).toBe(FIND_MESSAGES.person_gone);
    expect(row("Moss Partners").textContent).not.toContain(worksThere("Jo Example"));
    expect(row("Moss Partners").querySelector("form")).not.toBeNull();
    // The button that was pressed has gone, and the next Tab is still at that firm.
    expect(document.activeElement).toBe(row("Moss Partners"));
  });

  it("keeps the focus at that firm when the list loads without them while they are on their way", async () => {
    await show();
    hold(FIRMS);
    hold(ADD);
    await press(FIND_WORDS.addPeople);
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    await held[FIRMS]![0]!(list([LARCH, TEAL, { ...MOSS, people: [] }]));
    expect(document.activeElement).toBe(row("Moss Partners"));
    // Anyone elsewhere stays there.
    await type("Larch Capital", { firstName: "Ana" });
    await held[ADD]![0]!(refused("person_gone"), 404);
    await held[FIRMS]![1]!(list([LARCH, TEAL, { ...MOSS, people: [] }]));
    expect(document.activeElement).toBe(row("Larch Capital").querySelector('input[name="firstName"]'));
  });
});

describe("where focus goes", () => {
  it("to the list as it opens, and back to the line's button on Close", async () => {
    await open();
    expect(document.activeElement).toBe(panel());
    await press(FIND_WORDS.close);
    expect(document.activeElement).toBe(button(FIND_WORDS.addPeople));
  });

  it("to the list once it is drawn, when it was opened before the board had loaded", async () => {
    hold(BOARD);
    await show({ addedFirms: ["larch-capital.example"], opens: "people" });
    expect(document.activeElement).toBe(document.body);
    await held[BOARD]![0]!(board());
    expect(document.activeElement).toBe(panel());
  });

  it("to the board's own button when the last firm is done after Close, as the line goes", async () => {
    answers[FIRMS] = { body: list([MOSS]) };
    await open();
    hold(ADD);
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    await press(FIND_WORDS.close);
    expect(document.activeElement).toBe(button(FIND_WORDS.addPeople));
    await held[ADD]![0]!(added("ct_jo", "Jo Example", { outcome: "placed" }));
    expect(button(FIND_WORDS.addPeople)).toBeUndefined();
    expect(document.activeElement?.id).toBe(BOARD_IDS.paste);
  });

  it("nowhere else when someone has gone somewhere else since Close", async () => {
    answers[FIRMS] = { body: list([MOSS]) };
    await open();
    hold(ADD);
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    await press(FIND_WORDS.close);
    await act(async () => (document.activeElement as HTMLElement).blur());
    await held[ADD]![0]!(added("ct_jo", "Jo Example", { outcome: "placed" }));
    expect(document.activeElement).toBe(document.body);
  });

  it("to the board's own buttons on Close, once no firm waits", async () => {
    const tool = { connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: "fund-finder", name: "Fund Finder", icon: null, initials: "FF", stages: [], sectors: [], regions: [], countries: [], closed: false, deckStage: null };
    answers[FIRMS] = { body: list([MOSS]) };
    answers[ADD] = { body: added("ct_jo", "Jo Example", { outcome: "placed" }) };
    for (const [find, id] of [
      [{ show: "button", tools: [tool] }, BOARD_IDS.find],
      [{ show: "nothing" }, BOARD_IDS.paste],
    ] as const) {
      answers[FIND] = { body: find };
      await open();
      await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
      await press(FIND_WORDS.close);
      expect(document.activeElement?.id).toBe(id);
      act(() => root?.unmount());
    }
  });

  it("to what comes next, in a browser that leaves it on the row when a button there is pressed", async () => {
    answers[ADD] = { body: added("ct_jo", "Jo Example", { outcome: "placed" }) };
    await open();
    await act(async () => {
      row("Moss Partners").focus();
      button(FIND_WORDS.putOnBoard, row("Moss Partners"))!.click();
    });
    expect(document.activeElement?.textContent).toBe(FIND_WORDS.draftIntro);
  });

  it("to the list, open already, when the last screen after adding firms leads there", async () => {
    await open({ addedFirms: [] });
    // That screen's own button, which goes as its dialog closes.
    const dialog = document.body.appendChild(document.createElement("button"));
    dialog.focus();
    dialog.remove();
    await draw({ addedFirms: ["fern-fund.example"], opens: "people" });
    expect(document.activeElement).toBe(panel());
  });
});

describe("the board behind it", () => {
  const sam = card("ct_sam", "Sam Example", null);

  it("draws the newest answer when two people were added and the older one comes in last", async () => {
    await open({ addedFirms: [] });
    hold(BOARD);
    await draw({ addedFirms: ["a.example"] });
    await draw({ addedFirms: ["b.example"] });
    const [older, newer] = held[BOARD]!;
    await newer!(board([sam, card("ct_lee", "Lee Example", null)]));
    await older!(board([sam]));
    expect(columns()).toMatchObject({ Research: ["Sam Example", "Lee Example"] });
  });

  it("keeps a card where it was moved while the board was loading, and loads again once the move is saved", async () => {
    answers[BOARD] = { body: board([sam]) };
    answers[ADD] = { body: added("ct_jo", "Jo Example", { outcome: "placed" }) };
    await open();
    hold(BOARD);
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    hold(MOVE);
    await moveTo("Sam Example", "Contacted");
    // Read before the move was saved, and answered while it is on its way.
    await held[BOARD]![0]!(board([sam, card("ct_jo", "Jo Example", null)]));
    expect(columns()).toMatchObject({ Contacted: ["Sam Example"] });
    const moved = { ...sam, stageOptionId: "opt_contacted" };
    await held[MOVE]![0]!({ card: moved });
    expect(held[BOARD]).toHaveLength(2);
    await held[BOARD]![1]!(board([moved, card("ct_jo", "Jo Example", null)]));
    expect(columns()).toMatchObject({ Research: ["Jo Example"], Contacted: ["Sam Example"] });
  });

  it("waits for every move on its way before it loads, and doesn't load for a move alone", async () => {
    const lee = card("ct_lee", "Lee Example", null);
    answers[BOARD] = { body: board([sam, lee]) };
    answers[ADD] = { body: added("ct_jo", "Jo Example", { outcome: "placed" }) };
    await open();
    const loads = asked(BOARD).length;
    hold(MOVE);
    await moveTo("Sam Example", "Contacted");
    await held[MOVE]![0]!({ card: { ...sam, stageOptionId: "opt_contacted" } });
    expect(asked(BOARD)).toHaveLength(loads);
    await moveTo("Lee Example", "Contacted");
    await moveTo("Sam Example", "Research");
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    await held[MOVE]![1]!({ card: { ...lee, stageOptionId: "opt_contacted" } });
    expect(asked(BOARD)).toHaveLength(loads);
    await held[MOVE]![2]!({ card: sam });
    expect(asked(BOARD)).toHaveLength(loads + 1);
    await moveTo("Sam Example", "Contacted");
    await held[MOVE]![3]!({ card: { ...sam, stageOptionId: "opt_contacted" } });
    expect(asked(BOARD)).toHaveLength(loads + 1);
  });

  describe("with one card moved twice before the first is answered", () => {
    const three = (cards: BoardCard[]) => {
      const b = board(cards);
      return { ...b, columns: [...b.columns, column("opt_meeting", "Meeting", cards)] };
    };
    const at = (stageOptionId: string) => ({ card: { ...sam, stageOptionId } });
    /** Sam's column, on a board whose two moves wait for their answers. */
    const where = () => Object.entries(columns()).find(([, people]) => people.includes("Sam Example"))?.[0];
    const twice = async () => {
      answers[BOARD] = { body: three([sam]) };
      await show();
      hold(MOVE);
      await moveTo("Sam Example", "Contacted");
      await moveTo("Sam Example", "Meeting");
      expect(asked(MOVE).map((c) => c.body)).toEqual([
        { personId: "ct_sam", to: "opt_contacted", from: "opt_research" },
        { personId: "ct_sam", to: "opt_meeting", from: "opt_contacted" },
      ]);
    };

    it("keeps it where it was put last until that move is answered", async () => {
      await twice();
      await held[MOVE]![0]!(at("opt_contacted"));
      expect(where()).toBe("Meeting");
      await held[MOVE]![1]!(at("opt_meeting"));
      expect(where()).toBe("Meeting");
    });

    it("goes by the moves' own order, not their answers'", async () => {
      await twice();
      await held[MOVE]![1]!(at("opt_meeting"));
      await held[MOVE]![0]!(at("opt_contacted"));
      expect(where()).toBe("Meeting");
    });

    it("puts it back where it was last saved when one is refused, or both", async () => {
      await twice();
      await held[MOVE]![0]!(at("opt_contacted"));
      await held[MOVE]![1]!({ error: "failed" }, 500);
      expect(where()).toBe("Contacted");
      act(() => root?.unmount());
      calls = [];
      await twice();
      await held[MOVE]![0]!({ error: "failed" }, 500);
      hold(BOARD);
      await held[MOVE]![1]!({ error: "stale" }, 409);
      expect(where()).toBe("Research");
      // And once that has loaded, wherever it is by then.
      await held[BOARD]![0]!(three([{ ...sam, stageOptionId: "opt_meeting" }]));
      expect(where()).toBe("Meeting");
    });
  });

  it("keeps saying that it couldn't load through a move, and loads again after it", async () => {
    answers[BOARD] = { body: board([sam]) };
    await show({ addedFirms: [] });
    answers[BOARD] = DOWN;
    await draw({ addedFirms: ["a.example"] });
    expect(text()).toContain(BOARD_WORDS.errors.load_failed);
    const moved = { ...sam, stageOptionId: "opt_contacted" };
    hold(MOVE);
    await moveTo("Sam Example", "Contacted");
    expect(text()).toContain(BOARD_WORDS.errors.load_failed);
    answers[BOARD] = { body: board([moved, card("ct_jo", "Jo Example", null)]) };
    await held[MOVE]![0]!({ card: moved });
    expect(text()).not.toContain(BOARD_WORDS.errors.load_failed);
    expect(columns()).toMatchObject({ Research: ["Jo Example"], Contacted: ["Sam Example"] });
  });

  it("puts a card back when its move is refused, says why, and keeps saying it as the board loads again", async () => {
    answers[BOARD] = { body: board([sam]) };
    await show();
    const loads = asked(BOARD).length;
    for (const [error, more] of [["failed", 0], ["stale", 1]] as const) {
      hold(MOVE);
      await moveTo("Sam Example", "Contacted");
      expect(columns()).toMatchObject({ Contacted: ["Sam Example"] });
      await held[MOVE]![0]!({ error }, error === "stale" ? 409 : 500);
      expect(columns()).toMatchObject({ Research: ["Sam Example"], Contacted: [] });
      expect(asked(BOARD)).toHaveLength(loads + more);
      expect(text()).toContain(boardErrorText({ error }));
    }
    // It was about that move, so it goes as they are moved again.
    await moveTo("Sam Example", "Contacted");
    expect(text()).not.toContain(boardErrorText({ error: "stale" }));
  });
});

describe("opened from elsewhere", () => {
  const tool = { connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: "fund-finder", name: "Fund Finder", icon: null, initials: "FF", stages: [], sectors: [], regions: [], countries: [], closed: false, deckStage: null };

  it("opens the list once a search's firms were added, says that it has, and reads out that the firms came", async () => {
    const onOpened = vi.fn();
    answers[FIRMS] = { body: list([]) };
    await show({ addedFirms: [], onOpened });
    hold(FIRMS);
    await draw({ addedFirms: ["larch-capital.example"], opens: "people", onOpened });
    expect(onOpened).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(panel());
    expect(live(panel()!)).toBe(FIND_WORDS.loading);
    await held[FIRMS]![0]!(list([LARCH]));
    expect(live(panel()!)).toBe(startLine("Research"));
    expect(names()).toEqual(["Larch Capital"]);
    await draw({ addedFirms: ["larch-capital.example"], opens: null, onOpened });
    await press(FIND_WORDS.close);
    expect(button(FIND_WORDS.addPeople)).toBeDefined();
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it("opens the search from a tool's page as soon as the tool is there to search with", async () => {
    answers[FIND] = { body: { show: "button", tools: [tool] } };
    const onOpened = vi.fn();
    await show({ opens: "find", onOpened });
    expect(onOpened).toHaveBeenCalledTimes(1);
    expect(host.querySelector(`section[aria-label="${FIND_WORDS.button}"]`)).not.toBeNull();
    // The firms that wait keep to their line.
    expect(text()).toContain(nobodyLine(3));
  });

  it("leaves someone typing at a firm where they are when the search opens after that", async () => {
    hold(FIND);
    await show({ opens: "find" });
    await press(FIND_WORDS.addPeople);
    await type("Larch Capital", { firstName: "An" });
    await held[FIND]![0]!({ show: "button", tools: [tool] });
    expect(host.querySelector(`section[aria-label="${FIND_WORDS.button}"]`)).not.toBeNull();
    expect(document.activeElement).toBe(row("Larch Capital").querySelector('input[name="firstName"]'));
  });

  it("says when the tool can't load, but only to someone who asked for the search", async () => {
    answers[FIND] = DOWN;
    await show();
    expect(text()).not.toContain(FIND_MESSAGES.tools_not_loaded);
    act(() => root?.unmount());
    await show({ opens: "find" });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(FIND_MESSAGES.tools_not_loaded);
  });
});

describe("withNobody", () => {
  it("leaves out a firm someone on the board names, whatever the case or the spaces around it", () => {
    expect(withNobody([LARCH, TEAL, MOSS], [null, " LARCH capital", undefined, "Moss"]).map((f) => f.name)).toEqual(["Teal Ventures", "Moss Partners"]);
  });
});

describe("Find investors on a page of its own", () => {
  const own = () => ({ onFind: vi.fn(), onFound: undefined, atFirms: false });
  const quiet = () => [asked(FIND), asked(FIRMS)].flat();

  it("leaves the board its button alone: nothing suggested, no firms, and nothing asked for", async () => {
    answers[FIND] = { body: { show: "suggest", tool: { connectorId: "investor-tool", name: "Fund Finder", icon: null, initials: "FF", filters: ["stage"], note: null } } };
    const over = own();
    await show(over);
    expect(text()).not.toContain("Fund Finder");
    expect(quiet()).toEqual([]);
    expect(button(FIND_WORDS.button)?.hasAttribute("aria-expanded")).toBe(false);
    await press(FIND_WORDS.button);
    expect(over.onFind).toHaveBeenCalledOnce();
  });

  it("keeps the button while the board loads or can't, and leaves it off a funding board", async () => {
    const boards = hold(BOARD);
    await show(own());
    expect(button(FIND_WORDS.button)).toBeDefined();
    await boards[0]!({ error: "failed" }, 500);
    expect(text()).toContain(BOARD_WORDS.errors.load_failed);
    expect(button(FIND_WORDS.button)).toBeDefined();
    act(() => root?.unmount());
    delete held[BOARD];
    answers[BOARD] = { body: board([], { kind: "funding", kinds: ["funding"] }) };
    await show(own());
    expect(button(FIND_WORDS.button)).toBeUndefined();
  });
});
