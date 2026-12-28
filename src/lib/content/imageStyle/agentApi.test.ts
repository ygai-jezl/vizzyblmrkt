import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { numberKeys } from "@/lib/metrics/meanings";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { agentImageStyle } from "./agentApi";
import { styleForImage } from "./forImage";
import { keepChannelStyle, MADE_AT } from "./offers";
import { keepStyleDismissal, keepStylePick } from "./picks";

const broken = vi.hoisted(() => ({ reads: false }));
vi.mock("@/lib/tenant/loops", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tenant/loops")>();
  return { ...real, readLoopDays: (...a: Parameters<typeof real.readLoopDays>) => (broken.reads ? Promise.reject(new Error("down")) : real.readLoopDays(...a)) };
});

// What get_image_style tells Vizzy of the team's own choices (IMAGE_PICKS_LEARNING_ENABLED, Work
// task 54): what it keeps picking, what an admin dismissed and what one kept. Made up Hearth Bakery.

const vizzy: TenantContext = { tenantId: "ten_hearth", region: "us", source: "agent", userId: "uid_1", role: "admin" };
const person: TenantContext = { ...vizzy, source: "idtoken" };
const imageStyle = { defaultStyleId: "illustration", channels: { linkedin: "natural_photo" } };
const day = (n: number) => new Date(`2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`);
const NEW = ["teamPicks", "dismissed", "keptAsIs"];
/** Launches are called ideas. */
const IDEA_WORDS = ["NEXT_PUBLIC_NAV_V2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED", "NEXT_PUBLIC_NAV_IDEAS_ENABLED", "LAUNCH_IDEAS_ENABLED"];
type Body = Record<string, unknown>;

let db: FakeFirestore;
const read = async () => (await agentImageStyle(vizzy, db)).body as Body;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: day(20) });
  for (const sw of ["PICKS_KEPT_ENABLED", "IMAGE_PICKS_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
  db = new FakeFirestore();
  const at = day(1).toISOString();
  db.seed("tenants", vizzy.tenantId, {
    ...{ id: vizzy.tenantId, tenantName: "Hearth Bakery", rootDomain: "hearth.example", status: "active", region: "us", allowedOrigins: ["https://hearth.example"] },
    ...{ billingTier: "mvp_free", ownerId: "uid_1", createdAt: at, updatedAt: at, imageStyle: { ...imageStyle, updatedAt: at } },
  });
  // LinkedIn: 5 images in another style. X: kept as it is by an admin after the same.
  for (const channel of ["linkedin", "x"] as const) {
    for (let i = 1; i <= 5; i++) {
      const choice = styleForImage({ ...MADE_AT[channel], tenant: { imageStyle } as never, override: i === 2 ? "line_art" : "soft_3d" });
      await keepStylePick(person, { ...MADE_AT[channel], piece: ["plan_1", `${channel}${i}`], picked: true }, choice, { db, now: day(i) });
    }
  }
  await keepChannelStyle(person, "x", { db, now: day(10) });
  await keepStyleDismissal(person, { defaultStyleId: "product_noir", channels: { instagram: "soft_3d" }, reason: "Your site shows dark screens.", suggestedBy: "uid_1", suggestedAt: day(11).toISOString() } as never, imageStyle as never, { db, now: day(11) });
});
afterEach(() => {
  broken.reads = false;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("get_image_style with image style learning", () => {
  it("says what the team keeps picking with the count in words, what an admin dismissed, and what one kept", async () => {
    const body = await read();
    expect(body.teamPicks).toEqual([{ channel: "linkedin", styleId: "soft_3d", label: "Soft 3D", why: "Your team picked it 4 of the last 5 times it chose a style for LinkedIn." }]);
    expect(body.dismissed).toEqual([{ for: "default", styleId: "product_noir", label: "Product noir" }, { for: "instagram", styleId: "soft_3d", label: "Soft 3D" }]);
    expect(body.keptAsIs).toEqual(["x"]);
    // Nothing a person said, and no bare number.
    expect(JSON.stringify(body)).not.toContain("dark screens");
    expect([...numberKeys(body)]).toEqual([]);
  });

  it("names a launch's email as the brand does, in the count's words", async () => {
    for (let i = 1; i <= 5; i++) {
      const choice = styleForImage({ ...MADE_AT.launchEmail, tenant: { imageStyle } as never, override: "soft_3d" });
      await keepStylePick(person, { ...MADE_AT.launchEmail, piece: ["launch_1", `e${i}`], picked: true }, choice, { db, now: day(i) });
    }
    const why = async () => ((await read()).teamPicks as Array<{ channel: string; why: string }>).find((t) => t.channel === "launchEmail")?.why;
    expect(await why()).toBe("Your team picked it 5 of the last 5 times it chose a style for launch email heroes.");
    for (const sw of IDEA_WORDS) vi.stubEnv(sw, "true");
    expect(await why()).toBe("Your team picked it 5 of the last 5 times it chose a style for waitlist email heroes.");
  });

  it.each(["IMAGE_PICKS_LEARNING_ENABLED", "PICKS_KEPT_ENABLED"])("with %s off, answers as today", async (sw) => {
    const on = await read();
    vi.stubEnv(sw, "false");
    const off = await read();
    for (const k of NEW) expect(off).not.toHaveProperty(k);
    expect(off).toEqual(Object.fromEntries(Object.entries(on).filter(([k]) => !NEW.includes(k))));
  });

  it("gives null for each when the choices can't be read, and the rest of the answer all the same", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    broken.reads = true;
    const body = await read();
    expect(body).toMatchObject({ teamPicks: null, dismissed: null, keptAsIs: null, current: { defaultStyleId: "illustration" } });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("the styles the team picks"), "Error");
    warn.mockRestore();
  });
});
