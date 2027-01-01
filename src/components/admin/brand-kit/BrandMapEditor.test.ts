import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { decidedOf, researchWords } from "./brandMapForm";

// The Brand map's first screen says what research will read (Work task 81): a brand's site, or the pages
// it made here when we know it has none.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }) }));
const { BrandMapEditor } = await import("./BrandMapEditor");

const first = (readsPagesHere?: boolean) =>
  renderToStaticMarkup(
    createElement(BrandMapEditor, {
      initial: decidedOf(null),
      rev: 0,
      suggestions: [],
      research: null,
      unreadable: false,
      canEdit: true,
      canResearch: true,
      canLookup: false,
      defaults: { name: "Fern Lane Suppers", site: "" },
      readsPagesHere,
    }),
  );

describe("the Brand map before research", () => {
  it("says research reads the pages made here for a brand with no website, and the site of any other", () => {
    expect(first(true)).toContain(researchWords(true).before);
    for (const other of [undefined, false]) expect(first(other)).toContain(researchWords(false).before);
    expect(researchWords(true).before).not.toBe(researchWords(false).before);
  });
});
