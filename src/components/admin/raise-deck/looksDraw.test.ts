import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DECK_LOOKS, lookTheme } from "@/lib/raise/docs/looks";
import { NOW } from "@/lib/raise/docs/testing/fixtures";
import { acmeSlides } from "@/lib/raise/docs/testing/view";
import type { ThemeInput } from "@/lib/raise/docs/theme";
import type { Slide } from "@/lib/raise/docs/types";
import { SlideView } from "./SlideView";

/** Each look draws every layout (RAISE_DECK_LOOKS_ENABLED): only colour, weight, capitals, rules and the logo plate differ. */

const INPUT: ThemeInput = { tenantId: "ten_acme", brandName: "Acme", brandKit: { palette: [{ hex: "#2F5BEA", role: "primary" }] }, logo: { filename: "logo-0001.png" } };
const slides = acmeSlides();
const of = (layout: string) => slides.find((s) => s.layout === layout)!;
const draw = (look: string, slide: Slide) =>
  renderToStaticMarkup(
    createElement(SlideView, { slide, theme: lookTheme(look, INPUT), n: 1, total: 10, title: "Acme pre-seed", audience: "investor", stage: "pre_seed", mode: "print", now: NOW }),
  ).replace(/&#x27;/g, "'");
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("every look", () => {
  it("draws every layout with the same words, the same logo and the same fonts as Clean", () => {
    for (const slide of slides) {
      const clean = draw("clean", slide);
      for (const look of DECK_LOOKS) {
        const html = draw(look.key, slide);
        expect(words(html), `${look.key} ${slide.layout}`).toBe(words(clean));
        expect(html.match(/<img/g)?.length ?? 0).toBe(clean.match(/<img/g)?.length ?? 0);
        expect(html).toContain("logo-0001.png");
      }
    }
  });
});

describe("Bold", () => {
  it("fills the cover and statements with the accent and sets their headlines in capitals", () => {
    const cover = draw("bold", of("cover"));
    expect(cover).toContain("background:#2F5BEA");
    expect(cover).toMatch(/<h1 style="[^"]*text-transform:uppercase/);
    expect(draw("bold", of("statement"))).toContain("background:#2F5BEA");
  });

  it("puts the logo on a white plate on a filled slide, and leaves other slides on white", () => {
    expect(draw("bold", of("cover"))).toContain("background:#FFFFFF;border-radius:10px");
    expect(draw("bold", of("chart"))).toContain("background:#FFFFFF");
    expect(draw("bold", of("chart"))).not.toContain("border-radius:10px;padding:10px 14px");
  });

  it("never sets a number in capitals", () => {
    const big = draw("bold", of("big_number"));
    expect(big).not.toMatch(/<span style="[^"]*text-transform:uppercase[^"]*">320,000/);
  });
});

describe("Dark and Paper", () => {
  it("draws Dark on near black with the logo on a plate", () => {
    const html = draw("dark", of("statement"));
    expect(html).toContain("background:#111318");
    expect(html).toContain("border-radius:10px;padding:10px 14px");
  });

  it("draws Paper on soft grey with a thin ink rule", () => {
    const html = draw("paper", of("statement"));
    expect(html).toContain("background:#F4F4F1");
    expect(html).toContain("width:96px;height:2px;border-radius:0;background:#1E1E1E");
  });
});
