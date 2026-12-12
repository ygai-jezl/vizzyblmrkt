import { describe, expect, it } from "vitest";
import { changeError, lastVisitText, withPage, type PageView } from "./YourPages";

// Your pages' pure parts: what a refused change says, the last visit, and the list after a change.

const page = (id: string, over: Partial<PageView> = {}): PageView => ({ id, url: `https://fernhill.example/${id}`, found: "seen", connected: false, status: "live", lastVisitAt: null, lastCheck: null, ...over });

describe("Your pages", () => {
  it("says what went wrong in the brand's own idea word, and something plain for an unknown reason", () => {
    expect(changeError("too_many_pages", "idea")).toBe("This idea has 50 connected pages already. Remove one to connect another.");
    expect(changeError("https_only", "idea")).toBe("Only https pages can be checked. Use the page's https address.");
    expect(changeError("forbidden", "idea")).toBe("That didn't work. Try again.");
    expect(changeError(undefined, "launch")).toBe("That didn't work. Try again.");
  });

  it("gives the last visit as a day, or no visits yet", () => {
    expect(lastVisitText("2026-12-12T10:00:00.000Z")).toBe("Last visit 12 Dec 2026");
    expect(lastVisitText(null)).toBe("No visits yet");
  });

  it("puts a changed page first, replacing its old row, and takes a removed one out", () => {
    const list = [page("a"), page("b")];
    expect(withPage(list, page("b", { status: "unreachable" })).map((p) => [p.id, p.status])).toEqual([["b", "unreachable"], ["a", "live"]]);
    expect(withPage(list, page("c")).map((p) => p.id)).toEqual(["c", "a", "b"]);
    expect(withPage(list, null, "a").map((p) => p.id)).toEqual(["b"]);
  });
});
