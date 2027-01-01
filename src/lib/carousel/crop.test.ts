import { describe, expect, it } from "vitest";
import { densityOf, openCovered, openCut, placeCut, type Picture } from "./crop";
import { SLIDE_SIZE, type Area } from "./types";

const area = (x: number, y: number, width: number, height: number): Area => ({ x, y, width, height });
/** A laptop's screen: 1,440 by 900 on the page, two pixels to each of its own. */
const screen: Picture = { image: new Uint8Array(), width: 2880, height: 1800, density: 2 };
const look = { radius: 22, ring: "#f5b945" };
const open = (part: Area, ring?: Area, picture = screen) => openCut({ picture: "p", area: part, ...(ring ? { ring } : {}) }, picture)!;

describe("the part of a picture a slide shows", () => {
  it("is measured as the page showed it", () => {
    expect(open(area(810, 548, 790, 270))).toMatchObject({ width: 395, height: 135, ring: null, fade: false });
  });

  it("stays inside its picture, and its ring stays inside it", () => {
    const cut = open(area(2600, 1700, 800, 800), area(2500, 1750, 200, 900));
    expect(cut.part).toEqual(area(2600, 1700, 280, 100));
    expect(cut.ring).toEqual(area(2600, 1750, 100, 50));
    expect(open(area(0, 0, 100, 100), area(500, 500, 50, 50)).ring).toBeNull();
    expect(openCut({ picture: "p", area: area(3000, 0, 100, 100) }, screen)).toBeNull();
  });
});

describe("what's covered on a picture", () => {
  const names = [area(600, 700, 200, 30), area(1400, 800, 400, 60), area(0, 0, 50, 50)];
  const covered: Picture = { ...screen, covers: names };

  it("is drawn where it is on the slide, a little larger all round, and only what shows of it", () => {
    const { covers } = placeCut(open(area(578, 686, 916, 144), undefined, covered), 72, 800, 2, look).picture;
    expect(covers).toEqual([
      { x: 72 + 22 - 4, y: 800 + 14 - 4, width: 208, height: 38, color: expect.stringMatching(/^#[0-9a-f]{6}$/) },
      { x: 72 + 822 - 4, y: 800 + 114 - 4, width: 94 + 8, height: 30 + 8, color: expect.any(String) },
    ]);
  });

  it("moves with the picture when a ring makes it start lower down", () => {
    const [part, ring, name] = [area(0, 0, 1000, 1800), area(100, 1500, 200, 100), area(100, 1540, 100, 40)];
    const placed = placeCut(open(part, ring, { ...screen, covers: [name] }), 72, 700, 1.8, look);
    const scale = placed.picture.width / 1000;
    const more = 2 * scale + 2;
    expect(placed.picture.covers![0]!.y + more).toBeCloseTo(placed.ring!.y + 8 + 40 * scale, 6);
    expect(placed.picture.covers![0]!.x + more).toBeCloseTo(placed.ring!.x + 8, 6);
  });

  it("isn't there when nothing is", () => {
    for (const picture of [screen, { ...screen, covers: [] }, { ...screen, covers: [area(2000, 0, 10, 10)] }]) expect(placeCut(open(area(0, 0, 100, 100), undefined, picture), 0, 0, 1, look).picture).not.toHaveProperty("covers");
  });

  it("goes by the picture, whichever slide shows it, and lets a missing one stay missing", async () => {
    const pictures: Record<string, Picture> = { one: screen, two: covered };
    const from = openCovered(async (id) => pictures[id] ?? null, { covers: [{ picture: "one", ...names[0]! }, { picture: "one", ...names[1]! }, { picture: "gone", ...names[2]! }] });
    expect((await from("one"))!.covers).toMatchObject(names.slice(0, 2));
    expect([(await from("two"))!.covers, await from("gone"), (await openCovered(async () => screen, {})("one"))!.covers]).toEqual([[], null, []]);
  });
});

describe("a part in its place", () => {
  it("is drawn at its zoom, with the ring round the thing it marks", () => {
    const { picture, ring, bottom } = placeCut(open(area(578, 686, 916, 144), area(898, 734, 152, 42)), 72, 800, 2, look);
    expect(picture).toMatchObject({ cut: { left: 578, top: 686, width: 916, height: 144 }, x: 72, y: 800, width: 916, height: 144, radius: 22 });
    expect(ring).toEqual({ kind: "ring", x: 72 + 320 - 8, y: 800 + 48 - 8, width: 152 + 16, height: 42 + 16, color: "#f5b945" });
    expect(bottom).toBe(944);
  });

  it("starts lower down when its ring would go off the bottom", () => {
    const { picture, ring } = placeCut(open(area(0, 0, 1000, 1800), area(100, 1500, 200, 100)), 72, 700, 1.8, look);
    expect(picture.cut!.top).toBeGreaterThan(0);
    expect(picture.cut!.top + picture.cut!.height).toBe(1800);
    expect(ring!.y + ring!.height).toBeLessThanOrEqual(SLIDE_SIZE.height - 24);
    expect(ring!.y + ring!.height).toBeGreaterThan(SLIDE_SIZE.height - 27);
  });

  it("is square only at the edges it runs into", () => {
    const at = (part: Area, zoom: number) => placeCut(open(part), 72, 1000, zoom, look).picture.runsOff;
    expect(at(area(0, 0, 800, 200), 2)).toBeUndefined();
    expect(at(area(0, 0, 1008, 200), 2)).toEqual({ right: true, bottom: false });
    expect(at(area(0, 0, 800, 400), 2)).toEqual({ right: false, bottom: true });
  });

  it("never cuts a ring, wherever it is and however large", () => {
    let rings = 0;
    for (const [w, h] of [[2880, 1800], [600, 1800], [2880, 90], [40, 40]] as const) {
      for (const [across, down] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]] as const) {
        for (const share of [0.02, 0.4, 1]) {
          for (const [x, y] of [[72, 300], [72, 1100], [560, 770]] as const) {
            for (const zoom of [0.4, 1.4, 2.35, 9]) {
              const size = { width: Math.max(1, Math.round(w * share)), height: Math.max(1, Math.round(h * share)) };
              const ring = area(Math.round((w - size.width) * across), Math.round((h - size.height) * down), size.width, size.height);
              const placed = placeCut(open(area(0, 0, w, h), ring), x, y, zoom, look);
              const box = placed.ring!;
              rings++;
              expect(box.x + box.width).toBeLessThanOrEqual(SLIDE_SIZE.width - 24 + 0.001);
              expect(box.y + box.height).toBeLessThanOrEqual(SLIDE_SIZE.height - 24 + 0.001);
              expect(box.x).toBeGreaterThanOrEqual(x - 8);
              expect(box.y).toBeGreaterThanOrEqual(y - 8);
              // It still goes round the same part of the picture.
              const scale = placed.picture.width / placed.picture.cut!.width;
              expect((box.y + 8 - y) / scale + placed.picture.cut!.top).toBeCloseTo(ring.y, 6);
              expect(placed.picture.cut!.height).toBeGreaterThanOrEqual(1);
            }
          }
        }
      }
    }
    expect(rings).toBe(720);
  });
});

describe("how sharp a picture's screen was", () => {
  it.each([
    ["a laptop at twice its size", 2880, 1800, 2],
    ["another", 3024, 1964, 2],
    ["one larger", 3456, 2234, 2],
    ["a plain screen", 1920, 1080, 1],
    ["a small part of one", 600, 300, 1],
    ["one taken four times as sharp", 5760, 3600, 4],
    ["a long page at twice its size", 2880, 9000, 2],
    ["a long page on a plain screen", 1280, 6000, 1],
    ["a tall part of one", 2000, 4000, 1],
    ["a phone", 1170, 2532, 3],
    ["another phone", 1080, 2400, 3],
    ["an older phone", 750, 1334, 2],
    ["a photo", 4032, 3024, 3],
    ["next to nothing", 2, 2, 1],
  ])("is told by its size: %s", (_, width, height, density) => expect(densityOf({ width, height })).toBe(density));
});
