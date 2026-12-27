import { describe, expect, it } from "vitest";
import { chartGeometry, chartSource } from "./chartGeometry";
import { deckChecks, figuresInLanguage, uncheckedNotes } from "./checks";
import {
  deckDir,
  deckLanguage,
  deckLanguageName,
  isEnglishDeck,
  joinInLanguage,
  NOTES_NUMBERS_UNREAD,
  readsNotesNumbers,
  scriptFontFor,
  wordsInLanguage,
} from "./language";
import { interText, pictureGeometry } from "./slides/DeckChartImage";
import { NOW, block, preSeedSlides } from "./testing/fixtures";
import { captionWords, countWords, dayWords, footerWords, formatMoney, formatNumber, formatValue, labelWords, lenderHeads, periodWordsFor } from "./text";
import type { Slide } from "./types";
import { CHECK_WORDS, SECTION_LABEL } from "./words";

/**
 * Decks in the brand's language (RAISE_DECK_LANGUAGES_ENABLED): what the server fills in a deck that
 * isn't in English, and which checks run in which language. English stays exactly as it was. Made up
 * brands and numbers only.
 */

/** Intl puts a narrow or plain no-break space between groups and before a currency: compared as a space. */
const spaced = (s: string) => s.replace(/[  ]/g, " ");
/** Built from its code point, so no literal dash sits in the source. */
const EM_DASH = String.fromCharCode(0x2014);

describe("a deck's language", () => {
  it("is English when it has none or one YouGrow doesn't offer, and knows its name and direction", () => {
    for (const raw of [undefined, null, "", "xx", "en"]) expect(deckLanguage(raw)).toBe("en");
    expect(deckLanguage("fr")).toBe("fr");
    expect(isEnglishDeck(undefined) && isEnglishDeck("en") && !isEnglishDeck("ja")).toBe(true);
    expect(deckDir("ar")).toBe("rtl");
    expect(deckDir("fr")).toBe("ltr");
    expect(deckDir(undefined)).toBe("ltr");
    expect(deckLanguageName("ja")).toBe("Japanese");
  });

  it("counts words the way each language writes them", () => {
    // Japanese and Thai have no spaces between words: split on spaces, a whole line is one word.
    expect("在庫を数えるのに日曜日が丸一日かかります".split(/\s+/).length).toBe(1);
    expect(wordsInLanguage("在庫を数えるのに日曜日が丸一日かかります", "ja")).toBeGreaterThan(5);
    expect(wordsInLanguage("เจ้าของร้านใช้เวลาทั้งวันนับสต็อก", "th")).toBeGreaterThan(4);
    expect(countWords("Les commerçants perdent un dimanche", "fr")).toBe(5);
    // English is counted as it always was.
    expect(countWords("Shop owners lose a day", "en")).toBe(countWords("Shop owners lose a day"));
  });

  it("joins a label with the language's own comma", () => {
    expect(joinInLanguage(["Stripe", "26 nov."], "fr")).toBe("Stripe, 26 nov.");
    expect(joinInLanguage(["Stripe", "11月26日"], "ja")).toBe("Stripe、11月26日");
    expect(joinInLanguage(["Stripe", "x"], "ar")).toBe("Stripe، x");
    expect(joinInLanguage(["", "26 nov."], "fr")).toBe("26 nov.");
  });

  it("names the Noto family for a script most brand fonts lack, and none for Latin or Cyrillic", () => {
    expect(scriptFontFor("ja")).toBe("Noto Sans JP");
    expect(scriptFontFor("ar")).toBe("Noto Sans Arabic");
    expect(scriptFontFor("hi")).toBe(scriptFontFor("mr"));
    for (const lang of ["en", "fr", "de", "ru", "vi", undefined]) expect(scriptFontFor(lang)).toBeNull();
  });
});

describe("numbers and dates in a deck's language", () => {
  it("formats money as the language does, and English exactly as before", () => {
    expect(spaced(formatMoney(1_500_000, "EUR", "de"))).toBe("1.500.000 €");
    expect(spaced(formatMoney(1_500_000, "EUR", "fr"))).toBe("1 500 000 €");
    expect(formatMoney(1_500_000, "EUR", "ja")).toBe("€1,500,000");
    expect(formatMoney(1_500_000, "EUR", "en")).toBe(formatMoney(1_500_000, "EUR"));
    expect(formatNumber(4310, undefined, "en")).toBe("4,310");
    expect(spaced(formatNumber(4310, undefined, "fr"))).toBe("4 310");
  });

  it("writes a value's sign, share and per in the language, with no English words", () => {
    expect(spaced(formatValue({ value: 18, unit: "percent" }, "fr"))).toBe("+18 %");
    expect(spaced(formatValue({ value: 41.2, unit: "share" }, "fr"))).toBe("41 %");
    expect(spaced(formatValue({ value: 3.1, unit: "share" }, "fr"))).toBe("3,1 %");
    expect(formatValue({ value: 3.1, unit: "share" }, "ja")).toBe("3.1%");
    expect(spaced(formatValue({ value: 3.1, unit: "percent" }, "fr"))).toBe("+3 %");
    // French names the pound as its own rules do ("£GB"), so it is never taken for another.
    expect(spaced(formatValue({ value: 14_200, unit: "money", currency: "GBP", per: "month" }, "fr"))).toBe("14 200 £GB/mois");
    expect(formatValue({ value: 0, unit: "money", currency: "GBP", none: true }, "de")).toBe("0");
    expect(formatValue({ value: 14_200, unit: "money", currency: "GBP", per: "month" })).toBe("£14,200 a month");
  });

  it("gives periods and days in the language, and English as before", () => {
    expect(spaced(periodWordsFor(12, NOW.toISOString(), NOW, "fr"))).toBe("12 semaines, 26 nov.");
    expect(periodWordsFor(12, NOW.toISOString(), NOW, "de")).toMatch(/^12 Wochen, 26\. Nov\.?$/);
    expect(periodWordsFor(12, NOW.toISOString(), NOW, "en")).toBe("12 weeks to 26 Nov");
    expect(dayWords(NOW.toISOString(), NOW, "ja")).toBe("11月26日");
  });

  it("labels where a number came from without English words", () => {
    const b = block({ source: { kind: "connected", connector: "Stripe" } });
    expect(labelWords(b, NOW, "fr")).toBe("Stripe, 26 nov.");
    expect(labelWords(block(), NOW, "fr")).toBe("YouGrow, 26 nov.");
    expect(labelWords(block({ source: { kind: "typed", typedBy: "usr_a" } }), NOW, "fr")).toBe("26 nov.");
    expect(labelWords(b, NOW)).toBe(labelWords(b, NOW, "en"));
  });

  it("captions a number with its name and period, leaving out a name the deck has none for", () => {
    expect(captionWords({ name: "Inscriptions", periodWords: "12 semaines, 26 nov." }, "fr")).toBe("Inscriptions, 12 semaines, 26 nov.");
    expect(captionWords({ name: "", periodWords: "12 semaines, 26 nov." }, "fr")).toBe("12 semaines, 26 nov.");
    expect(captionWords({ name: "Sign-ups", periodWords: "12 weeks to 26 Nov" })).toBe("Sign-ups, 12 weeks to 26 Nov");
  });

  it("writes the footer and a lender pack's headings in the language, never in English", () => {
    expect(footerWords(4, NOW.toISOString(), NOW)).toBe("Version 4, 26 Nov");
    expect(footerWords(4, NOW.toISOString(), NOW, "fr")).toBe("v4, 26 nov.");
    expect(lenderHeads()).toEqual({ useOfFunds: SECTION_LABEL.use_of_funds, repayment: SECTION_LABEL.repayment });
    expect(lenderHeads("fr", { useOfFunds: "À quoi sert l'argent", repayment: "Comment il est remboursé" })).toEqual({ useOfFunds: "À quoi sert l'argent", repayment: "Comment il est remboursé" });
    expect(lenderHeads("fr", null)).toEqual({ useOfFunds: "", repayment: "" });
  });
});

describe("checks in a deck's language", () => {
  const deckIn = (i: number, s: Partial<Slide>): Slide[] => {
    const d = preSeedSlides();
    d[i] = { ...d[i]!, ...s };
    return d;
  };
  const codes = (slides: Slide[], language: string) => deckChecks({ audience: "investor", slides, language }).map((c) => c.code);

  it("reads a figure written the language's way, and matches notes to a block in any of its readings", () => {
    expect(figuresInLanguage("Wir haben 1,5 Mio. € gesammelt", "de")).toEqual([{ text: "1,5 Mio. €", values: [1_500_000] }]);
    const money = block({ meaning: "typed", unit: "money", currency: "EUR", value: 1_500_000, display: "1.500.000 €" });
    const d = deckIn(3, { headline: "{{mb_aaaaaaaa}} Umsatz im letzten Jahr", blocks: [money], notes: "Im letzten Jahr waren es 1,5 Mio. € Umsatz." });
    expect(codes(d, "de")).not.toContain("number_in_notes");
    const off = deckIn(3, { headline: "{{mb_aaaaaaaa}} Umsatz im letzten Jahr", blocks: [money], notes: "Im letzten Jahr waren es 2,5 Mio. € Umsatz." });
    expect(deckChecks({ audience: "investor", slides: off, language: "de" }).filter((c) => c.code === "number_in_notes").map((c) => c.message)).toEqual([CHECK_WORDS.number_in_notes("2,5 Mio. €")]);
  });

  it("doesn't take a figure inside a word or a ratio for a number, in a spaced script", () => {
    expect(figuresInLanguage("Une plateforme B2B pour le Q3, ouverte 24/7", "fr")).toEqual([]);
    expect(figuresInLanguage("Für COVID19 und K8s", "de")).toEqual([]);
    expect(codes(deckIn(1, { headline: "Une plateforme B2B pour les petites boutiques" }), "fr")).not.toContain("number_no_source");
    expect(figuresInLanguage("Nous avons 320 boutiques", "fr").map((f) => f.text)).toEqual(["320"]);
    expect(figuresInLanguage("毎週6時間", "ja").map((f) => f.text)).toEqual(["6"]);
    expect(figuresInLanguage("1 500 000 £GB levés", "fr").map((f) => f.values)).not.toEqual([]);
  });

  it("sees a figure typed into a slide in any language, but not a year", () => {
    const d = deckIn(1, { headline: "店主は毎週6時間を在庫に使っています" });
    expect(codes(d, "ja")).toContain("number_no_source");
    expect(codes(deckIn(1, { headline: "Depuis 2024 les commerçants perdent leur dimanche" }), "fr")).not.toContain("number_no_source");
  });

  it("doesn't compare notes in a language whose number words aren't read, and says so", () => {
    expect([...NOTES_NUMBERS_UNREAD].sort()).toEqual(["bn", "hi", "mr", "ta", "te", "th"]);
    expect(readsNotesNumbers("th")).toBe(false);
    expect(readsNotesNumbers("de")).toBe(true);
    const d = deckIn(3, { notes: "ยอดขายปีที่แล้ว 15 ล้านบาท" });
    expect(codes(d, "th")).not.toContain("number_in_notes");
    expect(uncheckedNotes({ audience: "investor", language: "th" })).toEqual([CHECK_WORDS.englishOnly, CHECK_WORDS.notesNumbersUnread("Thai")]);
    expect(uncheckedNotes({ audience: "lender", language: "de" })).toEqual([CHECK_WORDS.englishOnlyLender]);
    expect(uncheckedNotes({ audience: "investor", language: "en" })).toEqual([]);
    expect(uncheckedNotes({ audience: "investor" })).toEqual([]);
  });

  it("runs the claims and ask terms checks on English decks only", () => {
    // "rose" is a colour in French and "fast" means almost in German: neither claims anything there.
    const fr = deckIn(3, { headline: "{{mb_aaaaaaaa}} inscriptions, une rose pour chaque boutique", blocks: [block()] });
    expect(codes(fr, "fr")).not.toContain("claim_beyond_number");
    const ask = deckIn(9, { headline: "Wir sammeln Geld bei einer valuation von zehn Millionen" });
    expect(codes(ask, "de")).not.toContain("terms_on_ask");
    expect(codes(ask, "en")).toContain("terms_on_ask");
  });

  it("allows a spaced dash in Russian and Ukrainian, where it is grammar, and flags it elsewhere", () => {
    const d = deckIn(1, { headline: `Учёт товара ${EM_DASH} это целый день каждую неделю` });
    expect(codes(d, "ru")).not.toContain("house_style");
    expect(codes(d, "uk")).not.toContain("house_style");
    expect(codes(deckIn(1, { headline: `Le stock ${EM_DASH} un dimanche entier chaque semaine` }), "fr")).toContain("house_style");
  });

  it("counts a Japanese headline's words, so a full sentence isn't taken for a section name", () => {
    expect(codes(deckIn(1, { headline: "店主は毎週日曜日を在庫の数え直しに使っています" }), "ja")).not.toContain("headline_label");
    expect(codes(deckIn(1, { headline: "課題" }), "ja")).toContain("headline_label");
  });

  it("leaves an English deck's checks as they were", () => {
    const d = deckIn(1, { headline: "Shop owners lose 6 hours a week" });
    expect(deckChecks({ audience: "investor", slides: d, language: "en" })).toEqual(deckChecks({ audience: "investor", slides: d }));
  });
});

describe("charts in a deck's language", () => {
  const months = block({
    id: "mb_months01",
    meaning: "typed",
    grain: "month",
    months: 3,
    weeks: undefined,
    name: "Ventes",
    periodWords: "3 mois, oct.",
    source: { kind: "connected", connector: "Stripe" },
    series: [
      { label: "août", start: "2026-08-01", value: 9000 },
      { label: "sept.", start: "2026-09-01", value: 11000 },
      { label: "oct.", start: "2026-10-01", value: 14200 },
    ],
  });

  it("writes the source line with no English words", () => {
    expect(chartSource(months, "fr")).toBe("Ventes, 3 mois, oct. · Stripe");
    expect(chartSource(block({ grain: "week", series: [{ label: "1 Sep", value: 3 }] }))).toBe("Sign-ups to your launches, 12 weeks to 26 Nov. Seen by YouGrow.");
  });

  it("keeps a picture's labels when Inter draws them, and shows figures when it can't", () => {
    expect(interText("sept.")).toBe("sept.");
    expect(interText("1 500")).toBe("1 500");
    expect(interText("нояб.")).toBeNull();
    expect(pictureGeometry(months, 760, 328, "fr").labels.map((l) => l.text)).toEqual(["août", "sept.", "oct."]);
    const ru = { ...months, series: months.series!.map((p, i) => ({ ...p, label: ["авг.", "сент.", "окт."][i]! })) };
    expect(pictureGeometry(ru, 760, 328, "ru").labels.map((l) => l.text)).toEqual(["2026-08", "2026-09", "2026-10"]);
    // English pictures are drawn exactly as before.
    expect(pictureGeometry(months, 760, 328)).toEqual(chartGeometry(months, 760, 328, { withSource: false, inset: 16 }));
  });

  it("gives value labels in the language, and in English figures when a picture can't draw them", () => {
    const top = (g: { grid: Array<{ label: { text: string } }> }) => g.grid.at(-1)!.label.text;
    // Bengali writes its own digits, which the bundled Inter doesn't have.
    expect(top(chartGeometry(months, 760, 328, { lang: "bn" }))).toBe("২০,০০০");
    expect(top(pictureGeometry(months, 760, 328, "bn"))).toBe("20,000");
    expect(spaced(top(pictureGeometry(months, 760, 328, "fr")))).toBe("20 000");
  });
});
