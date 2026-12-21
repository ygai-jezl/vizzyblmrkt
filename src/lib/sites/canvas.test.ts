import { describe, expect, it } from "vitest";
import { canvasBack, canvasHref, ideaPageHref, safeBack } from "./canvas";

// Where the page canvas lives (SITES_CANVAS_ENABLED), and where ✕ and Escape go back to: only a page
// of this admin portal, never another site and never a canvas.

describe("the canvas's way back", () => {
  it("keeps an admin page, with its query", () => {
    expect(safeBack("/admin/launches/c1/widget")).toBe("/admin/launches/c1/widget");
    expect(safeBack("/admin")).toBe("/admin");
    expect(safeBack("/admin/work?task=25")).toBe("/admin/work?task=25");
    expect(safeBack("/admin/launches/c1/page?edit=1")).toBe("/admin/launches/c1/page?edit=1");
  });

  it("refuses anything that could leave this site or isn't an admin page", () => {
    for (const from of [
      "https://elsewhere.example/admin",
      "//elsewhere.example/admin",
      "/\\elsewhere.example",
      "/admin\\..\\x",
      "/administrator",
      "/admin//elsewhere.example",
      "/admin/x\ny",
      "/admin/ x",
      "javascript:alert(1)",
      "/waitlist/c1",
      "",
      "/admin/" + "a".repeat(600),
      42,
      null,
      undefined,
    ]) {
      expect(safeBack(from), String(from)).toBeNull();
    }
  });

  it("never goes back to a canvas, which would only open it again", () => {
    expect(safeBack("/admin/launches/c1/canvas")).toBeNull();
    expect(safeBack("/admin/launches/c2/canvas?from=%2Fadmin")).toBeNull();
    expect(safeBack("/admin/launches/c1/canvas/")).toBeNull();
    expect(safeBack("/admin/launches/canvas/page")).toBe("/admin/launches/canvas/page");
  });

  it("goes back to the idea's page when it wasn't told where from, or was told somewhere else", () => {
    expect(canvasBack("c1", undefined)).toBe("/admin/launches/c1/page");
    expect(canvasBack("c1", "https://elsewhere.example")).toBe(ideaPageHref("c1"));
    expect(canvasBack("c1", ["/admin/launches/c1/widget", "/admin"])).toBe("/admin/launches/c1/widget");
    expect(canvasBack("an idea", "/admin/launches/c1/canvas")).toBe("/admin/launches/an%20idea/page");
  });
});

describe("the canvas's address", () => {
  it("names where it was opened from, when that is an admin page", () => {
    expect(canvasHref("c1")).toBe("/admin/launches/c1/canvas");
    expect(canvasHref("c1", "/admin/launches/c1/widget")).toBe("/admin/launches/c1/canvas?from=%2Fadmin%2Flaunches%2Fc1%2Fwidget");
    expect(canvasHref("c1", "//elsewhere.example")).toBe("/admin/launches/c1/canvas");
    expect(canvasHref("c1", null)).toBe("/admin/launches/c1/canvas");
    expect(canvasHref("a b", "/admin")).toBe("/admin/launches/a%20b/canvas?from=%2Fadmin");
  });
});
