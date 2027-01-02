import { normalizeLocale } from "@/lib/i18n/locale";
import { formatMessage, getMessage, type MessageVars } from "@/lib/i18n/messages";

/**
 * The few words of a release that aren't the brand's own, in the language it is written in: its first
 * line, the quote marks, and "About Wrenfold Cycles" and "Press contact" at the end. They go out with
 * every copy, so a release in any language a brand can choose needs them (lines.test.ts). The message
 * catalog has them as `release.*` for the languages it is in, and the rest are here. Pure and client-safe.
 */

export type ReleaseLine = "lead" | "quote" | "said" | "about" | "contact";

/** A line that isn't here is the English one, which is then the same but for its words: “{words}”, and "{person}, {role}". */
const MORE: Readonly<Record<string, Pick<Record<ReleaseLine, string>, "about" | "contact"> & Partial<Record<ReleaseLine, string>>>> = {
  it: { about: "Informazioni su {name}", contact: "Contatti stampa", quote: "«{words}»" },
  pt: { about: "Sobre {name}", contact: "Contato para a imprensa" },
  nl: { about: "Over {name}", contact: "Perscontact" },
  pl: { about: "O firmie {name}", contact: "Kontakt dla mediów", quote: "„{words}”" },
  ro: { about: "Despre {name}", contact: "Contact pentru presă", quote: "„{words}”" },
  ru: { about: "О компании {name}", contact: "Контакты для СМИ", quote: "«{words}»" },
  uk: { about: "Про компанію {name}", contact: "Контакти для ЗМІ", quote: "«{words}»" },
  tr: { about: "{name} Hakkında", contact: "Basın İletişimi" },
  hi: { about: "{name} के बारे में", contact: "मीडिया संपर्क" },
  bn: { about: "{name} সম্পর্কে", contact: "মিডিয়া যোগাযোগ" },
  mr: { about: "{name} बद्दल", contact: "मीडिया संपर्क" },
  ta: { about: "{name} பற்றி", contact: "ஊடகத் தொடர்பு" },
  te: { about: "{name} గురించి", contact: "మీడియా సంప్రదింపులు" },
  th: { about: "เกี่ยวกับ {name}", contact: "ข้อมูลติดต่อสำหรับสื่อมวลชน" },
  vi: { about: "Về {name}", contact: "Liên hệ báo chí" },
  id: { about: "Tentang {name}", contact: "Kontak media" },
  ko: { about: "{name} 소개", contact: "언론 문의" },
  zh: { about: "关于{name}", contact: "媒体联系人", lead: "{place}，{date}。", said: "{person}，{role}" },
};

/** One of them, with what goes in it. Without `vars` it keeps its places for those: "About {name}". */
export function releaseLine(language: string, line: ReleaseLine, vars?: MessageVars): string {
  const own = MORE[normalizeLocale(language) ?? "en"]?.[line];
  return own ? formatMessage(own, vars) : getMessage(language, `release.${line}`, vars);
}
