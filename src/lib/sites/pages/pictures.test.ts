import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { PageDraftSchema, type PageDraft } from "../blocks/schema";
import { pagePictures } from "./pictures";

// The page looks each picture id up in its own brand's page pictures, and nowhere else.

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const OURS = "0b4e8a52-3f0e-4b8e-9d55-1c2f3a4b5c6d";
const THEIRS = "7d6c5b4a-3f2e-4d1c-8b0a-9e8f7d6c5b4a";
const ICON = "11111111-2222-4333-8444-555555555555";
const GONE = "99999999-8888-4777-8666-555555555555";
const SIZELESS = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

function world() {
  const db = new FakeFirestore();
  const row = (tenantId: string, category: string, extra: Record<string, unknown> = { width: 1600, height: 900 }) => ({
    tenantId,
    category,
    filename: `${category}-file.png`,
    mimeType: "image/png",
    title: "A picture",
    byteSize: 1000,
    createdAt: "2026-12-17T00:00:00.000Z",
    ...extra,
  });
  db.seed("brand_assets", OURS, { id: OURS, ...row("ten_A", "page") });
  db.seed("brand_assets", THEIRS, { id: THEIRS, ...row("ten_B", "page") });
  db.seed("brand_assets", ICON, { id: ICON, ...row("ten_A", "icon") });
  db.seed("brand_assets", SIZELESS, { id: SIZELESS, ...row("ten_A", "page", {}) });
  return db as unknown as FirestoreLike;
}

function draftWith(hero: string | null, band: string | null): PageDraft {
  return PageDraftSchema.parse({
    look: "clean",
    blocks: [
      { id: "hero", kind: "hero", eyebrow: "", heading: "Plants", lede: "", button: "Join", ...(hero ? { picture: { id: hero, description: "A fern" } } : {}) },
      { id: "waitlist", kind: "waitlist", heading: "Join", line: "" },
      { id: "image_band", kind: "image_band", hidden: false, picture: band ? { id: band, description: "" } : null, caption: "" },
      { id: "footer", kind: "footer", line: "", contact: "" },
    ],
  });
}

describe("pagePictures", () => {
  it("answers the brand's own page pictures with their public address and size", async () => {
    const pictures = await pagePictures(ctx, [draftWith(OURS, null)], { db: world() });
    expect(pictures).toEqual({ [OURS]: { src: "/api/brand-asset/page/ten_A/page-file.png", width: 1600, height: 900, byteSize: 1000 } });
  });

  it("leaves out another brand's picture, a library icon, a picture deleted since, and one without its size", async () => {
    const db = world();
    for (const id of [THEIRS, ICON, GONE, SIZELESS]) {
      expect(await pagePictures(ctx, [draftWith(id, id)], { db }), id).toEqual({});
    }
    // An old version whose picture was deleted still has its other picture.
    expect(Object.keys(await pagePictures(ctx, [draftWith(GONE, OURS)], { db }))).toEqual([OURS]);
  });

  it("reads nothing for a page without pictures, and each id once across drafts", async () => {
    expect(await pagePictures(ctx, [draftWith(null, null)], { db: world() })).toEqual({});
    const pictures = await pagePictures(ctx, [draftWith(OURS, OURS), draftWith(OURS, null)], { db: world() });
    expect(Object.keys(pictures)).toEqual([OURS]);
  });
});

describe("lookUpPagePictures", () => {
  it("counts an id as gone only when it was read and isn't one of the brand's page pictures, never when the read failed", async () => {
    const { lookUpPagePictures } = await import("./pictures");
    const db = world();
    const d = (id: string) => draftWith(id, null);
    const out = await lookUpPagePictures(ctx, [d(OURS), d(GONE), d(THEIRS), d(ICON)], { db });
    expect(Object.keys(out.pictures)).toEqual([OURS]);
    expect(out.gone.sort()).toEqual([GONE, THEIRS, ICON].sort());
    // A read that fails is neither drawn nor counted as gone.
    const failing = { collection: () => ({ doc: () => ({ get: async () => { throw new Error("unavailable"); } }) }) } as unknown as FirestoreLike;
    expect(await lookUpPagePictures(ctx, [d(OURS)], { db: failing })).toEqual({ pictures: {}, gone: [] });
  });
});
