import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { deckThemeFor, type ThemeInput } from "@/lib/raise/docs/theme";
import { NOW } from "@/lib/raise/docs/testing/fixtures";
import { acmeSlides } from "@/lib/raise/docs/testing/view";
import { SlideView, type SlideMode } from "./SlideView";

/**
 * Clean draws exactly as it did before more looks came (RAISE_DECK_LOOKS_ENABLED): decks already
 * sent in Clean must look the same. The snapshot was taken on the code before the looks change and
 * every slide layout, in print and in the studio, must still match it byte for byte. Update it only
 * for a change meant to reach every deck already sent, and say so in the pull request.
 */

const INPUT: ThemeInput = {
  tenantId: "ten_acme",
  brandName: "Acme",
  brandKit: { palette: [{ hex: "#2F5BEA", role: "primary" }], fonts: ["Lora", "Karla"] },
  logo: { filename: "logo-0001.png" },
};

const draw = (mode: SlideMode, theme = deckThemeFor(INPUT)) =>
  acmeSlides().map((slide, i, all) =>
    renderToStaticMarkup(
      createElement(SlideView, {
        slide,
        theme,
        n: i + 1,
        total: all.length,
        title: "Acme pre-seed",
        audience: "investor",
        stage: "pre_seed",
        mode,
        now: NOW,
        version: { n: 3, at: NOW.toISOString() },
      }),
    ),
  );

describe("Clean, as decks already sent were drawn", () => {
  it("draws every layout in print exactly as before", () => {
    expect(draw("print")).toMatchSnapshot();
  });

  it("draws every layout in the studio exactly as before", () => {
    expect(draw("edit")).toMatchSnapshot();
  });

  it("draws a brand with no logo exactly as before", () => {
    expect(draw("print", deckThemeFor({ ...INPUT, logo: null }))).toMatchSnapshot();
  });
});
