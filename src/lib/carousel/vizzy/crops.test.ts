import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseCuts, phoneShows, type CropDeps, type Screen } from "./crops";
import { px, testScreen } from "./testing";

const ask = vi.fn();
const deps = { ask, usage: {} } as unknown as CropDeps;
const says = (crops: string[][], ring = "") => JSON.stringify({ crops: crops.map((parts) => ({ parts, why: "" })), ring });
const problems = (call = 1) => (ask.mock.calls[call]![0] as string).split("It did not work:")[1]!.trim();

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
    expect(problems()).toBe(["- Crop 1 is 1100 wide. The most is 660. Use the left side of it, or narrower parts inside it.", "- Crop 2 is only 90 wide and shows too little.", "- The ring names a part that isn't in the list."].join("\n"));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]!.area.width).toBeLessThan(2 * 668);
  });

  it.each([
    ["only a button", slide, [["a4"]], "", "Crop 1 shows only buttons, choices or a title."],
    ["the same thing twice", slide, [["a1"], ["a1", "a2"]], "", "Both crops show the same thing."],
    ["too little for a cover", cover, [["a5"]], "", "The cover's crop is only 120 high. It needs 330 or more."],
    ["a ring round all of it", slide, [["a1"]], "a1", "The ring (the Sign-ups card) is outside every crop, or too big."],
    ["a ring somewhere else", slide, [["a1"]], "a5", "The ring (the number card) is outside every crop, or too big."],
    ["a part nobody listed", slide, [["z9"]], "", "Crop 1 names a part that isn't in the list."],
  ] as const)("refuses %s", async (_, which, crops, ring, why) => {
    ask.mockResolvedValueOnce(says(crops.map((ids) => [...ids]), ring));
    await chooseCuts(which, [page()], deps);
    expect(problems()).toContain(why);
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
