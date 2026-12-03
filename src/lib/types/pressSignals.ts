/**
 * What the press tells a brand (PUBLISHERS_ENABLED), one record per brand in `press_signals`
 * (`ps_<tenantId>`, regional, beside its publishers). Today it holds Suggested publishers
 * (PUBLISHER_SUGGEST_ENABLED): up to 10 independent sites the brand could watch, each with the
 * evidence for it, worked out again once a week (sooner when its sources change, and daily while
 * none are found), and the newest 50 sites a person dismissed, which are never suggested again.
 * Later pieces add their own fields to the same record.
 *
 * Every field is read leniently (parsePressSignals): an item that doesn't read is dropped, never the
 * whole record, and fields this copy doesn't know are left alone, since every write names only the
 * fields it sets. Nothing here is a person's data: public sites, their names and counts.
 */

export const PRESS_SIGNAL_LIMITS = {
  /** Suggested publishers kept at most. */
  SUGGESTIONS: 10,
  /** Dismissed sites kept at most, newest first. */
  DISMISSED: 50,
  /** Evidence lines per suggestion at most. */
  EVIDENCE: 4,
  /** A suggestion's name, like a publisher's: one line, 80 characters at most. */
  NAME: 80,
  /** A registrable domain's length at most. */
  SITE: 253,
  /** The address to watch (an https origin) at most. */
  ADDRESS: 300,
  /** An evidence line's words at most. */
  TEXT: 200,
  /** The sources key's length at most. */
  SOURCES_KEY: 64,
} as const;

/** Where a suggestion's evidence came from. */
export const SUGGESTION_EVIDENCE_KINDS = ["ai_answers", "google", "not_competitor"] as const;
export type SuggestionEvidenceKind = (typeof SUGGESTION_EVIDENCE_KINDS)[number];

/** One line of evidence: its source, its number and the words shown for it. */
export interface SuggestionEvidence {
  kind: SuggestionEvidenceKind;
  /** Citations (ai_answers), questions (google), or 1 (not_competitor). */
  count: number;
  /** "AI answers cite it 9 times for your monitored prompts". */
  text: string;
}

/** One suggested publisher. */
export interface PublisherSuggestion {
  /** Its registrable domain ("news.example.com" → "example.com"): what is compared and dismissed. */
  site: string;
  name: string;
  /** The https origin pressed Watch starts watching ("https://www.example.com"). */
  address: string;
  evidence: SuggestionEvidence[];
  /** Its rank, higher first: AI answers citations, then Google questions, then Not a competitor. */
  score: number;
}

/** A site a person dismissed, and when. */
export interface DismissedSite {
  site: string;
  at: string;
}

export interface PressSignals {
  id: string;
  tenantId: string;
  /** Highest score first, at most SUGGESTIONS. */
  suggestions: PublisherSuggestion[];
  /** Newest first, at most DISMISSED, each site once. */
  dismissed: DismissedSite[];
  /** When the suggestions were last worked out in full; null before the first time. */
  computedAt: string | null;
  /**
   * Set when the last run was short (AI answers or the brand strategy couldn't be read): it is tried
   * again then, a day on for the first 3 in a row and a week on after that. Null after a full run.
   */
  retryAt: string | null;
  /** Short runs in a row since the last full one (0 after a full run). */
  retries: number;
  /** When a run last failed before saving anything: the next waits a day. Null after a run saves. */
  attemptedAt: string | null;
  /**
   * A short key of the sources that can change mid-week, as they were when the suggestions were
   * last saved (suggest.ts sourcesKeyOf): the connections AI answers are read from and the sites
   * marked Not a competitor. One that differs now makes the brand due. Null on a record saved
   * before it was kept, which is never taken as changed (its next run keeps one).
   */
  sourcesKey: string | null;
  updatedAt: string;
}

/** The brand's one record. */
export const pressSignalsId = (tenantId: string): string => `ps_${tenantId}`;

/** A registrable domain as stored: lower case labels joined by dots, the last starting with a letter (never an IP). */
const SITE = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/;
export const isStoredSite = (v: unknown): v is string => typeof v === "string" && SITE.test(v);

const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const isTime = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v));

/** One evidence line, or null when it doesn't read. */
export function parseEvidence(raw: unknown): SuggestionEvidence | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!(SUGGESTION_EVIDENCE_KINDS as readonly unknown[]).includes(r.kind)) return null;
  const text = line(r.text, PRESS_SIGNAL_LIMITS.TEXT);
  if (!text) return null;
  return { kind: r.kind as SuggestionEvidenceKind, count: count(r.count), text };
}

/** One suggestion, or null when it has no site, no https address or no evidence. */
export function parseSuggestion(raw: unknown): PublisherSuggestion | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isStoredSite(r.site)) return null;
  const address = typeof r.address === "string" && /^https:\/\/[^/\s]+\/?$/.test(r.address) && r.address.length <= PRESS_SIGNAL_LIMITS.ADDRESS ? r.address : "";
  if (!address) return null;
  const evidence = (Array.isArray(r.evidence) ? r.evidence : [])
    .map(parseEvidence)
    .filter((e): e is SuggestionEvidence => e !== null)
    .slice(0, PRESS_SIGNAL_LIMITS.EVIDENCE);
  if (!evidence.length) return null;
  return {
    site: r.site,
    name: line(r.name, PRESS_SIGNAL_LIMITS.NAME) || r.site,
    address,
    evidence,
    score: typeof r.score === "number" && Number.isFinite(r.score) && r.score > 0 ? r.score : 0,
  };
}

/** Suggestions as stored: those that read, each site once, highest score first, at most SUGGESTIONS. Pure. */
export function suggestionsOf(raw: unknown): PublisherSuggestion[] {
  const seen = new Set<string>();
  const out: PublisherSuggestion[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const s = parseSuggestion(item);
    if (!s || seen.has(s.site)) continue;
    seen.add(s.site);
    out.push(s);
  }
  return out.sort((a, b) => b.score - a.score || a.site.localeCompare(b.site)).slice(0, PRESS_SIGNAL_LIMITS.SUGGESTIONS);
}

/** Dismissed sites as stored: those that read, each site once (its newest), newest first, at most DISMISSED. Pure. */
export function dismissedOf(raw: unknown): DismissedSite[] {
  const seen = new Set<string>();
  const out: DismissedSite[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (!isStoredSite(r.site) || seen.has(r.site)) continue;
    seen.add(r.site);
    out.push({ site: r.site, at: isTime(r.at) ? r.at : "" });
  }
  return out.slice(0, PRESS_SIGNAL_LIMITS.DISMISSED);
}

/** The stored record, read leniently: null only when it isn't one (no id or tenant). */
export function parsePressSignals(raw: unknown): PressSignals | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.tenantId !== "string") return null;
  return {
    id: r.id,
    tenantId: r.tenantId,
    suggestions: suggestionsOf(r.suggestions),
    dismissed: dismissedOf(r.dismissed),
    computedAt: isTime(r.computedAt) ? r.computedAt : null,
    retryAt: isTime(r.retryAt) ? r.retryAt : null,
    retries: count(r.retries),
    attemptedAt: isTime(r.attemptedAt) ? r.attemptedAt : null,
    sourcesKey: typeof r.sourcesKey === "string" && r.sourcesKey.length > 0 && r.sourcesKey.length <= PRESS_SIGNAL_LIMITS.SOURCES_KEY ? r.sourcesKey : null,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt.slice(0, 40) : "",
  };
}

/** A suggestion as the Publishers tab shows it. */
export interface SuggestionView {
  site: string;
  name: string;
  address: string;
  evidence: SuggestionEvidence[];
  /** The brand marked it Not a competitor: its button reads Watch as a publisher. */
  notCompetitor: boolean;
}
