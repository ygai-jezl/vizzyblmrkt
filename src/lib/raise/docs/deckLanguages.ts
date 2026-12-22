import { brandLanguages } from "@/lib/i18n/languageReaders";
import { DEFAULT_LOCALE, normalizeLocale } from "@/lib/i18n/locale";
import type { Tenant } from "@/lib/types/tenant";
import { isRaiseDeckLanguagesEnabled } from "./flags";
import { deckLanguageName } from "./language";

/**
 * The languages New deck offers (RAISE_DECK_LANGUAGES_ENABLED): the brand's one list from Settings ›
 * Languages, its default first, and English always, since many founders raise from investors who
 * read English. Server only (the brand's list is read from its record).
 */

type LanguageConfig = Pick<Tenant, "defaultLocale" | "supportedLocales"> | null | undefined;

/** The codes a deck may be in, the brand's default first, English last when the brand doesn't list it. */
export function deckLanguagesFor(tenant: LanguageConfig): string[] {
  const list = brandLanguages(tenant);
  return list.includes(DEFAULT_LOCALE) ? list : [...list, DEFAULT_LOCALE];
}

export interface LanguageChoice {
  code: string;
  /** The English name Settings › Languages shows ("French"). */
  name: string;
  /** The brand's default language: New deck starts on it. */
  isDefault: boolean;
}

/**
 * What New deck's Language row offers: null while the switch is off or when the brand's only
 * language is English, so the form shows no row and every deck is English.
 */
export function deckLanguageChoices(tenant: LanguageConfig): LanguageChoice[] | null {
  if (!isRaiseDeckLanguagesEnabled()) return null;
  const codes = deckLanguagesFor(tenant);
  if (codes.length === 1 && codes[0] === DEFAULT_LOCALE) return null;
  const def = codes[0]!;
  return codes.map((code) => ({ code, name: deckLanguageName(code), isDefault: code === def }));
}

/**
 * The language a new deck is made in: English while the switch is off, whatever was sent. On, the
 * language sent (else the brand's default) when the brand offers it; anything else is refused with
 * the list, so a deck is never made in a language the brand didn't choose.
 */
export function pickDeckLanguage(tenant: LanguageConfig, raw: unknown): { ok: true; language: string } | { ok: false; offered: string[] } {
  // Off, whatever was sent is ignored, even something that isn't a language at all.
  if (!isRaiseDeckLanguagesEnabled()) return { ok: true, language: DEFAULT_LOCALE };
  const offered = deckLanguagesFor(tenant);
  const asked = typeof raw === "string" ? raw.trim().slice(0, 32) : raw;
  if (asked === undefined || asked === null || asked === "") return { ok: true, language: offered[0]! };
  const code = typeof asked === "string" ? normalizeLocale(asked) : null;
  return code && offered.includes(code) ? { ok: true, language: code } : { ok: false, offered };
}
