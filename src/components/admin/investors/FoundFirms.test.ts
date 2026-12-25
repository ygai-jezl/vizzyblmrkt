// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withNobody } from "@/lib/raise/find/onBoard";
import { FIND_MESSAGES, FIND_WORDS, elsewhereLine, nobodyLine, placedLine, showingFirms, startLine, worksThere } from "@/lib/raise/find/words";
import { linkedinSearch, type FoundFirm } from "./findApi";
import type { BoardAnswer, BoardCard } from "./investorsApi";

// A person at each firm found, on the board: the line, the list and what each press does. Every firm
// and person here is made up.
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { InvestorBoard } = await import("./InvestorBoard");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOARD_PATH = "/api/admin/raise/pipeline/board";
const FIRMS_PATH = "/api/admin/raise/investors/people";
const FIND_PATH = "/api/admin/raise/investors";
const card = (id: string, name: string, firm: string | null): BoardCard => ({
  id,
  name,
  email: null,
  firm,
  tier: null,
  nextStepDate: null,
  lastTouch: null,
  stageOptionId: "opt_research",
  passReason: null,
  due: [],
  quietDays: null,
  followUp: false,
});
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
  columns: [{ optionId: "opt_research", label: "Research", preset: null, role: "open", count: cards.length, capped: false, cards }],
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
const list = (firms: FoundFirm[], total = firms.length) => ({ show: true, firms, total, stage: "Research" });
const added = (id: string, name: string, over: Record<string, unknown> = {}) => ({ outcome: "added", person: { id, name }, stage: "Research", intro: true, ...over });

let root: Root | null = null;
let host: HTMLElement;
let calls: Array<{ method: string; path: string; body: unknown }>;
let answers: Record<string, { status?: number; body: unknown }>;

beforeEach(() => {
  calls = [];
  answers = {
    [`GET ${BOARD_PATH}`]: { body: board() },
    [`GET ${FIRMS_PATH}`]: { body: list([LARCH, TEAL, MOSS]) },
    [`GET ${FIND_PATH}`]: { body: { show: "nothing" } },
  };
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, path, body: init.body ? JSON.parse(init.body as string) : null });
    const a = answers[`${method} ${path}`] ?? { status: 404, body: { error: "not_found" } };
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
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
const text = () => host.textContent ?? "";
const asked = (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path);
const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string, within: ParentNode = host) => {
  const b = button(name, within);
  if (!b) throw new Error(`no button ${name}`);
  b.focus();
  await act(async () => b.click());
};
/** A firm's own row in the list. */
const row = (name: string) => {
  const li = [...host.querySelectorAll<HTMLElement>(`section[aria-label="${FIND_WORDS.atEach}"] > ul > li`)].find((x) => x.querySelector("p")?.textContent?.startsWith(name));
  if (!li) throw new Error(`no row for ${name}`);
  return li;
};
const type = (name: string, values: { first?: string; last?: string; reach?: string }) => {
  for (const [field, value] of Object.entries({ firstName: values.first, lastName: values.last, reach: values.reach })) {
    if (value !== undefined) row(name).querySelector<HTMLInputElement>(`input[name="${field}"]`)!.value = value;
  }
};
const links = (within: ParentNode = host) => Object.fromEntries([...within.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]));

describe("the line on the board", () => {
  it("counts the firms that wait, but not one someone on the board already names", async () => {
    await show();
    expect(text()).toContain(nobodyLine(3));
    act(() => root?.unmount());
    answers[`GET ${BOARD_PATH}`] = { body: board([card("ct_1", "Sam Example", " larch capital ")]) };
    await show();
    expect(text()).toContain(nobodyLine(2));
  });

  it("asks for nothing while it is off, and isn't there with no firm waiting, a load that failed or a funding board", async () => {
    await show({ atFirms: false });
    expect(asked("GET", FIRMS_PATH)).toEqual([]);
    expect(button(FIND_WORDS.addPeople)).toBeUndefined();
    for (const [path, answer] of [
      [FIRMS_PATH, { body: list([]) }],
      [FIRMS_PATH, { body: { show: false } }],
      [FIRMS_PATH, { status: 500, body: { error: "failed" } }],
      [BOARD_PATH, { body: board([], { kinds: ["funding"], kind: "funding" }) }],
    ] as const) {
      act(() => root?.unmount());
      const before = answers[`GET ${path}`]!;
      answers[`GET ${path}`] = answer;
      await show();
      expect(button(FIND_WORDS.addPeople)).toBeUndefined();
      expect(text()).not.toContain(FIND_MESSAGES.firms_not_loaded);
      answers[`GET ${path}`] = before;
    }
  });
});

describe("the list", () => {
  it("opens in the line's place, loaded again, with each firm's facts and its links out", async () => {
    await show();
    await press(FIND_WORDS.addPeople);
    expect(text()).not.toContain(nobodyLine(3));
    expect(asked("GET", FIRMS_PATH)).toHaveLength(2);
    expect(text()).toContain(startLine("Research"));
    expect(row("Larch Capital").textContent).toContain("Prague, Czechia · Seed, Series A");
    expect(links(row("Larch Capital"))).toEqual({ [FIND_WORDS.profile]: LARCH.profile, [FIND_WORDS.lookOnLinkedIn]: linkedinSearch("Larch Capital") });
    for (const a of row("Larch Capital").querySelectorAll("a")) expect([a.target, a.rel]).toEqual(["_blank", "noopener noreferrer"]);
    expect(linkedinSearch("Fern & Co")).toBe("https://www.linkedin.com/search/results/people/?keywords=Fern%20%26%20Co");
  });

  it("takes focus as it opens and hands it back to the line's button", async () => {
    await show();
    await press(FIND_WORDS.addPeople);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(FIND_WORDS.atEach);
    await press(FIND_WORDS.close);
    expect(document.activeElement).toBe(button(FIND_WORDS.addPeople));
  });

  it("shows ten firms at first and more on Show more, and says how many wait", async () => {
    const many = Array.from({ length: 12 }, (_, i) => firm(`Fund ${String.fromCharCode(65 + i)}`));
    answers[`GET ${FIRMS_PATH}`] = { body: list(many, 20) };
    await show();
    expect(text()).toContain(nobodyLine(20));
    await press(FIND_WORDS.addPeople);
    expect(host.querySelectorAll("section form")).toHaveLength(10);
    expect(text()).toContain(showingFirms(10, 20));
    await press(FIND_WORDS.showMore);
    expect(host.querySelectorAll("section form")).toHaveLength(12);
    // The rest weren't sent, so there is nothing more to press for.
    expect(text()).toContain(showingFirms(12, 20));
    expect(button(FIND_WORDS.showMore)).toBeUndefined();
    // Its button has gone, so the next Tab is in the first of the firms it brought.
    expect(document.activeElement).toBe(row("Fund K"));
  });

  it("draws the newest answer when an older one comes in after it", async () => {
    await show();
    const waits: Array<(r: Response) => void> = [];
    const quick = fetch;
    vi.stubGlobal("fetch", (path: string, init: RequestInit = {}) => (path === FIRMS_PATH ? new Promise<Response>((r) => waits.push(r)) : quick(path, init)));
    const answer = (i: number, firms: FoundFirm[]) => act(async () => waits[i]!(new Response(JSON.stringify(list(firms)))));
    await press(FIND_WORDS.addPeople);
    await draw({ addedFirms: ["fern-fund.example"] });
    expect(waits).toHaveLength(2);
    await answer(1, [firm("Fern Fund"), TEAL]);
    await answer(0, [LARCH, TEAL, MOSS]);
    expect(row("Fern Fund")).toBeDefined();
    expect(text()).not.toContain("Larch Capital");
  });

  it("says when it can't load, and loads again when it is opened again", async () => {
    await show();
    answers[`GET ${FIRMS_PATH}`] = { status: 500, body: { error: "failed" } };
    await press(FIND_WORDS.addPeople);
    expect(text()).toContain(FIND_MESSAGES.firms_not_loaded);
    expect(text()).not.toContain("Larch Capital");
    await press(FIND_WORDS.close);
    answers[`GET ${FIRMS_PATH}`] = { body: list([LARCH]) };
    await press(FIND_WORDS.addPeople);
    expect(text()).not.toContain(FIND_MESSAGES.firms_not_loaded);
    expect(row("Larch Capital")).toBeDefined();
  });
});

describe("adding someone", () => {
  const ana = added("ct_ana", "Ana Example");

  it("sends what was typed, says where they start, and leads to their intro while the board loads again", async () => {
    answers[`POST ${FIRMS_PATH}`] = { status: 201, body: ana };
    await show();
    await press(FIND_WORDS.addPeople);
    type("Larch Capital", { first: "Ana", last: "Example", reach: "linkedin.com/in/ana-example" });
    const loads = asked("GET", BOARD_PATH).length;
    answers[`GET ${BOARD_PATH}`] = { body: board([card("ct_ana", "Ana Example", "Larch Capital")]) };
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    expect(asked("POST", FIRMS_PATH).map((c) => c.body)).toEqual([{ companyId: LARCH.companyId, firstName: "Ana", lastName: "Example", reach: "linkedin.com/in/ana-example" }]);
    expect(asked("GET", BOARD_PATH)).toHaveLength(loads + 1);
    // Still listed, though someone on the board names the firm now.
    expect(row("Larch Capital").textContent).toContain(`${FIND_WORDS.onBoard}${placedLine("added", "Ana Example", "Research")}`);
    expect(links(row("Larch Capital"))).toEqual({ [FIND_WORDS.draftIntro]: "/admin/crm/people/ct_ana#intro" });
    expect(document.activeElement?.textContent).toBe(FIND_WORDS.draftIntro);
    await press(FIND_WORDS.close);
    expect(text()).toContain(nobodyLine(2));
    // Done, so the list opened again has only the ones that wait.
    answers[`GET ${FIRMS_PATH}`] = { body: list([TEAL, MOSS]) };
    await press(FIND_WORDS.addPeople);
    expect(row("Teal Ventures")).toBeDefined();
    expect(text()).not.toContain(FIND_WORDS.onBoard);
  });

  it("counts a firm as done where the board has no Firm to name it by, or can't load again", async () => {
    answers[`POST ${FIRMS_PATH}`] = { status: 201, body: ana };
    await show();
    await press(FIND_WORDS.addPeople);
    answers[`GET ${BOARD_PATH}`] = { status: 429, body: { error: "rate_limited" } };
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    // The board on screen stays, and the list with it.
    expect(row("Larch Capital").textContent).toContain(FIND_WORDS.onBoard);
    await press(FIND_WORDS.close);
    expect(text()).toContain(nobodyLine(2));
  });

  it("keeps who was just added listed when more firms come in, and leaves anyone typing where they are", async () => {
    let answer!: (r: Response) => void;
    await show({ addedFirms: [] });
    await press(FIND_WORDS.addPeople);
    const quick = fetch;
    vi.stubGlobal("fetch", (path: string, init: RequestInit = {}) => (init.method === "POST" ? new Promise<Response>((r) => (answer = r)) : quick(path, init)));
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    expect(button(FIND_WORDS.adding, row("Larch Capital"))?.getAttribute("aria-disabled")).toBe("true");
    const next = row("Teal Ventures").querySelector<HTMLInputElement>('input[name="firstName"]')!;
    next.focus();
    next.value = "Noor";
    answers[`GET ${FIRMS_PATH}`] = { body: list([firm("Fern Fund"), TEAL]) };
    await act(async () => answer(new Response(JSON.stringify(ana), { status: 201 })));
    expect(document.activeElement).toBe(next);
    await draw({ addedFirms: ["fern-fund.example"] });
    expect(row("Larch Capital").textContent).toContain(FIND_WORDS.onBoard);
    expect(row("Fern Fund")).toBeDefined();
    expect(next.value).toBe("Noor");
  });

  it("sends one add for two presses", async () => {
    await show();
    await press(FIND_WORDS.addPeople);
    let answer!: (r: Response) => void;
    const send = vi.fn(() => new Promise<Response>((r) => (answer = r)));
    vi.stubGlobal("fetch", send);
    // Two in one go, before the row is drawn busy, then one more.
    await act(async () => {
      button(FIND_WORDS.addToBoard, row("Larch Capital"))!.click();
      button(FIND_WORDS.addToBoard, row("Larch Capital"))!.click();
    });
    await press(FIND_WORDS.adding, row("Larch Capital"));
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => answer(new Response(JSON.stringify({ error: "name_needed", message: FIND_MESSAGES.name_needed }), { status: 400 })));
    expect(row("Larch Capital").textContent).toContain(FIND_MESSAGES.name_needed);
    // Answered, so the next press is a new try.
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("says why it didn't work, keeps what was typed, and forgets the message on the next try", async () => {
    answers[`POST ${FIRMS_PATH}`] = { status: 400, body: { error: "bad_reach", message: FIND_MESSAGES.bad_reach } };
    await show();
    await press(FIND_WORDS.addPeople);
    type("Teal Ventures", { first: "Noor", reach: "noor" });
    await press(FIND_WORDS.addToBoard, row("Teal Ventures"));
    expect(row("Teal Ventures").textContent).toContain(FIND_MESSAGES.bad_reach);
    expect(row("Teal Ventures").querySelector<HTMLInputElement>('input[name="firstName"]')!.value).toBe("Noor");
    expect(row("Larch Capital").textContent).not.toContain(FIND_MESSAGES.bad_reach);
    expect(links(row("Teal Ventures"))[FIND_WORDS.openPage]).toBeUndefined();
    answers[`POST ${FIRMS_PATH}`] = { status: 409, body: { error: "elsewhere", message: elsewhereLine("Noor Example", "Harbour Seed", "Stage"), personId: "ct_noor" } };
    await press(FIND_WORDS.addToBoard, row("Teal Ventures"));
    expect(row("Teal Ventures").textContent).not.toContain(FIND_MESSAGES.bad_reach);
    expect(row("Teal Ventures").textContent).toContain("Noor Example is already in People, at Harbour Seed.");
    expect(links(row("Teal Ventures"))[FIND_WORDS.openPage]).toBe("/admin/crm/people/ct_noor");
  });

  it("offers someone who went into People but not onto the board, by one press", async () => {
    answers[`POST ${FIRMS_PATH}`] = { status: 409, body: { error: "not_placed", message: FIND_MESSAGES.not_placed, personId: "ct_ana" } };
    await show();
    await press(FIND_WORDS.addPeople);
    type("Larch Capital", { first: "Ana", reach: "ana@larch-capital.example" });
    answers[`GET ${FIRMS_PATH}`] = { body: list([{ ...LARCH, people: [{ id: "ct_ana", name: "Ana" }] }, TEAL, MOSS]) };
    await press(FIND_WORDS.addToBoard, row("Larch Capital"));
    expect(row("Larch Capital").textContent).toContain(FIND_MESSAGES.not_placed);
    expect(row("Larch Capital").textContent).toContain(worksThere("Ana"));
    answers[`POST ${FIRMS_PATH}`] = { body: added("ct_ana", "Ana", { outcome: "placed" }) };
    await press(FIND_WORDS.putOnBoard, row("Larch Capital"));
    expect(asked("POST", FIRMS_PATH).at(-1)?.body).toEqual({ companyId: LARCH.companyId, personId: "ct_ana" });
    expect(row("Larch Capital").textContent).toContain(placedLine("placed", "Ana", "Research"));
  });
});

describe("someone in People there already", () => {
  it("comes first, one press from the board, with no search on LinkedIn until someone else is wanted", async () => {
    answers[`POST ${FIRMS_PATH}`] = { body: added("ct_jo", "Jo Example", { outcome: "placed", intro: false }) };
    await show();
    await press(FIND_WORDS.addPeople);
    expect(row("Moss Partners").textContent).toContain(worksThere("Jo Example"));
    expect(row("Moss Partners").querySelector("form")).toBeNull();
    expect(links(row("Moss Partners"))).toEqual({});
    await press(FIND_WORDS.putOnBoard, row("Moss Partners"));
    expect(asked("POST", FIRMS_PATH).map((c) => c.body)).toEqual([{ companyId: MOSS.companyId, personId: "ct_jo" }]);
    // Only a phone number for them: their page, as no intro can go to it.
    expect(links(row("Moss Partners"))).toEqual({ [FIND_WORDS.openPage]: "/admin/crm/people/ct_jo" });
  });

  it("gives way to the form for someone else, with focus in it", async () => {
    await show();
    await press(FIND_WORDS.addPeople);
    await press(FIND_WORDS.someoneElse, row("Moss Partners"));
    expect(document.activeElement).toBe(row("Moss Partners").querySelector('input[name="firstName"]'));
    expect(row("Moss Partners").textContent).not.toContain(worksThere("Jo Example"));
    expect(Object.keys(links(row("Moss Partners")))).toEqual([FIND_WORDS.lookOnLinkedIn]);
  });
});

describe("opened from elsewhere", () => {
  it("opens the list once a search's firms were added, and says that it has", async () => {
    const onOpened = vi.fn();
    await show({ opens: "people", onOpened });
    expect(onOpened).toHaveBeenCalledTimes(1);
    expect(row("Larch Capital")).toBeDefined();
    expect(document.activeElement?.getAttribute("aria-label")).toBe(FIND_WORDS.atEach);
    await draw({ opens: null, onOpened });
    await press(FIND_WORDS.close);
    expect(button(FIND_WORDS.addPeople)).toBeDefined();
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it("opens the search from a tool's page as soon as the tool is there to search with", async () => {
    const tool = { connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: "fund-finder", name: "Fund Finder", icon: null, initials: "FF", stages: [], sectors: [], regions: [], countries: [], closed: false, deckStage: null };
    answers[`GET ${FIND_PATH}`] = { body: { show: "button", tools: [tool] } };
    const onOpened = vi.fn();
    await show({ opens: "find", onOpened });
    expect(onOpened).toHaveBeenCalledTimes(1);
    expect(host.querySelector(`section[aria-label="${FIND_WORDS.button}"]`)).not.toBeNull();
    // The firms that wait keep to their line.
    expect(text()).toContain(nobodyLine(3));
  });
});

describe("withNobody", () => {
  it("leaves out a firm someone on the board names, whatever the case or the spaces around it", () => {
    expect(withNobody([LARCH, TEAL, MOSS], [null, " LARCH capital", undefined, "Moss"]).map((f) => f.name)).toEqual(["Teal Ventures", "Moss Partners"]);
  });
});
