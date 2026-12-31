import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandFavicon } from "./BrandFavicon";

const mark = (name: string) => renderToStaticMarkup(createElement(BrandFavicon, { name })).replace(/<[^>]+>/g, "");

describe("a brand with no favicon", () => {
  it.each([
    ["Fern Lane Suppers", "F"],
    ["  harbour kiln", "H"],
    ["🥐 Morning Bakes", "🥐"],
    ["\u200bquiet", "Q"],
    ["", "?"],
  ])("%j is marked %s", (name, shown) => {
    expect(mark(name)).toBe(shown);
  });
});
