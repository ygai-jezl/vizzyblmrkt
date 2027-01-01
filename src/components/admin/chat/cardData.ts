import { CAROUSEL_LIMITS } from "@/lib/carousel/types";
import { BLOCK_KINDS } from "@/lib/sites/blocks/schema";
import { ASK_WORDS, CARD_WORDS } from "@/lib/sites/vizzy/words";

/**
 * The chat's canvas card, read from an agent tool result. Pure + client-safe: the
 * result comes off the agent stream, so every field is checked before it's shown.
 */

/**
 * One headline number on a card: read as its value then its label ("12 slides"), its label first
 * when `labelFirst` ("version 2"), or its value alone when the label is blank.
 */
export interface CardStat {
  label: string;
  value: string | number;
  labelFirst?: boolean;
}

/** A draft an agent saved on a canvas during this turn (shown as a card). */
export interface CanvasCardData {
  kind: string;
  id: string;
  title: string;
  subtitle?: string;
  url: string;
  stats: CardStat[];
  warnings: number;
  /** The line under the stats; the card says "Draft: nothing sends until you publish." without it. */
  note?: string;
  /** The link's label; "Open canvas" without it. */
  cta?: string;
  /** The cap table tool couldn't be read, so the draft's numbers went unchecked: the words that say so, shown on the card. */
  unchecked?: string;
  /** A page plan or drafted page: each block's name, what it says or will say, and whether it shows. Or a carousel's slides. */
  outline?: CardOutlineRow[];
  /** A page plan: the looks to pick from, whose buttons send chat words. */
  choice?: CardChoice;
}

export interface CardOutlineRow {
  name: string;
  says: string;
  shown: boolean;
}

/** A look drawn small in the brand's colours: only hex colours, plain numbers and plain font stacks pass. */
export interface CardLookPreview {
  ground: string;
  surface: string;
  ink: string;
  muted: string;
  link: string;
  button: { fill: string; ink: string };
  band: { ground: string; ink: string; muted: string };
  border: string;
  hairline: string;
  radius: number;
  buttonRadius: number;
  headingFont: string;
  bodyFont: string;
  headingWeight: number;
  headlineUpper: boolean;
}

export interface CardLook {
  key: string;
  label: string;
  reason: string;
  preview?: CardLookPreview;
}

export interface CardChoice {
  idea: string;
  looks: CardLook[];
  replaces: boolean;
  note?: string;
}

const NOTE_MAX = 160;
/** The cap table notice's length at most (capNotCheckedWords with a long tool name). */
const UNCHECKED_MAX = 240;
const CTA_MAX = 40;
// One row per block: a page arranged in the full editor has up to one of each kind. Or one per slide.
const OUTLINE_ROWS = { site_page: BLOCK_KINDS.length, post_carousel: CAROUSEL_LIMITS.slides } as const;
const LOOKS_MAX = 3;
const LOOK_KEY = /^[a-z]{1,20}$/;
const HEX = /^#[0-9a-fA-F]{3,8}$/;
// A font stack as YouGrow writes one: names, quotes, commas and spaces, never brackets or a semicolon.
const FONT = /^[A-Za-z0-9 _,'"-]{1,200}$/;

/** A trimmed, clipped string, or undefined for anything else (or a blank one). */
function clip(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.trim().slice(0, max).trim() || undefined;
}

/** A stat off the stream, or null for anything that isn't one (a value is a string or a number). */
function asStat(stat: unknown): CardStat | null {
  if (!stat || typeof stat !== "object") return null;
  const { label, value, labelFirst } = stat as Record<string, unknown>;
  if (typeof value !== "string" && typeof value !== "number") return null;
  return { label: typeof label === "string" ? label : "", value, ...(labelFirst === true ? { labelFirst: true } : {}) };
}

/** The card's line under its title: the subtitle, then each stat, joined by dots. */
export function statLine(subtitle: string | undefined, stats: readonly CardStat[]): string {
  const read = (s: CardStat) => (!s.label ? `${s.value}` : s.labelFirst ? `${s.label} ${s.value}` : `${s.value} ${s.label}`);
  return [subtitle, ...stats.map(read)].filter(Boolean).join(" · ");
}

/** The outline's rows off the stream: one per block a page can have, or per slide, each with a name; anything else is dropped. */
function asOutline(value: unknown, kind: unknown): CardOutlineRow[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows = value.slice(0, kind === "post_carousel" ? OUTLINE_ROWS.post_carousel : OUTLINE_ROWS.site_page).flatMap((row): CardOutlineRow[] => {
    if (!row || typeof row !== "object") return [];
    const r = row as Record<string, unknown>;
    const name = clip(r.name, 40);
    if (!name) return [];
    return [{ name, says: clip(r.says, 160) ?? "", shown: r.shown !== false }];
  });
  return rows.length ? rows : undefined;
}

const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
const hex = (v: unknown) => (typeof v === "string" && HEX.test(v) ? v : null);

/** A look's preview off the stream, or undefined unless every value is a plain colour, number or font stack. */
export function asLookPreview(value: unknown): CardLookPreview | undefined {
  if (!value || typeof value !== "object") return undefined;
  const p = value as Record<string, unknown>;
  const button = (p.button ?? {}) as Record<string, unknown>;
  const band = (p.band ?? {}) as Record<string, unknown>;
  const colours = [p.ground, p.surface, p.ink, p.muted, p.link, button.fill, button.ink, band.ground, band.ink, band.muted, p.border, p.hairline].map(hex);
  if (colours.some((c) => c === null)) return undefined;
  const [ground, surface, ink, muted, link, fill, buttonInk, bandGround, bandInk, bandMuted, border, hairline] = colours as string[];
  const radius = num(p.radius, 64);
  const buttonRadius = num(p.buttonRadius, 999);
  const headingWeight = num(p.headingWeight, 1000);
  const fonts = [p.headingFont, p.bodyFont];
  if (radius === null || buttonRadius === null || headingWeight === null || !fonts.every((f) => typeof f === "string" && FONT.test(f))) return undefined;
  return {
    ground: ground!,
    surface: surface!,
    ink: ink!,
    muted: muted!,
    link: link!,
    button: { fill: fill!, ink: buttonInk! },
    band: { ground: bandGround!, ink: bandInk!, muted: bandMuted! },
    border: border!,
    hairline: hairline!,
    radius,
    buttonRadius,
    headingFont: fonts[0] as string,
    bodyFont: fonts[1] as string,
    headingWeight,
    headlineUpper: p.headlineUpper === true,
  };
}

/** A page plan's choice off the stream: the idea, up to three looks by known-shape keys, and the note. */
function asChoice(value: unknown): CardChoice | undefined {
  if (!value || typeof value !== "object") return undefined;
  const c = value as Record<string, unknown>;
  const idea = clip(c.idea, 120);
  if (!idea || !Array.isArray(c.looks)) return undefined;
  const looks = c.looks.slice(0, LOOKS_MAX).flatMap((look): CardLook[] => {
    if (!look || typeof look !== "object") return [];
    const l = look as Record<string, unknown>;
    const label = clip(l.label, 40);
    if (typeof l.key !== "string" || !LOOK_KEY.test(l.key) || !label) return [];
    const preview = asLookPreview(l.preview);
    return [{ key: l.key, label, reason: clip(l.reason, 60) ?? "", ...(preview ? { preview } : {}) }];
  });
  if (!looks.length) return undefined;
  const note = clip(c.note, 300);
  return { idea, looks, replaces: c.replaces === true, ...(note ? { note } : {}) };
}

/**
 * A reply's cards with one more: a card for the same draft replaces the one before it, keeping the
 * words that its numbers went unchecked against the cap table when either card had them, so a later
 * save in the same reply never drops that notice.
 */
export function withCard(cards: readonly CanvasCardData[], card: CanvasCardData): CanvasCardData[] {
  const before = cards.find((a) => a.id === card.id);
  const unchecked = card.unchecked ?? before?.unchecked;
  return [...cards.filter((a) => a.id !== card.id), unchecked ? { ...card, unchecked } : card];
}

export function asCard(result: Record<string, unknown> | undefined): CanvasCardData | null {
  const card = result?.card as Partial<CanvasCardData> | undefined;
  if (!card || typeof card !== "object" || typeof card.url !== "string" || typeof card.id !== "string") return null;
  // Only same-app links: a card can never point the operator off-site.
  if (!card.url.startsWith("/admin/")) return null;
  const note = clip(card.note, NOTE_MAX);
  const cta = clip(card.cta, CTA_MAX);
  const unchecked = clip(card.unchecked, UNCHECKED_MAX);
  const outline = asOutline((card as Record<string, unknown>).outline, card.kind);
  const choice = asChoice((card as Record<string, unknown>).choice);
  return {
    kind: String(card.kind ?? "canvas"),
    id: card.id,
    title: String(card.title ?? "Draft"),
    subtitle: typeof card.subtitle === "string" ? card.subtitle : undefined,
    url: card.url,
    stats: Array.isArray(card.stats) ? card.stats.slice(0, 6).map(asStat).filter((s): s is CardStat => s !== null) : [],
    warnings: typeof card.warnings === "number" ? card.warnings : 0,
    ...(note ? { note } : {}),
    ...(cta ? { cta } : {}),
    ...(unchecked ? { unchecked } : {}),
    ...(outline ? { outline } : {}),
    ...(choice ? { choice } : {}),
  };
}

/**
 * The words a page plan's Write button sends for the look picked: Write the draft, or Replace the
 * draft when the idea's page has one that isn't published. Null for a look the plan didn't deal.
 */
export function choiceAsk(choice: CardChoice, key: string): string | null {
  const look = choice.looks.find((l) => l.key === key);
  if (!look) return null;
  return choice.replaces ? ASK_WORDS.replace(choice.idea, look.label) : ASK_WORDS.write(choice.idea, look.label);
}

/** The Write button's label on a page plan. */
export function choiceButton(choice: Pick<CardChoice, "replaces">): string {
  return choice.replaces ? CARD_WORDS.replace : CARD_WORDS.write;
}

/**
 * Whether the page in view hears about a card Vizzy saved: every card while a page names what is in
 * view (a journey, a person, a deck), a data room suggestion (`raise_room`) whatever the page, so
 * the Room tab shows it without a reload (its card link only changes the hash), and an idea's page
 * (`site_page`) or a post's carousel (`post_carousel`), so an open editor shows Vizzy's draft.
 */
export function pageHearsCard(card: Pick<CanvasCardData, "kind">, inContext: boolean): boolean {
  return inContext || card.kind === "raise_room" || card.kind === "site_page" || card.kind === "post_carousel";
}

/**
 * Whether an open page editor reads its page again when Vizzy answers: for this idea's page and
 * not a plan, which saves nothing. The editor then decides from the page itself (SitePageView).
 */
export function editorHears(card: Pick<CanvasCardData, "kind" | "id" | "choice">, campaignId: string): boolean {
  return card.kind === "site_page" && card.id === campaignId && !card.choice;
}

/** Whether an open carousel editor reads its carousel again when Vizzy answers: for this post's. */
export const carouselHears = (card: Pick<CanvasCardData, "kind" | "id">, nodeId: string): boolean => card.kind === "post_carousel" && card.id === nodeId;

/** Who hears about the cards one chat saves; `add` returns the unsubscribe. */
export interface CardListeners {
  add: (listener: (card: CanvasCardData) => void) => () => void;
  emit: (card: CanvasCardData) => void;
}

/**
 * Listeners for the cards Vizzy saves in one chat (the Ask Vizzy panel's), so a page in view can
 * reload its own draft. A listener that throws doesn't stop the others, or the chat's stream.
 */
export function cardListeners(): CardListeners {
  const listeners = new Set<(card: CanvasCardData) => void>();
  return {
    add: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit: (card) => {
      for (const listener of [...listeners]) {
        try {
          listener(card);
        } catch (err) {
          console.error("[dashboard-chat] a saved-card listener failed:", err);
        }
      }
    },
  };
}
