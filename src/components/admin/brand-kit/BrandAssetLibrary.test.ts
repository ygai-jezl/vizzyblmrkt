import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { BrandAssetLibrary } from "./BrandAssetLibrary";

const row = (more: Partial<BrandAsset>): BrandAsset => ({
  id: "a1", tenantId: "ten_A", category: "screenshot", filename: "f.png", mimeType: "image/png", title: "people.png", byteSize: 2048, createdAt: "2026-12-01T00:00:00.000Z", ...more,
});
const page = (initialAssets: BrandAsset[], more: object = {}) => renderToStaticMarkup(createElement(BrandAssetLibrary, { category: "screenshot", initialAssets, ...more }));
const text = (html: string) => html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|").replace(/&#x27;/g, "'");

describe("Brand › Screenshots", () => {
  it("says what each one shows, whether its data is made up, and which ones anyone with the link can open", () => {
    const html = page([row({ id: "new", private: true, shows: "Five new sign-ups", madeUp: true })], { forCarousels: true });
    expect(html).toContain('src="/api/admin/brand-kit/assets/new/file"');
    expect(html).toContain('alt="Five new sign-ups"');
    expect(text(html)).toContain("|Five new sign-ups|Made-up data|");
    expect(text(html)).not.toContain("Anyone with its link");

    const old = page([row({})], { forCarousels: true });
    expect(old).toContain('src="/api/brand-asset/screenshot/ten_A/f.png"');
    expect(text(old)).toContain("|Say what it shows|Anyone with its link can open this one.");
    expect(text(old)).not.toContain("Made-up data");
  });

  it("is as it was for a brand that can't make carousels", () => {
    const html = text(page([row({ shows: "Five new sign-ups", madeUp: true })]));
    expect(html).toBe("|Add screenshot|people.png|Image • 2 kB|");
    expect(text(page([]))).toContain("Product noir images are built from them.");
  });

  it("still says which private ones images may show, in a brand that may no longer make carousels", () => {
    expect(text(page([row({ private: true, inImages: true, shows: "Five" })]))).toBe("|Add screenshot|people.png|Image • 2 kB|Images may show it|");
  });

  it("says who can see the ones added now, before there are any", () => {
    expect(text(page([], { forCarousels: true }))).toContain("Your carousels are made from them, and image styles such as Product noir can show them.");
  });
});
