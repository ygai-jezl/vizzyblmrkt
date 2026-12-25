import { gapsIn } from "@/lib/raise/gaps";
import { readFieldList } from "@/lib/audience/fieldList";
import { readBrandMap } from "@/lib/brandMap/store";
import { readRaiseDoc } from "@/lib/raise/docs/store";
import { renderText } from "@/lib/raise/docs/text";
import type { Slide } from "@/lib/raise/docs/types";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { parseDeckSent } from "@/lib/raise/said/deckSent";
import { readFaq, type FaqQuestion } from "@/lib/raise/said/faq";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { BrandMap } from "@/lib/types/brandMap";
import { isRoomDriveEnabled, isRoomStoryEnabled } from "../flags";
import { readRoom } from "../store";
import { readRoomWithStory } from "../story/store";
import { storyShown } from "../story/types";
import { storyPageView } from "../story/view";
import { readyForInvestors, roomView } from "../types";
import { ROOM_PAGE_WORDS, ROOM_STATUS_WORDS } from "../words";
import { BRAND_LINE_KEYS, type BrandLineKey, type SourceKind } from "./types";

/**
 * What Ask the room may answer from (ROOM_CHAT_ENABLED): the pack, built on the server for one
 * investor's link and nothing else. Only what the brand approved for investors:
 * - the deck version this person was sent (their Deck sent value names it). Anyone not sent one, or
 *   whose Deck sent names a deck or version that has gone, gets the deck the brand chose for them on
 *   Ask the room, at its newest version, or no deck when it chose None. Never some other deck. What
 *   a viewer reads on each slide, never its speaker notes;
 * - FAQ answers a person wrote or accepted, never one Vizzy drafted and nobody accepted;
 * - the brand's own story while it is on every investor's page (RAISE_ROOM_STORY_ENABLED): each part's
 *   words, and each number with what it is;
 * - the room's item names and status (Ready or On its way), never a file, its link, where it lives
 *   or a note;
 * - the brand map lines the founder ticked.
 * Never People, the board, other investors, notes, drafts, knowledge or files. Each source is split
 * into its lines, so a quote is checked against one line and is never stitched across two.
 */

export interface PackSource {
  /** "S1", "S2"... as the prompt names it. */
  id: string;
  kind: SourceKind;
  /** The deck's slide number, from 1. */
  slide?: number;
  /** Which brand map line it is, so the prompt names it (a line about what the brand is not reads as that). */
  brandKey?: BrandLineKey;
  /** The story part's heading as the page shows it ("The ask"), so the prompt says what the words are about. */
  part?: string;
  /** A line of context the model reads but may not quote (an FAQ's question). */
  context?: string;
  /** The FAQ question an FAQ source is the answer to. */
  faqId?: string;
  /** What may be quoted, one line each. */
  lines: string[];
}

export interface RoomPack {
  sources: PackSource[];
  /** The deck it read: the one this person was sent, or the brand's choice for anyone else, or none. */
  deck: { docId: string; title: string; n: number; slides: number; sent: boolean } | null;
  faqAnswers: number;
  /** Answers Vizzy drafted that nobody accepted yet: never in the pack. */
  faqDrafts: number;
  roomItems: number;
  /** Brand map lines ticked that had words to give. */
  brandLines: number;
  /** Parts of the brand's story it reads, its numbers as one: 0 while the story is off. */
  storyParts: number;
}

export interface PackDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

/** An FAQ answer a person wrote or accepted, with no gap left to fill: Vizzy's own drafts wait until someone does. */
export const approvedAnswer = (q: FaqQuestion): boolean => !!q.answer?.trim() && !!q.answerBy && q.answerBy !== "vizzy" && !gapsIn(q.answer);

/** The slides a person was sent, else the brand's choice at its newest version, else none. */
async function deckFor(ctx: TenantContext, personId: string | null, chosen: string | null, deps: PackDeps): Promise<{ docId: string; title: string; n: number; slides: Slide[]; sent: boolean } | null> {
  if (personId) {
    const [person, list] = await Promise.all([
      forTenant(ctx, deps.db).contacts.getById(personId).catch(() => null) as Promise<Record<string, unknown> | null>,
      readFieldList(ctx, "person", deps.db).catch(() => null),
    ]);
    const field = list ? raiseFieldsOf(list.items).byPreset["raise.deck_sent"] : undefined;
    const sent = field && person ? parseDeckSent(((person.fields ?? {}) as Record<string, unknown>)[field.key]) : null;
    if (sent) {
      const doc = await readRaiseDoc(ctx, sent.docId, deps).catch(() => null);
      const version = doc?.versions.find((v) => v.n === sent.n);
      if (doc && version) return { docId: doc.id, title: version.title, n: version.n, slides: version.slides, sent: true };
    }
  }
  if (!chosen) return null;
  const doc = await readRaiseDoc(ctx, chosen, deps).catch(() => null);
  return doc ? { docId: doc.id, title: doc.title, n: doc.version, slides: doc.current.slides, sent: false } : null;
}

/** The words of one ticked brand map line, one line each. */
/**
 * What a viewer reads on one slide, as lines that each keep their context: the headline, each point,
 * each comparison row as "<headline>, <left column>: <cell>; <right column>: <cell>", so a cell is
 * never shown without what it is about, and each person as one line, "<name>, <role>. <line>", so a
 * role never comes apart from its name. Never the speaker notes. Pure.
 */
export function slideLines(slide: Pick<Slide, "headline" | "points" | "compare" | "people" | "blocks">): string[] {
  const r = (t: string) => renderText(t, slide.blocks).replace(/\s+/g, " ").trim();
  const headline = r(slide.headline);
  const out = [headline, ...slide.points.map(r)];
  if (slide.compare) {
    const cell = (title: string, value: string) => (value ? (title.trim() ? `${title.trim()}: ${value}` : value) : "");
    for (const row of slide.compare.rows) {
      const cells = [cell(slide.compare.leftTitle, r(row.left)), cell(slide.compare.rightTitle, r(row.right))].filter(Boolean).join("; ");
      if (cells) out.push(headline ? `${headline}, ${cells}` : cells);
    }
  }
  for (const p of slide.people ?? []) {
    const who = [p.name.trim(), p.role.trim()].filter(Boolean).join(", ");
    const line = p.line.trim();
    const text = who && line ? `${who}. ${line}` : who || line;
    if (text) out.push(text);
  }
  return out.filter(Boolean);
}

/**
 * One ticked brand map line as whole sentences that carry their meaning, each shown as one: the
 * statement as written, "Category: X", "Who <Brand> is for: X", "Products: X", "Used for: X", and
 * "<Brand> is not X" for each thing it is not, so that line can never be shown without its "is not".
 * Empty when the map has nothing for it.
 */
export function brandLinesOf(map: Pick<BrandMap, "identity" | "names">, key: BrandLineKey, brand: string): string[] {
  const list = (kind: string) => map.names.filter((n) => n.kind === kind).map((n) => n.name.trim()).filter(Boolean).join(", ");
  const labelled = (label: string, value: string) => (value.trim() ? [`${label}: ${value.trim()}`] : []);
  const who = brand.trim() || "It";
  switch (key) {
    case "statement":
      return map.identity.statement.trim() ? [map.identity.statement.trim()] : [];
    case "category":
      return labelled("Category", map.identity.category);
    case "audiences":
      return labelled(`Who ${who} is for`, list("audience"));
    case "products":
      return labelled("Products", list("product"));
    case "use_cases":
      return labelled("Used for", list("use_case"));
    case "is_not":
      return map.identity.isNot.map((x) => x.trim()).filter(Boolean).map((x) => `${who} is not ${x}`);
  }
}

const clean = (lines: readonly string[]) => lines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);

/**
 * The pack for one investor's link (personId), or for anyone not sent a deck (null). `deckId`: the
 * brand's choice of deck for anyone not sent one, or null for None.
 */
export async function readRoomPack(ctx: TenantContext, input: { personId: string | null; lines: readonly BrandLineKey[]; deckId: string | null; brand: string }, deps: PackDeps = {}): Promise<RoomPack> {
  const kept = isRoomStoryEnabled()
    ? readRoomWithStory(ctx, deps)
    : readRoom(ctx, deps.db).then((room) => ({ room, story: null }));
  const [deck, faq, { room, story }, map] = await Promise.all([
    deckFor(ctx, input.personId, input.deckId, deps).catch(() => null),
    readFaq(ctx, deps.db).catch(() => []),
    kept.catch(() => ({ room: null, story: null })),
    input.lines.length ? readBrandMap(ctx, deps.db).catch(() => null) : Promise.resolve(null),
  ]);
  const sources: PackSource[] = [];
  const add = (s: Omit<PackSource, "id">) => {
    const lines = clean(s.lines);
    if (lines.length) sources.push({ ...s, lines, id: `S${sources.length + 1}` });
  };

  deck?.slides.forEach((slide, i) => add({ kind: "deck", slide: i + 1, lines: slideLines(slide) }));

  // The story as the page shows it, one source a part, so an answer never joins two of them.
  const told = room && story ? storyShown({ kit: room.kit, story }) : null;
  const before = sources.length;
  if (told) {
    const page = storyPageView(told, input.brand, deps.now?.() ?? new Date());
    if (page.what) add({ kind: "story", part: page.title, lines: [page.what] });
    for (const b of page.blocks) add({ kind: "story", part: b.head, lines: "numbers" in b ? b.numbers.map((n) => `${n.words}: ${n.display}`) : [b.text] });
  }
  const storyParts = sources.length - before;

  const approved = faq.filter(approvedAnswer);
  for (const q of approved) add({ kind: "faq", context: q.q, faqId: q.id, lines: [q.answer!] });

  // As the investor's room page says it: with Drive on, a file Drive last said is in the trash or gone is on its way, even while the connection can't be used.
  const view = roomView(room, undefined, { files: isRoomDriveEnabled() });
  const items = view.items.filter((i) => i.status !== "not_needed");
  if (items.length) add({ kind: "room", lines: items.map((i) => `${i.name}: ${readyForInvestors(i) ? ROOM_STATUS_WORDS.ready : ROOM_PAGE_WORDS.onItsWay}`) });

  let brandLines = 0;
  if (map?.state === "ok") {
    for (const key of BRAND_LINE_KEYS) {
      if (!input.lines.includes(key)) continue;
      const lines = clean(brandLinesOf(map.map, key, input.brand));
      if (!lines.length) continue;
      brandLines += 1;
      add({ kind: "brand", brandKey: key, lines });
    }
  }

  return {
    sources,
    deck: deck ? { docId: deck.docId, title: deck.title, n: deck.n, slides: deck.slides.length, sent: deck.sent } : null,
    faqAnswers: approved.length,
    faqDrafts: faq.filter((q) => !!q.answer?.trim() && q.answerBy === "vizzy").length,
    roomItems: items.length,
    brandLines,
    storyParts,
  };
}

/** Whether the brand map line has any words to give, for the panel's ticks. */
export async function brandLinesAvailable(ctx: TenantContext, deps: PackDeps = {}): Promise<BrandLineKey[]> {
  const read = await readBrandMap(ctx, deps.db).catch(() => null);
  if (read?.state !== "ok") return [];
  return BRAND_LINE_KEYS.filter((k) => clean(brandLinesOf(read.map, k, "")).length > 0);
}
