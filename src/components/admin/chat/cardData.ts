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
  /** The line under the stats; the card says "Draft — nothing sends until you publish." without it. */
  note?: string;
  /** The link's label; "Open canvas" without it. */
  cta?: string;
}

const NOTE_MAX = 160;
const CTA_MAX = 40;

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

export function asCard(result: Record<string, unknown> | undefined): CanvasCardData | null {
  const card = result?.card as Partial<CanvasCardData> | undefined;
  if (!card || typeof card !== "object" || typeof card.url !== "string" || typeof card.id !== "string") return null;
  // Only same-app links: a card can never point the operator off-site.
  if (!card.url.startsWith("/admin/")) return null;
  const note = clip(card.note, NOTE_MAX);
  const cta = clip(card.cta, CTA_MAX);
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
  };
}

/**
 * Whether the page in view hears about a card Vizzy saved: every card while a page names what is in
 * view (a journey, a person, a deck), and a data room suggestion (`raise_room`) whatever the page, so
 * the Room tab shows it without a reload (its card link only changes the hash).
 */
export function pageHearsCard(card: Pick<CanvasCardData, "kind">, inContext: boolean): boolean {
  return inContext || card.kind === "raise_room";
}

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
