import type { AvailableMeasure, MeasureGap } from "@/lib/metrics/measureReader";
import { connectedSource, measureOf, type MeasureKey } from "@/lib/metrics/measures";
import { EVIDENCE_ITEMS, EVIDENCE_VERSION, reachesMonths, type BusinessKind, type EvidenceKey, type EvidenceResult, type EvidenceRow, type EvidenceState } from "./evidence";
import { heldWords } from "./numberWords";
import { isTypedAbout, type OutlineId, type SectionKey } from "./types";
import { BLOCK_NAME, EVIDENCE_TOPIC, EVIDENCE_WORDS, NEW_DECK_WORDS, WHERE_WORDS, orList } from "./words";

/**
 * What a deck's readers look for, as a person sees it (RAISE_NUMBERS_ENABLED): New deck's "What we
 * can show", a slide's Needs with their actions, the pick card and Vizzy's evidence rows. Built on
 * the server from resolveEvidence (evidence.ts) and what the brand holds; client code imports the
 * types only. Actions are an admin's: a member reads who to ask instead. Every link opens a page
 * that already exists: a tool's Listing, a connection to share or check, a launch, a product, or a
 * help section. Nothing here connects, shares or checks a tool.
 */

/** A button on a row. `href` opens in a new tab; the rest act on the deck. */
export interface EvidenceAction {
  kind: "connect" | "where" | "type" | "none" | "share" | "check" | "set_up";
  label: string;
  href?: string;
}

/** One tile on the pick card: a tool already connected first, then the ones this copy offers. */
export interface EvidenceTile {
  connectorId: string;
  name: string;
  href: string;
  state: "not_shared" | "failed" | "could";
  /** How it connects ("API token", "Sign in with Google"), when the server knows. */
  method?: string;
  /** What it would show a deck: "Monthly recurring revenue, revenue by month and paying customers". */
  shows: string;
}

/** What Type it fills in: which registry number it is, its unit, and whether it is a run of months. */
export interface TypeAs {
  about: MeasureKey;
  unit: "count" | "money" | "percent" | "share";
  series: boolean;
}

export interface EvidenceViewRow {
  key: EvidenceKey;
  section: SectionKey;
  label: string;
  /** The Needs words: "monthly recurring revenue". */
  ask: string;
  priority: "expected" | "helps";
  state: EvidenceState;
  /** Held: the number in words. Otherwise what to do, or "" when typing is all there is. */
  says: string;
  /** An admin's buttons; empty for a member and once it is held or typed. */
  actions: EvidenceAction[];
  /** A member's line in place of the buttons. */
  member?: string;
  /** The pick card's title, when Where does it live? can open. */
  where: string | null;
  tiles: EvidenceTile[];
  typeAs: TypeAs | null;
  /** New deck lists it under To add: expected and missing, or a connected tool only needs sharing or checking. */
  toAdd: boolean;
}

/** Words a deck needs that no number gives: a lender's trading date and own money (MISSING_WORDS). */
export interface WordNeed {
  label: string;
  says: string;
}

export interface EvidenceView {
  version: typeof EVIDENCE_VERSION;
  outline: OutlineId;
  kind: BusinessKind;
  rows: EvidenceViewRow[];
  /** Items held or typed, and items to add, each counted once. */
  ready: number;
  toAdd: number;
  /** A lender pack's words to add after the draft, counted in toAdd. */
  words: WordNeed[];
  /** Numbers held that no slide leads with, in words, at most 4. */
  alsoHeld: string[];
  /** Every number held that a slide can ask for, in words, by key and launch or product: Insert a number shows them. */
  held: Array<{ key: MeasureKey; subjectId?: string; words: string }>;
}

/** A tool already connected that only needs sharing or checking: New deck lists it even when it only helps. */
const NOW_STATES: ReadonlySet<EvidenceState> = new Set(["not_shared", "failed"]);

/** Items a person types as a run of months. */
const SERIES_ITEMS: ReadonlySet<EvidenceKey> = new Set(["monthly_revenue", "forecast"]);

/** The links a "nothing yet" row can follow. */
const SET_UP: Partial<Record<MeasureGap, { label: string; href: string }>> = {
  no_launch: { label: EVIDENCE_WORDS.action.startLaunch, href: "/admin/launches/new" },
  no_product: { label: EVIDENCE_WORDS.action.connectProduct, href: "/admin/products" },
  no_activity_date: { label: EVIDENCE_WORDS.action.howToSend, href: "/help/connect-your-product#active-people" },
  no_steps: { label: EVIDENCE_WORDS.action.howToSteps, href: "/help/connect-your-product#learn" },
};

const SET_UP_SAYS: Partial<Record<MeasureGap, string>> = {
  no_launch: EVIDENCE_WORDS.setUp.no_launch,
  no_product: EVIDENCE_WORDS.setUp.no_product,
  no_activity_date: EVIDENCE_WORDS.setUp.no_activity_date,
  no_steps: EVIDENCE_WORDS.setUp.no_steps,
};

/** Whether a tool could ever give this item: one of its numbers has a connected way in. */
export const toolCanGive = (key: EvidenceKey) => EVIDENCE_ITEMS[key].measures.some((m) => connectedSource(measureOf(m)) !== null);

/** The first number of the item a person may type, with its unit. */
export function typeAsOf(key: EvidenceKey): TypeAs | null {
  const about = EVIDENCE_ITEMS[key].measures.find((m) => isTypedAbout(m));
  if (!about) return null;
  const u = measureOf(about).unit;
  return { about, unit: u === "change" ? "percent" : u, series: SERIES_ITEMS.has(key) };
}

/** Sales, for a shop and every lender; revenue otherwise. */
const salesVoice = (outline: OutlineId, kind: BusinessKind) => outline === "lender_loan" || kind === "shop";

/** The pick card's title for an item a tool could give, else null. */
export function whereTitle(key: EvidenceKey, outline: OutlineId, kind: BusinessKind): string | null {
  if (!toolCanGive(key)) return null;
  if (key === "monthly_revenue" && salesVoice(outline, kind)) return WHERE_WORDS.sales;
  return WHERE_WORDS.title[key] ?? null;
}

/** The numbers a tool would give a deck, from every measure it could read: "Monthly recurring revenue and paying customers". */
function toolShows(connectorId: string, measures: readonly AvailableMeasure[]): string {
  const names = new Set<string>();
  for (const a of measures) {
    const c = a.coverage;
    const gives = c && (c.state === "not_connected" ? c.could.some((t) => t.connectorId === connectorId) : c.state !== "measured" && c.connectorId === connectorId);
    const n = BLOCK_NAME[a.key];
    if (gives && typeof n === "string") names.add(n);
  }
  const list = [...names].map((n, i) => (i ? n.charAt(0).toLowerCase() + n.slice(1) : n));
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/**
 * Tools for the pick card: connected but not shared or broken first, then those this copy offers,
 * at most 3. A tool counts only when its number reaches the months the slide needs (a lender's 12).
 */
function tilesOf(row: Pick<EvidenceRow, "key" | "months">, measures: readonly AvailableMeasure[], methodOf?: (connectorId: string) => string | null): EvidenceTile[] {
  const wanted = new Set<MeasureKey>(EVIDENCE_ITEMS[row.key].measures.filter((m) => reachesMonths(m, row.months)));
  const mine: Array<Omit<EvidenceTile, "shows">> = [];
  const could: Array<Omit<EvidenceTile, "shows">> = [];
  for (const a of measures) {
    if (!wanted.has(a.key) || !a.coverage) continue;
    const c = a.coverage;
    if (c.state === "not_shared" || c.state === "failed") mine.push({ connectorId: c.connectorId, name: c.connector, href: c.href, state: c.state });
    else if (c.state === "not_connected") for (const t of c.could) could.push({ connectorId: t.connectorId, name: t.name, href: t.href, state: "could" });
  }
  const out: EvidenceTile[] = [];
  for (const t of [...mine, ...could]) {
    if (out.some((x) => x.connectorId === t.connectorId) || out.length >= 3) continue;
    const method = methodOf?.(t.connectorId);
    out.push({ ...t, ...(method ? { method } : {}), shows: toolShows(t.connectorId, measures) });
  }
  return out;
}

function saysOf(row: EvidenceRow, outline: OutlineId, kind: BusinessKind, now: Date): string {
  switch (row.state) {
    case "held": {
      const first = row.offered.find((a) => a.key === row.measure) ?? row.offered[0];
      return first ? heldWords(first, now) : "";
    }
    case "typed":
      return EVIDENCE_WORDS.typed;
    case "failed":
      return EVIDENCE_WORDS.checkTo(row.connection!.connector, row.ask);
    case "not_shared":
      return EVIDENCE_WORDS.shareTo(row.connection!.connector, row.ask);
    case "not_connected":
      return EVIDENCE_WORDS.connectTo(orList((row.tools ?? []).map((t) => t.name)), row.ask);
    case "not_set_up":
      return (row.why && SET_UP_SAYS[row.why]) || EVIDENCE_WORDS.setUp.other;
    case "type_only": {
      if (outline === "lender_loan" && row.key === "monthly_revenue") return EVIDENCE_WORDS.lenderMonths;
      const topic = EVIDENCE_TOPIC[row.key];
      if (!topic || !toolCanGive(row.key)) return "";
      return EVIDENCE_WORDS.nothingReads(salesVoice(outline, kind) && topic.sales ? topic.sales : topic.any);
    }
  }
}

function actionsOf(row: EvidenceRow, where: string | null, typeAs: TypeAs | null): EvidenceAction[] {
  const type: EvidenceAction[] = typeAs ? [{ kind: "type", label: typeAs.series ? EVIDENCE_WORDS.action.typeThem : EVIDENCE_WORDS.action.typeIt }] : [];
  const none: EvidenceAction[] = row.key === "debts" ? [{ kind: "none", label: EVIDENCE_WORDS.action.none }] : [];
  const whereBtn: EvidenceAction[] = where ? [{ kind: "where", label: typeAs?.series ? EVIDENCE_WORDS.action.whereMany : EVIDENCE_WORDS.action.where }] : [];
  switch (row.state) {
    case "held":
    case "typed":
      return [];
    case "not_shared":
      return [{ kind: "share", label: EVIDENCE_WORDS.action.share(row.connection!.connector), href: row.connection!.href }];
    case "failed":
      return [{ kind: "check", label: EVIDENCE_WORDS.action.check(row.connection!.connector), href: row.connection!.href }];
    case "not_connected": {
      const tools = row.tools ?? [];
      const one = tools.length === 1 ? tools[0]! : null;
      return [...(one ? [{ kind: "connect" as const, label: EVIDENCE_WORDS.action.connect(one.name), href: one.href }] : whereBtn), ...type, ...none];
    }
    case "not_set_up": {
      const link = row.why ? SET_UP[row.why] : undefined;
      return [...(link ? [{ kind: "set_up" as const, ...link }] : []), ...type, ...none];
    }
    case "type_only":
      return [...whereBtn, ...type, ...none];
  }
}

export interface ViewOptions {
  now: Date;
  /** An admin: the buttons. A member reads who to ask instead. */
  canEdit: boolean;
  /** How a connector connects, in words (the server looks it up in the offered connectors). */
  methodOf?: (connectorId: string) => string | null;
}

/** Every row a deck wants, with its words and actions, and the counts New deck shows. */
export function evidenceView(result: EvidenceResult, measures: readonly AvailableMeasure[], opts: ViewOptions): EvidenceView {
  const rows: EvidenceViewRow[] = result.rows.map((row) => {
    const where = row.state === "held" || row.state === "typed" ? null : whereTitle(row.key, result.outline, result.kind);
    const typeAs = typeAsOf(row.key);
    const actions = actionsOf(row, where, typeAs);
    const missing = row.state !== "held" && row.state !== "typed";
    return {
      key: row.key,
      section: row.section,
      label: row.label,
      ask: row.ask,
      priority: row.priority,
      state: row.state,
      says: saysOf(row, result.outline, result.kind, opts.now),
      actions: opts.canEdit ? actions : [],
      ...(!opts.canEdit && missing && actions.length
        ? { member: row.state === "not_shared" ? EVIDENCE_WORDS.member.share : row.state === "failed" ? EVIDENCE_WORDS.member.check : EVIDENCE_WORDS.member.add }
        : {}),
      where,
      tiles: where ? tilesOf(row, measures, opts.methodOf) : [],
      typeAs,
      toAdd: missing && (row.priority === "expected" || NOW_STATES.has(row.state)),
    };
  });
  const ready = new Set(rows.filter((r) => r.state === "held" || r.state === "typed").map((r) => r.key));
  const toAdd = new Set(rows.filter((r) => r.toAdd && !ready.has(r.key)).map((r) => r.key));
  const words = result.outline === "lender_loan" ? [...NEW_DECK_WORDS.lenderWords] : [];
  return {
    version: result.version,
    outline: result.outline,
    kind: result.kind,
    rows,
    ready: ready.size,
    toAdd: toAdd.size + words.length,
    words,
    alsoHeld: result.alsoHeld.slice(0, 4).map((a) => heldWords(a, opts.now)),
    held: heldNumbers(result, opts.now),
  };
}

/** Each number a slide can ask for that the brand holds now, once, in words. */
function heldNumbers(result: EvidenceResult, now: Date): EvidenceView["held"] {
  const out: EvidenceView["held"] = [];
  const seen = new Set<string>();
  for (const a of [...result.rows.flatMap((r) => r.offered), ...result.alsoHeld]) {
    const k = `${a.key}|${a.value.subject?.id ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ key: a.key, ...(a.value.subject ? { subjectId: a.value.subject.id } : {}), words: heldWords(a, now) });
  }
  return out;
}

/** One row per item, its first place in the outline: what New deck lists. */
export function uniqueRows(view: EvidenceView): EvidenceViewRow[] {
  const seen = new Set<EvidenceKey>();
  return view.rows.filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)));
}
