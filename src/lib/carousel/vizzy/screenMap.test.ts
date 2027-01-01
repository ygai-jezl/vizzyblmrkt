import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { PART_LIMITS } from "./parts";
import { mapOf, MAPS_AT_ONCE, withMaps, type MapDeps } from "./screenMap";

const ctx = { tenantId: "ten_A", region: "eu" as const, source: "idtoken" as const };
const screen = (more: Partial<BrandAsset> = {}): BrandAsset => ({ id: "s1", tenantId: "ten_A", category: "screenshot", private: true, filename: "f.png", mimeType: "image/png", title: "People", byteSize: 1, createdAt: "t", ...more });
const part = (more: object = {}) => ({ name: "the Sign-ups card", kind: "card", words: "Sign-ups 436", people: false, box_2d: [100, 250, 300, 500], ...more });
const said = (parts: object[], about = "The People page, with everyone who signed up.") => JSON.stringify({ about, parts });

const ask = vi.fn();
const read = vi.fn();
const save = vi.fn();
const deps = { ask, read, save } as unknown as MapDeps;
beforeEach(async () => {
  ask.mockResolvedValue(said([part()]));
  read.mockResolvedValue({ bytes: await sharp({ create: { width: 2880, height: 1800, channels: 3, background: "#fff" } }).png().toBuffer() });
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
        part({ words: "Sign-ups 1,204 since 12 May 2026" }),
      ],
      "The page of ada@example.com",
    );
    expect(about).toBe("The page of");
    expect(parts.map(({ name, words, people }) => [name, words, people])).toEqual([
      ["the newest sign-up", "", true],
      ["the contact card", "", true],
      ["the call list", "", true],
      ["the row for", "", true],
      ["the Sign-ups card", "Sign-ups 1,204 since 12 May 2026", undefined],
    ]);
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
    ask.mockResolvedValueOnce(null).mockResolvedValueOnce("sorry").mockResolvedValueOnce('{"parts":[{"name":"x"}]}').mockRejectedValueOnce(new Error("down"));
    for (let i = 0; i < 4; i++) expect((await withMaps(ctx, [screen()], deps))[0]).toEqual(screen());
    read.mockResolvedValueOnce(null).mockResolvedValueOnce({ bytes: Buffer.from("not a picture") });
    for (let i = 0; i < 2; i++) expect((await withMaps(ctx, [screen()], deps))[0]).toEqual(screen());
    expect(ask).toHaveBeenCalledTimes(4);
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
