import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ApplicationCapTable, ApplicationView } from "@/lib/raise/applications/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { ApplicationEditor, CAP_ASK_AGAIN_MS, capAsker, capBlockOf, loadCapTable, needsCapAsk, savedNote } = await import("./ApplicationEditor");
const { afterCreate } = await import("./ApplicationsList");

// How an application's page asks for the cap table (RAISE_CAP_TABLE_ENABLED): once for each version
// that needs it, once more after a failure, and never using an answer for a version it moved on
// from. A made-up application and tool.

type Cap = ApplicationView["capTable"];
const view = (version: number, capTable: Cap) => ({ version, capTable });
const LATER: Cap = { state: "later" };
const LATE: Cap = { state: "unread", line: "The cap table took too long to read, so these answers were checked without it.", again: true };
const READ: Cap = { state: "read", figures: ["Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)"] };
const answer = (version: number, capTable: ApplicationCapTable["capTable"]): ApplicationCapTable => ({ version, capTable, questions: [] });
const reply = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

describe("what the page shows of the cap table", () => {
  it("shows the line whenever a read isn't whole, with or without a figure to list", () => {
    const line = "Some of Ledgerly couldn't be read just now, so a figure that isn't listed here couldn't be checked against it.";
    expect(capBlockOf({ state: "read", figures: [], line })).toEqual({ figures: [], line });
    expect(capBlockOf({ state: "read", figures: ["Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)"], line })).toEqual({ figures: ["Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)"], line });
    expect(capBlockOf(READ)).toEqual({ figures: (READ as { figures: string[] }).figures, line: null });
    expect(capBlockOf(LATE)).toEqual({ figures: [], line: (LATE as { line: string }).line });
    expect(capBlockOf({ state: "read", figures: [] })).toBeNull();
    expect(capBlockOf(LATER)).toBeNull();
    expect(capBlockOf({ state: "none" })).toBeNull();
    expect(capBlockOf(undefined)).toBeNull();
  });
});

describe("the page as it draws the cap table", () => {
  const line = "Some of Ledgerly couldn't be read just now, so a figure that isn't listed here couldn't be checked against it.";
  const figure = "Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)";
  const page = (capTable: Cap) =>
    renderToStaticMarkup(
      createElement(ApplicationEditor, {
        initial: { id: "rap_aaaaaaaaaaaaaaaaaaaa", name: "Spring accelerator", version: 2, updatedAt: "2026-12-12T10:00:00.000Z", questions: [], answered: 0, capTable },
        granted: true,
        isAdmin: true,
        capTable: true,
      }),
    );

  it("shows the line on the page when a read isn't whole and has no figure to list", () => {
    const html = page({ state: "read", figures: [], line });
    expect(html).toContain(line.replace(/'/g, "&#x27;"));
    expect(html).not.toContain("<details");
  });

  it("shows the line under the closed list when there are figures", () => {
    const html = page({ state: "read", figures: [figure], line });
    expect(html).toContain("<details");
    expect(html).toContain(figure);
    expect(html.indexOf(figure)).toBeLessThan(html.indexOf(line.replace(/'/g, "&#x27;")));
  });

  it("shows the line when the cap table wasn't read, and nothing with no line or figure", () => {
    expect(page(LATE)).toContain((LATE as { line: string }).line);
    expect(page({ state: "read", figures: [] })).not.toContain("Ledgerly");
  });
});

describe("asking for an application's cap table", () => {
  it("asks only while it isn't read, or wasn't read in time and asking again may help", () => {
    expect(needsCapAsk(view(1, LATER))).toBe(true);
    expect(needsCapAsk(view(1, LATE))).toBe(true);
    expect(needsCapAsk(view(1, READ))).toBe(false);
    expect(needsCapAsk(view(1, { state: "unread", line: "Ledgerly needs whoever connected it to sign in again.", again: false }))).toBe(false);
    expect(needsCapAsk(view(1, undefined))).toBe(false);
  });

  it("asks once for each version, however often the page draws", () => {
    const asker = capAsker();
    const first = asker.ask(view(1, LATER));
    expect(first).not.toBeNull();
    expect(asker.ask(view(1, LATER))).toBeNull();
    expect(asker.ask(view(1, LATER))).toBeNull();
    // A save that read it in time needs no ask; one that didn't asks for its own version.
    expect(asker.ask(view(2, READ))).toBeNull();
    const third = asker.ask(view(3, LATE));
    expect(third).not.toBeNull();
    expect(asker.ask(view(3, LATE))).toBeNull();
    // The first ask's answer comes back after: dropped, as the newer version's ask answers instead.
    expect(asker.current(first!)).toBe(false);
    expect(asker.current(third!)).toBe(true);
  });

  it("asks once more after a failure, or an answer that may change, then keeps the last answer", async () => {
    const pause = vi.fn(async () => {});
    const failedThenRead = vi.fn().mockResolvedValueOnce(reply({}, false)).mockResolvedValueOnce(reply(answer(1, READ)));
    expect(await loadCapTable("rap_abcdefghijkl", failedThenRead as never, pause)).toEqual(answer(1, READ));
    expect(failedThenRead).toHaveBeenCalledTimes(2);
    expect(pause).toHaveBeenCalledWith(CAP_ASK_AGAIN_MS);

    const lateTwice = vi.fn(async () => reply(answer(1, LATE)));
    expect(await loadCapTable("rap_abcdefghijkl", lateTwice as never, pause)).toEqual(answer(1, LATE));
    expect(lateTwice).toHaveBeenCalledTimes(2);

    const thrown = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await loadCapTable("rap_abcdefghijkl", thrown as never, pause)).toBeNull();
    expect(thrown).toHaveBeenCalledTimes(2);

    const read = vi.fn(async (_url: string) => reply(answer(1, READ)));
    await loadCapTable("rap_abcdefghijkl", read as never, pause);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]![0]).toBe("/api/admin/raise/applications/rap_abcdefghijkl/cap-table");
  });
});

// The owner's rule: when a save couldn't check the numbers against the cap table, the person is told.
describe("a save or a new application that couldn't read the cap table whole says so", () => {
  const NOTICE = "We couldn't read all of your cap table in Ledgerly for this save, so the numbers in these answers couldn't all be checked.";
  it("says Saved, then the save's notice when it has one", () => {
    expect(savedNote()).toBe("Saved");
    expect(savedNote(NOTICE)).toBe(`Saved. ${NOTICE}`);
  });

  it("opens a new application at once, unless it has a notice to read first, then stays and links to it", () => {
    expect(afterCreate({ url: "/admin/raise/applications/rap_a" })).toEqual({ open: "/admin/raise/applications/rap_a" });
    expect(afterCreate({ url: "/admin/raise/applications/rap_a", capNotice: NOTICE })).toEqual({ tell: { url: "/admin/raise/applications/rap_a", notice: NOTICE } });
    expect(afterCreate({})).toBeNull();
  });
});
