import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CategoryGrid } from "./CategoryGrid";

describe("the Skills card on Brand", () => {
  it("shows only when the page says this brand may use skills", () => {
    for (const phase3 of [true, false]) {
      const draw = (skills?: boolean) => renderToStaticMarkup(createElement(CategoryGrid, { phase3, skills }));
      expect(draw(true)).toContain('href="/admin/brand-kit/skills"');
      expect(draw(false)).not.toContain("Skills");
      expect(draw()).not.toContain("Skills");
    }
  });
});
