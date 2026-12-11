import { z } from "zod";
import { TEXT_VERSION } from "@/lib/ontology/consent";
import type { SettingsItem, SettingsList } from "@/lib/types/settingsVersion";

/**
 * What people agree to (piece F3, CONSENT_WORDING_ENABLED): one statement per kind of form, set in
 * Settings › Sending, and an idea's own words over the brand's. The statements are one setting in
 * the settings log (`consent:wording`, kept in the log only), so every change is a version in
 * Settings › History and nothing is ever lost. Pure: client components and the server share it.
 *
 * A version id is what a sign-up keeps as proof, never the words:
 * - `d1.signup`, `d1.newsletter`, `d1.offers`: YouGrow's own words, edition 1. An edition's words
 *   never change; new default words are a new edition, and the old one stays here.
 * - `7`: the brand's own words, saved as version 7 of the setting. Each save changes one statement,
 *   so one version holds one statement's new words (`version` on the item is that rev).
 * `{brand}` and `{idea}` in the words are filled in with the names when they are shown.
 */

/** The setting's subject in the settings log. */
export const WORDING_SUBJECT = "consent:wording" as const;

/** The kinds of form: an idea's sign-up, a newsletter's, and the optional box for all of the brand's marketing. */
export const WORDING_KINDS = ["signup", "newsletter", "offers"] as const;
export type WordingKind = (typeof WORDING_KINDS)[number];

/** The statements a form shows as its own words (the offers box is a second, optional one). */
export type FormKind = Exclude<WordingKind, "offers">;

export const WORDING_LIMITS = { textChars: 300 } as const;

/** YouGrow's words, by edition. Never edit an edition: add the next one, so every proof still reads. */
export const DEFAULT_WORDING: Readonly<Record<number, Readonly<Record<WordingKind, string>>>> = {
  1: {
    signup: "Get early access and updates about {idea} from {brand} by email. Unsubscribe any time.",
    newsletter: "Get {idea} emails from {brand}. Unsubscribe any time.",
    offers: "Also email me news and offers from {brand}",
  },
};
export const DEFAULT_EDITION = 1;

/** The label each statement has on Settings › Sending and in History. */
export const WORDING_LABELS: Record<WordingKind, string> = {
  signup: "Idea sign-up",
  newsletter: "Newsletter sign-up",
  offers: "Offers tick box",
};

/**
 * One statement in the setting. `text` null: YouGrow's words (only the offers box keeps a row for
 * them, to hold `on`). `version`: the setting's rev that saved `text`. An archived statement is
 * not in use: the brand's words (an idea's) or YouGrow's (the brand's) apply again.
 */
export interface WordingItem extends SettingsItem {
  text: string | null;
  version: number | null;
  /** When these words were saved (the version's time), for "version 4 · 1 Dec". */
  since?: string | null;
  /** The offers box only: shown on forms. Off unless the brand turns it on (decision 6). */
  on?: boolean;
}
export type WordingSetting = SettingsList<WordingItem>;

/** An idea's own words: `idea:<campaignId>`. */
export const ideaKey = (campaignId: string) => `idea:${campaignId}`;
const IDEA_KEY = /^idea:([A-Za-z0-9_-]{1,128})$/;
export const ideaOfKey = (key: string): string | null => IDEA_KEY.exec(key)?.[1] ?? null;

/** YouGrow's words' version id for a kind, in the edition in use. */
export const defaultVersion = (kind: WordingKind, edition = DEFAULT_EDITION) => `d${edition}.${kind}`;

/** What a version id names: YouGrow's words of an edition and kind, a version of the brand's own, or neither. */
export type VersionRef = { by: "default"; edition: number; kind: WordingKind } | { by: "brand"; rev: number } | null;

export function parseVersion(version: string | null | undefined): VersionRef {
  if (!version) return null;
  const d = /^d(\d{1,4})\.(signup|newsletter|offers)$/.exec(version);
  if (d) return { by: "default", edition: Number(d[1]), kind: d[2] as WordingKind };
  // At most 6 digits, as every id kept (isVersionId): a phone number never reads as a version.
  if (/^[1-9]\d{0,5}$/.test(version)) return { by: "brand", rev: Number(version) };
  return null;
}

/** The words of one of YouGrow's editions, or null when there is no such edition. */
export function defaultWords(edition: number, kind: WordingKind): string | null {
  return DEFAULT_WORDING[edition]?.[kind] ?? null;
}

/** The kind of words an idea's form shows: a newsletter (Just a list) or an idea's sign-up. */
export function formKindOf(campaign: { idea?: { justAList?: boolean | null } | null } | null | undefined): FormKind {
  return campaign?.idea?.justAList ? "newsletter" : "signup";
}

/** `{brand}` and `{idea}` filled in, in one pass: a name with `$` or `{idea}` in it shows as typed. */
export function fillWords(text: string, names: { brand: string; idea: string }): string {
  return text.replace(/\{(brand|idea)\}/g, (_, k: "brand" | "idea") => names[k]);
}

const live = (items: readonly WordingItem[], key: string) => items.find((i) => i.key === key && !i.archivedAt) ?? null;

/** One statement as a form shows it: its words (before the names) and the version id kept as proof. */
export interface Statement {
  text: string;
  version: string;
  /** Whose words: YouGrow's, the brand's, or this idea's own. */
  by: "default" | "brand" | "idea";
}

/** The words an idea's form shows: its own, else the brand's for its kind, else YouGrow's. */
export function statementFor(setting: WordingSetting | null, campaignId: string, kind: FormKind): Statement {
  const items = setting?.items ?? [];
  const own = live(items, ideaKey(campaignId));
  if (own?.text && own.version) return { text: own.text, version: String(own.version), by: "idea" };
  const brand = live(items, kind);
  if (brand?.text && brand.version) return { text: brand.text, version: String(brand.version), by: "brand" };
  return { text: defaultWords(DEFAULT_EDITION, kind)!, version: defaultVersion(kind), by: "default" };
}

/** The offers box, while the brand has it on: its words and version. Null while it is off. */
export function offersFor(setting: WordingSetting | null): Statement | null {
  const box = live(setting?.items ?? [], "offers");
  if (!box?.on) return null;
  if (box.text && box.version) return { text: box.text, version: String(box.version), by: "brand" };
  return { text: defaultWords(DEFAULT_EDITION, "offers")!, version: defaultVersion("offers"), by: "default" };
}

/**
 * Which statements a version may name for a place: its kinds of YouGrow's words and its keys in the
 * setting. An idea's: an idea's or a newsletter's sign-up, or that idea's own words; all of the
 * brand's (the offers box): the box's alone. A version saved for another statement names no words
 * here, so it reads as one YouGrow doesn't have.
 */
export interface VersionMatch {
  kinds: readonly WordingKind[];
  keys: readonly string[];
}
export const ideaMatch = (campaignId: string): VersionMatch => ({ kinds: ["signup", "newsletter"], keys: ["signup", "newsletter", ideaKey(campaignId)] });
export const OFFERS_MATCH: VersionMatch = { kinds: ["offers"], keys: ["offers"] };

/** A statement's words in a version's whole setting (the snapshot of version `rev`), of the keys allowed, or null. */
export function textInVersion(snapshot: { items?: ReadonlyArray<Partial<WordingItem>> } | null | undefined, rev: number, keys: readonly string[]): string | null {
  const item = (snapshot?.items ?? []).find((i) => i.version === rev && typeof i.text === "string" && typeof i.key === "string" && keys.includes(i.key));
  return item?.text ?? null;
}

/** A statement as written: 1 to 300 characters on one line, the names as {brand} and {idea}. */
export const WordingTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(WORDING_LIMITS.textChars)
  .refine((v) => !/[\r\n]/.test(v), { message: "one line" })
  .refine((v) => !/[<>]/.test(v), { message: "no markup" });

/** A save from Settings › Sending or an idea's settings: one statement each time. */
export const WordingSaveSchema = z
  .object({
    /** `signup`, `newsletter`, `offers`, or `idea:<campaignId>`. */
    key: z.union([z.enum(WORDING_KINDS), z.string().regex(IDEA_KEY)]),
    baseRev: z.number().int().min(0),
    /** New words. */
    text: WordingTextSchema.optional(),
    /** The offers box: shown on forms or not. */
    on: z.boolean().optional(),
    /** Back to the brand's words (an idea) or YouGrow's (the brand's). */
    reset: z.literal(true).optional(),
  })
  .strict()
  .refine((v) => [v.text !== undefined, v.on !== undefined, v.reset === true].filter(Boolean).length === 1, { message: "one of text, on or reset" })
  .refine((v) => v.on === undefined || v.key === "offers", { message: "on is for the offers box" });
export type WordingSave = z.infer<typeof WordingSaveSchema>;

/**
 * The setting after one save, or why not: `unchanged` when nothing would change. `rev` is the version
 * this save makes; `label` the idea's name for its own words. Pure.
 */
export function applyWordingSave(setting: WordingSetting | null, save: WordingSave, rev: number, label: string, nowIso: string): { items: WordingItem[] } | "unchanged" {
  const items = (setting?.items ?? []).map((i) => ({ ...i }));
  const at = items.findIndex((i) => i.key === save.key);
  const was = at >= 0 ? items[at]! : null;
  if (save.reset) {
    if (!was || was.archivedAt || (save.key === "offers" && was.text === null)) return "unchanged";
    // The offers box keeps its row (it holds on): its words go back to YouGrow's.
    items[at] = save.key === "offers" ? { ...was, text: null, version: null, since: null } : { ...was, archivedAt: nowIso };
    return { items };
  }
  if (save.on !== undefined) {
    if ((was?.on ?? false) === save.on && !was?.archivedAt) return "unchanged";
    const next: WordingItem = { ...(was ?? { key: "offers", label: WORDING_LABELS.offers, text: null, version: null }), on: save.on, archivedAt: null };
    if (at >= 0) items[at] = next;
    else items.push(next);
    return { items };
  }
  const text = save.text!;
  if (was && !was.archivedAt && was.text === text) return "unchanged";
  const own = ideaOfKey(save.key) !== null;
  const named = own ? label : WORDING_LABELS[save.key as WordingKind];
  const base: WordingItem = was ?? { key: save.key, label: named, text: null, version: null, ...(save.key === "offers" ? { on: false } : {}) };
  // An idea's own words take its name as it is now; the brand's keep their fixed labels.
  const next: WordingItem = { ...base, label: own ? label : base.label, text, version: rev, since: nowIso, archivedAt: null };
  if (at >= 0) items[at] = next;
  else items.push(next);
  return { items };
}

/**
 * Whether a string can be kept as a version id at all (what every form sends is checked with it):
 * up to 40 letters, digits, dots, dashes or underscores, and never more than 6 digits alone, so it
 * can't carry an address or a phone number.
 */
export const isVersionId = (v: unknown): v is string => typeof v === "string" && TEXT_VERSION.test(v) && !/^\d{7,}$/.test(v);

/**
 * A version id a form sends, read so it never refuses the sign-up: a string of up to 40 letters,
 * digits, dots, dashes or underscores is kept; anything else reads as not sent.
 */
export const SentVersionSchema = z.preprocess((v) => (typeof v === "string" && isVersionId(v.trim()) ? v.trim() : undefined), z.string().optional());
