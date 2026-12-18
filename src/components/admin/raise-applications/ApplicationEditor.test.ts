import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ApplicationCapTable, ApplicationView } from "@/lib/raise/applications/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { ApplicationEditor, CAP_ASK_AGAIN_MS, CAP_LOST, CapLostLine, capAsker, capTryAgain, capBlockOf, loadCapTable, lostWarnings, needsCapAsk, savedNote } = await import("./ApplicationEditor");
const { APPLICATION_WORDS, WARNING_WORDS } = await import("@/lib/raise/applications/words");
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
    expect(await loadCapTable("rap_abcdefghijkl", thrown as never, pause)).toBe(CAP_LOST);
    expect(thrown).toHaveBeenCalledTimes(2);
    // Round 7 security pagefail: two answers that aren't ok, such as a 500, are no answer either.
    const failedTwice = vi.fn(async () => reply({ error: "internal" }, false));
    expect(await loadCapTable("rap_abcdefghijkl", failedTwice as never, pause)).toBe(CAP_LOST);
    expect(failedTwice).toHaveBeenCalledTimes(2);

    const read = vi.fn(async (_url: string) => reply(answer(1, READ)));
    await loadCapTable("rap_abcdefghijkl", read as never, pause);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]![0]).toBe("/api/admin/raise/applications/rap_abcdefghijkl/cap-table");
  });
});

// Round 7 security pagefail: when neither ask got an answer, the page says the numbers couldn't be
// checked, a flagged figure says so too, and Try again asks once more for the version it shows.
describe("a page whose asks for the cap table both fail says so", () => {
  it("says the numbers couldn't be checked, with a way to try again", () => {
    const html = renderToStaticMarkup(createElement(CapLostLine, { onTryAgain: () => {} }));
    expect(APPLICATION_WORDS.capLost).toBe("We couldn't check the numbers against your cap table just now. Check any figures before you share them.");
    expect(html).toContain("We couldn&#x27;t check the numbers against your cap table just now. Check any figures before you share them.");
    expect(html).toMatch(/<button type="button"[^>]*>Try again<\/button>/);
    expect(html).toContain('role="status"');
  });

  it("marks a flagged figure as unchecked, once, and leaves the other checks alone", () => {
    const flag = { code: "figures", text: "Check these figures: $19,850,000." };
    const long = { code: "length", text: "Over the limit." };
    const marked = lostWarnings([flag, long]);
    expect(marked).toEqual([{ code: "figures", text: `Check these figures: $19,850,000.${WARNING_WORDS.capUnchecked("")}` }, long]);
    expect(marked[0]!.text).toContain("couldn't be checked");
    expect(lostWarnings(marked)).toEqual(marked);
  });

  it("asks again for the same version only after Try again", () => {
    const asker = capAsker();
    const v = view(1, LATER);
    expect(asker.ask(v)).not.toBeNull();
    expect(asker.ask(v)).toBeNull();
    asker.forget();
    const again = asker.ask(v);
    expect(again).not.toBeNull();
    expect(asker.current(again!)).toBe(true);
  });

  it("asks again on Try again, and takes the lost line away until that answer", () => {
    const asker = capAsker();
    const v = view(1, LATER);
    expect(asker.ask(v)).not.toBeNull();
    expect(asker.ask(v)).toBeNull();
    let lost: number | null = 1;
    let tries = 0;
    const tryAgain = capTryAgain(asker, { setLost: (x) => (lost = x), setTries: (next) => (tries = next(tries)) });
    tryAgain();
    expect(lost).toBeNull();
    expect(tries).toBe(1);
    const again = asker.ask(v);
    expect(again).not.toBeNull();
    expect(asker.current(again!)).toBe(true);
    // Once per press: the same version isn't asked for again until the next one.
    expect(asker.ask(v)).toBeNull();
    tryAgain();
    expect(tries).toBe(2);
    expect(asker.ask(v)).not.toBeNull();
  });

  // The page's own wiring, which a render on the server can't run: these lines are what the tests above rely on.
  it("is wired into the page", () => {
    const page = readFileSync("src/components/admin/raise-applications/ApplicationEditor.tsx", "utf8");
    expect(page).toContain("if (got === CAP_LOST) setLost(version);");
    expect(page).toContain("const capLost = capTable && lost === view.version && needsCapAsk(view);");
    expect(page).toContain("{capLost ? <CapLostLine onTryAgain={tryAgain} /> : null}");
    expect(page).toContain("const tryAgain = capTryAgain(asker, { setLost, setTries });");
    expect(page).toContain("const kept = checked && capLost ? { ...checked, warnings: lostWarnings(checked.warnings) } : checked;");
  });
});

// The owner's rule: when a save couldn't check the numbers against the cap table, the person is told.
describe("a save or a new application that couldn't read the cap table whole says so", () => {
  const NOTICE = "We couldn't read all of your cap table in Ledgerly, so some numbers weren't checked.";
  it("says Saved, then the save's notice when it has one", () => {
    expect(savedNote()).toBe("Saved");
    expect(savedNote(NOTICE)).toBe(`Saved. ${NOTICE}`);
  });

  it("opens a new application at once, unless it has a notice to read first, then stays and links to it", () => {
    expect(afterCreate({ url: "/admin/raise/applications/rap_a" })).toEqual({ open: "/admin/raise/applications/rap_a" });
    expect(afterCreate({ url: "/admin/raise/applications/rap_a", capNotice: NOTICE })).toEqual({ tell: { url: "/admin/raise/applications/rap_a", notice: NOTICE } });
    expect(afterCreate({})).toBeNull();
  });

  // Round 7 correctness test gaps (e_savednote_callsite, l_aftercreate_callsite): the page and the list
  // really use these, which a render on the server can't run.
  it("is what the page says after a save, and what the list does after New application", () => {
    expect(readFileSync("src/components/admin/raise-applications/ApplicationEditor.tsx", "utf8")).toContain("setNote(savedNote(data.capNotice));");
    expect(readFileSync("src/components/admin/raise-applications/ApplicationsList.tsx", "utf8")).toContain("const next = res.ok ? afterCreate(data) : null;");
  });
});
