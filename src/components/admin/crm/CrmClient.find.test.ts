// @vitest-environment jsdom
import { act, createElement, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PASTE_WORDS, toolCardTitle } from "@/lib/crm/paste/words";
import { PUBLIC_LIST } from "@/lib/crm/paste/publicLists";
import { SHEET_WORDS } from "@/lib/crm/paste/sheetWords";
import { FIND_WORDS, NEXT_LINE, NEXT_LINE_HERE } from "@/lib/raise/find/words";
import { BOARD_IDS } from "../investors/findApi";

// From Find investors to Companies, through the card a pasted list makes. Every firm is made up.
const replace = vi.fn();
/** Whoever reads the address, told of a new one as Next's router tells them. */
const readers = new Set<() => void>();
const onAddress = (f: () => void) => (readers.add(f), () => void readers.delete(f));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(onAddress, () => window.location.search)),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace }),
  usePathname: () => "/admin/crm",
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
let found: ((batchId: string, notice: string | null) => void) | undefined;
let addedFirms: readonly string[] | undefined;
let atFirms: boolean | undefined;
/** What the board was told to open, once each time it was. */
let opened: string[] = [];
let boards = 0;
/** The board's way to Find investors' own page, and that page's props while it is open. */
let onFind: (() => void) | undefined;
type Panel = { kit: boolean; programmes: boolean; drives: unknown[]; canFind: boolean; linked: boolean; onPaste: (openPublicList: boolean) => void; onSheet: (sheet: { connectionId: string; fileId: string; name: string }) => void; onFound: NonNullable<typeof found>; addedFirms: readonly string[]; opens: string | null; onOpened: () => void; onBack: () => void };
let panel: Panel | null = null;
vi.mock("../investors/InvestorsPanel", () => ({
  InvestorsPanel: (props: Panel) => {
    const { opens, onOpened } = props;
    panel = props;
    useEffect(() => () => void (panel = null), []);
    useEffect(() => {
      if (!opens) return;
      opened.push(`page ${opens}`);
      onOpened();
    }, [opens, onOpened]);
    return createElement("section", { id: BOARD_IDS.page, tabIndex: -1 }, "The page");
  },
}));
vi.mock("../investors/InvestorBoard", () => ({
  InvestorBoard: (props: { onFound?: typeof found; addedFirms?: readonly string[]; atFirms?: boolean; opens?: string | null; onOpened?: () => void; onFind?: () => void }) => {
    const { opens, onOpened } = props;
    found = props.onFound;
    addedFirms = props.addedFirms;
    atFirms = props.atFirms;
    onFind = props.onFind;
    useEffect(() => void boards++, []);
    useEffect(() => {
      if (!opens) return;
      opened.push(opens);
      onOpened?.();
    }, [opens, onOpened]);
    return createElement("p", null, "The board");
  },
}));
const { CrmClient } = await import("./CrmClient");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = "aa_0123456789abcdef0123456789abcdef";
const SOURCE = "Fund Finder on 24 Dec 2026";
const BATCH = {
  id: ID,
  rev: 1,
  expiresAt: "2026-12-31T10:00:00.000Z",
  source: SOURCE,
  tool: true,
  rows: [{ row: 1, kind: "company", name: "Larch Capital", contact: "larch-capital.example", fields: 2 }],
  counts: { read: 1, people: 0, companies: 1, left: 0, already: 0 },
  columns: { read: [{ header: "Website", as: "Web address" }], left: [] },
  notes: [],
};

let root: Root | null = null;
let sent: unknown[] = [];
beforeEach(() => {
  replace.mockClear();
  found = undefined;
  addedFirms = undefined;
  atFirms = undefined;
  onFind = undefined;
  opened = [];
  boards = 0;
  sent = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    if (init.body) sent.push(JSON.parse(String(init.body)));
    const body = path.endsWith(ID)
      ? init.method === "POST"
        ? { added: { people: 0, companies: 1 }, already: { people: 0, companies: 0 }, fieldsNotSaved: 0 }
        : { batch: BATCH, warning: null }
      : {};
    return new Response(JSON.stringify(body), { status: 200 });
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

/** `after`: what the page's parents do in their own effects. */
function Around({ after, children }: { after?: () => void; children?: ReactNode }) {
  useEffect(() => after?.(), [after]);
  return children;
}
const page = async (search: string, over: Record<string, unknown> = {}, after?: () => void) => {
  window.history.replaceState(null, "", `/admin/crm${search}`);
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () =>
    root!.render(
      createElement(Around, { after }, createElement(CrmClient, {
        isAdmin: true,
        initialContacts: [],
        contactsCursor: null,
        initialCompanies: [],
        companiesCursor: null,
        audience: { productUsers: true, personView: true, oneView: true },
        investors: { tab: "Investors" },
        canPaste: true,
        canFind: true,
        ...over,
      })),
    ),
  );
};
const press = async (name: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}`);
  await act(async () => b.click());
};
const text = () => document.body.textContent ?? "";

describe("firms found, to Companies", () => {
  it("opens the card under its own title with what was left out, adds it, and opens Companies in one change of address", async () => {
    await page("?tab=investors");
    await act(async () => found!(ID, "Teal Ventures isn't in the tool's answer any more, so it was left out."));
    expect(text()).toContain(toolCardTitle(1, SOURCE));
    expect(text()).toContain("Teal Ventures isn't in the tool's answer any more");
    await press("Add 1 company");
    expect(text()).toContain("Added 1 company. It is in Companies, saying it came from Fund Finder on 24 Dec 2026.");
    expect(text()).toContain(NEXT_LINE);
    expect(text()).not.toContain("Teal Ventures");
    await press(FIND_WORDS.openCompanies);
    expect(replace.mock.calls).toEqual([["/admin/crm?tab=companies"]]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps the board as it is once they are added, and tells it which firms, but not when the card is dismissed", async () => {
    await page("?tab=investors");
    await act(async () => found!(ID, null));
    await press("Dismiss");
    expect(addedFirms).toEqual([]);
    await act(async () => found!(ID, null));
    await press("Add 1 company");
    await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(addedFirms).toEqual(["larch-capital.example"]);
    // The same board: an open search for investors is still on it.
    expect(boards).toBe(1);
  });

  it("opened from Review, drops ?paste= and goes to Companies together", async () => {
    await page(`?tab=investors&paste=${ID}`, { pasteBatchId: ID });
    await press("Add 1 company");
    await press(FIND_WORDS.openCompanies);
    expect(replace.mock.calls).toEqual([["/admin/crm?tab=companies"]]);
  });

  it("Paste a list opens an empty box for the people there", async () => {
    await page("?tab=investors");
    await act(async () => found!(ID, null));
    await press("Add 1 company");
    // Two buttons say Paste a list on other tabs; on the board's tab only the last screen has it.
    await press(FIND_WORDS.pasteAList);
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe(PASTE_WORDS.title);
    expect(document.querySelector("#paste-rows")).not.toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("opens a person at each firm on the board already there, with it on, and Companies still without it", async () => {
    await page("?tab=investors", { investors: { tab: "Investors", atFirms: true } });
    expect(atFirms).toBe(true);
    await act(async () => found!(ID, null));
    await press("Add 1 company");
    expect(text()).toContain(NEXT_LINE);
    expect(text()).not.toContain(FIND_WORDS.openCompanies);
    await press(FIND_WORDS.addPeople);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect([opened, addedFirms, boards]).toEqual([["people"], ["larch-capital.example"], 1]);
    // The address already names the board, so the page isn't asked for again.
    expect(replace).not.toHaveBeenCalled();
  });

  it("goes to the board for them from a list opened in Review", async () => {
    await page(`?tab=engaged&paste=${ID}`, { pasteBatchId: ID, investors: { tab: "Investors", atFirms: true } });
    await press("Add 1 company");
    await press(FIND_WORDS.addPeople);
    expect(replace.mock.calls).toEqual([["/admin/crm?tab=investors"]]);
  });

  it("opens the search once for a link from the tool's page, and drops it from the address", async () => {
    const investors = { tab: "Investors", atFirms: true };
    // Next's router listens to the address from an effect of its own, which runs after the page's.
    const heard = vi.fn();
    const plain = window.history.replaceState.bind(window.history);
    await page("?tab=investors&find=1", { investors }, () => {
      window.history.replaceState = (...a) => (heard(String(a[2])), plain(...a));
    });
    await vi.waitFor(() => expect(window.location.search).toBe("?tab=investors"));
    window.history.replaceState = plain;
    expect(heard).toHaveBeenCalledTimes(1);
    expect(opened).toEqual(["find"]);
    act(() => root?.unmount());
    // Someone it isn't on for, a tab that isn't the board, and the switch off.
    for (const [search, over] of [
      ["?tab=investors&find=1", { investors, canFind: false }],
      ["?tab=companies&find=1", { investors }],
      ["?tab=investors&find=1", {}],
    ] as const) {
      opened = [];
      await page(search, over);
      expect(opened).toEqual([]);
      act(() => root?.unmount());
    }
  });

  it("leaves the board as it is without a page of its own", async () => {
    await page("?tab=investors&find=1", { investors: { tab: "Investors", atFirms: true } });
    expect([text(), onFind, typeof found]).toEqual([expect.stringContaining("The board"), undefined, "function"]);
  });

  it("isn't offered without the switches, or without Paste a list", async () => {
    await page("?tab=investors", { canFind: false });
    expect(found).toBeUndefined();
    act(() => root?.unmount());
    await page("?tab=investors", { canPaste: false, investors: { tab: "Investors", atFirms: true } });
    expect([found, atFirms]).toEqual([undefined, false]);
  });
});

describe("Find investors' own page", () => {
  const plain = window.history.replaceState;
  beforeEach(() => {
    window.history.replaceState = (...a) => {
      plain.apply(window.history, a);
      act(() => readers.forEach((f) => f()));
    };
  });
  afterEach(() => {
    window.history.replaceState = plain;
  });
  const ALEX = { id: "dcn_aaaaaaaaaaaaaaaaaaaa", label: "alex@example.com" };
  const own = { tab: "Investors", atFirms: true, own: { kit: true, programmes: false, drives: [ALEX] } };
  const at = () => window.location.search;

  it("opens from the board in its place, and goes back with focus on the tab", async () => {
    await page("?tab=investors", { investors: own, personFirm: true });
    // What it brings together is no longer on the board.
    expect([found, atFirms, text().includes("The board")]).toEqual([undefined, false, true]);
    await act(async () => onFind!());
    expect(at()).toBe("?tab=investors&find=1");
    expect([text().includes("The board"), text().includes("The page")]).toEqual([false, true]);
    expect(panel).toMatchObject({ kit: true, programmes: false, drives: [ALEX], canFind: true, linked: true, addedFirms: [] });
    await act(async () => panel!.onBack());
    expect(at()).toBe("?tab=investors");
    expect(text()).toContain("The board");
    expect(document.activeElement?.textContent).toBe("Investors");
  });

  it("is where its address says, for someone it is on for, and goes with its tab", async () => {
    await page("?tab=investors&find=1", { investors: own });
    expect(text()).toContain("The page");
    await press("Companies");
    expect(at()).toBe("?tab=companies");
    await press("Investors");
    expect(text()).toContain("The board");
    await act(async () => onFind!());
    // Its own tab is a way back too.
    await press("Investors");
    expect([at(), text().includes("The board")]).toEqual(["?tab=investors", true]);
    act(() => root?.unmount());
    // A member, someone who can't paste, and another tab.
    for (const [search, over] of [
      ["?tab=investors&find=1", { investors: { tab: "Investors", atFirms: true } }],
      ["?tab=investors&find=1", { investors: own, canPaste: false }],
      ["?tab=companies&find=1", { investors: own }],
    ] as const) {
      await page(search, over);
      expect(text()).not.toContain("The page");
      act(() => root?.unmount());
    }
  });

  it("opens the firms with nobody on the board once, for Vizzy's link, with or without a tool", async () => {
    for (const canFind of [true, false]) {
      await page("?tab=investors&find=people", { investors: own, canFind });
      expect(text()).toContain("The page");
      await vi.waitFor(() => expect(at()).toBe("?tab=investors&find=1"));
      expect(opened).toEqual(["page people"]);
      act(() => root?.unmount());
      opened = [];
    }
    // Who the page isn't on for gets the board.
    await page("?tab=investors&find=people", { investors: { tab: "Investors", atFirms: true } });
    expect([opened, text().includes("The board")]).toEqual([[], true]);
  });

  it("opens a tool's search once for a link from the tool's page, and stays open", async () => {
    await page("?tab=investors&find=tool", { investors: own });
    await vi.waitFor(() => expect(at()).toBe("?tab=investors&find=1"));
    expect([opened, text().includes("The page")]).toEqual([["page find"], true]);
    act(() => root?.unmount());
    opened = [];
    // The page alone, with no tool to search with.
    await page("?tab=investors&find=tool", { investors: own, canFind: false });
    expect([opened, text().includes("The page")]).toEqual([[], true]);
  });

  it("reads a list pasted there as one of investors, and one pasted anywhere else as any list", async () => {
    const read = async () => {
      const box = document.querySelector<HTMLTextAreaElement>("#paste-rows")!;
      const from = document.querySelector<HTMLInputElement>("#paste-source")!;
      await act(async () => {
        for (const [el, value] of [[box, "Firm,Website\nLarch,larch.example"], [from, "An event list"]] as const) {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
      await press(PASTE_WORDS.read);
      await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
    };
    await page("?tab=investors&find=1", { investors: own });
    await act(async () => panel!.onPaste(true));
    expect(text()).toContain(PUBLIC_LIST.body);
    await read();
    // Closing it goes back to the page behind it, for someone on a keyboard too.
    expect([at(), document.activeElement?.id]).toEqual(["?tab=investors&find=1", BOARD_IDS.page]);
    await press("Companies");
    await press(PASTE_WORDS.button);
    await read();
    expect(sent).toEqual([expect.objectContaining({ investors: true }), expect.not.objectContaining({ investors: true })]);
  });

  it("reads a Google Sheet picked there as one of investors, and goes back to the page", async () => {
    await page("?tab=investors&find=1", { investors: own });
    const picked = { connectionId: ALEX.id, fileId: "1MadeUpInvestorSheet00" };
    await act(async () => panel!.onSheet({ ...picked, name: "Investors to ask" }));
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe(SHEET_WORDS.title);
    await press(PASTE_WORDS.read);
    expect(sent).toEqual([{ ...picked, after: 0, source: "Investors to ask", investors: true }]);
    await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
    expect([document.querySelector('[role="dialog"]'), document.activeElement?.id]).toEqual([null, BOARD_IDS.page]);
    // Paste a list there is an empty box again.
    await act(async () => panel!.onPaste(false));
    expect(document.querySelector("#paste-rows")).not.toBeNull();
  });

  it("opens the card for firms a tool found, and then the ones with nobody on the board", async () => {
    await page("?tab=investors&find=1", { investors: own });
    await act(async () => panel!.onFound(ID, null));
    expect(text()).toContain(toolCardTitle(1, SOURCE));
    await press("Add 1 company");
    // This page links to no firm's profile, so it says where to look instead.
    expect(text()).toContain(NEXT_LINE_HERE);
    await press(FIND_WORDS.addPeople);
    expect(panel!.addedFirms).toEqual(["larch-capital.example"]);
    expect([opened, at(), replace.mock.calls]).toEqual([["page people"], "?tab=investors&find=1", []]);
    act(() => root?.unmount());
    // From Review, with another tab open.
    await page(`?tab=engaged&paste=${ID}`, { pasteBatchId: ID, investors: own });
    await press("Add 1 company");
    await press(FIND_WORDS.addPeople);
    expect(replace.mock.calls).toEqual([["/admin/crm?tab=investors&find=1"]]);
  });
});
