import { describe, expect, it } from "vitest";
import { CANVAS_GUTTER, canvasBarCss, canvasFrame, zoomIn, zoomOut, zoomPercent, ZOOM_STEPS } from "./canvasFrame";
import { DESKTOP_WIDTH, PHONE_WIDTH, TABLET_WIDTH } from "./DeviceToggle";

// How the page canvas (SITES_CANVAS_ENABLED) lays out and zooms the page.

describe("canvasFrame", () => {
  it("lays each size out at its own width", () => {
    expect(canvasFrame("phone", 1000, "fit").width).toBe(PHONE_WIDTH);
    expect(canvasFrame("tablet", 1000, "fit").width).toBe(TABLET_WIDTH);
    expect(canvasFrame("desktop", 1000, "fit").width).toBe(DESKTOP_WIDTH);
  });

  it("fits the page to the pane, never above full size", () => {
    const pane = 960 + 2 * CANVAS_GUTTER;
    expect(canvasFrame("desktop", pane, "fit").zoom).toBeCloseTo(960 / DESKTOP_WIDTH);
    expect(canvasFrame("phone", pane, "fit").zoom).toBe(1);
    expect(canvasFrame("tablet", 600 + 2 * CANVAS_GUTTER, "fit").zoom).toBeCloseTo(600 / TABLET_WIDTH);
  });

  it("lays a desktop out as wide as a pane wider than a desktop window", () => {
    expect(canvasFrame("desktop", 1600 + 2 * CANVAS_GUTTER, "fit")).toEqual({ width: 1600, zoom: 1 });
  });

  it("draws full size before the pane is measured, and never below the first step", () => {
    expect(canvasFrame("desktop", 0, "fit")).toEqual({ width: DESKTOP_WIDTH, zoom: 1 });
    expect(canvasFrame("desktop", 2 * CANVAS_GUTTER + 10, "fit").zoom).toBe(ZOOM_STEPS[0]);
  });

  it("draws a chosen zoom as chosen", () => {
    expect(canvasFrame("phone", 500, 1.5)).toEqual({ width: PHONE_WIDTH, zoom: 1.5 });
    expect(canvasFrame("desktop", 900, 0.5)).toEqual({ width: DESKTOP_WIDTH, zoom: 0.5 });
  });
});

describe("zoom steps", () => {
  it("moves to the next step from wherever it is, and stops at the ends", () => {
    expect(zoomIn(1)).toBe(1.1);
    expect(zoomOut(1)).toBe(0.9);
    // From a fitted zoom between steps.
    expect(zoomIn(0.71)).toBe(0.75);
    expect(zoomOut(0.71)).toBe(0.67);
    expect(zoomIn(2)).toBe(2);
    expect(zoomOut(0.25)).toBe(0.25);
  });

  it("says the zoom as a whole percent", () => {
    expect(zoomPercent(0.67)).toBe(67);
    expect(zoomPercent(960 / 1280)).toBe(75);
    expect(zoomPercent(1)).toBe(100);
  });
});

describe("canvasBarCss", () => {
  it("zooms the bar and ask box back to full size, and does nothing at full size", () => {
    expect(canvasBarCss(1)).toBe("");
    expect(canvasBarCss(0)).toBe("");
    expect(canvasBarCss(0.5)).toBe("[data-yge-canvas-page] .yge-block-name,[data-yge-canvas-page] .yge-bar,[data-yge-canvas-page] .yge-ask{zoom:2}");
    expect(canvasBarCss(0.75)).toContain("{zoom:1.3333}");
    expect(canvasBarCss(2)).toContain("{zoom:0.5}");
  });
});
