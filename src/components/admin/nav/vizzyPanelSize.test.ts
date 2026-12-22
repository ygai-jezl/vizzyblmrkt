import { describe, expect, it, vi } from "vitest";
import {
  afterPageChange,
  clampWidth,
  DEFAULT_SIZE,
  dragEnd,
  FULL_PAST,
  KEY_STEP,
  NARROW_WINDOW,
  nudge,
  PAGE_MIN,
  PANEL_MIN,
  PANEL_WIDTH,
  panelCanShow,
  parseSize,
  pastFull,
  readSize,
  saveSize,
  SIZE_KEY,
  splitFor,
  storedSize,
  toggledFrom,
  widest,
} from "./vizzyPanelSize";

// The space beside the sidebar on a 1440px window with the 256px sidebar.
const ROOM = 1184;

function memoryStore(start: Record<string, string> = {}) {
  const items = new Map(Object.entries(start));
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
  };
}

describe("where the panel shows", () => {
  it("never on Home or the welcome, anywhere else", () => {
    expect(panelCanShow("/admin")).toBe(false);
    expect(panelCanShow("/admin/welcome")).toBe(false);
    expect(panelCanShow("/admin/welcome/voice")).toBe(false);
    expect(panelCanShow("/admin/work")).toBe(true);
    expect(panelCanShow("/admin/launches/c1/canvas")).toBe(true);
  });
});

describe("the Vizzy panel's width", () => {
  it("starts at today's 380px", () => {
    expect(DEFAULT_SIZE).toEqual({ mode: "side", width: 380 });
    expect(PANEL_WIDTH).toBe(380);
  });

  it("leaves the page at least 400px, and is never under 320px", () => {
    expect(widest(ROOM)).toBe(ROOM - PAGE_MIN);
    expect(clampWidth(2000, ROOM)).toBe(ROOM - PAGE_MIN);
    expect(clampWidth(100, ROOM)).toBe(PANEL_MIN);
    expect(clampWidth(500.6, ROOM)).toBe(501);
    // A room too small for both still gives the narrowest panel.
    expect(widest(600)).toBe(PANEL_MIN);
    expect(clampWidth(900, 600)).toBe(PANEL_MIN);
  });

  it("only keeps the minimum while the room isn't measured yet", () => {
    expect(clampWidth(900, 0)).toBe(900);
    expect(clampWidth(100, Number.NaN)).toBe(PANEL_MIN);
    expect(clampWidth(Number.NaN, ROOM)).toBe(PANEL_WIDTH);
  });
});

describe("dragging the edge", () => {
  it("lets go at the dragged width, kept in range", () => {
    expect(dragEnd(560, ROOM, 380)).toEqual({ mode: "side", width: 560 });
    expect(dragEnd(200, ROOM, 380)).toEqual({ mode: "side", width: PANEL_MIN });
    expect(dragEnd(widest(ROOM) + FULL_PAST, ROOM, 380)).toEqual({ mode: "side", width: widest(ROOM) });
  });

  it("goes full screen when dragged on past the widest side panel, keeping the width for the way back", () => {
    const far = widest(ROOM) + FULL_PAST + 1;
    expect(pastFull(far, ROOM)).toBe(true);
    expect(pastFull(far - 1, ROOM)).toBe(false);
    expect(dragEnd(far, ROOM, 444)).toEqual({ mode: "full", width: 444 });
  });

  it("never goes full screen while the room isn't measured", () => {
    expect(pastFull(5000, 0)).toBe(false);
    expect(dragEnd(5000, 0, 380).mode).toBe("side");
  });
});

describe("the edge's keys", () => {
  it("widen with Arrow Left and narrow with Arrow Right, in range", () => {
    expect(nudge(400, "ArrowLeft", ROOM)).toBe(400 + KEY_STEP);
    expect(nudge(400, "ArrowRight", ROOM)).toBe(400 - KEY_STEP);
    expect(nudge(PANEL_MIN, "ArrowRight", ROOM)).toBe(PANEL_MIN);
    expect(nudge(widest(ROOM), "ArrowLeft", ROOM)).toBe(widest(ROOM));
  });

  it("go to the limits with Home and End, and leave other keys alone", () => {
    expect(nudge(500, "Home", ROOM)).toBe(PANEL_MIN);
    expect(nudge(500, "End", ROOM)).toBe(widest(ROOM));
    expect(nudge(500, "a", ROOM)).toBeNull();
    expect(nudge(500, "Enter", ROOM)).toBeNull();
  });
});

describe("split screen and full screen", () => {
  it("Split screen gives full screen on a narrow window", () => {
    expect(splitFor(1440)).toBe("split");
    expect(splitFor(NARROW_WINDOW)).toBe("split");
    expect(splitFor(NARROW_WINDOW - 1)).toBe("full");
    // Not measured: split screen.
    expect(splitFor(0)).toBe("split");
  });

  it("double click and Enter toggle split screen and the side panel", () => {
    expect(toggledFrom("side", 1440)).toBe("split");
    expect(toggledFrom("split", 1440)).toBe("side");
    expect(toggledFrom("side", 800)).toBe("full");
  });

  it("a page change from full screen gives split screen; the others stay", () => {
    expect(afterPageChange("full")).toBe("split");
    expect(afterPageChange("split")).toBe("split");
    expect(afterPageChange("side")).toBe("side");
  });
});

describe("what this browser keeps", () => {
  it("keeps only the mode and the width, with full screen kept as split screen", () => {
    expect(JSON.parse(storedSize({ mode: "side", width: 512 }))).toEqual({ mode: "side", width: 512 });
    expect(JSON.parse(storedSize({ mode: "split", width: 400 }))).toEqual({ mode: "split", width: 400 });
    expect(JSON.parse(storedSize({ mode: "full", width: 400 }))).toEqual({ mode: "split", width: 400 });
  });

  it("reads back what it kept, and never full screen", () => {
    const store = memoryStore();
    saveSize({ mode: "full", width: 610 }, store);
    expect(store.items.get(SIZE_KEY)).toBe(JSON.stringify({ mode: "split", width: 610 }));
    expect(readSize(store)).toEqual({ mode: "split", width: 610 });
    expect(parseSize(JSON.stringify({ mode: "full", width: 500 }))).toEqual({ mode: "side", width: 500 });
  });

  it("gives today's panel for nothing kept, or anything it can't trust", () => {
    for (const raw of [null, undefined, "", "not json", "[]", "null", "3", JSON.stringify({ mode: "split", width: "wide" })]) {
      const size = parseSize(raw);
      expect(size.width, String(raw)).toBe(PANEL_WIDTH);
    }
    expect(parseSize(JSON.stringify({ mode: "side", width: 100 }))).toEqual(DEFAULT_SIZE);
    expect(parseSize(JSON.stringify({ mode: "side", width: 99_999 }))).toEqual(DEFAULT_SIZE);
    expect(parseSize(JSON.stringify({ mode: "split", width: 12 }))).toEqual({ mode: "split", width: PANEL_WIDTH });
  });

  it("carries on when storage is off or throws", () => {
    const broken = {
      getItem: vi.fn(() => {
        throw new Error("denied");
      }),
      setItem: vi.fn(() => {
        throw new Error("full");
      }),
    };
    expect(readSize(broken)).toEqual(DEFAULT_SIZE);
    expect(() => saveSize({ mode: "side", width: 500 }, broken)).not.toThrow();
    expect(readSize(null)).toEqual(DEFAULT_SIZE);
    expect(() => saveSize({ mode: "side", width: 500 }, null)).not.toThrow();
  });
});
