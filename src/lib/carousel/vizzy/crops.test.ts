import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseCuts, phoneShows, showable, wideOnPurpose, type CropDeps, type Screen } from "./crops";
import type { Area } from "../types";
import { detailsIn } from "./parts";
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

  it("can be both ends of a row too wide to read, with its buttons at the far one", async () => {
    const rows = testScreen([{ name: "the second order", kind: "item", area: px(280, 140, 900, 70) }, { name: "the long table", kind: "table", area: px(280, 480, 1100, 300) }]);
    ask.mockResolvedValueOnce(says([["a1"]])).mockResolvedValueOnce(says([["a1L"], ["a1R"]]));
    const { cuts } = (await chooseCuts(slide, [rows], deps))!;
    expect(ask.mock.calls[0]![0]).toMatch(/a1R \| item \| right side of the second order \| \d\d\dx\d\d at \d\d\d,1\d\d/);
    expect(ask.mock.calls[0]![0]).not.toContain("a2R");
    expect(problems()).toContain("What is at its right side can be another crop: a1R.");
    expect(cuts).toHaveLength(2);
    const [left, right] = cuts.map(({ area }) => area) as [Area, Area];
    expect(left.x + left.width).toBeLessThanOrEqual(right.x + 8);
    expect(right.x + right.width).toBeGreaterThanOrEqual(2 * 1180);
  });

  it("has no ring round a whole bar of tabs, and one round a button", async () => {
    const tabs = testScreen([{ name: "the tabs", kind: "choices", area: px(280, 100, 560, 40) }, { name: "the card", kind: "card", area: px(280, 160, 600, 300) }, { name: "a button", kind: "buttons", area: px(300, 180, 160, 40) }]);
    ask.mockResolvedValueOnce(says([["a1", "a2"]], "a1"));
    expect((await chooseCuts(slide, [tabs], deps))!.cuts[0]!.ring).toBeUndefined();
    ask.mockResolvedValueOnce(says([["a1", "a2"]], "a3"));
    expect((await chooseCuts(slide, [tabs], deps))!.cuts[0]!.ring).toBeDefined();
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
    expect((await chooseCuts(slide, two, deps, { wanted: "only the sign-ups", others }))!.cuts.map(({ picture }) => picture)).toEqual(["two"]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]![0]).toContain("P1 | Orders | the order list; the total");
    ask.mockResolvedValueOnce(JSON.stringify({ crops: [{ parts: ["a1"], why: "" }], ring: "none", instead: "P1" }));
    expect(await chooseCuts(slide, two, deps, { wanted: "the order total", others })).toEqual({ cuts: [], covers: [], instead: "pic_orders" });
  });

  it("finds what was asked for on another picture in its second answer too, when the first has nothing to show", async () => {
    const others = [{ id: "pic_orders", title: "Orders", parts: ["the total"] }];
    ask.mockResolvedValueOnce(says([["a99"]])).mockResolvedValueOnce(JSON.stringify({ crops: [], ring: "none", instead: "P1" }));
    expect(await chooseCuts(slide, [page()], deps, { wanted: "the total", others })).toEqual({ cuts: [], covers: [], instead: "pic_orders" });
  });

  it("is nothing when no part shows what the slide says, if it may be", async () => {
    const none = { cuts: [], covers: [], none: true };
    ask.mockResolvedValueOnce(says([]));
    expect(await chooseCuts(slide, [page()], deps, { orNone: true })).toEqual(none);
    expect(ask.mock.calls[0]![0]).toContain("Only when every part is about something else, answer with no crops");
    // Also once it has been told why its first choice won't do.
    ask.mockResolvedValueOnce(says([["a99"]])).mockResolvedValueOnce(says([]));
    expect(await chooseCuts(slide, [page()], deps, { orNone: true })).toEqual(none);
    // A cover, a slide somebody asked to have a picture, and one that says nothing without it, always get one.
    for (const [which, wish] of [[cover, { orNone: true }], [slide, {}], [{ ...slide, headline: " " }, { orNone: true }]] as const) {
      ask.mockReset();
      ask.mockResolvedValue(says([]));
      expect((await chooseCuts(which, [page()], deps, wish))!.guessed).toBe(true);
      expect(ask.mock.calls[0]![0]).not.toContain("answer with no crops");
    }
  });

  it("leaves a cover without a picture when there is hardly a strip to show, if it may", async () => {
    const shallow = testScreen([{ name: "your story", kind: "card", area: px(280, 220, 600, 130) }]);
    ask.mockResolvedValue(null);
    expect(await chooseCuts(cover, [shallow], deps, { orNone: true })).toEqual({ cuts: [], covers: [], none: true });
    // A smaller part that is high enough does.
    const two = testScreen([{ name: "your story", kind: "card", area: px(40, 220, 740, 170) }, { name: "today", kind: "card", area: px(900, 220, 320, 325) }]);
    expect((await chooseCuts(cover, [two], deps, { orNone: true }))!.cuts[0]!.area.x).toBeGreaterThan(1700);
    // Somebody who asks for it on the cover gets it.
    expect((await chooseCuts(cover, [shallow], deps))!.cuts).toHaveLength(1);
  });

  it("shows columns with the first one of their table, which says what each row is", async () => {
    const column = (name: string, x: number, width: number, people = false) => ({ name, kind: "column" as const, area: px(x, 200, width, 300), people });
    const table = (first: number, people = false) =>
      testScreen([{ name: "the steps", kind: "table", area: px(100, 200, 1100, 300) }, column("step", 100, first, people), column("sent", 100 + first, 90), column("opens", 800, 90), column("clicks", 890, 90)]);
    const shown = async (screen: Screen) => (await chooseCuts(slide, [screen], deps))!.cuts[0]!.area;
    ask.mockResolvedValue(says([["a2", "a3"]]));
    const near = await shown(table(300));
    expect([near.x <= 200, near.width > 2 * 380]).toEqual([true, true]);
    expect(ask).toHaveBeenCalledTimes(1);
    // Too far from it, or beside somebody's name, narrow ones get their neighbours instead.
    ask.mockReset();
    ask.mockResolvedValue(says([["a4", "a5"]]));
    expect((await shown(table(300))).x).toBeGreaterThan(2 * 600);
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockReset();
    ask.mockResolvedValue(says([["a3"]]));
    const beside = await shown(table(300, true));
    expect(beside.x).toBeGreaterThanOrEqual(2 * 400 - 8);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("is all of a diagram, however wide, whose shape says it, but never on a cover", async () => {
    const flow = testScreen([{ name: "the journey", kind: "diagram", area: px(150, 100, 1100, 600) }, { name: "the welcome", kind: "card", area: px(200, 120, 400, 400) }]);
    ask.mockResolvedValue(says([["a1"]]));
    const { cuts } = (await chooseCuts(slide, [flow], deps))!;
    expect([ask.mock.calls.length, cuts[0]!.area.width >= 2 * 1090]).toEqual([1, true]);
    expect(ask.mock.calls[0]![0]).toContain("A diagram by itself may be wider");
    expect(ask.mock.calls[0]![0]).not.toContain("left side of the journey");
    expect(wideOnPurpose(cuts[0]!, flow)).toBe(true);
    ask.mockReset();
    ask.mockResolvedValue(says([["a1"]]));
    await chooseCuts(cover, [flow], deps);
    expect(problems()).toContain("is 1100 wide. The most is 760");
  });

  it("holds whole lines of words: it grows to where they end, and is asked for again when they go on too far", async () => {
    // A line of words 5 apart, which is less than there is between two columns.
    const withLine = (end: number) => {
      const screen = testScreen([{ name: "a heading", kind: "card", area: px(200, 200, 400, 200) }]);
      const { data, width } = screen.greys as unknown as { data: Uint8Array; width: number };
      for (let y = 2 * 440; y < 2 * 450; y++) for (let x = 2 * 210; x < 2 * end; x++) if (x % 60 < 50) data[y * width + x] = 40;
      screen.map.parts.push({ id: "p2", name: "the line under it", kind: "item", words: "", area: px(200, 430, 380, 40) });
      return screen;
    };
    ask.mockResolvedValue(says([["a1", "a2"]]));
    const short = (await chooseCuts(slide, [withLine(640)], deps))!.cuts[0]!.area;
    expect([ask.mock.calls.length, (short.x + short.width) / 2 >= 640]).toEqual([1, true]);
    ask.mockReset();
    ask.mockResolvedValue(says([["a1", "a2"]]));
    await chooseCuts(slide, [withLine(1200)], deps);
    expect(problems()).toBe("- Crop 1 cuts a line of words off at its right side. Leave out the part with that line, and keep the rest.");
    // The second answer keeps the crop that was right, and that is enough to see.
    const list = withLine(1200);
    list.map.parts.push({ id: "p3", name: "the list", kind: "list", words: "", area: px(700, 200, 620, 200) });
    ask.mockReset();
    ask.mockResolvedValueOnce(says([["a1", "a2"], ["a3"]])).mockResolvedValueOnce(says([["a3"]]));
    expect((await chooseCuts(slide, [list], deps))!.cuts.map(({ area }) => area.x > 1300)).toEqual([true]);
    // One that shows hardly anything is no better than a line cut short.
    ask.mockReset();
    ask.mockResolvedValueOnce(says([["a1", "a2"]])).mockResolvedValueOnce(says([["a2"]]));
    expect((await chooseCuts(slide, [withLine(1200)], deps))!.cuts[0]!.area.height).toBeGreaterThan(2 * 200);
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
    expect(await chooseCuts(slide, [testScreen([])], deps)).toBeNull();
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
    // All of the names, and not the row of them again.
    expect(kept.covers).toEqual([{ picture: "pic", ...px(290, 150, 200, 380) }]);
    ask.mockResolvedValue(says([["a2"]]));
    const { cuts, covers, guessed } = (await chooseCuts(slide, [withPeople()], deps))!;
    expect([guessed, covers]).toEqual([true, []]);
    expect(cuts[0]!.area.x).toBeGreaterThan(1000);
  });

  // A list as wide as the page, each row marked as somebody's, and no column of names by itself.
  const wide = (more: Partial<Screen> = {}) =>
    testScreen([{ name: "the customers", kind: "list", area: px(100, 100, 1100, 300), people: true }, ...[0, 1, 2].map((i) => ({ name: "a row", kind: "row" as const, area: px(100, 100 + 40 * i, 1100, 40), people: true })), { name: "the total", kind: "number" as const, area: px(100, 500, 300, 120) }], more);

  it("are never on the left side of something wide, however little of it that is", async () => {
    for (const answer of [says([["a1L"]]), null]) {
      ask.mockClear();
      ask.mockResolvedValue(answer);
      const { cuts, covers, guessed } = (await chooseCuts(slide, [wide()], deps))!;
      expect([cuts.length, cuts[0]!.area.y > 900, covers, guessed]).toEqual([1, true, [], true]);
      if (answer) expect(problems()).toContain("Crop 1 shows somebody's name or details.");
    }
    ask.mockResolvedValue(says([["a1L"]]));
    expect((await chooseCuts(slide, [wide({ madeUp: true })], deps))!.cuts[0]!.area.y).toBeLessThan(220);
  });

  it("are covered with all of the row or card they're on, when the map names only the picture in it", async () => {
    const row = (kind: "row" | "card", inside: "thing" | "column") => testScreen([{ name: "one of them", kind, area: px(100, 100, 600, 48), people: true }, { name: "the profile picture", kind: inside, area: px(104, 104, 40, 40), people: true }]);
    const all = { x: 0, y: 0, width: 2880, height: 1800 };
    expect(detailsIn(all, row("row", "thing"))).toEqual([px(100, 100, 600, 48)]);
    expect(detailsIn(all, row("card", "column"))).toEqual([px(100, 100, 600, 48)]);
    // A column has everybody's, from the top of what it's in to its foot, wherever its own box stops.
    expect(detailsIn(all, row("row", "column"))).toEqual([px(104, 100, 40, 48)]);
  });

  it("are covered where a crop shows even a part of them, and have no ring", async () => {
    const card = testScreen([{ name: "the day", kind: "card", area: px(100, 100, 500, 400) }, { name: "who came first", kind: "item", area: px(560, 200, 300, 60), people: true }, { name: "the baker", kind: "item", area: px(120, 400, 200, 50), people: true }]);
    ask.mockResolvedValue(says([["a1"]], "a3"));
    const { cuts, covers } = (await chooseCuts(slide, [card], deps))!;
    expect(covers).toEqual([{ picture: "pic", ...px(560, 200, 300, 60) }, { picture: "pic", ...px(120, 400, 200, 50) }]);
    expect([cuts[0]!.ring, (ask.mock.calls[0]![1] as { schema: { properties: { ring: { enum: string[] } } } }).schema.properties.ring.enum]).toEqual([undefined, ["none"]]);
  });

  it("are only in the column that has them, when the map names one", async () => {
    const table = testScreen([{ name: "the orders", kind: "table", area: px(100, 100, 640, 300), people: true }, { name: "a row", kind: "row", area: px(100, 140, 640, 40), people: true }, { name: "who", kind: "column", area: px(100, 100, 180, 300), people: true }, { name: "what they bought", kind: "column", area: px(300, 100, 430, 300) }]);
    ask.mockResolvedValue(says([["a4"]]));
    expect((await chooseCuts(slide, [table], deps))!.covers).toEqual([]);
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockResolvedValue(says([["a1"]]));
    expect((await chooseCuts(slide, [table], deps))!.covers).toEqual([{ picture: "pic", ...px(100, 100, 180, 300) }]);
  });

  it("are in every column that has them from top to foot, however short the map drew one", () => {
    const all = { x: 0, y: 0, width: 2880, height: 1800 };
    const names = { name: "who", kind: "column" as const, area: px(100, 100, 180, 300), people: true };
    const emails = (height: number) => ({ name: "their emails", kind: "column" as const, area: px(300, 100, 200, height), people: true });
    const held = [px(100, 100, 180, 300), px(300, 100, 200, 300)];
    for (const height of [300, 200, 40]) expect(detailsIn(all, testScreen([{ name: "the orders", kind: "table", area: px(100, 100, 640, 300), people: true }, names, emails(height)]))).toEqual(held);
    // With only the last row marked, its email counts too, though the column's box never gets there.
    const last = px(100, 360, 640, 40);
    expect(detailsIn(last, testScreen([{ name: "the last one", kind: "row", area: last, people: true }, names, emails(200)]))).toContainEqual(px(300, 360, 200, 40));
    // With no column that runs all the way, it's all covered.
    expect(detailsIn(all, testScreen([{ name: "the orders", kind: "table", area: px(100, 100, 640, 300), people: true }, emails(200)]))).toEqual([px(100, 100, 640, 300)]);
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

  it("is still a photo with a sign in it", async () => {
    const signed = testScreen([{ name: "the sourdough", kind: "thing", area: px(200, 100, 1100, 700) }, { name: "the price sign", kind: "heading", area: px(900, 600, 200, 60) }]);
    ask.mockResolvedValue(says([["a1"]]));
    const { cuts } = (await chooseCuts(slide, [{ ...signed, map: { ...signed.map, photo: true } }], deps))!;
    expect([cuts, ask.mock.calls.length]).toEqual([[{ picture: "pic", area: px(200, 100, 1100, 700) }], 1]);
  });
});

it("a crop is in whole pixels, whatever the browser was zoomed to", async () => {
  for (const density of [1.1, 2.2, 2.625]) {
    const { cuts } = (await chooseCuts(slide, [page({ density })], deps))!;
    for (const { area, ring = area } of cuts) expect([...Object.values(area), ...Object.values(ring)].every(Number.isInteger), String(density)).toBe(true);
  }
});

it("a phone shows all of a phone's screen, and the left part of a wide one", () => {
  expect(phoneShows(page())).toEqual({ cuts: [{ picture: "pic", area: { x: 0, y: 0, width: 900, height: 1800 } }], covers: [] });
  const named = testScreen([{ name: "a name", kind: "item", area: px(20, 20, 200, 30), people: true }, { name: "another, further right", kind: "item", area: px(900, 20, 200, 30), people: true }]);
  expect(phoneShows(named).covers).toEqual([{ picture: "pic", ...px(20, 20, 200, 30) }]);
});
