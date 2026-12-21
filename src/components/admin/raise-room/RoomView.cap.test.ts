import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { roomView, type RoomDoc, type RoomKit } from "@/lib/raise/room/types";

// The page's effects run as it is drawn here, so a test can see what the Room tab asks for when it
// opens without a browser.
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useEffect: (effect: () => void) => void effect() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const { RoomView, capItemShown, loadCapLines, CAP_ITEMS } = await import("./RoomView");

// Round 8 M7: the Room tab reads the cap table only while it shows an item the lines sit under.
// Made-up brand and figures.

const CAP_API = "/api/admin/raise/room/cap-table";
const LOST = "Your cap table couldn't be read just now. Open the Room tab again later.";

let fetched: string[];

beforeEach(() => {
  fetched = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL) => {
      fetched.push(String(url));
      return new Response(JSON.stringify({ state: "read", lines: { cap_table: "From Ledgerly: 10,000,000 fully diluted." } }), { status: 200 });
    }),
  );
  return () => vi.unstubAllGlobals();
});

function kitDoc(kit: RoomKit, hidden: readonly string[] = []): Pick<RoomDoc, "kit" | "items" | "custom" | "updatedAt"> {
  return { kit, custom: [], updatedAt: "2026-12-14T12:00:00.000Z", items: Object.fromEntries(hidden.map((id) => [id, { hidden: true }])) as RoomDoc["items"] };
}

function open(kit: RoomKit, hidden: readonly string[] = [], capTable = true) {
  renderToStaticMarkup(createElement(RoomView, { initial: roomView(kitDoc(kit, hidden)), granted: true, isAdmin: true, capTable }));
  return fetched.filter((u) => u === CAP_API).length;
}

describe("the Room tab's cap table read", () => {
  it("reads once for an investor list that shows a cap item, and not while the cap table is off", () => {
    expect(open("investor")).toBe(1);
    fetched = [];
    expect(open("investor", ["s_cap_table", "s_earlier_rounds"])).toBe(1);
    fetched = [];
    expect(open("investor", [], false)).toBe(0);
  });

  it("reads nothing for a list without the cap items", () => {
    expect(open("funding")).toBe(0);
  });

  it("reads nothing when all three cap items are hidden", () => {
    expect(open("investor", CAP_ITEMS)).toBe(0);
  });

  it("finds the first cap item shown, or none", () => {
    expect(capItemShown(roomView(kitDoc("investor", ["s_cap_table", "s_earlier_rounds"])).items)).toBe("s_option_pool");
    expect(capItemShown(roomView(kitDoc("investor")).items)).toBe("s_cap_table");
    expect(capItemShown([{ id: "s_articles" }, { id: "s_earlier_rounds" }, { id: "s_option_pool" }])).toBe("s_earlier_rounds");
    expect(capItemShown([{ id: "s_articles" }, { id: "c_custom_1" }])).toBeNull();
    expect(capItemShown(roomView(kitDoc("funding")).items)).toBeNull();
  });

  // Round 9 R9-4: a line about the whole read goes under the first cap item shown, as a failed ask's does.
  it("puts a line about the whole read under the cap item it is given, and figures where they belong", async () => {
    const answer = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    const busy = "Your cap table has been read many times recently, so it wasn't read again just now. Open this again later.";
    for (const state of ["busy", "unread", "unpicked", "none"]) {
      expect(await loadCapLines(answer({ state, lines: { cap_table: busy } }), "s_option_pool"), state).toEqual({ s_option_pool: busy });
      expect(await loadCapLines(answer({ state, lines: { cap_table: busy } })), state).toEqual({ s_cap_table: busy });
    }
    const read = { state: "read", lines: { cap_table: "From Ledgerly: 10,000,000 fully diluted.", option_pool: "From Ledgerly: 1,000,000 reserved." } };
    expect(await loadCapLines(answer(read), "s_option_pool")).toEqual({ s_cap_table: "From Ledgerly: 10,000,000 fully diluted.", s_option_pool: "From Ledgerly: 1,000,000 reserved." });
  });

  it("says a failed read under the cap item it is given, never in silence", async () => {
    const failed = (async () => new Response(JSON.stringify({ error: "internal" }), { status: 500 })) as unknown as typeof fetch;
    expect(await loadCapLines(failed, "s_option_pool")).toEqual({ s_option_pool: LOST });
    expect(await loadCapLines(failed)).toEqual({ s_cap_table: LOST });
  });
});
