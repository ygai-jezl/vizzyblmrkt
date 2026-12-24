import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPicks } from "@/lib/loops/picks/keep";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { styleForImage } from "./forImage";
import { keepStylePick, keepStyleSuggestion } from "./picks";

// The style a person made an image in, beside the brand's own (Work task 54). Made up Hearth Bakery.

const person: TenantContext = { tenantId: "ten_hearth", region: "us", source: "idtoken", userId: "uid_1" };
const now = new Date("2026-12-24T10:00:00.000Z");
const tenant = { imageStyle: { defaultStyleId: "illustration", channels: { linkedin: "natural_photo" } } } as never;
const post = (override: string | null, over: Partial<Parameters<typeof styleForImage>[0]> = {}) => styleForImage({ surface: "social", channel: "linkedin", tenant, override, ...over });

beforeEach(() => vi.stubEnv("PICKS_KEPT_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe("who chose an image's style", () => {
  it("says a person, Vizzy, the channel, the default or neither, with the style the brand would have had", () => {
    expect(post("soft_3d").chosen).toEqual({ by: "person", offered: "natural_photo" });
    expect(post("soft_3d", { pickedBy: "vizzy" }).chosen).toEqual({ by: "vizzy", offered: "natural_photo" });
    expect(post("brand").chosen).toEqual({ by: "channel", offered: "natural_photo" });
    expect(post(null, { channel: "x" }).chosen).toEqual({ by: "default", offered: "illustration" });
    expect(post(null, { tenant: null }).chosen).toEqual({ by: "fallback", offered: null });
    expect(styleForImage({ surface: "blogHero" }).chosen).toEqual({ by: "fallback", offered: "headline_card" });
    // A pick from before who made it was kept: not known, so it says nothing.
    expect(post("soft_3d", { pickedBy: null }).chosen).toBeNull();
  });
});

describe("keeping a person's pick", () => {
  it("keeps five tries at one image as one choice, the last, by where it goes", async () => {
    const db = new FakeFirestore();
    const at = { surface: "social", channel: "linkedin", piece: ["plan_1", "n1"] } as const;
    for (const style of ["soft_3d", "headline_card", "brand", "illustration", "soft_3d"]) expect(await keepStylePick(person, at, post(style), { db, now })).toBe(true);
    await keepStylePick(person, { ...at, piece: ["plan_1", "n2"] }, post("brand"), { db, now });
    const [linkedin, x] = await readPicks(person, "image_style_pick", ["linkedin", "x"], db);
    // The second image was made in the brand's own style: kept too, so it weighs against a change.
    expect(linkedin!.map((p) => [p.offered, p.picked])).toEqual([["natural_photo", "soft_3d"], ["natural_photo", "natural_photo"]]);
    expect(x).toEqual([]);
  });

  it("never keeps Vizzy's pick, Autopilot's image, an old look, a channel with no style of its own, or anything with the switch off", async () => {
    const db = new FakeFirestore();
    const at = { surface: "social", channel: "linkedin", piece: ["plan_1", "n1"] } as const;
    expect(await keepStylePick(person, at, post("soft_3d", { pickedBy: "vizzy" }), { db, now })).toBe(false);
    for (const source of ["system", "agent"] as const) expect(await keepStylePick({ ...person, source }, at, post("soft_3d"), { db, now })).toBe(false);
    expect(await keepStylePick(person, at, post("popart"), { db, now })).toBe(false);
    expect(await keepStylePick(person, { ...at, channel: "threads" }, post("soft_3d"), { db, now })).toBe(false);
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
    expect(await keepStylePick(person, at, post("soft_3d"), { db, now })).toBe(false);
    expect(db.dump("loop_days")).toEqual([]);
  });

  it("keeps the styles Vizzy suggested and what became of them, never why or for whom", async () => {
    const db = new FakeFirestore();
    const s = { defaultStyleId: "soft_3d", channels: { linkedin: "natural_photo" }, reason: "Robin at Hearth asked for warmer images", suggestedBy: "uid_robin", suggestedAt: "2026-12-24T09:00:00.000Z" } as const;
    expect(await keepStyleSuggestion(person, s, "dismissed", { db, now })).toBe(true);
    expect((await readPicks(person, "image_style_suggestion", ["brand"], db))[0]).toEqual([{ offered: { default: "soft_3d", channels: { linkedin: "natural_photo" } }, picked: "dismissed", on: "2026-12-24" }]);
    expect(JSON.stringify(db.dump("loop_days"))).not.toMatch(/Robin|robin|warmer/);
  });
});
