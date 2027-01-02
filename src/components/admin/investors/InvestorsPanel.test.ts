// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { personHref } from "@/lib/audience/paths";
import { PUBLIC_LIST } from "@/lib/crm/paste/publicLists";
import { pickFrom, SHEET_WORDS } from "@/lib/crm/paste/sheetWords";
import { PASTE_WORDS } from "@/lib/crm/paste/words";
import type { Checks } from "@/lib/raise/brief/match";
import { allWritten, atStage, BRIEF_FROM, BRIEF_MESSAGES, BRIEF_NEEDS, BRIEF_WORDS, GROUP_WORDS, matchLine, newestOnly, notOffered, seeAll, takeOff } from "@/lib/raise/brief/words";
import { FIND_MESSAGES, FIND_WORDS, showingFirms, suggestLine, worksThere } from "@/lib/raise/find/words";
import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import type { BriefState, FirmLine, InvestorFirms } from "./briefApi";

// Find investors' own page: every state of it, by keyboard too, with and without the Raise kit. Every
// business, firm and person here is made up.
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { InvestorsPanel } = await import("./InvestorsPanel");
// Loaded by the page only when it is needed: here already, so no test waits for it.
await import("../connectors/DrivePicker");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BRIEF = "GET /api/admin/raise/investors/brief";
const SAVE = "PUT /api/admin/raise/investors/brief";
const FIRMS = "GET /api/admin/raise/investors/firms";
const ADD = "POST /api/admin/raise/investors/people";
const FIND = "GET /api/admin/raise/investors";

/** A home refill business. */
const REFILLS: RaiseBriefAnswers = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "idea" };
const COUNTRIES = [
  { value: "IE", label: "Ireland" },
  { value: "GB", label: "United Kingdom" },
];
const about = (saved: RaiseBriefAnswers | null = REFILLS, start: Partial<NonNullable<Extract<BriefState, { show: true }>["start"]>> = {}): BriefState => ({
  show: true,
  saved,
  start: saved ? null : { round: null, sectors: [], country: null, stage: null, currency: "GBP", ...start },
  countries: COUNTRIES,
});
const yes = (says: string) => ({ verdict: "fits", says }) as const;
const no = (says: string) => ({ verdict: "out", says }) as const;
const UNSAID = { verdict: "unknown", says: null } as const;
const NOTHING: Checks = { round: UNSAID, sector: UNSAID, country: UNSAID, cheque: UNSAID, idea: UNSAID };
const FITS: Checks = { round: yes("Pre-seed"), sector: yes("Home"), country: yes("United Kingdom"), cheque: yes("£25,000 to £150,000"), idea: UNSAID };
const firm = (name: string, over: Partial<FirmLine> = {}): FirmLine => ({
  id: `co_${name.toLowerCase().replace(/[^a-z]+/g, "_")}`,
  name,
  kind: "VC",
  where: "Leeds",
  from: { via: "paste", source: "An event list" },
  addedAt: "2026-12-04T12:00:00.000Z",
  checks: FITS,
  person: null,
  stage: null,
  written: false,
  people: [],
  more: 0,
  ...over,
});
const HARBOUR = firm("Harbour Row Capital", { person: { id: "ct_jo", name: "Jo Example", intro: true } });
const FENNEL = firm("Fennel Street Angels", { kind: "Angel group", where: "Bristol", checks: { ...FITS, sector: yes("Any sector"), cheque: UNSAID }, addedAt: "2026-12-03T12:00:00.000Z" });
const TEAL = firm("Teal Ventures", { checks: { ...FITS, sector: no("Fintech") } });
const MOSS = firm("Moss Partners", { checks: NOTHING, people: [{ id: "ct_sam", name: "Sam Sample" }] });
const LARCH = firm("Larch Capital", { stage: "Contacted", written: true });
const list = (firms: FirmLine[], over: Partial<Extract<InvestorFirms, { show: true }>> = {}): InvestorFirms => ({ show: true, brief: REFILLS, firms, total: firms.length, complete: true, stage: "Research", ...over });
const TOOL = {
  connectionId: "dc_1",
  connectorId: "investor-tool",
  name: "Fund Finder",
  icon: null,
  initials: "FF",
  stages: [
    { value: "pre", label: "Pre-seed" },
    { value: "seed", label: "Seed" },
  ],
  sectors: [],
  regions: [],
  countries: [],
  closed: false,
  deckStage: null,
};
const tool = (stage: string) => ({ show: "button", tools: [{ ...TOOL, start: { stage: TOOL.stages.find((s) => s.value === stage)!, sector: null, where: null, noSector: [] } }] });
const added = (id: string, name: string) => ({ outcome: "added", person: { id, name }, stage: "Research", intro: true });
const DOWN = { status: 500, body: { error: "failed" } };

let root: Root | null = null;
let host: HTMLElement;
let calls: Array<{ key: string; body: unknown }>;
let answers: Record<string, { status?: number; body: unknown }>;
/** Requests that wait for their answer, by what they ask for, in the order they were sent. */
let held: Record<string, Array<(body: unknown, status?: number) => Promise<void>>>;
const hold = (key: string): (typeof held)[string] => (held[key] = []);
type Props = Parameters<typeof InvestorsPanel>[0];
let props: Props;

beforeEach(() => {
  calls = [];
  held = {};
  answers = { [BRIEF]: { body: about() }, [FIRMS]: { body: list([HARBOUR, FENNEL, TEAL, MOSS]) }, [FIND]: { body: { show: "nothing" } } };
  props = { kit: true, programmes: true, drives: [], canFind: true, linked: true, onPaste: vi.fn(), onSheet: vi.fn(), onFound: vi.fn(), addedFirms: [], opens: null, onOpened: vi.fn(), onBack: vi.fn() };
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

const draw = (over: Partial<Props> = {}) => act(async () => root!.render(createElement(InvestorsPanel, (props = { ...props, ...over }))));
const show = async (over: Partial<Props> = {}) => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await draw(over);
};
const text = (within: Element = host) => within.textContent ?? "";
const asked = (key: string) => calls.filter((c) => c.key === key);
/** By the words on it, or read out for it. */
const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find((b) => [b.textContent?.trim(), b.getAttribute("aria-label")].includes(name));
const press = async (name: string, within: ParentNode = host) => {
  const b = button(name, within);
  if (!b) throw new Error(`no button ${name}`);
  await act(async () => {
    b.focus();
    b.click();
  });
};
/** Whether the words are on a link, and where it goes. */
const linkTo = (words: string, within: ParentNode = host) => [...within.querySelectorAll("a")].find((a) => a.textContent === words)?.getAttribute("href") ?? null;
const card = (title: string) => {
  const s = host.querySelector(`section[aria-label="${title}"]`);
  if (!s) throw new Error(`no card ${title}`);
  return s;
};
const cards = () => [...host.querySelectorAll("section section")].map((s) => s.getAttribute("aria-label"));
const rows = () => [...card(BRIEF_WORDS.lists).querySelectorAll<HTMLElement>('li[id^="firm-"]')];
const names = () => rows().map((li) => li.querySelector('[id$="-name"]')?.textContent);
const row = (name: string) => {
  const li = rows().find((x) => x.querySelector('[id$="-name"]')?.textContent === name);
  if (!li) throw new Error(`no row for ${name}`);
  return li;
};
const setValue = (el: HTMLInputElement | HTMLSelectElement, value: string) =>
  act(async () => {
    el.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
const field = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no field ${id}`);
  return el as HTMLInputElement;
};
const choose = (value: string) => act(async () => host.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!.click());
const picked = () => [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')].map((r) => r.value);
const pressed = () => [...card(BRIEF_WORDS.lists).querySelectorAll("button[aria-pressed]")].map((b) => `${b.getAttribute("aria-pressed") === "true" ? "on" : "off"} ${b.textContent?.trim()}`);
const firstVisit = (start: Parameters<typeof about>[1] = {}) => {
  answers[BRIEF] = { body: about(null, start) };
  answers[FIRMS] = { body: list([], { brief: null }) };
};

describe("the first visit", () => {
  it("opens at what YouGrow knows, says where each answer came from, and never fills in the amount", async () => {
    firstVisit({ round: "seed", sectors: ["home"], country: "GB", stage: "running" });
    await show();
    const form = card(BRIEF_WORDS.raising);
    for (const from of Object.values(BRIEF_FROM)) expect(text(form)).toContain(from);
    expect(picked()).toEqual(["seed", "running"]);
    expect([field("brief-amount").value, field("brief-country").value]).toEqual(["", "GB"]);
    expect(button(takeOff("Home"))).toBeDefined();
    expect(button(BRIEF_WORDS.cancel)).toBeUndefined();
  });

  it("says where an answer came from only while it is still that one", async () => {
    firstVisit({ round: "seed", sectors: ["home"], country: "GB" });
    await show();
    await choose("pre_seed");
    await setValue(field("brief-country"), "IE");
    await press(BRIEF_WORDS.anotherSector);
    await press("Clothes");
    for (const from of Object.values(BRIEF_FROM)) expect(text()).not.toContain(from);
    await choose("seed");
    expect(text()).toContain(BRIEF_FROM.round);
  });

  it("offers each way to add investors with what it takes, and nothing that needs a list", async () => {
    firstVisit();
    answers[FIND] = { body: tool("seed") };
    await show();
    expect(cards()).toEqual([BRIEF_WORDS.raising, BRIEF_WORDS.addFirst]);
    const ways = card(BRIEF_WORDS.addFirst);
    expect(text(ways)).toContain(BRIEF_WORDS.needsSite);
    expect([...ways.querySelectorAll("li")].map((li) => text(li).trim())).toEqual([
      `${PASTE_WORDS.button}${BRIEF_WORDS.pasteWay}`,
      `Search with Fund Finder${BRIEF_WORDS.toolWay}`,
      `${PUBLIC_LIST.title}${BRIEF_WORDS.publicWay}`,
    ]);
    await press(PASTE_WORDS.button);
    await press(PUBLIC_LIST.title);
    expect(vi.mocked(props.onPaste).mock.calls).toEqual([[false], [true]]);
  });

  it("asks for each answer that is missing, lands on the first, and sends nothing", async () => {
    firstVisit({ round: "seed", stage: "idea" });
    await show();
    await setValue(field("brief-amount"), "about 250");
    await press(BRIEF_WORDS.save);
    expect(document.activeElement).toBe(field("brief-amount"));
    expect(field("brief-amount").getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field("brief-amount").getAttribute("aria-describedby")!)?.textContent).toBe(BRIEF_NEEDS.amount);
    for (const need of [BRIEF_NEEDS.sectors, BRIEF_NEEDS.country]) expect(text()).toContain(need);
    for (const need of [BRIEF_NEEDS.round, BRIEF_NEEDS.stage]) expect(text()).not.toContain(need);
    // Each goes as it is answered.
    await setValue(field("brief-amount"), "£250k");
    expect(text()).not.toContain(BRIEF_NEEDS.amount);
    await press(BRIEF_WORDS.save);
    expect(document.activeElement?.textContent).toBe(BRIEF_WORDS.firstSector);
    expect(asked(SAVE)).toEqual([]);
  });

  it("saves once, lands on Change, and looks through the lists again", async () => {
    firstVisit({ round: "pre_seed", sectors: ["home"], country: "GB", stage: "idea" });
    await show();
    const save = hold(SAVE);
    await setValue(field("brief-amount"), "£250k");
    await act(async () => field("brief-amount").form!.requestSubmit());
    expect(button(BRIEF_WORDS.saving)?.getAttribute("aria-disabled")).toBe("true");
    // Neither a second press nor a change while it is on its way counts.
    await press(BRIEF_WORDS.saving);
    await choose("seed");
    expect(asked(SAVE).map((c) => c.body)).toEqual([REFILLS]);
    answers[FIRMS] = { body: list([]) };
    await save[0]!({ saved: REFILLS });
    expect(text(card(BRIEF_WORDS.raising))).toContain("Pre-seed, £250,000 · Home · United Kingdom · still an idea");
    expect(document.activeElement?.textContent).toBe(BRIEF_WORDS.change);
    expect(asked(FIRMS)).toHaveLength(2);
  });

  it("shows the amount as it read it, with the currency someone typed", async () => {
    firstVisit();
    await show();
    await setValue(field("brief-amount"), "$1.5m");
    await act(async () => field("brief-country").focus());
    expect(field("brief-amount").value).toBe("1,500,000");
    expect(host.querySelector<HTMLSelectElement>(`select[aria-label="${BRIEF_WORDS.currency}"]`)?.value).toBe("USD");
  });

  it("keeps the dollar already picked, and says when a currency can't be", async () => {
    firstVisit({ round: "seed", sectors: ["home"], country: "GB", stage: "idea", currency: "AUD" });
    await show();
    const currency = () => host.querySelector<HTMLSelectElement>(`select[aria-label="${BRIEF_WORDS.currency}"]`)?.value;
    await setValue(field("brief-amount"), "$500k");
    await act(async () => field("brief-country").focus());
    expect([field("brief-amount").value, currency()]).toEqual(["500,000", "AUD"]);
    await setValue(field("brief-amount"), "CHF 200k");
    await press(BRIEF_WORDS.save);
    expect([text().includes(notOffered("CHF")), currency(), asked(SAVE)]).toEqual([true, "AUD", []]);
  });

  it("says a brand's first list is loading, or didn't load, and never that there is none", async () => {
    answers[FIRMS] = { body: list([]) };
    await show();
    const firms = hold(FIRMS);
    await draw({ addedFirms: ["harbour.example"] });
    expect([cards(), text(card(BRIEF_WORDS.lists)).includes(FIND_WORDS.loading)]).toEqual([[BRIEF_WORDS.raising, BRIEF_WORDS.lists, BRIEF_WORDS.moreWays], true]);
    await firms[0]!({ error: "failed" }, 500);
    expect(text(card(BRIEF_WORDS.lists))).toContain(BRIEF_MESSAGES.firms_not_loaded);
    await press(FIND_WORDS.tryAgain);
    expect(document.activeElement?.id).toBe("investors-panel");
    await firms[1]!(list([HARBOUR]));
    expect(names()).toEqual(["Harbour Row Capital"]);
    // People only: no firm of theirs was added, so the ways to add one stay while it looks.
    act(() => root!.unmount());
    held = {};
    await show({ addedFirms: [] });
    const later = hold(FIRMS);
    await draw({ addedFirms: [] });
    expect(cards()).toContain(BRIEF_WORDS.addFirst);
    await later[0]!(list([]));
    expect(cards()).toContain(BRIEF_WORDS.addFirst);
  });
});

describe("what you do", () => {
  const add = () => document.getElementById("brief-sector-add");
  const choices = () => [...card(BRIEF_WORDS.raising).querySelectorAll("ul button")].map((b) => b.textContent);
  it("takes up to three, and keeps focus beside what changed", async () => {
    firstVisit();
    await show();
    await press(BRIEF_WORDS.firstSector);
    await press("Clothes");
    expect(document.activeElement).toBe(add());
    expect(choices()).toEqual([]);
    for (const sector of ["Pets", "Home"]) {
      await press(BRIEF_WORDS.anotherSector);
      expect(choices()).toContain(sector);
      expect(choices()).not.toContain("Clothes");
      await press(sector);
    }
    expect(add()).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe(takeOff("Home"));
    await press(takeOff("Pets"));
    expect(document.activeElement).toBe(add());
    expect([takeOff("Clothes"), takeOff("Home"), takeOff("Pets")].map((b) => !!button(b))).toEqual([true, true, false]);
  });

  it("closes the choices with Escape, back on the button that opened them", async () => {
    firstVisit();
    await show();
    await press(BRIEF_WORDS.firstSector);
    const pets = button("Pets")!;
    await act(async () => {
      pets.focus();
      pets.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(add()?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(add());
  });
});

describe("changing the answers", () => {
  it("opens on the round picked, and Cancel puts the line back", async () => {
    await show();
    await press(BRIEF_WORDS.change);
    expect(document.activeElement).toBe(host.querySelector('input[value="pre_seed"]'));
    expect(field("brief-amount").value).toBe("250,000");
    await choose("seed");
    await press(BRIEF_WORDS.cancel);
    expect(text(card(BRIEF_WORDS.raising))).toContain("Pre-seed, £250,000");
    expect(document.activeElement?.textContent).toBe(BRIEF_WORDS.change);
    expect(asked(SAVE)).toEqual([]);
  });

  it("shows the answers another admin has saved since, as the firms are checked against them", async () => {
    await show();
    const seed = { ...REFILLS, round: "seed" as const };
    answers[FIRMS] = { body: list([HARBOUR], { brief: seed }) };
    await draw({ addedFirms: ["harbour.example"] });
    expect(text(card(BRIEF_WORDS.raising))).toContain("Seed, £250,000");
    await press(BRIEF_WORDS.change);
    expect(picked()).toContain("seed");
  });

  it("stays open with the answers when it doesn't save, and says why", async () => {
    answers[SAVE] = { status: 409, body: { error: "not_set_up" } };
    await show();
    await press(BRIEF_WORDS.change);
    await choose("seed");
    await press(BRIEF_WORDS.save);
    expect(text()).toContain(BRIEF_MESSAGES.not_set_up);
    expect(picked()).toContain("seed");
    answers[SAVE] = DOWN;
    await press(BRIEF_WORDS.save);
    expect(text()).toContain(BRIEF_MESSAGES.failed);
  });

  it("never shows the firms as they fitted the old answers", async () => {
    const seed = { ...REFILLS, round: "seed" as const };
    answers[SAVE] = { body: { saved: seed } };
    await show();
    await press("Home");
    await press(seeAll(4));
    const firms = hold(FIRMS);
    await press(BRIEF_WORDS.change);
    await choose("seed");
    await press(BRIEF_WORDS.save);
    expect(names()).toEqual([]);
    expect(text(card(BRIEF_WORDS.lists))).toContain(FIND_WORDS.loading);
    await firms[0]!(list([TEAL], { brief: seed }));
    // The filter left out before is back in, and only what fits is shown.
    expect(pressed()).toEqual(["on Seed", "on Home", "on United Kingdom", "on Cheques that suit £250,000"]);
    expect(button(BRIEF_WORDS.onlyFits)).toBeUndefined();
  });
});

describe("from your lists", () => {
  it("shows each firm that fits, with what its list says, who is there and what to do next", async () => {
    await show();
    const lists = card(BRIEF_WORDS.lists);
    expect(text(lists)).toContain("4 firms");
    expect(pressed()).toEqual(["on Pre-seed", "on Home", "on United Kingdom", "on Cheques that suit £250,000"]);
    expect(text(lists)).toContain(matchLine(2));
    expect(names()).toEqual(["Harbour Row Capital", "Fennel Street Angels"]);
    const harbour = row("Harbour Row Capital");
    expect(text(harbour)).toContain("a fund in Leeds · from an event list, 4 Dec");
    expect([...harbour.querySelectorAll("li")].map((li) => text(li))).toEqual(["Pre-seed, fits", "Home, fits", "United Kingdom, fits", "£25,000 to £150,000, fits"]);
    expect(text(harbour)).toContain("Jo Example. Nobody has written to them yet.");
    expect(linkTo(FIND_WORDS.draftIntro, harbour)).toBe(`${personHref("ct_jo")}#intro`);
    expect(linkTo("Harbour Row Capital")).toBe(`/admin/crm?tab=companies&company=${HARBOUR.id}`);
    const fennel = row("Fennel Street Angels");
    expect([...fennel.querySelectorAll("li")].map((li) => text(li))).toEqual(["Pre-seed, fits", "Any sector, fits", "United Kingdom, fits", "Cheque not known"]);
    expect(text(fennel)).toContain(BRIEF_WORDS.nobodyThere);
    expect(button(BRIEF_WORDS.addPerson, fennel)?.getAttribute("aria-describedby")).toBe(`firm-${FENNEL.id}-name`);
    expect(text(lists)).toContain("1 doesn't fit. 1 doesn't say which rounds or sectors it backs.");
  });

  it("shows what a list says that can't be compared, with no button for it and nothing said of the others", async () => {
    const dollars = { verdict: "unknown", says: "$250,000 to $1,000,000" } as const;
    answers[FIRMS] = { body: list([{ ...HARBOUR, checks: { ...FITS, cheque: dollars } }, { ...FENNEL, checks: { ...FITS, cheque: UNSAID } }]) };
    await show();
    expect(pressed()).toEqual(["on Pre-seed", "on Home", "on United Kingdom"]);
    expect([...row("Harbour Row Capital").querySelectorAll("li")].map((li) => text(li))).toEqual(["Pre-seed, fits", "Home, fits", "United Kingdom, fits", "$250,000 to $1,000,000, can't tell if it fits"]);
    expect(row("Fennel Street Angels").querySelectorAll("li")).toHaveLength(3);
  });

  it("names someone in a stage of the brand's own, which says neither that they've been written to nor that they haven't", async () => {
    answers[FIRMS] = { body: list([{ ...HARBOUR, stage: "Shortlist" }]) };
    await show();
    expect(text(row("Harbour Row Capital"))).toContain(atStage("Jo Example", "Shortlist"));
    expect(linkTo(FIND_WORDS.draftIntro, row("Harbour Row Capital"))).toBe(`${personHref("ct_jo")}#intro`);
    await press(seeAll(1));
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(text()).toContain(BRIEF_WORDS.everyoneHas);
  });

  it("leaves a filter out and takes it back, by the same button", async () => {
    await show();
    await press("Home");
    expect(pressed()).toContain("off Home");
    expect(names()).toEqual(["Harbour Row Capital", "Teal Ventures", "Fennel Street Angels"]);
    expect(text(row("Teal Ventures"))).not.toContain("Fintech");
    await press("Home");
    expect(names()).toEqual(["Harbour Row Capital", "Fennel Street Angels"]);
  });

  it("shows every firm in groups, or only the ones with nobody on the board, and goes back", async () => {
    answers[FIRMS] = { body: list([HARBOUR, FENNEL, TEAL, MOSS, LARCH]) };
    await show();
    expect(text()).toContain("You've written to 1 more that fits.");
    await press(seeAll(5));
    expect(document.activeElement?.textContent).toBe(BRIEF_WORDS.onlyFits);
    expect([...host.querySelectorAll("h4")].map((h) => h.textContent)).toEqual([GROUP_WORDS.matches, GROUP_WORDS.written, GROUP_WORDS.unsaid, GROUP_WORDS.out]);
    expect(names()).toEqual(["Harbour Row Capital", "Fennel Street Angels", "Larch Capital", "Moss Partners", "Teal Ventures"]);
    const larch = row("Larch Capital");
    expect(text(larch)).toContain("On the board, in Contacted.");
    expect(larch.querySelectorAll("button")).toHaveLength(0);
    expect([...row("Teal Ventures").querySelectorAll("li")].map((li) => text(li))).toContain("Fintech, doesn't fit");
    expect(text(row("Moss Partners"))).toContain("Sam Sample is in People, but not on the board.");
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(names()).toEqual(["Fennel Street Angels", "Moss Partners", "Teal Ventures"]);
    await press(BRIEF_WORDS.onlyFits);
    expect(names()).toEqual(["Harbour Row Capital", "Fennel Street Angels"]);
    expect(document.activeElement?.textContent).toBe(seeAll(5));
  });

  it("says when every firm has someone on the board", async () => {
    answers[FIRMS] = { body: list([HARBOUR, LARCH]) };
    await show();
    await press(seeAll(2));
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(names()).toEqual([]);
    expect(text()).toContain(BRIEF_WORDS.everyoneHas);
  });

  it("says why nothing shows: which filter to leave out, what a list doesn't say, or that they have all been written to", async () => {
    answers[FIRMS] = { body: list([TEAL, MOSS]) };
    await show();
    expect(text()).toContain("None of your 2 firms fit all of this. Without Home, 1 does.");
    answers[FIRMS] = { body: list([MOSS]) };
    await draw({ addedFirms: ["moss.example"] });
    expect(text()).toContain("This firm doesn't say which rounds or sectors it backs. Paste it with its web address and Stage, Sector and Country columns. Nothing already there changes.");
    expect(pressed()).toEqual([]);
    answers[FIRMS] = { body: list([LARCH, MOSS]) };
    await draw({ addedFirms: ["larch.example"] });
    expect(text()).toContain(allWritten(1));
    await press(BRIEF_WORDS.seeBoard);
    expect(props.onBack).toHaveBeenCalledOnce();
  });

  it("asks for the answers first, and still shows every firm, with nothing said about fitting", async () => {
    answers[BRIEF] = { body: about(null) };
    answers[FIRMS] = { body: list([{ ...HARBOUR, checks: {} }, { ...MOSS, checks: {} }], { brief: null }) };
    await show();
    const lists = card(BRIEF_WORDS.lists);
    expect(text(lists)).toContain(BRIEF_WORDS.saveFirst);
    expect(names()).toEqual([]);
    await press(seeAll(2));
    expect(names()).toEqual(["Harbour Row Capital", "Moss Partners"]);
    expect([pressed(), lists.querySelectorAll("h4").length, lists.querySelectorAll("li li").length]).toEqual([[], 0, 0]);
    await press(FIND_WORDS.close);
    expect(document.activeElement?.textContent).toBe(seeAll(2));
  });

  it("shows more a page at a time, landing on the first new one, and says what it couldn't read or hold", async () => {
    const many = Array.from({ length: 25 }, (_, i) => firm(`Fund ${String.fromCharCode(65 + i)}`));
    answers[FIRMS] = { body: list(many, { total: 40, complete: false }) };
    await show();
    expect(names()).toHaveLength(20);
    expect(text()).toContain(showingFirms(20, 25));
    expect(text()).toContain(newestOnly(40, 25));
    expect(text()).toContain(BRIEF_WORDS.partial);
    await press(FIND_WORDS.showMore);
    expect(names()).toHaveLength(25);
    expect(document.activeElement).toBe(row("Fund U"));
  });

  it("keeps the last list when a newer one doesn't load, says so, and tries again", async () => {
    await show();
    answers[FIRMS] = DOWN;
    await draw({ addedFirms: ["new.example"] });
    expect(names()).toHaveLength(2);
    expect(text()).toContain(BRIEF_MESSAGES.firms_not_loaded);
    answers[FIRMS] = { body: list([HARBOUR]) };
    await press(FIND_WORDS.tryAgain);
    expect(names()).toEqual(["Harbour Row Capital"]);
    expect(text()).not.toContain(BRIEF_MESSAGES.firms_not_loaded);
    expect(document.activeElement?.id).toBe("investors-panel");
  });
});

describe("a person at a firm", () => {
  const type = (name: string, values: Record<string, string>) =>
    act(async () => {
      for (const [key, value] of Object.entries(values)) {
        const el = row(name).querySelector<HTMLInputElement>(`input[name="${key}"]`)!;
        el.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
  const typed = (name: string) => [...row(name).querySelectorAll<HTMLInputElement>("form input")].map((i) => i.value);
  const JO = { firstName: "Ana", lastName: "Example", reach: "ana@fennel.example" };

  it("opens in the firm's row on its first field, adds them, and leads to their intro", async () => {
    answers[ADD] = { body: added("ct_ana", "Ana Example") };
    await show();
    await press(BRIEF_WORDS.addPerson);
    expect(document.activeElement?.getAttribute("name")).toBe("firstName");
    expect(linkTo(FIND_WORDS.lookOnLinkedIn, row("Fennel Street Angels"))).toContain("Fennel%20Street%20Angels");
    await type("Fennel Street Angels", JO);
    await press(FIND_WORDS.addToBoard);
    expect(asked(ADD).map((c) => c.body)).toEqual([{ companyId: FENNEL.id, ...JO }]);
    const fennel = row("Fennel Street Angels");
    expect(text(fennel)).toContain("Ana Example starts in Research.");
    expect(text(fennel)).not.toContain(BRIEF_WORDS.nobodyThere);
    expect(button(BRIEF_WORDS.addPerson)).toBeUndefined();
    expect(linkTo(FIND_WORDS.draftIntro, fennel)).toBe(`${personHref("ct_ana")}#intro`);
    expect(document.activeElement?.textContent).toBe(FIND_WORDS.draftIntro);
    // Nothing loads again under them.
    expect(asked(FIRMS)).toHaveLength(1);
  });

  it("closes back on its button, and keeps what was typed for when it opens again, or its filter comes back", async () => {
    await show();
    await press(BRIEF_WORDS.addPerson);
    await type("Fennel Street Angels", JO);
    await press(FIND_WORDS.close, row("Fennel Street Angels"));
    expect(document.activeElement?.textContent).toBe(BRIEF_WORDS.addPerson);
    expect(host.querySelector("form")).toBeNull();
    await press(BRIEF_WORDS.addPerson);
    expect(typed("Fennel Street Angels")).toEqual(Object.values(JO));
    await press(seeAll(4));
    await press(BRIEF_WORDS.onlyFits);
    expect(typed("Fennel Street Angels")).toEqual(Object.values(JO));
  });

  it("offers whoever is in People there first", async () => {
    answers[ADD] = { body: { ...added("ct_sam", "Sam Sample"), outcome: "placed" } };
    await show();
    await press(seeAll(4));
    await press(BRIEF_WORDS.addPerson, row("Moss Partners"));
    const moss = row("Moss Partners");
    expect(text(moss)).toContain(worksThere("Sam Sample"));
    expect(text(moss)).not.toContain("but not on the board");
    expect(document.activeElement?.textContent).toBe(FIND_WORDS.putOnBoard);
    expect(moss.querySelector("form")).toBeNull();
    await press(FIND_WORDS.putOnBoard);
    expect(asked(ADD).map((c) => c.body)).toEqual([{ companyId: MOSS.id, personId: "ct_sam" }]);
    expect(text(row("Moss Partners"))).toContain("Sam Sample was already in People. They start in Research.");
  });

  it("keeps the row and what is typed there while a pasted list comes in, and once it holds them shows their line", async () => {
    await show();
    await press(BRIEF_WORDS.addPerson);
    await type("Fennel Street Angels", JO);
    const firms = hold(FIRMS);
    await draw({ addedFirms: ["new.example"] });
    expect(names()).toHaveLength(2);
    const newer = Array.from({ length: 22 }, (_, i) => firm(`Fund ${String.fromCharCode(65 + i)}`));
    await firms[0]!(list([...newer, HARBOUR, FENNEL]));
    expect(names()).toHaveLength(21);
    expect(typed("Fennel Street Angels")).toEqual(Object.values(JO));
    expect(document.activeElement?.getAttribute("name")).toBe("reach");
    answers[ADD] = { body: added("ct_ana", "Ana Example") };
    const before = props.addedFirms;
    await draw({ addedFirms: [...before] });
    await press(FIND_WORDS.addToBoard);
    // Asked for before the add, so it can't have them.
    await firms[1]!(list([FENNEL]));
    expect(text(row("Fennel Street Angels"))).toContain("Ana Example starts in Research.");
    await draw({ addedFirms: [...before] });
    await firms[2]!(list([{ ...FENNEL, person: { id: "ct_ana", name: "Ana Example", intro: true } }]));
    expect(text(row("Fennel Street Angels"))).toContain("Ana Example. Nobody has written to them yet.");
  });

  it("says a firm is gone where it was, and reads the lists again when a person is", async () => {
    answers[ADD] = { status: 404, body: { error: "firm_gone", message: FIND_MESSAGES.firm_gone } };
    await show();
    await press(BRIEF_WORDS.addPerson);
    await type("Fennel Street Angels", JO);
    await press(FIND_WORDS.addToBoard);
    expect(text(row("Fennel Street Angels"))).toContain(FIND_MESSAGES.firm_gone);
    expect(asked(FIRMS)).toHaveLength(1);
    answers[ADD] = { status: 404, body: { error: "person_gone", message: FIND_MESSAGES.person_gone } };
    answers[FIRMS] = { body: list([HARBOUR, FENNEL, TEAL, { ...MOSS, people: [] }]) };
    await press(seeAll(4));
    await press(BRIEF_WORDS.addPerson, row("Moss Partners"));
    await press(FIND_WORDS.putOnBoard);
    expect(asked(FIRMS)).toHaveLength(2);
    const moss = row("Moss Partners");
    expect(text(moss)).toContain(FIND_MESSAGES.person_gone);
    // The button that was pressed went with them.
    expect(document.activeElement).toBe(moss);
  });
});

describe("without the Raise kit in the plan", () => {
  it("leads to a person's page in place of an intro, and leaves programmes out", async () => {
    answers[ADD] = { body: added("ct_ana", "Ana Example") };
    await show({ kit: false, programmes: false });
    expect(linkTo(FIND_WORDS.openPage, row("Harbour Row Capital"))).toBe(personHref("ct_jo"));
    await press(BRIEF_WORDS.addPerson);
    await press(FIND_WORDS.addToBoard);
    expect(linkTo(FIND_WORDS.openPage, row("Fennel Street Angels"))).toBe(personHref("ct_ana"));
    expect(text()).not.toContain(FIND_WORDS.draftIntro);
    expect(linkTo(BRIEF_WORDS.programme)).toBeNull();
  });

  it("leads to their page too when there is no address to write to, with the kit", async () => {
    answers[FIRMS] = { body: list([{ ...HARBOUR, person: { id: "ct_jo", name: "Jo Example", intro: false } }]) };
    await show();
    expect(linkTo(FIND_WORDS.openPage)).toBe(personHref("ct_jo"));
    expect(linkTo(BRIEF_WORDS.programme)).toBe("/admin/raise?tab=applications");
  });
});

describe("a connected tool", () => {
  it("is suggested before one is connected, over the other ways to add investors", async () => {
    answers[FIND] = { body: { show: "suggest", tool: { ...TOOL, filters: ["stage"], note: null } } };
    await show();
    expect(cards()).toEqual([BRIEF_WORDS.raising, BRIEF_WORDS.lists, BRIEF_WORDS.moreWays]);
    const said = text();
    expect(said).toContain(suggestLine("Fund Finder", ["stage"], null));
    expect(said.indexOf(suggestLine("Fund Finder", ["stage"], null))).toBeLessThan(said.indexOf(BRIEF_WORDS.moreWays));
    expect(text(card(BRIEF_WORDS.moreWays))).not.toContain("Fund Finder");
  });

  it("is searched from here, by its own name, starting from the answers, and from new ones once they are saved", async () => {
    answers[FIND] = { body: tool("pre") };
    await show();
    await press("Search with Fund Finder");
    const search = card("Search with Fund Finder");
    expect(document.activeElement).toBe(search);
    expect(field("find-stage").value).toBe("pre");
    expect(text(search)).toContain(`Pre-seed comes from ${BRIEF_WORDS.raising}.`);
    answers[SAVE] = { body: { saved: { ...REFILLS, round: "seed" } } };
    answers[FIND] = { body: tool("seed") };
    await press(BRIEF_WORDS.change);
    await choose("seed");
    await press(BRIEF_WORDS.save);
    expect(field("find-stage").value).toBe("seed");
  });

  it("keeps a search that is on screen as it was asked for", async () => {
    answers[FIND] = { body: tool("pre") };
    answers["POST /api/admin/raise/investors/search"] = { body: { firms: [], matched: 0, more: false, unnamed: 0, usage: null } };
    await show();
    await press("Search with Fund Finder");
    await press(FIND_WORDS.search);
    answers[SAVE] = { body: { saved: { ...REFILLS, round: "seed" } } };
    answers[FIND] = { body: tool("seed") };
    await press(BRIEF_WORDS.change);
    await press(BRIEF_WORDS.save);
    expect(field("find-stage").value).toBe("pre");
    expect(text(card("Search with Fund Finder"))).not.toContain(`comes from ${BRIEF_WORDS.raising}`);
  });

  it("opens straight away when a tool's own page asked for it, and says when the tools didn't load", async () => {
    answers[FIND] = { body: tool("pre") };
    await show({ opens: "find" });
    expect(props.onOpened).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(card("Search with Fund Finder"));
    act(() => root!.unmount());
    answers[FIND] = DOWN;
    await show({ opens: null });
    expect(text()).toContain(BRIEF_MESSAGES.tools_not_loaded);
    expect(names()).toHaveLength(2);
  });

  it("asks for nothing while finding investors with a tool is off", async () => {
    await show({ canFind: false });
    expect(asked(FIND)).toEqual([]);
    expect(names()).toHaveLength(2);
  });
});

describe("a Google Sheet", () => {
  const ALEX = { id: "dcn_aaaaaaaaaaaaaaaaaaaa", label: "alex@example.com" };
  const SAM = { id: "dcn_bbbbbbbbbbbbbbbbbbbb", label: "sam@example.com" };
  const picker = (id: string) => `POST /api/admin/connectors/connections/${id}/picker`;
  /** Google's Picker, as its script leaves it on the page: which files it shows, and what someone picks in it. */
  let shows: string[];
  let pick: (docs: unknown[]) => Promise<void>;
  beforeEach(() => {
    shows = [];
    const builder: Record<string, unknown> = { build: () => ({ setVisible: () => undefined }) };
    for (const set of ["addView", "setOAuthToken", "setDeveloperKey", "setAppId", "enableFeature"]) builder[set] = () => builder;
    builder.setCallback = (cb: (data: unknown) => void) => {
      pick = (docs) => act(async () => cb({ action: "picked", docs }));
      return builder;
    };
    vi.stubGlobal("google", {
      picker: {
        Action: { PICKED: "picked", CANCEL: "cancel" },
        Response: { ACTION: "action", DOCUMENTS: "docs" },
        Document: { ID: "id", NAME: "name", MIME_TYPE: "mimeType", URL: "url" },
        Feature: { MULTISELECT_ENABLED: "multi" },
        ViewId: { DOCS: "docs" },
        DocsView: class {
          setMimeTypes = (types: string) => shows.push(types);
        },
        PickerBuilder: class {
          constructor() {
            return builder;
          }
        },
      },
    });
    for (const { id } of [ALEX, SAM]) answers[picker(id)] = { body: { accessToken: "made-up", apiKey: "made-up", appId: "1" } };
  });
  /** The button comes with Google's Picker, a moment after the page. */
  const drawn = (name: string) => vi.waitFor(() => act(async () => expect(button(name)?.disabled).toBe(false)));

  it("is one of the ways to add investors, for an admin who signed in to Google Drive", async () => {
    firstVisit();
    answers[FIND] = { body: tool("seed") };
    await show({ drives: [ALEX] });
    await drawn(SHEET_WORDS.pick);
    expect([...card(BRIEF_WORDS.addFirst).querySelectorAll("li")].map((li) => text(li).trim())).toEqual([
      `${PASTE_WORDS.button}${BRIEF_WORDS.pasteWay}`,
      `${SHEET_WORDS.pick}${SHEET_WORDS.way}`,
      `Search with Fund Finder${BRIEF_WORDS.toolWay}`,
      `${PUBLIC_LIST.title}${BRIEF_WORDS.publicWay}`,
    ]);
    await draw({ drives: [] });
    expect(text()).not.toContain(SHEET_WORDS.pick);
  });

  it("opens Google's Picker on their sheets, and reads the one they pick", async () => {
    await show({ drives: [ALEX] });
    await drawn(SHEET_WORDS.pick);
    expect([...card(BRIEF_WORDS.moreWays).querySelectorAll("button, a")].map((b) => b.textContent)).toEqual([SHEET_WORDS.pick, PUBLIC_LIST.title, BRIEF_WORDS.programme]);
    await press(SHEET_WORDS.pick);
    expect(asked(picker(ALEX.id))).toHaveLength(1);
    expect(shows).toEqual(["application/vnd.google-apps.spreadsheet"]);
    // Closing it without one changes nothing.
    await pick([]);
    expect(props.onSheet).not.toHaveBeenCalled();
    await pick([{ id: "1MadeUpInvestorSheet00", name: "Investors to ask", mimeType: "application/vnd.google-apps.spreadsheet", url: "" }]);
    expect(vi.mocked(props.onSheet).mock.calls).toEqual([[{ connectionId: ALEX.id, fileId: "1MadeUpInvestorSheet00", name: "Investors to ask" }]]);
  });

  it("has a button for each Google account, by its address", async () => {
    await show({ drives: [ALEX, SAM] });
    await drawn(pickFrom(SAM.label));
    expect(button(SHEET_WORDS.pick)).toBeUndefined();
    await press(pickFrom(SAM.label));
    await pick([{ id: "1MadeUpInvestorSheet00", name: "Investors to ask" }]);
    expect(vi.mocked(props.onSheet).mock.calls).toEqual([[{ connectionId: SAM.id, fileId: "1MadeUpInvestorSheet00", name: "Investors to ask" }]]);
  });

  it("says why Google's Picker didn't open, until one does", async () => {
    await show({ drives: [ALEX] });
    await drawn(SHEET_WORDS.pick);
    answers[picker(ALEX.id)] = { status: 409, body: { error: "signin_ended", message: "Google ended this sign in." } };
    await press(SHEET_WORDS.pick);
    expect(text(host.querySelector('[role="alert"]')!)).toBe("Google ended this sign in.");
    answers[picker(ALEX.id)] = { body: { accessToken: "made-up", apiKey: "made-up", appId: "1" } };
    await press(SHEET_WORDS.pick);
    await pick([{ id: "1MadeUpInvestorSheet00", name: "Investors to ask" }]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("the page", () => {
  it("takes focus as it opens, and goes back to the board", async () => {
    await show();
    expect(document.activeElement?.id).toBe("investors-panel");
    await press(BRIEF_WORDS.back);
    expect(props.onBack).toHaveBeenCalledOnce();
  });

  it("opens on every firm with nobody on the board after a tool's firms are added", async () => {
    const firms = hold(FIRMS);
    await show({ opens: "people" });
    expect(props.onOpened).toHaveBeenCalledOnce();
    await firms[0]!(list([HARBOUR, FENNEL, TEAL, MOSS]));
    expect(names()).toEqual(["Fennel Street Angels", "Moss Partners", "Teal Ventures"]);
    expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    expect(document.activeElement?.textContent).toBe(BRIEF_WORDS.onlyFits);
  });

  it("waits for a brand's first firms to land there, and lands on the page when they don't load", async () => {
    answers[FIRMS] = { body: list([], { brief: null }) };
    await show();
    const firms = hold(FIRMS);
    await draw({ addedFirms: ["fennel.example"], opens: "people" });
    await firms[0]!(list([FENNEL]));
    expect(document.activeElement?.textContent).toBe(BRIEF_WORDS.onlyFits);
    act(() => root!.unmount());
    held = {};
    answers[FIRMS] = DOWN;
    await show({ opens: "people" });
    expect(document.activeElement?.id).toBe("investors-panel");
  });

  it("keeps focus on the page each time Try again goes, whatever the other card is doing", async () => {
    answers[BRIEF] = DOWN;
    answers[FIRMS] = DOWN;
    await show();
    for (const title of [BRIEF_WORDS.raising, BRIEF_WORDS.lists, BRIEF_WORDS.lists, BRIEF_WORDS.raising]) {
      await press(FIND_WORDS.tryAgain, card(title));
      expect(document.activeElement?.id).toBe("investors-panel");
    }
  });

  it("works with the lists when what you're raising doesn't load, and tries that again by itself", async () => {
    answers[BRIEF] = DOWN;
    await show();
    expect(text(card(BRIEF_WORDS.raising))).toContain(BRIEF_MESSAGES.brief_not_loaded);
    expect(pressed()).toContain("on United Kingdom");
    answers[BRIEF] = { body: about() };
    await press(FIND_WORDS.tryAgain);
    expect(text(card(BRIEF_WORDS.raising))).toContain("Pre-seed, £250,000");
    expect(asked(FIRMS)).toHaveLength(1);
  });

  it("still offers the other ways when the lists don't load", async () => {
    answers[FIRMS] = DOWN;
    await show();
    expect(text(card(BRIEF_WORDS.lists))).toContain(BRIEF_MESSAGES.firms_not_loaded);
    expect(cards()).toContain(BRIEF_WORDS.moreWays);
  });

  it("says when the board isn't set up any more", async () => {
    answers[BRIEF] = { body: { show: false } };
    answers[FIRMS] = { body: { show: false } };
    await show();
    expect(text()).toContain(FIND_MESSAGES.not_set_up);
    expect(cards()).toEqual([]);
  });
});
