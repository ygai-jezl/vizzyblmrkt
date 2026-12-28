import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { IMAGE_STYLE_CHANNELS, type ImageStyleChannel, type StoredImageStyle } from "@/lib/types/imageStyle";
import { styleForImage } from "./forImage";
import { keepChannelStyle, keepUndone, MADE_AT, styleOffers } from "./offers";
import { keepStylePick } from "./picks";
import { channelKeyFor } from "./resolve";

// A style the team keeps picking for a channel, offered as that channel's own
// (IMAGE_PICKS_LEARNING_ENABLED, Work task 54). Made up Hearth Bakery.

const person: TenantContext = { tenantId: "ten_hearth", region: "us", source: "idtoken", userId: "uid_1", role: "admin" };
const day = (n: number) => new Date(`2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`);
const STYLE = { defaultStyleId: "illustration", channels: { linkedin: "natural_photo" } } as StoredImageStyle;

let db: FakeFirestore;
let n = 0;
beforeEach(() => {
  for (const sw of ["PICKS_KEPT_ENABLED", "IMAGE_PICKS_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
  db = new FakeFirestore();
});
afterEach(() => vi.unstubAllEnvs());

/** A person picks these styles for new images there, one a day from that day, with the brand's style as it was. */
async function picks(channel: ImageStyleChannel, from: number, styles: string[], o: { style?: StoredImageStyle | null; ctx?: TenantContext; picked?: boolean } = {}) {
  for (const [i, override] of styles.entries()) {
    const choice = styleForImage({ ...MADE_AT[channel], tenant: { imageStyle: (o.style === undefined ? STYLE : o.style) ?? undefined }, override });
    await keepStylePick(o.ctx ?? person, { ...MADE_AT[channel], piece: ["plan_1", `n${++n}`], picked: o.picked ?? true }, choice, { db, now: day(from + i) });
  }
}
const offers = (style: StoredImageStyle | null = STYLE, on = 20, ctx = person) => styleOffers(ctx, style, { db, now: day(on) });

describe("the styles a brand's channels are offered", () => {
  it("is the one picked 4 of the last 5 times over what the channel has, with the count, and only for that channel", async () => {
    await picks("linkedin", 1, ["soft_3d", "soft_3d", "line_art", "soft_3d"]);
    expect(await offers()).toEqual([]);
    await picks("linkedin", 5, ["soft_3d"]);
    expect(await offers()).toEqual([{ channel: "linkedin", styleId: "soft_3d", now: "natural_photo", times: 4, of: 5 }]);
    // A channel with no style of its own is offered one over the brand's default, or over today's presets.
    await picks("x", 6, Array(5).fill("soft_3d"));
    expect((await offers()).find((o) => o.channel === "x")).toEqual({ channel: "x", styleId: "soft_3d", now: "illustration", times: 5, of: 5 });
    await picks("instagram", 6, Array(5).fill("soft_3d"), { style: null });
    expect(await offers(null)).toEqual([{ channel: "instagram", styleId: "soft_3d", now: null, times: 5, of: 5 }]);
  });

  it("leaves a style a person set alone until they pick over that one too", async () => {
    await picks("linkedin", 1, Array(5).fill("soft_3d"));
    expect(await offers()).toHaveLength(1);
    // Used, there is nothing to offer; set to another by hand, what was picked over the old one says nothing.
    expect(await offers({ ...STYLE, channels: { linkedin: "soft_3d" } })).toEqual([]);
    const set = { ...STYLE, channels: { linkedin: "line_art" } } as StoredImageStyle;
    expect(await offers(set)).toEqual([]);
    await picks("linkedin", 6, ["soft_3d", "soft_3d", "soft_3d"], { style: set });
    expect(await offers(set)).toEqual([]);
    await picks("linkedin", 9, ["soft_3d"], { style: set });
    expect(await offers(set)).toEqual([{ channel: "linkedin", styleId: "soft_3d", now: "line_art", times: 4, of: 5 }]);
  });

  it("never offers what the channel already has, however often it is picked by name", async () => {
    await picks("linkedin", 1, Array(5).fill("natural_photo"));
    await picks("x", 1, Array(5).fill("brand"));
    expect(await offers()).toEqual([]);
  });

  it("never offers a drawn style where none can be drawn", async () => {
    // An eBook's drawn cover is made in one, but its pictures can't be.
    for (let i = 1; i <= 5; i++) {
      await keepStylePick(person, { surface: "ebook", piece: ["plan_1", `cover${i}`], picked: true }, { resolved: { engine: "template", id: "headline_card" }, chosen: { by: "person", offered: "illustration" } }, { db, now: day(i) });
    }
    expect(await offers()).toEqual([]);
    await picks("linkedin", 1, Array(5).fill("headline_card"));
    expect(await offers()).toEqual([{ channel: "linkedin", styleId: "headline_card", now: "natural_photo", times: 5, of: 5 }]);
  });

  it("stays away 30 days once an admin keeps what the channel has, in that channel alone", async () => {
    await picks("linkedin", 1, Array(5).fill("soft_3d"));
    await picks("x", 1, Array(5).fill("soft_3d"));
    await keepChannelStyle(person, "linkedin", { db, now: day(10) });
    expect((await offers(STYLE, 10)).map((o) => o.channel)).toEqual(["x"]);
    // Another pick doesn't bring it back early.
    await picks("linkedin", 12, ["soft_3d"]);
    expect((await styleOffers(person, STYLE, { db, now: new Date("2027-01-08T10:00:00.000Z") })).map((o) => o.channel)).toEqual(["x"]);
    expect((await styleOffers(person, STYLE, { db, now: new Date("2027-01-09T10:00:00.000Z") })).map((o) => o.channel)).toEqual(["linkedin", "x"]);
  });

  it("isn't offered again when an admin uses it and then undoes that, for the same 30 days", async () => {
    await picks("linkedin", 1, Array(5).fill("soft_3d"));
    await picks("x", 1, Array(5).fill("line_art"));
    const used = { ...STYLE, channels: { linkedin: "soft_3d" } } as StoredImageStyle;
    // Used from the offer: nothing to say no to. X's own offer is still unanswered, before and after.
    await keepUndone(person, STYLE, used, { db, now: day(10) });
    expect((await offers(used, 10)).map((o) => o.channel)).toEqual(["x"]);
    // Set back below, and saved.
    await keepUndone(person, used, STYLE, { db, now: day(10) });
    expect((await offers(STYLE, 10)).map((o) => o.channel)).toEqual(["x"]);
    expect((await styleOffers(person, STYLE, { db, now: new Date("2027-01-09T10:00:00.000Z") })).map((o) => o.channel)).toEqual(["linkedin", "x"]);
  });

  it("isn't offered again after a Reset either, over today's presets", async () => {
    await picks("instagram", 1, Array(5).fill("soft_3d"), { style: null });
    const used = { defaultStyleId: null, channels: { instagram: "soft_3d" } } as StoredImageStyle;
    expect(await offers(used)).toEqual([]);
    await keepUndone(person, used, null, { db, now: day(10) });
    expect(await offers(null, 10)).toEqual([]);
  });

  it("stays unanswered when an admin only tries another style and puts the first back", async () => {
    // Another default, saved and undone, under an offer for X that nobody has pressed.
    await picks("x", 1, Array(5).fill("soft_3d"));
    const tried = { ...STYLE, defaultStyleId: "product_noir" } as StoredImageStyle;
    await keepUndone(person, STYLE, tried, { db, now: day(10) });
    await keepUndone(person, tried, STYLE, { db, now: day(10) });
    expect((await offers(STYLE, 10)).map((o) => o.channel)).toEqual(["x"]);
    // And a first style, saved then reset, over today's presets.
    await picks("instagram", 1, Array(5).fill("soft_3d"), { style: null });
    await keepUndone(person, STYLE, null, { db, now: day(10) });
    expect((await offers(null, 10)).map((o) => o.channel)).toEqual(["instagram"]);
  });

  it("never fails the save that undid it, and keeps nothing with the switch off", async () => {
    await picks("linkedin", 1, Array(5).fill("soft_3d"));
    const used = { ...STYLE, channels: { linkedin: "soft_3d" } } as StoredImageStyle;
    vi.stubEnv("IMAGE_PICKS_LEARNING_ENABLED", "");
    await keepUndone(person, used, STYLE, { db, now: day(10) });
    vi.stubEnv("IMAGE_PICKS_LEARNING_ENABLED", "true");
    expect(await offers()).toHaveLength(1);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const down = { collection: () => { throw new Error("down"); } } as unknown as FakeFirestore;
    await expect(keepUndone(person, used, STYLE, { db: down, now: day(10) })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("undone offer"), "Error");
    warn.mockRestore();
  });

  it("counts nothing nobody chose, another brand's choices, or anything with either switch off", async () => {
    await picks("linkedin", 1, Array(5).fill("soft_3d"), { picked: false });
    expect(await offers()).toEqual([]);
    await picks("linkedin", 1, Array(5).fill("soft_3d"), { ctx: { ...person, tenantId: "ten_other" } });
    expect(await offers()).toEqual([]);
    expect(await offers(STYLE, 20, { ...person, tenantId: "ten_other" })).toHaveLength(1);
    await picks("linkedin", 1, Array(5).fill("soft_3d"));
    expect(await offers()).toHaveLength(1);
    for (const sw of ["IMAGE_PICKS_LEARNING_ENABLED", "PICKS_KEPT_ENABLED"]) {
      vi.stubEnv(sw, "");
      expect(await offers(), sw).toEqual([]);
      vi.stubEnv(sw, "true");
    }
  });

  it("reads each channel back from where its images are made", () => {
    for (const channel of IMAGE_STYLE_CHANNELS) expect(channelKeyFor(MADE_AT[channel].surface, MADE_AT[channel].channel), channel).toBe(channel);
  });
});
