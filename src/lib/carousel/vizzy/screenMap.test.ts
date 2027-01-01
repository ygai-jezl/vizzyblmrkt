import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { PART_LIMITS } from "./parts";
import { mapOf, MAPS_AT_ONCE, withMaps, type MapDeps } from "./screenMap";

const ctx = { tenantId: "ten_A", region: "eu" as const, source: "idtoken" as const };
const screen = (more: Partial<BrandAsset> = {}): BrandAsset => ({ id: "s1", tenantId: "ten_A", category: "screenshot", private: true, filename: "f.png", mimeType: "image/png", title: "People", byteSize: 1, createdAt: "t", ...more });
const part = (more: object = {}) => ({ name: "the Sign-ups card", kind: "card", words: "Sign-ups 436", people: false, box_2d: [100, 250, 300, 500], ...more });
const said = (parts: object[], about = "The People page, with everyone who signed up.") => JSON.stringify({ about, parts });

const blank = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#fff" } }).png().toBuffer();

const ask = vi.fn();
const read = vi.fn();
const save = vi.fn();
const deps = { ask, read, save } as unknown as MapDeps;
beforeEach(async () => {
  ask.mockResolvedValue(said([part()]));
  read.mockResolvedValue({ bytes: await blank(2880, 1800) });
  save.mockResolvedValue(null);
});
afterEach(() => vi.resetAllMocks());

const mapped = async (parts: object[], about?: string) => {
  ask.mockResolvedValue(said(parts, about));
  return mapOf((await withMaps(ctx, [screen()], deps))[0]!)!;
};

describe("a screenshot's map", () => {
  it("names its parts with their boxes in the picture's own pixels, and is kept with the screenshot", async () => {
    const [found] = await withMaps(ctx, [screen()], deps);
    const map = { version: 1, about: "The People page, with everyone who signed up.", parts: [{ id: "p1", name: "the Sign-ups card", kind: "card", words: "Sign-ups 436", area: { x: 720, y: 180, width: 720, height: 360 } }] };
    expect(found!.screenMap).toEqual(map);
    expect(read).toHaveBeenCalledWith("ten_A", "private-screenshot", "f.png");
    expect(save).toHaveBeenCalledWith(ctx, "s1", { screenMap: map });
    const [prompt, { region, pictures, thinksLittle }] = ask.mock.calls[0]!;
    expect(prompt).toContain(`At most ${PART_LIMITS.parts} parts.`);
    expect({ region, thinksLittle, mimeType: pictures[0].mimeType }).toEqual({ region: "eu", thinksLittle: true, mimeType: "image/jpeg" });
  });

  it("is made once, and again only when the prompt has changed", async () => {
    const [found] = await withMaps(ctx, [screen()], deps);
    await withMaps(ctx, [found!], deps);
    expect(ask).toHaveBeenCalledTimes(1);
    const older = { ...found!, screenMap: { ...found!.screenMap!, version: 99 } };
    expect(mapOf(older)).toBeNull();
    await withMaps(ctx, [older], deps);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("keeps no words of a part that shows somebody, and no contact details anywhere", async () => {
    const { about, parts } = await mapped(
      [
        part({ name: "the newest sign-up", words: "Ada Example, Leeds", people: true }),
        part({ name: "the contact card", words: "ada@example.com joined" }),
        part({ name: "the call list", words: "Call +44 20 7946 0958" }),
        part({ name: "the row for ada@example.com", words: "Joined 3 May" }),
        part({ name: "Ada Example's row", kind: "row", people: true }),
        part({ name: "the People table", kind: "table", people: true }),
        part({ words: "Sign-ups 1,204 since 12 May 2026" }),
      ],
      "The page of ada@example.com",
    );
    expect(about).toBe("The page of");
    expect(parts.map(({ name, words, people }) => [name, words, people])).toEqual([
      ...Array.from({ length: 4 }, () => ["a card with somebody's details", "", true]),
      ["a row with somebody's details", "", true],
      ["the People table", "", true],
      ["the Sign-ups card", "Sign-ups 1,204 since 12 May 2026", undefined],
    ]);
  });

  it("takes the days, hours and steps of a chart for what they are, and a phone number for somebody's", async () => {
    const words = ["Sign-ups\n436", "Sign-ups  436", "436 512 389 410", "0 10 20 30 40 50", "2026-12-01 09:14", "01.12.2026 14:30", "1 200 000 000"];
    expect((await mapped(words.map((each) => part({ words: each })))).parts.map(({ people }) => people)).toEqual(words.map(() => undefined));
    const phones = ["(415) 555-0123", "1-415-555-0123", "020 7946 0958", "06 12 34 56 78", "+49 30 123456", "4155550123"];
    expect((await mapped(phones.map((each) => part({ words: each })))).parts.map(({ people }) => people)).toEqual(phones.map(() => true));
  });

  it("never leaves out somebody's details for being thin, or for being one too many", async () => {
    read.mockResolvedValueOnce({ bytes: await blank(2880, 6000) });
    ask.mockResolvedValue(said([part({ box_2d: [500, 100, 504, 300] }), part({ box_2d: [500, 100, 504, 300], people: true }), part({ box_2d: [999, 999, 1000, 1000], people: true })]));
    const [found] = await withMaps(ctx, [screen({ width: 2880, height: 6000 })], deps);
    const areas = mapOf(found!)!.parts.map(({ area }) => area);
    expect(areas).toHaveLength(2);
    for (const { x, y, width, height } of areas) {
      expect([width >= 40, height >= 40, x + width <= 2880, y + height <= 6000]).toEqual([true, true, true, true]);
    }
    const many = await mapped([...Array.from({ length: 40 }, () => part()), part({ people: true })]);
    expect([many.parts.length, many.parts.at(-1)!.people]).toEqual([36, true]);
    // More of them than can be kept: the last one is as large as all that are left.
    const rows = await mapped(Array.from({ length: 40 }, (_, i) => part({ kind: "item", people: true, box_2d: [i * 20, 100, i * 20 + 15, 300] })));
    expect([rows.parts.length, rows.parts.at(-1)]).toMatchObject([36, { id: "p36", people: true, area: { x: 288, y: 1253, width: 576, height: 185 } }]);
    // One nobody named is covered as any other.
    expect((await mapped([part({ name: " ", people: true }), part({ name: " " })])).parts).toMatchObject([{ name: "a card with somebody's details", people: true }]);
  });

  it("isn't asked for when the page is so long that nobody could read it", async () => {
    read.mockResolvedValueOnce({ bytes: await blank(1440, 12_000) });
    const [found] = await withMaps(ctx, [screen({ width: 1440, height: 12_000 })], deps);
    expect([mapOf(found!), ask.mock.calls.length]).toEqual([null, 0]);
  });

  it("takes the example in an empty box for nobody's address, and one that somebody typed for theirs", async () => {
    const field = (words: string, people = false) => part({ kind: "field", name: "the email box", words, people });
    const { parts } = await mapped([field("Email you@example.com"), field("your.name@company.com"), field("Email ada@bakery.test"), field("you@example.com", true), part({ words: "ada@example.com" })]);
    expect(parts.map(({ words, people }) => [words, !!people])).toEqual([["Email", false], ["", false], ["", true], ["", true], ["", true]]);
  });

  it("is made again when its names turn out to be somebody's after all", async () => {
    ask.mockResolvedValue(said([part({ name: "Yara's row", kind: "row", people: true })]));
    const [found] = await withMaps(ctx, [screen({ madeUp: true })], deps);
    expect(mapOf(found!)!.parts[0]).toMatchObject({ name: "Yara's row", people: true });
    expect(mapOf({ ...found!, madeUp: false })).toBeNull();
    expect((await withMaps(ctx, [{ ...found!, madeUp: false }], deps))[0]!.screenMap!.parts[0]!.name).toBe("a row with somebody's details");
  });

  it("says when it's a photo, and not a screen", async () => {
    ask.mockResolvedValue(JSON.stringify({ about: "A loaf.", photo: true, parts: [part({ kind: "heading" })] }));
    expect(mapOf((await withMaps(ctx, [screen()], deps))[0]!)!.photo).toBe(true);
    // An answer that doesn't say so goes by what is in it.
    expect([(await mapped([part({ kind: "thing" })])).photo, (await mapped([part()])).photo]).toEqual([true, undefined]);
  });

  it("keeps the parts that hold when one doesn't, and takes one that doesn't say for somebody's", async () => {
    const { parts } = await mapped([part({ box_2d: [1, 2, 3] }), "x" as unknown as object, part(), { name: "the list", kind: "list", box_2d: [100, 250, 300, 500] }]);
    expect(parts.map(({ id, kind, people }) => [id, kind, people])).toEqual([["p1", "card", undefined], ["p2", "list", true]]);
  });

  it("leaves out a part with no size or no name, and keeps each box inside the picture", async () => {
    const { parts } = await mapped([part({ box_2d: [100, 250, 104, 500] }), part({ name: " " }), part({ kind: "spaceship", box_2d: [900, 900, 1200, 1200] })]);
    expect(parts).toEqual([expect.objectContaining({ id: "p1", kind: "thing", area: { x: 2592, y: 1620, width: 288, height: 180 } })]);
  });

  it("holds no more than fit beside the screenshot", async () => {
    const { parts } = await mapped(Array.from({ length: 50 }, () => part({ name: "n".repeat(200), words: "w".repeat(300) })), "a".repeat(400));
    expect(parts).toHaveLength(PART_LIMITS.parts);
    expect([parts[0]!.name.length, parts[0]!.words.length]).toEqual([PART_LIMITS.name, PART_LIMITS.words]);
  });

  it("is missing when the picture can't be read or the model doesn't answer, and nothing is kept", async () => {
    ask.mockResolvedValueOnce(null).mockResolvedValueOnce("sorry").mockResolvedValueOnce('{"parts":[{"name":"x"}]}').mockResolvedValueOnce(said([], "A list of customers.")).mockRejectedValueOnce(new Error("down"));
    for (let i = 0; i < 5; i++) expect((await withMaps(ctx, [screen()], deps))[0]).toEqual(screen());
    read.mockResolvedValueOnce(null).mockResolvedValueOnce({ bytes: Buffer.from("not a picture") });
    for (let i = 0; i < 2; i++) expect((await withMaps(ctx, [screen()], deps))[0]).toEqual(screen());
    expect(ask).toHaveBeenCalledTimes(5);
    expect(save).not.toHaveBeenCalled();
  });

  it("is used even when it couldn't be kept", async () => {
    save.mockRejectedValue(new Error("unavailable"));
    expect(mapOf((await withMaps(ctx, [screen()], deps))[0]!)?.parts).toHaveLength(1);
  });

  it("is made for the first few screenshots that have none, in the order given", async () => {
    const all = Array.from({ length: MAPS_AT_ONCE + 2 }, (_, i) => screen({ id: `s${i}` }));
    const found = await withMaps(ctx, all, deps);
    expect(found.map(({ id, screenMap }) => [id, !!screenMap])).toEqual(all.map(({ id }, i) => [id, i < MAPS_AT_ONCE]));
  });
});
