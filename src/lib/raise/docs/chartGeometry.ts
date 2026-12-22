import { niceMax } from "@/lib/content/imageStyle/render/templates/dataStory";
import { chartPeriodWords } from "./numberWords";
import { isEnglishDeck } from "./language";
import { captionWords, formatNumber } from "./text";
import type { MetricBlock } from "./types";
import { LABEL_WORDS } from "./words";

/**
 * Where everything in a series block's line chart goes, in pixels: one geometry for the studio's
 * SVG (DeckChart, real text the PDF keeps) and for the picture a Google Slides copy shows
 * (DeckChartImage, drawn by next/og, whose labels are boxes since it can't draw SVG text). Pure and
 * client safe.
 */

/** The line under a chart: what it shows, its period and where it came from. */
export function chartSource(b: Pick<MetricBlock, "name" | "periodWords" | "source"> & Partial<Pick<MetricBlock, "meaning" | "grain" | "months" | "series">>, lang?: string): string {
  const period = chartPeriodWords(b, lang);
  if (!isEnglishDeck(lang)) {
    // No English words: what it shows and its period, then where it came from ("Inscriptions, 12 mois, oct. · YouGrow").
    const from = b.source.kind === "connected" && b.source.connector ? b.source.connector : b.source.kind !== "typed" ? "YouGrow" : (b.source.from ?? "");
    return [captionWords({ name: b.name, periodWords: period ?? "" }, lang), from].filter(Boolean).join(" · ");
  }
  const what = period ? `${b.name}, ${period}` : b.name;
  if (b.source.kind !== "typed") return `${what}. ${LABEL_WORDS.seen}.`;
  return b.source.from ? `${what}. ${LABEL_WORDS.typed}, from ${b.source.from}.` : `${what}. ${LABEL_WORDS.typed}.`;
}

export type LabelAnchor = "start" | "middle" | "end";

/** A label: its text, where its baseline starts, and which way it runs from x. */
export interface ChartLabel {
  text: string;
  x: number;
  /** The baseline, as SVG text places it. */
  y: number;
  anchor: LabelAnchor;
}

export interface ChartGeometry {
  width: number;
  height: number;
  fontSize: number;
  plot: { x: number; y: number; w: number; h: number };
  /** Gridlines at 0, half and the top, each with its value; the zero line is the base. */
  grid: Array<{ y: number; base: boolean; label: ChartLabel }>;
  points: Array<{ x: number; y: number; r: number }>;
  /** SVG polyline points, or null for a single point. */
  line: string | null;
  /** The first, middle and last periods (all of them when there are 3 or fewer). */
  labels: ChartLabel[];
  /** The source line under the chart, or null when it is drawn elsewhere (a Slides text box). */
  source: ChartLabel | null;
}

const FONT = 17;
const AXIS_W = 64;
const AXIS_H = 36;
const SOURCE_H = 32;
/** About how wide a character of a value label is at 17px, so a long one ("£250,000") isn't cut. */
const CHAR_W = 10.5;

/**
 * The chart for `block` in a width by height box. withSource false leaves no room for the source
 * line; inset moves the plot down from the top (8 by default), so a top label never touches the edge.
 */
/** A point's label as figures only, for a picture whose font can't draw its words: "2026-11", or the week's day "2026-11-17". */
const figuresLabel = (p: { label: string; start?: string }, grain: MetricBlock["grain"]) => (p.start ? (grain === "month" ? p.start.slice(0, 7) : p.start.slice(0, 10)) : p.label);

/**
 * opts.lang: the deck's language, for the value labels. opts.drawn: for a picture drawn in a font
 * with few characters, the text it draws for a label, or null when it can't; then every value label
 * is in English figures and every period label in figures only, so a chart never mixes the two.
 */
export function chartGeometry(
  block: MetricBlock,
  width: number,
  height: number,
  opts: { withSource?: boolean; inset?: number; lang?: string; drawn?: (text: string) => string | null } = {},
): ChartGeometry {
  const withSource = opts.withSource ?? true;
  const inset = opts.inset ?? 8;
  const pts = block.series ?? [];
  const sourceH = withSource ? SOURCE_H : 0;
  const top = niceMax(Math.max(0, ...pts.map((p) => p.value)));
  const money = block.unit === "money" ? block.currency : undefined;
  const drawn = opts.drawn;
  const said = [0, top / 2, top].map((t) => formatNumber(t, money, opts.lang));
  const saidDrawn = drawn ? said.map(drawn) : said;
  const ticks = [0, top / 2, top].map((t, i) => ({ t, text: saidDrawn.every((x) => x !== null) ? saidDrawn[i]! : formatNumber(t, money) }));
  const axisW = Math.max(AXIS_W, Math.ceil(Math.max(...ticks.map((k) => k.text.length)) * CHAR_W) + 14);
  const plotW = width - axisW - 12;
  const plotH = height - AXIS_H - sourceH - 4 - inset;
  const x = (i: number) => axisW + (pts.length <= 1 ? plotW / 2 : (i / (pts.length - 1)) * plotW);
  const y = (v: number) => inset + plotH - (Math.max(0, v) / top) * plotH;
  const grid = ticks.map(({ t, text }) => ({
    y: y(t),
    base: t === 0,
    label: { text, x: axisW - 12, y: y(t) + 6, anchor: "end" as const },
  }));
  const labelAt = pts.length <= 3 ? pts.map((_, i) => i) : [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
  const pointLabels = labelAt.map((i) => (drawn ? drawn(pts[i]!.label) : pts[i]!.label));
  const labelText = (k: number, i: number) => (pointLabels.every((x) => x !== null) ? pointLabels[k]! : figuresLabel(pts[i]!, block.grain));
  const anchorOf = (i: number): LabelAnchor => (i === 0 && pts.length > 1 ? "start" : i === pts.length - 1 && pts.length > 1 ? "end" : "middle");
  return {
    width,
    height,
    fontSize: FONT,
    plot: { x: axisW, y: inset, w: plotW, h: plotH },
    grid,
    points: pts.map((p, i) => ({ x: x(i), y: y(p.value), r: i === pts.length - 1 ? 8 : 5 })),
    line: pts.length > 1 ? pts.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ") : null,
    labels: labelAt.map((i, k) => ({ text: labelText(k, i), x: x(i), y: inset + plotH + 28, anchor: anchorOf(i) })),
    source: withSource ? { text: chartSource(block, opts.lang), x: axisW, y: height - 8, anchor: "start" } : null,
  };
}
