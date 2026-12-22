import type { ReactElement } from "react";
import { chartGeometry, type ChartLabel } from "../chartGeometry";
import type { DeckTheme } from "../theme";
import { isEnglishDeck } from "../language";
import type { MetricBlock } from "../types";

/**
 * A series block's line chart as a picture for a Google Slides copy, drawn by next/og (renderPng).
 * The same geometry as the studio's chart (chartGeometry), without its source line: the slide shows
 * that as real text under the picture. Satori draws no SVG text, so every label is a positioned box,
 * as the image styles' data story does. Fonts: the bundled Inter only, so a picture never waits on a
 * brand font. That Inter has Latin letters only, so a deck in another language keeps its own labels
 * only when Inter can draw every one, and otherwise shows figures (chartGeometry's drawn).
 */

export type ChartColours = Pick<DeckTheme, "ground" | "muted" | "hairline" | "accentText">;

/** How much wider each label's box is than its text needs, so text never wraps. */
const LABEL_BOX = 320;

/** A label as a box (called, not mounted, so the tree holds only divs and svg). */
function labelBox(key: string, label: ChartLabel, scale: number, size: number, colour: string): ReactElement {
  const w = LABEL_BOX * scale;
  const x = label.x * scale;
  const left = label.anchor === "start" ? x : label.anchor === "middle" ? x - w / 2 : x - w;
  return (
    <div
      key={key}
      style={{
        position: "absolute",
        display: "flex",
        left,
        width: w,
        // From the SVG baseline to the top of a one line box in Inter.
        top: (label.y - size * 0.84) * scale,
        justifyContent: label.anchor === "start" ? "flex-start" : label.anchor === "middle" ? "center" : "flex-end",
        fontFamily: "Inter",
        fontSize: size * scale,
        lineHeight: 1,
        color: colour,
        whiteSpace: "nowrap",
      }}
    >
      {label.text}
    </div>
  );
}

/** Room above the plot: 8 more than the studio's SVG, since next/og draws a label's text a touch higher. */
export const PICTURE_INSET = 16;

/** The characters the bundled Inter draws (Google's latin set, roughly). */
const INTER_DRAWS = /^[\u0020-\u007E\u00A0-\u00FF\u0131\u0152\u0153\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC\u2122\u2212]*$/;

/** The text Inter draws for a label (a narrow no-break space as a plain one), or null when it lacks a character. */
export function interText(text: string): string | null {
  const t = text.replace(/\u202F/g, "\u00A0");
  return INTER_DRAWS.test(t) ? t : null;
}

/** The picture's geometry: the studio chart's, with no source line (the slide has it) and PICTURE_INSET at the top. */
export const pictureGeometry = (block: MetricBlock, width: number, height: number, lang?: string) =>
  chartGeometry(block, width, height, { withSource: false, inset: PICTURE_INSET, ...(isEnglishDeck(lang) ? {} : { lang, drawn: interText }) });

/** The picture, `scale` times the frame's pixels (2 keeps it sharp on a large screen). */
export function DeckChartImage({ block, colours, width, height, scale = 2, lang }: { block: MetricBlock; colours: ChartColours; width: number; height: number; scale?: number; lang?: string }): ReactElement {
  const g = pictureGeometry(block, width, height, lang);
  const s = scale;
  const path = g.points.map((p, i) => `${i ? "L" : "M"}${(p.x * s).toFixed(1)} ${(p.y * s).toFixed(1)}`).join(" ");
  return (
    <div style={{ display: "flex", position: "relative", width: width * s, height: height * s, background: colours.ground, overflow: "hidden" }}>
      <svg style={{ position: "absolute", left: 0, top: 0 }} width={width * s} height={height * s} viewBox={`0 0 ${width * s} ${height * s}`}>
        {g.grid.map((t, i) => (
          <line key={i} x1={g.plot.x * s} x2={(g.plot.x + g.plot.w) * s} y1={t.y * s} y2={t.y * s} stroke={colours.hairline} strokeWidth={(t.base ? 2 : 1) * s} />
        ))}
        {g.line ? <path d={path} fill="none" stroke={colours.accentText} strokeWidth={5 * s} strokeLinejoin="round" strokeLinecap="round" /> : null}
        {g.points.map((p, i) => (
          <circle key={i} cx={p.x * s} cy={p.y * s} r={p.r * s} fill={colours.accentText} />
        ))}
      </svg>
      {g.grid.map((t, i) => labelBox(`t${i}`, t.label, s, g.fontSize, colours.muted))}
      {g.labels.map((l, i) => labelBox(`l${i}`, l, s, g.fontSize, colours.muted))}
    </div>
  );
}
