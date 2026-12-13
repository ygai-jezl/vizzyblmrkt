import { measureOf, ownSource, readsOf, type MeasureKey } from "@/lib/metrics/measures";
import { EVIDENCE_ITEMS, EVIDENCE_KEYS, meetsMonths, type EvidenceKey } from "./evidence";
import { DEFAULT_LAYOUT } from "./outlines";
import { formatValue, keepTokens, segmentsOf, textOf, typedPeriodWords, type Segment } from "./text";
import { RAISE_DOC_LIMITS as L, isServerMeaning, newId, type DeckAudience, type MetricBlock, type OutlineId, type SectionKey, type Slide, type SlideNeed } from "./types";
import { BLOCK_NAME, OUTLINE_NEED, SECTION_LABEL } from "./words";

/**
 * Changing a deck in the studio, before it is saved: pure helpers over the slides the person is
 * editing, and the save body the admin API reads (PUT /api/admin/raise/docs/[docId]). A number the
 * person inserts is a block with no date yet: YouGrow's own numbers are filled by the server when
 * the slide is saved, and a typed number is stamped then with who typed it and when. Client safe.
 */

/** A block inserted here and not saved yet: the server fills or stamps it on save. */
export const isPending = (b: Pick<MetricBlock, "asOf">) => b.asOf === "";

/** Where an inserted number's token goes: the headline, a point or the notes. */
export type TextField = { kind: "headline" } | { kind: "point"; i: number } | { kind: "notes" };

/** A number asked for here, by registry key, with the window and the launch or product it is about. */
export interface PendingRequest {
  meaning: MeasureKey;
  grain: "total" | "week" | "month";
  weeks?: 4 | 8 | 12;
  months?: 3 | 6 | 12;
  days?: 28 | 90;
  launchId?: string;
  launchName?: string;
  productId?: string;
  productName?: string;
}

/** A pending number's name, before the server fills it (the server names it again on save). */
function pendingName(req: PendingRequest): string {
  const k = req.meaning;
  if (k === "waitlistSignups") return req.grain === "week" ? BLOCK_NAME.waitlistWeekly : req.grain === "month" ? BLOCK_NAME.waitlistMonthly : BLOCK_NAME.waitlistSignups;
  if (k === "launchSignups") return BLOCK_NAME.launchSignups(req.launchName ?? "a launch");
  if (k === "activeProductUsers" || k === "productUsers" || k === "activationRate") return BLOCK_NAME[k](req.productName ?? "your product");
  return BLOCK_NAME[k];
}

/**
 * One of YouGrow's numbers, asked for here and filled by the server on save: S1's three as S1
 * shaped them, any other number in the registry from its entry (RAISE_NUMBERS_ENABLED). `monthRows`:
 * the menu line says a tool's month rows read it (CONNECTOR_MONTHS_ENABLED), so a level such as
 * recurring revenue can be a chart month by month; one figure of a level is always as of now.
 */
export function pendingServerBlock(req: PendingRequest, monthRows = false): MetricBlock {
  const name = pendingName(req).slice(0, 80);
  if (isServerMeaning(req.meaning) && req.grain !== "month" && req.months === undefined) {
    return {
      id: newId("mb"),
      meaning: req.meaning,
      grain: req.meaning === "waitlistSignups" ? req.grain : "total",
      ...(req.meaning === "launchSignups" ? { launchId: req.launchId } : { weeks: req.weeks ?? 12 }),
      name,
      value: null,
      unit: req.meaning === "signupGrowth" ? "percent" : "count",
      display: "",
      source: { kind: req.meaning === "launchSignups" ? "audience" : "insights" },
      asOf: "",
    };
  }
  const e = measureOf(req.meaning);
  const own = ownSource(e)?.kind;
  const grain = readsOf(e, monthRows).grains.includes(req.grain) ? req.grain : "total";
  // A level's months are only a chart by month: one figure of it is as of now.
  const months = e.kind === "level" && grain !== "month" ? undefined : req.months;
  return {
    id: newId("mb"),
    meaning: req.meaning,
    grain,
    ...(req.weeks ? { weeks: req.weeks } : {}),
    ...(months ? { months } : {}),
    ...(req.days ? { days: req.days } : {}),
    ...(e.scope === "launch" && req.launchId ? { launchId: req.launchId } : {}),
    ...(e.scope === "product" && req.productId ? { productId: req.productId } : {}),
    name,
    ...(e.noun ? { noun: e.noun } : {}),
    value: null,
    unit: e.unit === "change" ? "percent" : e.unit,
    display: "",
    source: { kind: own === undefined ? "connected" : own === "product" ? "product" : own === "signups" ? "insights" : "audience" },
    asOf: "",
  };
}

export interface TypedNumber {
  name: string;
  value: number;
  unit: MetricBlock["unit"];
  currency?: MetricBlock["currency"];
  per?: "month" | "year" | null;
  from?: string;
  /** Several, one per week or month: drawn as a chart. */
  series?: Array<{ label: string; value: number }>;
  /** RAISE_NUMBERS_ENABLED: which registry number it is, its month, and "we have no loans". */
  about?: MeasureKey;
  period?: string;
  none?: boolean;
}

const clip = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** A number the person typed, shown at once and stamped by the server on save. */
export function typedLocalBlock(t: TypedNumber): MetricBlock {
  const none = t.none === true && t.about === "debtRepayments";
  const currency = t.unit === "money" && !none ? (t.currency ?? "GBP") : undefined;
  const value = none ? 0 : t.value;
  const per = t.per ?? null;
  const series = (t.series ?? []).slice(0, L.series).map((p) => ({ label: clip(p.label, 24), value: p.value }));
  const from = clip(t.from, L.typedFrom);
  return {
    id: newId("mb"),
    meaning: "typed",
    grain: series.length ? "month" : "total",
    name: clip(t.name, L.typedName) || "Number",
    ...(t.about ? { about: t.about, ...(measureOf(t.about).noun ? { noun: measureOf(t.about).noun! } : {}) } : {}),
    ...(t.period ? { period: t.period, periodWords: typedPeriodWords(t.period, t.about === "netProfit12m") } : {}),
    ...(none ? { none: true as const } : {}),
    value,
    unit: t.unit,
    ...(currency ? { currency } : {}),
    per,
    ...(series.length ? { series } : {}),
    display: formatValue({ value, unit: t.unit, currency, per, ...(none ? { none: true as const } : {}) }),
    source: { kind: "typed", ...(from ? { from } : {}) },
    asOf: "",
  };
}

const token = (id: string) => `{{${id}}}`;
const appendToken = (text: string, id: string) => `${text.replace(/\s+$/, "")}${text.trim() ? " " : ""}${token(id)}`;

/** Layouts that show a slide's numbers as big figures or a chart, so a new number needs no token. */
const SHOWS_BLOCKS = new Set<Slide["layout"]>(["big_number", "chart", "ask"]);

function withBlock(slide: Slide, block: MetricBlock, field?: TextField): Slide {
  const next: Slide = { ...slide, blocks: [...slide.blocks, block] };
  const target: TextField | null = field ?? (SHOWS_BLOCKS.has(slide.layout) ? null : { kind: "headline" });
  if (!target) return next;
  if (target.kind === "headline") return { ...next, headline: appendToken(slide.headline, block.id) };
  if (target.kind === "notes") return { ...next, notes: appendToken(slide.notes, block.id) };
  const points = [...slide.points];
  if (target.i >= points.length) points.push(token(block.id));
  else points[target.i] = appendToken(points[target.i] ?? "", block.id);
  return { ...next, points };
}

/** Whether every field the token can go in still fits the length the save accepts. */
const fits = (s: Slide) => s.headline.length <= L.headline && s.notes.length <= L.notes && s.points.length <= L.points && s.points.every((p) => p.length <= L.point);

/**
 * Why a number can't go in: the slide already holds 3 ("full"), or its token would make the field
 * longer than the save accepts ("no_room"). Null when it can.
 */
export function insertRefusal(slide: Slide, block: MetricBlock, field?: TextField): "full" | "no_room" | null {
  if (slide.blocks.length >= L.blocks) return "full";
  return fits(withBlock(slide, block, field)) ? null : "no_room";
}

/**
 * The slide with a number added. On a layout that shows numbers itself it is only added; elsewhere
 * its token also goes at the end of the field the person was in (the headline by default), so the
 * figure always reads from its block. Null when the slide already holds 3, or when the token would
 * make the field too long to save (insertRefusal says which).
 */
export function insertBlock(slide: Slide, block: MetricBlock, field?: TextField): Slide | null {
  return insertRefusal(slide, block, field) ? null : withBlock(slide, block, field);
}

/** The slide without a number, and without every token that showed it. */
export function removeBlock(slide: Slide, blockId: string): Slide {
  const blocks = slide.blocks.filter((b) => b.id !== blockId);
  const ids = new Set(blocks.map((b) => b.id));
  const t = (s: string) => keepTokens(s, ids).trim();
  return {
    ...slide,
    blocks,
    headline: t(slide.headline),
    points: slide.points.map(t),
    notes: t(slide.notes),
    ...(slide.compare ? { compare: { ...slide.compare, rows: slide.compare.rows.map((r) => ({ left: t(r.left), right: t(r.right) })) } } : {}),
  };
}

export const dismissNeed = (slide: Slide, needId: string): Slide => ({ ...slide, needs: slide.needs.filter((n) => n.id !== needId) });

/** A new slide for a section, after the slide at `after` (-1 puts it first). Null at 16 slides. */
export function addSlide(slides: readonly Slide[], after: number, section: SectionKey): { slides: Slide[]; index: number } | null {
  if (slides.length >= L.slides) return null;
  const slide: Slide = {
    id: newId("sl"),
    section,
    layout: DEFAULT_LAYOUT[section],
    headline: SECTION_LABEL[section],
    points: [],
    blocks: [],
    notes: "",
    needs: [{ id: newId("nd"), text: OUTLINE_NEED }],
    sources: [],
  };
  const at = Math.max(0, Math.min(slides.length, after + 1));
  return { slides: [...slides.slice(0, at), slide, ...slides.slice(at)], index: at };
}

/** The slides with one moved up (-1) or down (1). Unchanged at either end. */
export function moveSlide(slides: readonly Slide[], i: number, by: -1 | 1): Slide[] {
  const j = i + by;
  if (i < 0 || i >= slides.length || j < 0 || j >= slides.length) return [...slides];
  const out = [...slides];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** The slides without one. Null when the deck would have fewer than 3. */
export function removeSlide(slides: readonly Slide[], i: number): Slide[] | null {
  if (slides.length <= L.minSlides || i < 0 || i >= slides.length) return null;
  return slides.filter((_, k) => k !== i);
}

/**
 * A text's segments for editing: always text, then a number, then text, so there is a place to type
 * before, between and after every number.
 */
export function editSegments(text: string): Segment[] {
  const out: Segment[] = [];
  for (const s of segmentsOf(text)) {
    if (s.kind === "block" && out.at(-1)?.kind !== "text") out.push({ kind: "text", text: "" });
    out.push(s);
  }
  if (out.at(-1)?.kind !== "text") out.push({ kind: "text", text: "" });
  return out;
}

/** The text with one of its editing segments changed. */
export function withSegmentText(text: string, at: number, value: string): string {
  const segs = editSegments(text);
  const s = segs[at];
  if (!s || s.kind !== "text") return text;
  segs[at] = { kind: "text", text: value };
  return textOf(segs);
}

// ----- The save body ----------------------------------------------------------------------------

type ServerBlockBody = {
  id: string;
  meaning: MeasureKey;
  grain: "total" | "week" | "month";
  weeks?: 4 | 8 | 12;
  months?: 3 | 6 | 12;
  days?: 28 | 90;
  launchId?: string;
  productId?: string;
};
type TypedBlockBody = {
  id: string;
  meaning: "typed";
  grain?: "total" | "week" | "month";
  name: string;
  value: number;
  unit: MetricBlock["unit"];
  currency?: MetricBlock["currency"];
  per?: "month" | "year" | null;
  series?: Array<{ label: string; value: number }>;
  from?: string;
  about?: MeasureKey;
  period?: string;
  none?: true;
};
export type BlockBody = ServerBlockBody | TypedBlockBody;

/** A block as the save reads it: YouGrow's numbers by what they ask for, a typed one with its figure. Null for a typed block with no figure. */
export function blockBody(b: MetricBlock): BlockBody | null {
  if (b.meaning !== "typed") {
    // S1's three as S1 sent them; any other number with its month grain, window and product too.
    const s1 = isServerMeaning(b.meaning) && b.grain !== "month" && b.months === undefined && b.days === undefined;
    return {
      id: b.id,
      meaning: b.meaning,
      grain: b.grain === "week" ? "week" : b.grain === "month" && !s1 ? "month" : "total",
      ...(b.weeks !== undefined ? { weeks: b.weeks } : {}),
      ...(b.months !== undefined ? { months: b.months } : {}),
      ...(b.days !== undefined ? { days: b.days } : {}),
      ...(b.launchId ? { launchId: b.launchId } : {}),
      ...(b.productId ? { productId: b.productId } : {}),
    };
  }
  if (b.value === null) return null;
  return {
    id: b.id,
    meaning: "typed",
    grain: b.grain,
    name: b.name.slice(0, L.typedName),
    value: b.value,
    unit: b.unit,
    ...(b.currency ? { currency: b.currency } : {}),
    per: b.per ?? null,
    ...(b.series?.length ? { series: b.series.map((p) => ({ label: p.label, value: p.value })) } : {}),
    ...(b.source.from ? { from: b.source.from } : {}),
    ...(b.about ? { about: b.about } : {}),
    ...(b.period ? { period: b.period } : {}),
    ...(b.none ? { none: true as const } : {}),
  };
}

export interface SaveBody {
  baseVersion: number;
  title: string;
  slides: Array<Omit<Slide, "blocks" | "ai"> & { blocks: BlockBody[] }>;
  note?: string;
}

/** What Save changes sends: the slides without Vizzy's originals (the server keeps those). */
export function saveBody(baseVersion: number, title: string, slides: readonly Slide[], note?: string): SaveBody {
  return {
    baseVersion,
    title: title.trim().slice(0, L.title) || "Deck",
    slides: slides.map(({ ai: _ai, ...s }) => ({ ...s, blocks: s.blocks.map(blockBody).filter((b): b is BlockBody => b !== null) })),
    ...(note?.trim() ? { note: note.trim().slice(0, L.note) } : {}),
  };
}

/** Whether the deck in the studio differs from the one saved. */
export function isChanged(saved: { title: string; slides: readonly Slide[] }, now: { title: string; slides: readonly Slide[] }): boolean {
  return saved.title !== now.title || JSON.stringify(saved.slides) !== JSON.stringify(now.slides);
}

/** How many slides still have Needs: they don't print. */
export const needsCount = (slides: readonly Slide[]) => slides.filter((s) => s.needs.length > 0).length;

/** Whether the deck is for investors: only then does Save as PDF show the UK reminder first. */
export const showsUkReminder = (audience: DeckAudience) => audience === "investor";

const isEvidence = (k: unknown): k is EvidenceKey => typeof k === "string" && (EVIDENCE_KEYS as readonly string[]).includes(k);

/**
 * The slide without the Needs its numbers now answer (RAISE_NUMBERS_ENABLED): a Need asking for an
 * item goes once a number of that item is on the slide, from YouGrow or typed as it. As the server
 * settles them after Vizzy's changes, with the same one exception (meetsMonths): with month rows on
 * (`monthRows`, from the deck's view), a lender's Need for 12 months isn't met by YouGrow's number
 * over fewer months.
 */
export function withoutAnsweredNeeds(slide: Slide, outline?: OutlineId, monthRows = false): Slide {
  const shows = (n: SlideNeed) => new Set<MeasureKey>(slide.blocks.flatMap((b) => (!meetsMonths(outline, slide.section, n.evidence, b, monthRows) ? [] : b.meaning === "typed" ? (b.about ? [b.about] : []) : [b.meaning])));
  const needs = slide.needs.filter((n) => {
    if (!isEvidence(n.evidence)) return true;
    const held = shows(n);
    return !EVIDENCE_ITEMS[n.evidence].measures.some((m) => held.has(m));
  });
  return needs.length === slide.needs.length ? slide : { ...slide, needs };
}

/** The slide with the tool a person says a Need's number lives in ("" clears it). */
export function withWanted(slide: Slide, needId: string, tool: string): Slide {
  const t = tool.replace(/\s+/g, " ").trim().slice(0, L.wanted);
  return {
    ...slide,
    needs: slide.needs.map((n) => {
      if (n.id !== needId) return n;
      const { wanted: _old, ...rest } = n;
      return t ? { ...rest, wanted: t } : rest;
    }),
  };
}
