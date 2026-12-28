import { NOTES_REST_DEFAULTS, type BrandNote, type NotesRestRules, type NoteUse } from "@/lib/types/brandNote";

/**
 * Whether a note rests (BRAND_NOTES_REST_ENABLED): the match leaves a resting note out of an
 * article by itself, and a person may still add it. It rests when it is used up (written into
 * `maxUses` articles, counting the undated ones in `usedBy` from before dates were kept), when an
 * article was written with it in the last `restDays`, or when another article's draft took it in
 * that time and hasn't been written yet. The article asking never counts against itself.
 *
 * With NOTES_REMOVED_REST_ENABLED on (`takenOut` in the rules, Work task 54) it also rests once a
 * person took it out of that many articles since one was last written with it and kept it: no end
 * date, until a person puts it in an article again. Every such article is counted once, however
 * often the note was taken out of it. Pure + client-safe.
 */

export type RestReason = "used_up" | "taken_out" | "recent" | "held";

export interface NoteRestState {
  /** Articles written with it, the one asking left out. */
  written: number;
  /** The newest dated use an article was written with (the one asking left out). */
  last: NoteUse | null;
  /** Why it rests, or null when it is ready to go in. */
  reason: RestReason | null;
  /** When the rest ends (ISO), for `recent` and `held`. */
  until: string | null;
  /** The article behind the reason: the last one written with it, or the draft holding it. */
  by: NoteUse | null;
  /** How many articles a person took it out of, for `taken_out`. */
  takenOut?: number;
}

const DAY = 86_400_000;
const time = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

/** A note's dated uses, one per article (the newest wins). */
export function usesOf(note: Pick<BrandNote, "uses">): NoteUse[] {
  const byRef = new Map<string, NoteUse>();
  for (const u of Array.isArray(note.uses) ? note.uses : []) {
    if (!u || typeof u.ref !== "string" || typeof u.at !== "string") continue;
    const had = byRef.get(u.ref);
    if (!had || time(u.at) >= time(had.at)) byRef.set(u.ref, u);
  }
  return [...byRef.values()];
}

/**
 * The articles a person took a note out of since one was last written with it and kept it, the one
 * asking left out. Any such use counts, the asking article's too: the note proved wanted. An article
 * written with it before a person took it out of that same article says nothing for it: the writer
 * put it in, and the person turned it down. Pure.
 */
function takenOutSince(note: Pick<BrandNote, "uses" | "takenOutOf">, articleRef?: string): number {
  const out = (Array.isArray(note.takenOutOf) ? note.takenOutOf : []).filter(Boolean);
  const kept = usesOf(note).filter((u) => u.written && !out.some((t) => t.ref === u.ref && time(t.at) >= time(u.at)));
  const used = Math.max(0, ...kept.map((u) => time(u.at)));
  return new Set(out.filter((t) => t.ref !== articleRef && time(t.at) > used).map((t) => t.ref)).size;
}

export function noteRest(
  note: Pick<BrandNote, "uses" | "usedBy" | "takenOutOf">,
  settings: Partial<NotesRestRules> | null | undefined,
  now: Date,
  articleRef?: string,
): NoteRestState {
  const restDays = settings?.restDays ?? NOTES_REST_DEFAULTS.restDays;
  const maxUses = settings?.maxUses ?? NOTES_REST_DEFAULTS.maxUses;
  const others = usesOf(note).filter((u) => u.ref !== articleRef);
  const written = others.filter((u) => u.written);
  const refs = new Set([...written.map((u) => u.ref), ...(Array.isArray(note.usedBy) ? note.usedBy : [])]);
  if (articleRef) refs.delete(articleRef);
  const last = written.reduce<NoteUse | null>((a, u) => (!a || time(u.at) > time(a.at) ? u : a), null);
  const base = { written: refs.size, last };

  // The two with no end first, so a note never reads as resting until a day it won't wake on.
  if (refs.size >= maxUses) return { ...base, reason: "used_up", until: null, by: last };
  const takenOut = settings?.takenOut ? takenOutSince(note, articleRef) : 0;
  if (settings?.takenOut && takenOut >= settings.takenOut) return { ...base, reason: "taken_out", until: null, by: null, takenOut };
  const ends = (u: NoteUse) => time(u.at) + restDays * DAY;
  if (last && ends(last) > now.getTime()) return { ...base, reason: "recent", until: new Date(ends(last)).toISOString(), by: last };
  const held = others
    .filter((u) => !u.written && ends(u) > now.getTime())
    .reduce<NoteUse | null>((a, u) => (!a || time(u.at) > time(a.at) ? u : a), null);
  if (held) return { ...base, reason: "held", until: new Date(ends(held)).toISOString(), by: held };
  return { ...base, reason: null, until: null, by: null };
}

/** Why a note rests for `taken_out`, the same words on What we've seen and in an article's brief. */
export const tookItOut = (articles: number): string => `Your team took it out of ${articles} ${articles === 1 ? "article" : "articles"}`;

const DAY_MONTH = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const DAY_MONTH_YEAR = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * A use's date as people read it ("23 Oct"), with the year when it isn't the year of `ref` (when
 * the notes were looked at, or the page drawn). The same on the server and in the browser.
 */
export function restDate(iso: string | null | undefined, ref?: string | null): string {
  const t = Date.parse(iso ?? "");
  if (Number.isNaN(t)) return "";
  const r = Date.parse(ref ?? "");
  const sameYear = !Number.isNaN(r) && new Date(t).getUTCFullYear() === new Date(r).getUTCFullYear();
  return (sameYear ? DAY_MONTH : DAY_MONTH_YEAR).format(t);
}
