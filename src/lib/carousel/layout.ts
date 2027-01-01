import { openCut, placeCut, type OpenCut, type Picture, type PlacedCut } from "./crop";
import type { SlideFont } from "./draw/fonts";
import type { Mark, Slide } from "./draw/paint";
import type { Look, Tone } from "./look";
import {
  BODY, CAPTION, COLUMN, FIGURE, HEADLINE, LABEL, LEAD, MARGIN, NAME, readMarks, SECOND, TITLE, typesetter, type Block, type FontRole, type Style, type Typesetter,
} from "./typeset";
import { cutsOn, SLIDE_SIZE, type CarouselSlide, type Cut, type SlideKind } from "./types";

/**
 * Works out where everything on a slide goes, from its words, its pictures and the brand's fonts.
 * Nobody places anything by hand, so no words can break a slide: long ones come out smaller, and
 * only a picture may run off the edge.
 */

/** The brand's logo, ready for one ground. */
export interface Logo {
  image: Uint8Array;
  width: number;
  height: number;
  /** The colour of the plate it stands on, when it wouldn't show up on the ground itself. */
  plate?: string;
}

export interface SlideBrand {
  name: string;
  /** The language its slides are written in, such as "en": how it writes numbers and capitals. */
  language: string;
  fonts: Record<FontRole, SlideFont>;
  looks: Record<Tone, Look>;
  logos: Record<Tone, Logo | null>;
  /** What of Brand couldn't be used as it is, so somebody can put it right there. */
  trouble?: BrandTrouble[];
}
/** `logo`: its file can't be opened, so slides give the name alone. `small_words`: the brand's own font is too detailed for small words, so another one sets them. */
export type BrandTrouble = "logo" | "small_words";

export interface LaidOut {
  slide: Slide;
  /** Characters the brand's fonts can't draw. They are left out of the slide, so somebody has to be told. */
  missing: string[];
  /** Pictures it should show and couldn't, by their id. */
  gone: string[];
}

const { width: W, height: H } = SLIDE_SIZE;
/** Where a slide's words start, under the brand and the number. */
const TOP = 150;

/** The tone each kind usually has: pictures stand out on dark, and numbers read like a printed page. */
const TONES: Record<SlideKind, Tone> = { cover: "dark", screens: "dark", phone: "dark", numbers: "light", words: "dark", close: "dark" };
export const toneOf = (slide: CarouselSlide): Tone => slide.tone ?? TONES[slide.kind];

/** The small note of a slide that shows made-up names and numbers, when nobody wrote one. In a language that isn't here it's in English: it has to be said. */
export const MADE_UP: Readonly<Record<string, string>> = {
  en: "Made-up data", es: "Datos inventados", fr: "Données fictives", de: "Erfundene Daten", it: "Dati inventati", pt: "Dados fictícios", nl: "Verzonnen gegevens", pl: "Zmyślone dane", ro: "Date fictive",
  ru: "Вымышленные данные", uk: "Вигадані дані", tr: "Kurgusal veriler", vi: "Dữ liệu hư cấu", id: "Data rekaan", ja: "架空のデータ", ko: "가상의 데이터", zh: "虚构数据",
};
export const madeUpNote = (language: string) => MADE_UP[language] ?? MADE_UP.en!;

export function layOut(written: CarouselSlide, place: { number: number; of: number }, brand: SlideBrand, pictures: ReadonlyMap<string, Picture>): LaidOut {
  const madeUp = cutsOn(written).some((cut) => pictures.get(cut.picture)?.madeUp);
  const slide = madeUp && !("note" in written && written.note) ? { ...written, note: madeUpNote(brand.language) } : written;
  const tone = toneOf(slide);
  const page: Page = { look: brand.looks[tone], logo: brand.logos[tone], name: brand.name, language: brand.language, type: typesetter(brand.fonts), pictures, gone: new Set() };
  const marks = [...heading(slide, place, page), ...body(slide, page)];
  const { ground, dots } = page.look;
  return { slide: { width: W, height: H, ground, ...(dots ? { dots } : {}), marks }, missing: [...page.type.missing], gone: [...page.gone] };
}

interface Page {
  look: Look;
  logo: Logo | null;
  name: string;
  language: string;
  type: Typesetter;
  pictures: ReadonlyMap<string, Picture>;
  gone: Set<string>;
}

function body(slide: CarouselSlide, page: Page): Mark[] {
  switch (slide.kind) {
    case "cover":
      return cover(slide, page);
    case "screens":
      return screens(slide, page);
    case "phone":
      return phone(slide, page);
    case "numbers":
      return numbers(slide, page);
    case "words":
      return words(slide, page);
    case "close":
      return close(slide, page);
  }
}

// ── setting words ──────────────────────────────────────────────────────────────────────────────

/** In capitals, as the language makes them. Georgian stays as it is: nearly every font lacks its capitals, and nobody misses them. */
export const capitals = (text: string, language: string) => text.replace(/[^\p{Script=Georgian}]+/gu, (part) => part.toLocaleUpperCase(language));

/** What `make` sets at its full size, or as much smaller as it takes to end by `limit`. */
function fit<T extends { bottom: number }>(limit: number, make: (scale: number) => T): T {
  let made = make(1);
  for (let scale = 1; made.bottom > limit && scale > 0.001; ) made = make((scale *= made.bottom > 2 * limit ? 0.7 : 0.95));
  return made;
}

/** How much larger than usual words may be on a slide that has only them, the most first. */
const LARGER = [1.35, 1.25, 1.15, 1.07] as const;
/** Whether the headline still stands out from the words under it. A long one is small, and they never outgrow it. */
const leads = (marks: readonly Mark[]): boolean => {
  const sizes = (own: boolean) => marks.flatMap((mark) => (mark.kind === "words" && (mark.font === HEADLINE.font) === own ? [mark.size] : []));
  const [head] = sizes(true);
  return !head || Math.max(0, ...sizes(false)) * 1.2 <= head;
};
/** Words with the slide to themselves, as much larger as leaves some room under them. Small ones on an empty slide look unfinished, and are hard to read on a phone. */
function fill<T extends Block>(roomy: number, limit: number, make: (scale: number) => T): T {
  for (const scale of LARGER) {
    const made = make(scale);
    if (made.bottom <= roomy && leads(made.marks)) return made;
  }
  return fit(limit, make);
}

/** A headline: as large as it can be on so many lines, with its marked words in their own colour. */
function headline(raw: string, { most, lines: limit, top, scale }: { most: number; lines: number; top: number; scale: number }, { look, type }: Page): Block {
  // Without its stars, but with a gap where they were: a letter and an accent they keep apart are drawn apart.
  const { text, marked } = readMarks(raw, type.lost(HEADLINE, raw.replaceAll("*", " ")));
  if (!text) return { marks: [], bottom: top };
  const { lines, evenLines, widestWord } = type.measure(HEADLINE);
  let size = most * scale;
  while (size > 44 * scale && (lines(text, size, COLUMN).length > limit || widestWord(text, size) > COLUMN)) size -= 2 * scale;
  const set = text.includes("\n") ? lines(text, size, COLUMN) : evenLines(text, size, COLUMN);

  const colors = marked.includes(true) ? look.headline : { marked: look.ink, rest: look.ink };
  const marks: Mark[] = [];
  let [at, y] = [0, top];
  for (const [i, line] of set.entries()) {
    at = text.indexOf(line, at);
    const pieces: { text: string; color: string }[] = [];
    for (const [k, letter] of [...line].entries()) {
      const color = marked[at + [...line].slice(0, k).join("").length] ? colors.marked : colors.rest;
      const last = pieces[pieces.length - 1];
      if (last?.color === color) last.text += letter;
      else pieces.push({ text: letter, color });
    }
    // In a large headline, a marked sentence of its own stands a little apart from the one before it.
    if (size > 80 && marked[at] && i > 0 && /[.!?。！？]$/.test(set[i - 1]!)) y += 14;
    marks.push(type.line(HEADLINE, pieces, { size, top: y }));
    at += line.length;
    y += size * HEADLINE.leading;
  }
  return { marks, bottom: y };
}

/** The headline, the line under it and the small note, none of them lower than `limit`, and the line `larger` than usual where there is room. */
function intro(slide: { headline: string; line?: string; note?: string }, { most, lines, top = TOP, limit, larger = 1 }: { most: number; lines: number; top?: number; limit: number; larger?: number }, page: Page): Block {
  const { look, type } = page;
  return fit(limit, (scale) => {
    const head = headline(slide.headline, { most, lines, top, scale }, page);
    const line = type.block(BODY, slide.line, { size: 31 * scale * larger, top: head.bottom + (slide.line ? 30 * scale : 0), width: 900, color: look.soft });
    const note = type.block(CAPTION, slide.note, { size: 20 * scale, top: line.bottom + 24 * scale, x: MARGIN + 19, width: COLUMN - 19, color: look.dim });
    if (!note.marks.length) return { marks: [...head.marks, ...line.marks], bottom: line.bottom };
    const across = 9 * scale;
    const dot: Mark = { kind: "box", x: MARGIN, y: line.bottom + 36 * scale - across / 2, width: across, height: across, radius: across / 2, fill: look.accent };
    return { marks: [...head.marks, ...line.marks, dot, ...note.marks], bottom: note.bottom + 4 * scale };
  });
}

// ── the top of every slide ─────────────────────────────────────────────────────────────────────

/** The middle of the line they share. */
const MIDDLE = 71;
/** What a cover asks people to do. In a language that isn't here, its arrow says it alone. */
export const SWIPE: Readonly<Record<string, string>> = {
  en: "Swipe", es: "Desliza", fr: "Faites glisser", de: "Wischen", it: "Scorri", pt: "Deslize", nl: "Swipe", pl: "Przesuń", ro: "Glisează",
  ru: "Листайте", uk: "Гортайте", tr: "Kaydır", vi: "Vuốt", id: "Geser", ja: "スワイプ", ko: "넘겨보세요", zh: "滑动",
};
/** A logo much wider than it is tall holds the brand's name, so the name isn't written beside it. */
const saysItsName = (logo: Logo | null) => logo !== null && logo.width / logo.height >= 2.2;

/** The logo as large as the box holds, its left edge at `x` and its middle at `middle`. */
function logoMarks(logo: Logo, x: number, middle: number, width: number, height: number): { marks: Mark[]; width: number } {
  const pad = logo.plate ? height * 0.22 : 0;
  const zoom = Math.min((width - 2 * pad) / logo.width, (height - 2 * pad) / logo.height);
  const [w, h] = [logo.width * zoom, logo.height * zoom];
  return {
    marks: [
      ...(logo.plate ? [{ kind: "box" as const, x, y: middle - h / 2 - pad, width: w + 2 * pad, height: h + 2 * pad, radius: pad, fill: logo.plate }] : []),
      { kind: "picture", image: logo.image, x: x + pad, y: middle - h / 2, width: w, height: h, radius: 0 },
    ],
    width: w + 2 * pad,
  };
}

/** Whose it is on the left, and on the right what the corner says. */
function heading(slide: CarouselSlide, { number, of }: { number: number; of: number }, { look, logo, name, language, type }: Page): Mark[] {
  const two = (n: number) => String(n).padStart(2, "0");
  const arrow = type.measure(LABEL).font.missing("→").length ? "" : " →";
  const says = capitals(slide.corner ?? (of < 2 ? "" : slide.kind === "cover" ? `${SWIPE[language] ?? ""}${arrow}` : `${two(number)} / ${two(of)}`), language);
  const small = type.oneLineSize(LABEL, says, 21, COLUMN * 0.45);
  const corner = type.oneLine(LABEL, says, { size: small, top: MIDDLE - (small * LABEL.leading) / 2, x: W - MARGIN, anchor: "end", color: look.dim });
  const taken = type.measure(LABEL).width(type.drawable(LABEL, says), small);

  const wide = saysItsName(logo);
  const drawn = logo ? logoMarks(logo, MARGIN, MIDDLE, wide ? 260 : 49, 40) : { marks: [], width: 0 };
  if (wide) return [...drawn.marks, ...corner];
  const x = MARGIN + (logo ? drawn.width + 14 : 0);
  const size = type.oneLineSize(NAME, name, logo ? 25 : 30, W - MARGIN - taken - 40 - x);
  return [...drawn.marks, ...type.oneLine(NAME, name, { size, top: MIDDLE - (size * NAME.leading) / 2, x, color: look.ink }), ...corner];
}

// ── slides with pictures ───────────────────────────────────────────────────────────────────────

function open(cuts: Cut[], page: Page): OpenCut[] {
  return cuts.flatMap((cut) => {
    const picture = page.pictures.get(cut.picture);
    const opened = picture ? openCut(cut, picture) : null;
    if (!opened) page.gone.add(cut.picture);
    return opened ? [opened] : [];
  });
}

/** The pictures first, then their rings, so a ring's glow falls on the picture next to it. */
const inOrder = (placed: PlacedCut[]): Mark[] => [...placed.map((p) => p.picture), ...placed.flatMap((p) => (p.ring ? [p.ring] : []))];

const glow = (look: Look, x: number, y: number, radius: number): Mark[] => (look.glow ? [{ kind: "glow", x, y, radius, ...look.glow }] : []);

function cover(slide: Extract<CarouselSlide, { kind: "cover" }>, page: Page): Mark[] {
  const { look } = page;
  const light = glow(look, 550, 1270, 750);
  const [cut] = open(slide.cut ? [slide.cut] : [], page);
  if (!cut) return [...light, ...alone(slide, 104, page)];
  const said = intro(slide, { most: 84, lines: 4, limit: 860 }, page);
  // As far as the right edge, and down to the bottom one unless it is too shallow to reach it.
  const zoom = (W - MARGIN) / cut.width;
  const y = Math.max(said.bottom + 90, 770, H - Math.max(240, cut.height * zoom));
  return [...light, ...inOrder([placeCut(cut, MARGIN, y, zoom, { radius: 22, shadow: look.shadow, ring: look.accent })]), ...said.marks];
}

function phone(slide: Extract<CarouselSlide, { kind: "phone" }>, page: Page): Mark[] {
  const { look } = page;
  const light = glow(look, 540, 1070, 650);
  const [cut] = open(slide.cut ? [slide.cut] : [], page);
  if (!cut) return [...light, ...alone(slide, 92, page)];
  const said = intro(slide, { most: 74, lines: 3, limit: 700 }, page);
  const [screen, edge] = [507, 18];
  const x = (W - screen) / 2;
  const zoom = screen / cut.width;
  // A short picture's phone stands lower, so its screen is never half empty.
  const y = Math.max(said.bottom + 130 + edge, H - Math.max(240, cut.height * zoom));
  const frame: Mark = { kind: "box", x: x - edge, y: y - edge, width: screen + 2 * edge, height: H - y + 90, radius: 70, fill: "#17171a", line: { color: "#2b2b30", width: 2 } };
  return [...light, frame, ...inOrder([placeCut(cut, x, y, zoom, { radius: 54, ring: look.accent })]), ...said.marks];
}

function screens(slide: Extract<CarouselSlide, { kind: "screens" }>, page: Page): Mark[] {
  const { look } = page;
  const cuts = open(slide.cuts, page);
  if (!cuts.length) return alone(slide, 92, page);
  const said = intro(slide, { most: 74, lines: 3, limit: 730 }, page);
  const top = said.bottom + 70;
  const [stacked, beside] = [stack(cuts, top, look), row(cuts, top, look)];
  return [...inOrder(cuts.length > 1 && shows(beside) > shows(stacked) ? beside : stacked), ...said.marks];
}

/** The space between two pictures. */
const GAP = 40;
/** How much a small part is blown up here at most. On a cover and in a phone it always fills its place, however small it is. */
const LARGEST = 2.35;
/** The least that shows of a picture that runs off the bottom. */
const LEAST = 240;

/** How much of the slide some pictures cover, to choose the way that shows more of them. */
const shows = (placed: PlacedCut[]) => placed.reduce((sum, { picture: p }) => sum + p.width * (Math.min(H, p.y + p.height) - p.y), 0);

/** Pictures a little too tall for their room get smaller. Much too tall, and they run off the bottom instead, unless all of one has to show. */
const CLOSE_ENOUGH = 0.85;
const mayRunOff = (cuts: readonly OpenCut[]) => !cuts.some(({ whole }) => whole);

/** One under the other. When they can't all fit, the last one runs off the bottom. */
function stack(cuts: OpenCut[], top: number, look: Look): PlacedCut[] {
  const zooms = cuts.map((cut) => Math.min(LARGEST, COLUMN / cut.width));
  const heights = cuts.map((cut, i) => cut.height * zooms[i]!);
  const total = heights.reduce((a, b) => a + b, 0);
  const gaps = GAP * (cuts.length - 1);
  const room = H - MARGIN - top - gaps;
  let shrink = Math.min(1, room / total);
  if (shrink < CLOSE_ENOUGH && mayRunOff(cuts)) shrink = Math.min(1, (H - top - gaps - LEAST) / (total - heights[heights.length - 1]!));
  let y = top + Math.max(0, room - total * shrink) * 0.3;
  return cuts.map((cut, i) => {
    const zoom = zooms[i]! * shrink;
    const width = cut.width * zoom;
    // After the first, a narrow one goes to the right, so the eye steps down the slide.
    const right = cut.side ? cut.side === "right" : i > 0 && width < COLUMN * 0.85;
    const placed = placeCut(cut, right ? W - MARGIN - width : MARGIN, y, zoom, { radius: 22, shadow: look.shadow, ring: look.accent });
    y = placed.bottom + GAP;
    return placed;
  });
}

/** Side by side from margin to margin, for tall ones. */
function row(cuts: OpenCut[], top: number, look: Look): PlacedCut[] {
  const zooms = cuts.map((cut) => Math.min(LARGEST, (COLUMN - GAP * (cuts.length - 1)) / cuts.length / cut.width));
  const tallest = Math.max(...cuts.map((cut, i) => cut.height * zooms[i]!));
  const room = H - MARGIN - top;
  const shrink = room / tallest < CLOSE_ENOUGH && mayRunOff(cuts) ? 1 : Math.min(1, room / tallest);
  const widths = cuts.map((cut, i) => cut.width * zooms[i]! * shrink);
  const gap = (COLUMN - widths.reduce((a, b) => a + b, 0)) / (cuts.length - 1);
  const y = top + Math.max(0, room - tallest * shrink) * 0.3;
  let x = MARGIN;
  return cuts.map((cut, i) => {
    const placed = placeCut(cut, x, y, zooms[i]! * shrink, { radius: 22, shadow: look.shadow, ring: look.accent });
    x += widths[i]! + gap;
    return placed;
  });
}

// ── slides of words and numbers ────────────────────────────────────────────────────────────────

/** Words with the slide to themselves: larger, and a little above the middle. */
function alone(slide: { headline: string; line?: string; note?: string }, most: number, page: Page): Mark[] {
  const limit = H - MARGIN;
  const { bottom, larger } = fill(TOP + (limit - TOP) * 0.62, limit, (scale) => ({ ...intro(slide, { most, lines: 5, limit, larger: Math.max(1, scale) }, page), larger: Math.max(1, scale) }));
  return intro(slide, { most, lines: 5, top: TOP + (limit - bottom) * 0.4, limit, larger }, page).marks;
}

function words(slide: Extract<CarouselSlide, { kind: "words" }>, page: Page): Mark[] {
  if (!slide.points.length) return alone(slide, 92, page);
  const { look, type } = page;
  return fill(H - MARGIN - 90, H - MARGIN, (scale) => {
    const said = intro(slide, { most: Math.min(92, 74 * scale), lines: 3, limit: 730, larger: Math.max(1, scale) }, page);
    const marks = [...said.marks];
    let y = said.bottom + 64 * scale;
    for (const [i, point] of slide.points.entries()) {
      const size = 36 * scale;
      marks.push({ kind: "box", x: MARGIN, y, width: COLUMN, height: 2, fill: look.rule });
      const text = type.block(BODY, point.replaceAll("\n", " "), { size, top: y + 28 * scale, x: MARGIN + 76, width: COLUMN - 76, color: look.ink });
      marks.push(...type.oneLine(FIGURE, String(i + 1), { size, top: y + 28 * scale + (size * (BODY.leading - FIGURE.leading)) / 2, color: look.accent, width: 60 }), ...text.marks);
      y = text.bottom + 28 * scale;
    }
    return { marks, bottom: y };
  }).marks;
}

/** Where a slide with words at its foot has to end. */
const ABOVE_FOOT = H - 124;

/** The small words at the foot of a slide, each smaller when it's too long for its half. The last slide's are its signature: a little larger, with a dot. */
function feet({ footLeft = "", footRight = "" }: { footLeft?: string; footRight?: string }, { look, type }: Page, signed = false): Mark[] {
  const width = (COLUMN - 40) / (footLeft && footRight ? 2 : 1);
  const [left, right] = [type.oneLineSize(CAPTION, footLeft, signed ? 24 : 20, width), type.oneLineSize(CAPTION, footRight, 20, width - 20)];
  const at = (size: number) => ({ size, top: H - 68 - (size * CAPTION.leading) / 2 });
  const marks = [
    ...type.oneLine(CAPTION, footLeft, { ...at(left), color: signed ? look.ink : look.dim }),
    ...type.oneLine(CAPTION, footRight, { ...at(right), x: W - MARGIN, anchor: "end", color: look.dim }),
  ];
  const across = type.measure(CAPTION).width(type.drawable(CAPTION, footRight), right);
  if (signed && across) marks.push({ kind: "box", x: W - MARGIN - across - 18.5, y: H - 72.5, width: 9, height: 9, radius: 4.5, fill: look.accent });
  return marks;
}

type Numbers = Extract<CarouselSlide, { kind: "numbers" }>;

function numbers(slide: Numbers, page: Page): Mark[] {
  const { look, type } = page;
  const foot = feet(slide, page);
  const limit = foot.length ? ABOVE_FOOT : H - MARGIN;
  /** The title and the line under it. */
  const said = (scale: number): Block => {
    const size = type.oneLineSize(TITLE, slide.title, 250 * scale, COLUMN);
    // Moved out a little: a letter this large stands in from its own edge.
    const title = type.oneLine(TITLE, slide.title, { size, top: TOP, x: MARGIN - size * 0.032, color: look.ink });
    const line = type.block(LEAD, slide.line, { size: 44 * scale, top: TOP + (title.length ? size * TITLE.leading + 30 * scale : 0), color: look.ink });
    return { marks: [...title, ...line.marks], bottom: line.bottom };
  };
  const { chart, figures } = slide;
  if (!chart?.bars.length) {
    const all = fit(limit, (scale) => {
      const top = said(scale);
      const grid = figureGrid(figures, top.bottom + 90 * scale, scale, page);
      return { marks: [...top.marks, ...grid.marks], bottom: grid.bottom };
    });
    return [...all.marks, ...foot];
  }
  const above = fit(limit - LEAST_CHART - 48, (scale) => {
    const top = said(scale);
    if (!figures.length) return top;
    const row = figureRow(figures, top.bottom + 100 * scale, scale, page);
    return { marks: [...top.marks, ...row.marks], bottom: row.bottom };
  });
  const top = Math.min(above.bottom + 106, limit - LEAST_CHART);
  return [...above.marks, ...bars(chart, top, Math.min(limit, top + 620), page), ...foot];
}
/** The least height a chart needs. */
const LEAST_CHART = 350;

/** Up to four numbers side by side, each as wide as it needs, with a line between two. */
function figureRow(figures: Numbers["figures"], top: number, scale: number, { look, language, type }: Page): Block {
  const [figure, label] = [type.measure(FIGURE), type.measure(LABEL)];
  const cells = figures.map((f) => ({ value: type.drawable(FIGURE, f.value), counts: type.drawable(LABEL, capitals(f.label, language)) }));
  const gaps = cells.length - 1;
  /** Each number over its label, with the row `k` times its full size. */
  const set = (k: number) => {
    const [large, small] = [108 * k, 21 * k];
    const columns = cells.map(({ value, counts }) => {
      const across = figure.width(value, large);
      const lines = label.lines(counts, small, Math.max(across, 190 * k, label.widestWord(counts, small)));
      return { value, lines, width: Math.max(across, ...lines.map((l) => label.width(l, small))) };
    });
    return { large, small, columns, free: COLUMN - columns.reduce((sum, c) => sum + c.width, 0) };
  };
  let k = scale;
  while (set(k).free < 36 * gaps && k > 0.05) k *= 0.95;
  const { large, small, columns, free } = set(k);

  const height = small * LABEL.leading;
  const under = top + large + 18 * k;
  const bottom = under + Math.max(...columns.map((c) => c.lines.length)) * height;
  const marks: Mark[] = [];
  let x = MARGIN;
  for (const [i, { value, lines, width }] of columns.entries()) {
    if (i) marks.push({ kind: "box", x: x - free / gaps / 2, y: top, width: 2, height: bottom - top, fill: look.rule });
    if (value) marks.push(type.line(FIGURE, [{ text: value, color: look.ink }], { size: large, top, x }));
    lines.forEach((text, j) => text && marks.push(type.line(LABEL, [{ text, color: look.dim }], { size: small, top: under + j * height, x })));
    x += width + free / gaps;
  }
  return { marks, bottom };
}

/** Numbers with no chart under them: larger, one or two to a row, each under a line. */
function figureGrid(figures: Numbers["figures"], top: number, scale: number, { look, language, type }: Page): Block {
  const across = figures.length > 2 ? 2 : 1;
  const width = (COLUMN - 48 * (across - 1)) / across;
  const size = Math.min(...figures.map((f) => type.oneLineSize(FIGURE, f.value, (across === 2 ? 150 : figures.length === 2 ? 210 : 300) * scale, width)));
  const marks: Mark[] = [];
  let [y, bottom] = [top, top];
  for (const [i, { value, label }] of figures.entries()) {
    if (i && i % across === 0) y = bottom + 56 * scale;
    const x = MARGIN + (i % across) * (width + 48);
    const counts = type.block(LABEL, capitals(label, language), { size: 26 * scale, top: y + 30 * scale + size + 18 * scale, x, width, color: look.dim });
    marks.push({ kind: "box", x, y, width, height: 2, fill: look.rule }, ...type.oneLine(FIGURE, value, { size, top: y + 30 * scale, x, width, color: look.ink }), ...counts.marks);
    bottom = Math.max(bottom, counts.bottom);
  }
  return { marks, bottom };
}

/** A bar chart from `top` to `bottom`: its title, each bar with its number above it, and its label below. */
function bars(chart: NonNullable<Numbers["chart"]>, top: number, bottom: number, { look, language, type }: Page): Mark[] {
  const slot = COLUMN / chart.bars.length;
  const said = chart.bars.map((bar) => `${bar.display || bar.value.toLocaleString(`${language}-u-nu-latn`)}${bar.partial ? "*" : ""}`);
  const labels = chart.bars.map((bar) => capitals(bar.label, language));
  /** The size at which each of them fits its slot. */
  const shared = (style: Style, texts: string[], size: number) => Math.min(...texts.map((text) => type.oneLineSize(style, text, size, slot - 10)));
  const [number, label] = [shared(CAPTION, said, 22), shared(LABEL, labels, 20)];
  const base = bottom - 36;
  const tallest = base - top - 114;
  const most = Math.max(...chart.bars.map((bar) => bar.value)) || 1;
  const width = Math.min(64, slot * 0.6);
  const marks: Mark[] = [
    { kind: "box", x: MARGIN, y: top, width: COLUMN, height: 2, fill: look.ink },
    ...type.oneLine(LABEL, capitals(chart.title, language), { size: 20, top: top + 22, color: look.dim }),
  ];
  for (const [i, { value, partial }] of chart.bars.entries()) {
    const x = MARGIN + slot * (i + 0.5);
    const height = Math.max(3, (value / most) * tallest);
    marks.push(
      { kind: "bar", x: x - width / 2, y: base - height, width, height, fill: value ? look.ink : look.rule, ...(partial && value ? { stripe: look.stripe } : {}) },
      ...type.oneLine(CAPTION, said[i]!, { size: number, top: base - height - 40, x, anchor: "middle", color: value ? look.ink : look.dim }),
      ...type.oneLine(LABEL, labels[i]!, { size: label, top: base + 10, x, anchor: "middle", color: look.dim }),
    );
  }
  return marks;
}

function close(slide: Extract<CarouselSlide, { kind: "close" }>, page: Page): Mark[] {
  const { look, logo, type } = page;
  const foot = feet(slide, page, true);
  const limit = foot.length ? ABOVE_FOOT : H - MARGIN;
  const drawn = logo ? logoMarks(logo, MARGIN, 329, saysItsName(logo) ? 420 : 300, 158).marks : [];
  const said = fit(limit, (scale) => {
    const head = headline(slide.headline, { most: 92, lines: 3, top: logo ? 520 : 330, scale }, page);
    const line = type.block(BODY, slide.line, { size: 31 * scale, top: head.bottom + 28 * scale, width: 900, color: look.soft });
    const ask = type.block(BODY, slide.ask, { size: 31 * scale, top: line.bottom + 14 * scale, width: 900, color: look.accent });
    if (!slide.more) return { marks: [...head.marks, ...line.marks, ...ask.marks], bottom: ask.bottom };
    const y = ask.bottom + 70 * scale;
    const more = type.block(SECOND, slide.more.title, { size: 42 * scale, top: y + 44 * scale, color: look.ink });
    const rest = type.block(BODY, slide.more.line, { size: 31 * scale, top: more.bottom + 16 * scale, width: 900, color: look.soft });
    const rule: Mark = { kind: "box", x: MARGIN, y, width: COLUMN, height: 2, fill: look.rule };
    return { marks: [...head.marks, ...line.marks, ...ask.marks, rule, ...more.marks, ...rest.marks], bottom: rest.bottom };
  });
  return [...glow(look, 540, 450, 750), ...drawn, ...said.marks, ...foot];
}
