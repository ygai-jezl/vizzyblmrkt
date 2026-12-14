import { describe, expect, it } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderPng } from "@/lib/content/imageStyle/render/render";
import { bundledFontPlan } from "@/lib/content/imageStyle/render/renderFonts";
import { chartGeometry } from "../chartGeometry";
import type { MetricBlock } from "../types";
import { DeckChartImage, PICTURE_INSET, pictureGeometry } from "./DeckChartImage";

// The Google Slides chart picture: the studio chart's geometry, labels as boxes (no SVG text, which
// Satori can't draw), and a real PNG from next/og with the bundled Inter.

const block = {
  id: "b1",
  meaning: "signups",
  name: "Sign-ups a week",
  value: 412,
  display: "412",
  unit: "count",
  periodWords: "12 weeks to 23 Nov",
  source: { kind: "insights" },
  series: Array.from({ length: 12 }, (_, i) => ({ label: `W${i + 1}`, value: 100 + i * 28 })),
} as unknown as MetricBlock;
const colours = { ground: "#FFFFFF", muted: "#6B6B66", hairline: "#E4E4E0", accentText: "#2F5BEA" };

/** Every element type in a tree. */
function typesIn(node: ReactNode, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => typesIn(n, out));
  else if (isValidElement(node)) {
    const el = node as ReactElement<{ children?: ReactNode }>;
    out.push(typeof el.type === "string" ? el.type : "component");
    typesIn(el.props.children, out);
  }
  return out;
}

describe("the chart picture", () => {
  it("shares the studio chart's geometry, leaving the source line to the slide", () => {
    const withSource = chartGeometry(block, 760, 360);
    // What the picture really draws: 32 px shorter, with no source line and more room at the top.
    const without = pictureGeometry(block, 760, 328);
    expect(withSource.source?.text).toBe("Sign-ups a week, 12 weeks to 23 Nov. Seen by YouGrow.");
    expect(without.source).toBeNull();
    // The same width and axis; the plot starts PICTURE_INSET down, so it is that much less the studio's 8 shorter.
    const extra = PICTURE_INSET - withSource.plot.y;
    expect(extra).toBe(8);
    expect(without.plot).toEqual({ ...withSource.plot, y: PICTURE_INSET, h: withSource.plot.h - extra });
    expect(without.labels.map((l) => l.text)).toEqual(["W1", "W6", "W12"]);
  });

  it("draws its labels as boxes, never SVG text, and nothing but divs and svg shapes", () => {
    const types = typesIn(DeckChartImage({ block, colours, width: 760, height: 328 }));
    expect(types).not.toContain("text");
    expect(types).not.toContain("component");
    expect(new Set(types)).toEqual(new Set(["div", "svg", "line", "path", "circle"]));
  });

  it("renders a real PNG at twice the frame's size", async () => {
    const plan = await bundledFontPlan();
    const png = await renderPng(DeckChartImage({ block, colours, width: 760, height: 328 }), { width: 1520, height: 656, fonts: plan.fonts });
    expect(png).not.toBeNull();
    expect(png!.toString("latin1", 1, 4)).toBe("PNG");
    // The IHDR chunk holds the width and height.
    expect(png!.readUInt32BE(16)).toBe(1520);
    expect(png!.readUInt32BE(20)).toBe(656);
  }, 20_000);
});
