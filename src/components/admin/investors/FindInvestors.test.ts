// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIND_MESSAGES, FIND_WORDS, stageFromDeck, suggestLine, tickLabel } from "@/lib/raise/find/words";
import { askOf, firmLines, markHere, namesOf, startPicks, type FindRow, type FindTool } from "./findApi";
import type { BoardAnswer } from "./investorsApi";

// Find investors on the board: the line before a tool is connected, the button and panel after.
// Every firm and tool here is made up.
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { InvestorBoard } = await import("./InvestorBoard");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOARD: BoardAnswer = {
  setUp: true,
  kinds: ["raising"],
  kind: "raising",
  tab: "Investors",
  noun: { one: "investor", many: "investors" },
  today: "2026-12-24",
  quietAfterDays: 14,
  canMove: true,
  followUps: true,
  fields: { stage: { id: "fld_stage", label: "Stage" } },
  reasonOptions: [],
  columns: [{ optionId: "opt_research", label: "Research", preset: null, role: "open", count: 0, capped: false, cards: [] }],
  totals: { people: 0, quiet: 0, nextStepPast: 0, capped: false },
};
const tool = (over: Partial<FindTool> = {}): FindTool => ({
  connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa",
  connectorId: "fund-finder",
  name: "Fund Finder",
  icon: null,
  initials: "FF",
  stages: [{ value: "pre_seed", label: "Pre-seed" }, { value: "seed", label: "Seed" }],
  sectors: [{ value: "food", label: "Food and drink" }],
  regions: [{ value: "Nordics", label: "Nordics" }],
  countries: [{ value: "DK", label: "Denmark" }],
  closed: true,
  deckStage: { value: "seed", label: "Seed" },
  ...over,
});
const firm = (name: string, domain: string | null, over: Partial<FindRow> = {}): FindRow => ({
  name,
  domain,
  website: domain ? `https://${domain}` : null,
  country: "Denmark",
  stages: ["Pre-seed", "Seed"],
  sectors: ["Food and drink"],
  size: "€40M",
  sizeKind: "Target",
  lastClose: "2026-10-02",
  closeKind: null,
  profile: "https://finder.example/funds/one",
  blocked: domain ? null : "no_site",
  ...over,
});
const LARCH = firm("Larch Capital", "larch-capital.example");
const TEAL = firm("Teal Ventures", "teal.example");
const MOSS = firm("Moss Partners", "moss.example", { blocked: "here" });
const OAK = firm("Quiet Oak Capital", null);
const ANSWER = {
  tool: { connectionId: tool().connectionId, connectorId: "fund-finder", name: "Fund Finder" },
  firms: [LARCH, TEAL, MOSS, OAK],
  unnamed: 1,
  matched: 35,
  more: true,
  usage: { used: 3, limit: 300, left: 297, resetsOn: "2027-01-01" },
};
const SUGGEST = { show: "suggest", tool: { connectorId: "fund-finder", name: "Fund Finder", icon: null, initials: "FF", filters: ["stage", "sector", "country"], note: "A free account is enough." } };
const BUTTON = { show: "button", tools: [tool()] };

let root: Root | null = null;
let host: HTMLElement;
let calls: Array<{ path: string; body: unknown }>;
let answers: Record<string, { status?: number; body: unknown }>;

beforeEach(() => {
  calls = [];
  answers = { "/api/admin/raise/pipeline/board": { body: BOARD }, "/api/admin/raise/investors": { body: BUTTON }, "/api/admin/raise/investors/search": { body: ANSWER } };
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    calls.push({ path, body: init.body ? JSON.parse(init.body as string) : null });
    const a = answers[path] ?? { status: 404, body: { error: "not_found" } };
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const show = async (onFound?: (id: string, notice: string | null) => void) => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(createElement(InvestorBoard, { onPaste: () => {}, onFound })));
};
/** A list with these firms was added, as People tells the board. */
const wasAdded = (firms: string[]) => act(async () => root!.render(createElement(InvestorBoard, { onPaste: () => {}, onFound: () => {}, addedFirms: firms })));
const text = () => host.textContent ?? "";
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`no button ${name}`);
  await act(async () => b.click());
};
const pick = async (id: string, value: string) => {
  const el = host.querySelector<HTMLSelectElement>(`#${id}`)!;
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
};
const tick = (name: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${tickLabel(name)}"]`)!;
const asked = (path: string) => calls.filter((c) => c.path === path);

describe("before a tool is connected", () => {
  beforeEach(() => (answers["/api/admin/raise/investors"] = { body: SUGGEST }));

  it("shows one line with Connect to that tool's page, and no button", async () => {
    await show(() => {});
    expect(text()).toContain(suggestLine("Fund Finder", ["stage", "sector", "country"], "A free account is enough."));
    expect(host.querySelector('a[href="/admin/account/connections/fund-finder"]')?.textContent).toBe(FIND_WORDS.connect);
    expect(button(FIND_WORDS.button)).toBeUndefined();
  });

  it("goes for good on Not for us, and says so when that didn't work", async () => {
    answers["/api/admin/raise/investors/hide"] = { status: 500, body: { error: "failed" } };
    await show(() => {});
    await press(FIND_WORDS.notForUs);
    expect(text()).toContain(FIND_MESSAGES.failed);
    expect(button(FIND_WORDS.notForUs)).toBeDefined();
    answers["/api/admin/raise/investors/hide"] = { body: { hidden: true } };
    await press(FIND_WORDS.notForUs);
    expect(button(FIND_WORDS.notForUs)).toBeUndefined();
    expect(text()).not.toContain("Fund Finder");
  });
});

describe("when neither shows", () => {
  it("asks nothing for someone it isn't on for: a member, or with a switch off", async () => {
    await show(undefined);
    expect(asked("/api/admin/raise/investors")).toEqual([]);
    expect(button(FIND_WORDS.button)).toBeUndefined();
  });

  it("is left out of a funding board whatever the server says, and when it can't load", async () => {
    answers["/api/admin/raise/pipeline/board"] = { body: { ...BOARD, kinds: ["funding"], kind: "funding" } };
    await show(() => {});
    expect(button(FIND_WORDS.button)).toBeUndefined();
    act(() => root?.unmount());
    answers["/api/admin/raise/pipeline/board"] = { body: BOARD };
    answers["/api/admin/raise/investors"] = { status: 500, body: { error: "failed" } };
    await show(() => {});
    expect(text()).not.toContain(FIND_WORDS.button);
    expect(text()).not.toContain(FIND_MESSAGES.failed);
  });
});

describe("the panel", () => {
  it("starts at the deck's stage, and searches only when Search is pressed", async () => {
    await show(() => {});
    expect(button(FIND_WORDS.notForUs)).toBeUndefined();
    await press(FIND_WORDS.button);
    expect(text()).toContain(stageFromDeck("Seed"));
    expect(text()).toContain(FIND_WORDS.before);
    await pick("find-where", "country:DK");
    await pick("find-closed", "12");
    expect(asked("/api/admin/raise/investors/search")).toEqual([]);
    await press(FIND_WORDS.search);
    expect(asked("/api/admin/raise/investors/search").map((c) => c.body)).toEqual([{ connectionId: tool().connectionId, filters: { stage: "seed", country: "DK", closedMonths: 12 } }]);
    await pick("find-stage", "");
    expect(text()).not.toContain(stageFromDeck("Seed"));
  });

  it("shows each firm with its fund and links, what can't be picked and why, and how many more match", async () => {
    await show(() => {});
    await press(FIND_WORDS.button);
    await press(FIND_WORDS.search);
    expect(text()).toContain("from Fund Finder · 3 of your 300 reads used, starting again on 1 Jan 2027");
    expect(text()).toContain("€40M fund, target · last close 2 Oct 2026 · Food and drink");
    expect(host.querySelector('a[href="https://larch-capital.example"]')?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(text()).toContain(FIND_WORDS.here);
    expect(text()).toContain(FIND_WORDS.noSite);
    expect([tick("Larch Capital").disabled, tick("Moss Partners").disabled, tick("Quiet Oak Capital").disabled]).toEqual([false, true, true]);
    expect(text()).toContain("Showing 4 of 35 that match. Pick a country to see the others. 1 row had no name, so it isn't shown.");
    expect(button("Review 0 firms")?.disabled).toBe(true);
  });

  it("reviews the firms ticked by domain with the filters they were found with, and names one that has gone", async () => {
    answers["/api/admin/raise/investors/review"] = { status: 201, body: { batch: { id: "aa_1" }, gone: ["teal.example"], here: 0, usage: { used: 4, limit: 300, left: 296, resetsOn: null } } };
    const onFound = vi.fn();
    await show(onFound);
    await press(FIND_WORDS.button);
    await press(FIND_WORDS.search);
    await act(async () => tick("Larch Capital").click());
    await act(async () => tick("Teal Ventures").click());
    // The filters change after the search: the review still repeats the search on screen.
    await pick("find-stage", "pre_seed");
    await press("Review 2 firms");
    expect(asked("/api/admin/raise/investors/review").map((c) => c.body)).toEqual([
      { connectionId: tool().connectionId, filters: { stage: "seed" }, picked: ["larch-capital.example", "teal.example"] },
    ]);
    expect(onFound).toHaveBeenCalledWith("aa_1", "Teal Ventures isn't in the tool's answer any more, so it was left out.");
    expect(text()).toContain("4 of your 300 reads used");
    // Dismissing the card comes back to the same ticks.
    expect(tick("Larch Capital").checked).toBe(true);
  });

  it("keeps the search once firms are added: they are in Companies now, the others can still be picked", async () => {
    await show(() => {});
    await press(FIND_WORDS.button);
    await press(FIND_WORDS.search);
    await act(async () => tick("Larch Capital").click());
    await act(async () => tick("Teal Ventures").click());
    const loads = asked("/api/admin/raise/pipeline/board").length;
    await wasAdded(["larch-capital.example"]);
    expect([tick("Larch Capital").checked, tick("Larch Capital").disabled]).toEqual([false, true]);
    expect([tick("Teal Ventures").checked, tick("Teal Ventures").disabled]).toEqual([true, false]);
    expect(text().split(FIND_WORDS.here)).toHaveLength(3);
    expect(button("Review 1 firm")?.disabled).toBe(false);
    // The board itself loads again, and nothing else is asked of the tool.
    expect(asked("/api/admin/raise/pipeline/board")).toHaveLength(loads + 1);
    expect(asked("/api/admin/raise/investors/search")).toHaveLength(1);
    // A new search says for itself which firms are here, whatever was added before.
    await press(FIND_WORDS.search);
    expect(tick("Larch Capital").disabled).toBe(false);
  });

  it("shows the connection's own words when it refuses, and clears what it found before", async () => {
    await show(() => {});
    await press(FIND_WORDS.button);
    await press(FIND_WORDS.search);
    answers["/api/admin/raise/investors/search"] = { status: 409, body: { error: "quota_used", message: "You've used this month's reads with Fund Finder." } };
    await press(FIND_WORDS.search);
    expect(text()).toContain("You've used this month's reads with Fund Finder.");
    expect(text()).not.toContain("Larch Capital");
    answers["/api/admin/raise/investors/search"] = { body: { ...ANSWER, firms: [], matched: 0, more: false, unnamed: 0 } };
    await press(FIND_WORDS.search);
    expect(text()).toContain(FIND_WORDS.none);
  });

  it("counts the read a refused review used", async () => {
    answers["/api/admin/raise/investors/review"] = { status: 409, body: { error: "all_here", message: FIND_MESSAGES.all_here, usage: { used: 4, limit: 300, left: 296, resetsOn: null } } };
    await show(() => {});
    await press(FIND_WORDS.button);
    await press(FIND_WORDS.search);
    await act(async () => tick("Larch Capital").click());
    await press("Review 1 firm");
    expect(text()).toContain(FIND_MESSAGES.all_here);
    expect(text()).toContain("4 of your 300 reads used");
    expect(tick("Larch Capital").checked).toBe(true);
  });

  it("moves focus into the panel and back, and reads out how a search went, never the list", async () => {
    await show(() => {});
    await press(FIND_WORDS.button);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(FIND_WORDS.button);
    const live = () => host.querySelector('section [aria-live="polite"]')!.textContent;
    let answer!: (r: Response) => void;
    const quick = fetch;
    vi.stubGlobal("fetch", () => new Promise<Response>((r) => (answer = r)));
    await press(FIND_WORDS.search);
    expect(live()).toBe(FIND_WORDS.searching);
    await act(async () => answer(new Response(JSON.stringify(ANSWER))));
    vi.stubGlobal("fetch", quick);
    expect(live()).toContain("Showing 4 of 35 that match.");
    expect(live()).not.toContain("Larch Capital");
    await press(FIND_WORDS.close);
    expect(document.activeElement).toBe(button(FIND_WORDS.button));
  });

  it("offers which tool only with more than one, and starts again on another", async () => {
    answers["/api/admin/raise/investors"] = { body: { show: "button", tools: [tool(), tool({ connectionId: "dcn_bbbbbbbbbbbbbbbbbbbb", name: "Acme Funds", sectors: [], closed: false, deckStage: null })] } };
    await show(() => {});
    await press(FIND_WORDS.button);
    await press(FIND_WORDS.search);
    await pick("find-tool", "dcn_bbbbbbbbbbbbbbbbbbbb");
    expect(text()).toContain("from Acme Funds");
    expect(text()).not.toContain("Larch Capital");
    expect(host.querySelector("#find-sector")).toBeNull();
    expect(host.querySelector("#find-closed")).toBeNull();
    expect(host.querySelector<HTMLSelectElement>("#find-stage")?.value).toBe("");
  });
});

describe("the panel's helpers", () => {
  it("sends only what was picked, a country or a region and never both", () => {
    expect(askOf(startPicks({ deckStage: null }))).toEqual({});
    expect(askOf({ stage: "seed", sector: "food", where: "region:Nordics", closed: "6" })).toEqual({ stage: "seed", sector: "food", region: "Nordics", closedMonths: 6 });
    expect(askOf({ stage: "", sector: "", where: "country:DK", closed: "7" })).toEqual({ country: "DK" });
  });

  it("leaves out what a firm doesn't say", () => {
    expect(firmLines({ country: null, stages: [], size: null, sizeKind: null, lastClose: null, sectors: [] })).toEqual({ place: "", fund: "" });
    expect(firmLines(LARCH).place).toBe("Denmark · Pre-seed, Seed");
    expect(namesOf([LARCH], ["larch-capital.example", "gone.example"])).toEqual(["Larch Capital", "gone.example"]);
  });

  it("marks only the firms added, and leaves what already couldn't be picked as it was", () => {
    const again = firm("Larch Capital Fund II", "larch-capital.example", { blocked: "repeat" });
    expect(markHere([LARCH, again, TEAL, OAK], ["larch-capital.example"]).map((f) => f.blocked)).toEqual(["here", "repeat", null, "no_site"]);
  });
});
