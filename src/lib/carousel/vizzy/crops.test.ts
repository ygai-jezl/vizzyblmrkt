import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseCuts, phoneShows, showable, type CropDeps, type Screen } from "./crops";
import { px, testScreen } from "./testing";

const ask = vi.fn();
const deps = { ask, usage: {} } as unknown as CropDeps;
const says = (crops: string[][], ring = "") => JSON.stringify({ crops: crops.map((parts) => ({ parts, why: "" })), ring });
const problems = (call = 1) => (ask.mock.calls[call]![0] as string).split("It did not work:")[1]!.split("\n\nAnswer with")[0]!.trim();

const slide = { kind: "screens", headline: "Watch real\n*people* arrive.", line: "Every sign-up becomes a person." } as const;
const cover = { ...slide, kind: "cover" } as const;
const page = (more: Partial<Screen> = {}) =>
  testScreen(
    [
      { name: "the Sign-ups card", kind: "card", area: px(280, 140, 400, 300) },
      { name: "its first row", kind: "row", area: px(290, 150, 380, 40) },
      { name: "the long table", kind: "table", area: px(280, 480, 1100, 300) },
      { name: "the Save button", kind: "button", area: px(800, 140, 90, 30) },
      { name: "the number card", kind: "number", area: px(800, 200, 300, 120) },
    ],
    more,
  );

beforeEach(() => void ask.mockResolvedValue(says([["a1"]], "a2")));
afterEach(() => vi.resetAllMocks());

describe("what a slide shows of a screen", () => {
  it("is the part the model named, with a little air, and the ring round one small thing in it", async () => {
    const { cuts, covers, guessed } = (await chooseCuts(slide, [page()], deps))!;
    expect(ask).toHaveBeenCalledTimes(1);
    expect([cuts.length, covers, guessed]).toEqual([1, [], undefined]);
    const [{ picture, area, ring }] = cuts as [(typeof cuts)[number]];
    expect(picture).toBe("pic");
    expect(area.x).toBeLessThan(560);
    expect(area.x + area.width).toBeGreaterThan(1360);
    expect(area.width).toBeLessThan(860);
    expect(ring!.y).toBeGreaterThanOrEqual(area.y);
    expect(ring!.height).toBeLessThan(140);
  });

  it("shows the model the pictures, the sizes as the page had them, and the left side of a part too wide to read", async () => {
    await chooseCuts(slide, [page()], deps);
    const [prompt, { pictures }] = ask.mock.calls[0]!;
    expect(pictures).toEqual([{ image: new Uint8Array([1]), mimeType: "image/jpeg" }]);
    expect(prompt).toContain("Headline: Watch real people arrive.");
    expect(prompt).toContain("a1 | card | the Sign-ups card | 400x300 at 280,140 | ");
    expect(prompt).toMatch(/a3L \| table \| left side of the long table \| [34]\d\dx300 at 280,480/);
    expect(prompt).toContain("Pick 1 or 2 crops.");
    expect(prompt).not.toContain("This is the cover");
  });

  it("is asked for once more with what was wrong, and only once", async () => {
    ask.mockResolvedValueOnce(says([["a3"], ["a4"]], "a9")).mockResolvedValueOnce(says([["a3L"]]));
    const { cuts } = (await chooseCuts(slide, [page()], deps))!;
    expect(problems()).toBe(["- Crop 1 is 1100 wide. The most is 660. Use the left side of it, or narrower parts inside it.", "- Crop 2 is only 90 wide and shows too little."].join("\n"));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]!.area.width).toBeLessThan(2 * 668);
  });

  it.each([
    ["only a button", slide, [["a4"]], "Crop 1 shows only buttons, choices or a title."],
    ["the same thing twice", slide, [["a1"], ["a1", "a2"]], "Both crops show the same thing."],
    ["too little for a cover", cover, [["a5"]], "The cover's crop is only 120 high. It needs 330 or more."],
    ["a part nobody listed", slide, [["z9"]], "Crop 1 names a part that isn't in the list."],
  ] as const)("refuses %s", async (_, which, crops, why) => {
    ask.mockResolvedValueOnce(says(crops.map((ids) => [...ids])));
    await chooseCuts(which, [page()], deps);
    expect(problems()).toContain(why);
  });

  it("has a ring only round something small in it, and a wrong one is left out without asking again", async () => {
    const offered = () => (ask.mock.calls[0]![1] as { schema: { properties: { ring: { enum: string[] } } } }).schema.properties.ring.enum;
    for (const ring of ["a1", "a4", "z9", "none"]) {
      ask.mockClear();
      ask.mockResolvedValueOnce(says([["a1"]], ring));
      expect([(await chooseCuts(slide, [page()], deps))!.cuts[0]!.ring, ask.mock.calls.length, offered()]).toEqual([undefined, 1, ["none", "a2", "a4"]]);
    }
  });

  it("is the first answer's when nothing of the second can be read", async () => {
    ask.mockResolvedValueOnce(says([["a1"], ["a4"]])).mockResolvedValueOnce(says([["z9"]]));
    const { cuts, guessed } = (await chooseCuts(slide, [page()], deps))!;
    expect([cuts.length, guessed]).toEqual([2, undefined]);
  });

  it("is never only a title beside a real part, and is a title when there's nothing else", async () => {
    const titled = testScreen([{ name: "the title", kind: "heading", area: px(280, 60, 400, 40) }, { name: "the orders", kind: "table", area: px(280, 140, 600, 300) }]);
    ask.mockResolvedValue(says([["a1"], ["a2"]]));
    const { cuts } = (await chooseCuts(slide, [titled], deps))!;
    expect(cuts.map(({ area }) => area.y > 200)).toEqual([true]);
    ask.mockResolvedValue(says([["a1"]]));
    expect((await chooseCuts(slide, [titled], deps))!.cuts).toHaveLength(1);
  });

  it("is only what somebody asked to see, and says when that's on another of the brand's pictures", async () => {
    const two = [page({ id: "one" }), page({ id: "two" })];
    const others = [{ id: "pic_orders", title: "Orders", parts: ["the order list", "the total"] }];
    ask.mockResolvedValueOnce(says([["b1"]]));
    expect((await chooseCuts(slide, two, deps, "only the sign-ups", others))!.cuts.map(({ picture }) => picture)).toEqual(["two"]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]![0]).toContain("P1 | Orders | the order list; the total");
    ask.mockResolvedValueOnce(JSON.stringify({ crops: [{ parts: ["a1"], why: "" }], ring: "none", instead: "P1" }));
    expect(await chooseCuts(slide, two, deps, "the order total", others)).toEqual({ cuts: [], covers: [], instead: "pic_orders" });
  });

  it("is cut down when the second answer is still too wide, and leaves out a ring that doesn't fit", async () => {
    ask.mockResolvedValue(says([["a3"]], "a3"));
    const { cuts } = (await chooseCuts(slide, [page()], deps))!;
    expect(ask).toHaveBeenCalledTimes(2);
    expect(cuts[0]!.area.width).toBeLessThan(2 * 668);
    expect(cuts[0]!.ring).toBeUndefined();
  });

  it("takes one crop from each of two screens, and never mixes them", async () => {
    const two = [page({ id: "one" }), page({ id: "two" })];
    ask.mockResolvedValueOnce(says([["a1", "b1"]])).mockResolvedValueOnce(says([["a1"], ["b5"]], "b5"));
    const { cuts } = (await chooseCuts(slide, two, deps))!;
    expect(problems()).toContain("- Crop 1 mixes parts of two pictures.");
    expect(cuts.map(({ picture }) => picture)).toEqual(["one", "two"]);
    expect(ask.mock.calls[0]![0]).toContain("b1 | picture 2 | card | the Sign-ups card");
  });

  it("is the largest part that fits when the model can't say, and says it was only a guess", async () => {
    for (const answer of [null, "sorry", '{"crops":[]}']) {
      ask.mockResolvedValue(answer);
      const { cuts, guessed } = (await chooseCuts(slide, [page()], deps))!;
      expect(guessed).toBe(true);
      expect(cuts[0]!.area.height).toBeGreaterThan(560);
      expect(cuts[0]!.ring).toBeUndefined();
    }
  });

  it("is nothing when there is no screen, or no part of it will do", async () => {
    expect(await chooseCuts(slide, [], deps)).toBeNull();
    expect(await chooseCuts(slide, [testScreen([])], deps)).not.toBeNull();
    ask.mockResolvedValue(says([["a1"]]));
    expect(await chooseCuts(slide, [testScreen([{ name: "Save", kind: "button", area: px(10, 10, 300, 30) }, { name: "a tiny card", kind: "card", area: px(10, 80, 60, 30) }])], { ...deps, ask: vi.fn().mockResolvedValue(null) })).toBeNull();
  });
});

describe("somebody's details", () => {
  const withPeople = (more: Partial<Screen> = {}) =>
    testScreen(
      [
        { name: "the table", kind: "table", area: px(280, 140, 620, 400) },
        { name: "the names", kind: "column", area: px(290, 150, 200, 380), people: true },
        { name: "the newest one", kind: "row", area: px(290, 200, 200, 30), people: true },
        { name: "the sources", kind: "column", area: px(520, 150, 300, 380) },
      ],
      more,
    );

  it("are kept off a slide: the model is told why, and then asked for something else", async () => {
    ask.mockResolvedValueOnce(says([["a2"]])).mockResolvedValueOnce(says([["a4"]]));
    const { cuts, covers } = (await chooseCuts(slide, [withPeople()], deps))!;
    expect(ask.mock.calls[0]![0]).toContain("a2 | column | the names | 200x380 at 290,150 | (shows somebody's details: don't choose it)");
    expect(problems()).toContain("Crop 1 shows somebody's name or details.");
    expect(covers).toEqual([]);
    expect(cuts[0]!.area.x).toBeGreaterThan(1000);
  });

  it("are covered when a crop that holds them is all there is, and a crop of nothing else is never used", async () => {
    ask.mockResolvedValue(says([["a1"]]));
    const kept = (await chooseCuts(slide, [withPeople()], deps))!;
    expect(kept.covers).toEqual([{ picture: "pic", ...px(290, 150, 200, 380) }, { picture: "pic", ...px(290, 200, 200, 30) }]);
    ask.mockResolvedValue(says([["a2"]]));
    const { cuts, covers, guessed } = (await chooseCuts(slide, [withPeople()], deps))!;
    expect([guessed, covers]).toEqual([true, []]);
    expect(cuts[0]!.area.x).toBeGreaterThan(1000);
  });

  it("may show when they're made up", async () => {
    ask.mockResolvedValue(says([["a1"]], "a3"));
    const { cuts, covers } = (await chooseCuts(slide, [withPeople({ madeUp: true })], deps))!;
    expect(ask).toHaveBeenCalledTimes(1);
    expect([covers, !!cuts[0]!.ring]).toEqual([[], true]);
  });
});

it("the writer hears of what a slide can show: nothing too wide or too small, no buttons and nobody's details", () => {
  const { map } = testScreen([
    { name: "the total", kind: "number", area: px(0, 0, 220, 90) },
    { name: "the orders", kind: "table", area: px(0, 100, 1100, 300) },
    { name: "the big banner", kind: "card", area: px(0, 400, 1100, 200) },
    { name: "the icon", kind: "item", area: px(0, 600, 40, 40) },
    { name: "the tabs", kind: "choices", area: px(0, 650, 400, 30) },
    { name: "the newest customer", kind: "card", area: px(0, 700, 300, 100), people: true },
  ]);
  expect(showable(map, { madeUp: false, density: 2 })).toEqual(["the orders", "the total"]);
  expect(showable(map, { madeUp: true, density: 2 })).toEqual(["the orders", "the newest customer", "the total"]);
});

describe("a photo", () => {
  const photo = () => testScreen([{ name: "the sourdough", kind: "thing", area: px(200, 100, 1100, 700) }]);

  it("can show at any size, all of it too, with its edges where they were put", async () => {
    ask.mockResolvedValue(says([["a0"]]));
    expect((await chooseCuts(cover, [photo()], deps))!.cuts).toEqual([{ picture: "pic", area: px(0, 0, 1440, 900) }]);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

it("a phone shows all of a phone's screen, and the left part of a wide one", () => {
  expect(phoneShows(page())).toEqual({ cuts: [{ picture: "pic", area: { x: 0, y: 0, width: 900, height: 1800 } }], covers: [] });
  const named = testScreen([{ name: "a name", kind: "item", area: px(20, 20, 200, 30), people: true }, { name: "another, further right", kind: "item", area: px(900, 20, 200, 30), people: true }]);
  expect(phoneShows(named).covers).toEqual([{ picture: "pic", ...px(20, 20, 200, 30) }]);
});
