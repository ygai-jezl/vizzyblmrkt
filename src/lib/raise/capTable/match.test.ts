import { describe, expect, it } from "vitest";
import { answerWarnings, blanked } from "@/lib/raise/applications/checks";
import { LANGUAGES } from "@/lib/signals/markets";
import { YEAR_WORDS, capHoldsIn, capSafeCountIn, capShownSpansIn, capSpansIn, couldHoldCapFigure, type CapValue } from "./match";

// The cap table's matches in application answers. The hold's own (capHoldsIn) is deliberately
// lenient, since a hold costs an answer only its place in brand search: a number the cap table gave,
// at the precision shown, with any currency or none, and a count at any size from two significant
// digits. A copy of a figure as the list printed it (capShownSpansIn) is never flagged as made up,
// but only as the whole figure. Every figure is made up.

describe("the words the matches read", () => {
  it("reads every figure through the shared reader: digits from any script, compatibility forms and marks, placed where they were written", () => {
    for (const words of ["１９,８５０,０００", "評価額は１９，８５０，０００円", "١٩٬٨٥٠٬٠٠٠", "۱۹,۸۵۰,۰۰۰", "₹१२,४०,००,०००", "19\u2009850\u2009000", "19\u2007850\u202f000", "19,850\u200b,000"]) {
      expect(capHoldsIn(words, [19_850_000, 124_000_000]), words).toBe(true);
      expect(couldHoldCapFigure(words), words).toBe(true);
    }
    // A number sign that isn't a digit stays, so "2²" and "2½" are never 22 or 212.
    expect(capHoldsIn("2² and 2½", [22, 212])).toBe(false);
    expect(capShownSpansIn("Raised ＄１,５００,０００.", ["$1,500,000"])).toEqual([{ at: 7, end: 17 }]);
  });
});

describe("the hold's match", () => {
  it("holds a money figure the cap table gave, written with any currency or none", () => {
    const post = [12_400_000];
    for (const f of [
      "CHF 12,400,000", "12,400,000 CHF", "CHF 12'400'000", "12.4 million francs", "CHF 12.4M", "$12,400,000", "12,400,000", "12 400 000 €", "12.400.000 CHF", "₹1,24,00,000", "USD12,400,000",
      "twelve million four hundred thousand", "12.4 Mio. EUR", "a 12.4-million-euro round", "12,400,000 JPY", "chf 12,400,000",
    ]) {
      expect(capHoldsIn(`Post money ${f}.`, post), f).toBe(true);
    }
    // At the precision shown: "$12M" is 12,400,000 to the nearest million.
    expect(capHoldsIn("Post money $12M.", post)).toBe(true);
    for (const f of ["12,500,000", "$12.5M", "12,400,001", "1,240%", "12.4x", "$1M"]) expect(capHoldsIn(`Post money ${f}.`, post), f).toBe(false);
  });

  it("holds a count at any size from two significant digits", () => {
    const small = [7_450, 6_000, 2_500, 950, 420, 2];
    expect(capHoldsIn("We have 7,450 shares fully diluted.", small)).toBe(true);
    expect(capHoldsIn("Founders hold 6,000 shares of common and investors 2,500 preferred.", small)).toBe(true);
    expect(capHoldsIn("The pool reserves 950 shares.", small)).toBe(true);
    expect(capHoldsIn("420 are left.", small)).toBe(true);
    // One significant digit never holds: "2" SAFEs isn't "2 founders".
    expect(capHoldsIn("We are 2 founders.", small)).toBe(false);
    expect(capHoldsIn("We have 7,451 users.", small)).toBe(false);
  });

  it("holds a price per share, and never a figure inside a longer one", () => {
    expect(capHoldsIn("Our 409A is 21 cents a share.", [0.21])).toBe(true);
    expect(capHoldsIn("Our 409A is $0.21.", [0.21])).toBe(true);
    expect(capHoldsIn("Our 409A is 21 US cents.", [0.21])).toBe(true);
    expect(capHoldsIn("We are worth 1,500,000,000.", [1_500_000])).toBe(false);
    expect(capHoldsIn("Order 31,500,000.", [1_500_000])).toBe(false);
  });

  it("reads four digits as a year only in a date, so a bare count from 1900 to 2099 holds, read whole or not", () => {
    for (const f of ["Founded in 2019.", "Since 2021 we grew.", "We closed in May 2023.", "On Sept. 3, 2023 we closed.", "Q3 2024 revenue", "FY2025 plan", "From 2019 to 2021 we grew.", "Due 03/2026."]) {
      expect(couldHoldCapFigure(f), f).toBe(false);
      expect(capHoldsIn(f, [2019, 2021, 2023, 2024, 2025, 2026]), f).toBe(false);
    }
    for (const f of ["2023 options are still free in the pool.", "Our pool has 1950 shares.", "We have 2000 shares."]) {
      expect(couldHoldCapFigure(f), f).toBe(true);
      expect(capHoldsIn(f, [2_023, 1_950, 2_000]), f).toBe(true);
    }
    // Words under 10,000 are read too, whole or not.
    expect(couldHoldCapFigure("The pool reserves nine hundred and fifty shares.")).toBe(true);
    // "by" makes a date too, unless a count follows the year: then it is a count.
    expect(couldHoldCapFigure("We break even by 2027.")).toBe(false);
    expect(capHoldsIn("We break even by 2027.", [2_027])).toBe(false);
    for (const f of ["We grew by 2027 users.", "The pool grew by 2027 options.", "The pool went from 1950 to 2027 options."]) {
      expect(couldHoldCapFigure(f), f).toBe(true);
      expect(capHoldsIn(f, [2_027]), f).toBe(true);
    }
  });

  // Round 7 correctness: a year in a date in every language a brand writes in, by a word before it, a
  // month, or a word after it, is never held, read whole or not; the same four digits as a count are.
  const DATED: Record<string, readonly string[]> = {
    en: ["We were founded in 2019.", "We closed in March 2023."],
    de: ["Wir wurden 2019 gegr\u00fcndet.", "Seit 2019 wachsen wir.", "Abschluss im M\u00e4rz 2023."],
    fr: ["Fond\u00e9e en 2019.", "Depuis 2019, nous grandissons.", "Cl\u00f4ture le 3 mars 2023."],
    nl: ["Opgericht in 2019.", "Sinds 2019 groeien we.", "Afgesloten in maart 2023."],
    es: ["Fundada en 2019.", "Desde 2019 crecemos.", "Cerramos en marzo de 2023."],
    it: ["Fondata nel 2019.", "Dal 2019 cresciamo.", "Chiuso a marzo 2023."],
    pt: ["Fundada em 2019.", "Desde 2019 crescemos.", "Fechamos em mar\u00e7o de 2023."],
    sv: ["Vi grundades 2019.", "Sedan 2019 v\u00e4xer vi.", "St\u00e4ngd i mars 2023."],
    nb: ["Grunnlagt i 2019.", "Siden 2019 har vi vokst.", "Avsluttet i mars 2023."],
    da: ["Grundlagt i 2019.", "Siden 2019 er vi vokset.", "Lukket i marts 2023."],
    fi: ["Perustettu vuonna 2019.", "Vuodesta 2019 alkaen olemme kasvaneet.", "Suljettu maaliskuussa 2023."],
    pl: ["Za\u0142o\u017cona w 2019 roku.", "Od 2019 rośniemy.", "Zamkni\u0119ta w marcu 2023."],
    ja: ["2019\u5e74\u306b\u8a2d\u7acb", "2023\u5e743\u6708\u306b\u8abf\u9054"],
    ko: ["2019\ub144\uc5d0 \uc124\ub9bd", "2023\ub144 3\uc6d4\uc5d0 \ud22c\uc790 \uc720\uce58"],
  };
  it("reads a year in a date in every brand language, so a language added to LANGUAGES fails until it has its words", () => {
    for (const lang of Object.keys(LANGUAGES)) {
      const words = YEAR_WORDS[lang];
      expect(words, lang).toBeDefined();
      expect(words!.before.length + words!.months.length + words!.after.length, lang).toBeGreaterThan(0);
      if (lang !== "ja" && lang !== "ko") expect(new Set(words!.months.map((m) => m.toLowerCase())).size, `${lang} months`).toBeGreaterThanOrEqual(12);
      expect(DATED[lang]?.length, lang).toBeGreaterThan(0);
      for (const f of DATED[lang]!) {
        expect(couldHoldCapFigure(f), `${lang}: ${f}`).toBe(false);
        expect(capHoldsIn(f, [2019, 2023]), `${lang}: ${f}`).toBe(false);
      }
    }
    // The same four digits as a count, with no date word, still hold.
    for (const f of ["Wir haben 2019 Kunden.", "Nous avons 2019 clients.", "Mamy 2019 klient\u00f3w.", "2019 aktier \u00e4r kvar."]) {
      expect(couldHoldCapFigure(f), f).toBe(true);
      expect(capHoldsIn(f, [2_019]), f).toBe(true);
    }
  });

  // Round 8 M2, M3 and the mt_de_von_off gap: every word in every brand language, one by one. A year
  // after each date, month or season word isn't held; four digits after each count word, or a range to
  // a count, are a count and held, read or not.
  // Round 8 test gap (mt_de_von_off): each language's date words written out here, so one taken off
  // the list fails, and each still makes four digits after it a year.
  const DATE_WORDS_WRITTEN: Readonly<Record<string, readonly string[]>> = {
  en: ["in", "since", "by", "from", "until", "till", "through", "founded", "established", "incorporated"],
  de: ["in", "im", "im Jahr", "Jahr", "seit", "bis", "ab", "von", "gegr\u00fcndet", "Anfang", "Mitte", "Ende"],
  fr: ["en", "depuis", "d\u00e8s", "jusqu'en", "jusqu\u2019en", "\u00e0 partir de", "l'an", "l\u2019an", "fond\u00e9e en", "fond\u00e9 en", "d\u00e9but", "fin"],
  nl: ["in", "sinds", "tot", "vanaf", "begin", "eind", "medio", "jaar"],
  es: ["en", "desde", "hasta", "a partir de", "el a\u00f1o", "a\u00f1o", "principios de", "finales de", "mediados de"],
  it: ["nel", "dal", "fino al", "entro il", "a partire dal", "anno", "inizio", "a fine"],
  pt: ["em", "desde", "at\u00e9", "a partir de", "ano", "ano de", "in\u00edcio de", "final de"],
  sv: ["i", "sedan", "till", "fr\u00e5n", "\u00e5r", "grundades", "grundat", "grundad", "startade", "starten av", "slutet av", "b\u00f6rjan av"],
  nb: ["i", "siden", "til", "fra", "\u00e5r", "grunnlagt", "starten av", "slutten av", "begynnelsen av"],
  da: ["i", "siden", "til", "fra", "\u00e5r", "grundlagt", "starten af", "slutningen af", "begyndelsen af"],
  fi: ["vuonna", "vuodesta", "vuoteen", "vuoden", "perustettu", "alkaen"],
  pl: ["w", "od", "do", "w roku", "roku", "za\u0142o\u017cona w", "pocz\u0105tku", "ko\u0144ca"],
  };
  it("keeps each date word written out here, in each brand language, and reads four digits after it as a year", () => {
    expect(Object.keys(DATE_WORDS_WRITTEN).sort()).toEqual(Object.keys(LANGUAGES).filter((l) => YEAR_WORDS[l]!.before.length).sort());
    for (const [lang, written] of Object.entries(DATE_WORDS_WRITTEN)) {
      expect(YEAR_WORDS[lang]!.before, lang).toEqual(expect.arrayContaining([...written]));
      for (const w of written) {
        expect(couldHoldCapFigure(`${w} 2019`), `${lang}: ${w} 2019`).toBe(false);
        expect(capHoldsIn(`${w} 2019`, [2019]), `${lang}: ${w} 2019`).toBe(false);
      }
    }
  });

  it("checks each year, season, count and range word in each brand language", () => {
    const bare = (w: string) => w.replace(/\*$/, "");
    for (const lang of Object.keys(LANGUAGES)) {
      const words = YEAR_WORDS[lang]!;
      expect(words.counts.length, `${lang} counts`).toBeGreaterThan(0);
      if (lang !== "ja" && lang !== "ko") {
        expect(words.seasons.length, `${lang} seasons`).toBeGreaterThanOrEqual(4);
        expect(words.to.length, `${lang} to`).toBeGreaterThan(0);
      }
      for (const w of [...words.before, ...words.months, ...words.seasons].map(bare)) {
        const f = `${w} 2019`;
        expect(couldHoldCapFigure(f), `${lang}: ${f}`).toBe(false);
        expect(capHoldsIn(f, [2019]), `${lang}: ${f}`).toBe(false);
      }
      for (const w of words.after.map(bare)) {
        const f = `2019 ${w}`;
        expect(couldHoldCapFigure(f), `${lang}: ${f}`).toBe(false);
      }
      const date = bare(words.before[0] ?? "");
      for (const w of words.counts.map(bare)) {
        const f = date ? `${date} 2019 ${w}` : `2019${w}`;
        expect(couldHoldCapFigure(f), `${lang}: ${f}`).toBe(true);
        expect(capHoldsIn(f, [2019]), `${lang}: ${f}`).toBe(true);
      }
      for (const t of words.to) {
        const f = `${date} 1950 ${t} 2400 ${bare(words.counts[0]!)}`;
        expect(capHoldsIn(f, [1950]), `${lang}: ${f}`).toBe(true);
      }
      // Round 9 C2: a range's end is a year only after a word that joins two years; after one that only joins two numbers it is a count.
      for (const t of words.through) expect(couldHoldCapFigure(`${date} 1950 ${t} 2023`), `${lang}: ${date} 1950 ${t} 2023`).toBe(false);
      // Every language's year words are read together, so Spanish "al" joins two years as the Italian one does.
      for (const t of words.to.filter((x) => !Object.values(YEAR_WORDS).some((l) => l.through.includes(x)))) {
        const f = `${date} 1950 ${t} 2000`;
        expect(capHoldsIn(f, [2000]), `${lang}: ${f}`).toBe(true);
        expect(couldHoldCapFigure(f), `${lang}: ${f}`).toBe(true);
      }
      // Round 9 C1: a count word is written as it follows a number, with no ending left open.
      for (const w of words.counts) expect(w.endsWith("*"), `${lang}: ${w}`).toBe(false);
    }
    // The reviews' sentences: counts after a date word that is also a preposition, and seasons and cohorts.
    for (const f of ["Poolen \u00f6kade till 2000 optioner.", "Mamy jeszcze do 2000 opcji w puli.", "bis 2000 Optionen", "hasta 2000 opciones", "Puljen gikk fra 2000 til 2400 opsjoner."]) {
      expect(couldHoldCapFigure(f), f).toBe(true);
      expect(capHoldsIn(f, [2_000]), f).toBe(true);
    }
    for (const f of ["Techstars Spring 2026", "Summer 2025 batch", "We joined the Fall 2024 cohort.", "Class of 2025", "Fr\u00fchjahr 2026", "Printemps 2026", "Primavera 2026", "Winter 2025/26", "FY2025-26"]) {
      expect(couldHoldCapFigure(f), f).toBe(false);
      expect(capHoldsIn(f, [2024, 2025, 2026, 26]), f).toBe(false);
    }
    // Only the next year's two digits make a tail: "2025/40" holds its 40.
    expect(couldHoldCapFigure("Winter 2025/40")).toBe(true);
  });

  // Round 9 R9-1: a number of two or more digits right before a SAFE word.
  it("finds a count of SAFEs before a SAFE word, in figures of two or more digits", () => {
    for (const f of ["We closed 14 SAFEs from angels.", "14 SAFE notes", "1,200 SAFEs", "1 200 SAFEs", "\uff11\uff14 SAFEs", "12 BSA AIR", "12 BSA-AIR", "14 SAFE\u2019s"]) expect(capSafeCountIn(f), f).toBe(true);
    for (const f of ["We closed 3 SAFEs.", "We have 14 employees.", "14 SAFEST bets", "a SAFE of $14"]) expect(capSafeCountIn(f), f).toBe(false);
  });

  // Round 10 R10-1: SAFE in capitals only, so the ordinary word "safe" after a number is no SAFE, and
  // neither is SAFE before a hyphen.
  it("reads a SAFE word in capitals only, never the word safe", () => {
    for (const f of [
      "We run 12 safe houses for women.",
      "We completed 1,000 safe rides last month.",
      "There are 10 safe harbours on the route.",
      "Over 50 safe deliveries a day",
      "We have 15 safe and secure vaults.",
      "24 SAFE-certified installers",
      "12 safes",
      "14 Safes",
    ]) expect(capSafeCountIn(f), f).toBe(false);
  });

  // Round 10 R10-2 and R10-5: a qualifier or two between the number and the SAFE word, and a label
  // before the number, still count; a year before a SAFE word is a date.
  it("finds a count of SAFEs after a qualifier or a label, and never a year before a SAFE", () => {
    for (const f of [
      "We closed 14 post-money SAFEs from angels.",
      "14 uncapped SAFEs",
      "14 MFN SAFEs",
      "14 YC SAFEs",
      "14 pre-money SAFEs",
      "14 capped SAFEs",
      "14 uncapped post-money SAFEs",
      "14 post money SAFEs",
      "14 Uncapped SAFEs",
      "14 founder-friendly SAFEs",
      "14 pre money SAFEs",
      "SAFEs: 14",
      "SAFEs: 14, all post money.",
      "Number of SAFEs: 1,400",
    ]) expect(capSafeCountIn(f), f).toBe(true);
    for (const f of ["Our 2023 SAFE converted at the seed.", "In 2024 SAFEs were our only instrument.", "14 friendly angels and SAFEs", "SAFEs: 3"]) expect(capSafeCountIn(f), f).toBe(false);
    for (const f of ["Our 2023 SAFE converted at the seed.", "In 2024 SAFEs were our only instrument."]) {
      expect(couldHoldCapFigure(f), f).toBe(false);
      expect(capHoldsIn(f, [2023, 2024]), f).toBe(false);
    }
  });

  // Round 10 R10-4 and R10-6: a quarter, a half or FY glued to a year's two digits by an apostrophe is a
  // label; a longer number after a label, or two digits after a letter that is no batch letter, still holds.
  it("reads a label glued to a year's two digits as a date, and holds what only looks like one", () => {
    for (const f of ["Launched in Q3'25.", "Raised in H1'25.", "FY'26 plan", "Launched in Q3\u201925."]) expect(couldHoldCapFigure(f), f).toBe(false);
    for (const f of ["Q3'25 2,000,000 options granted", "We raised '1500000' in the seed.", "W2000 options granted", "Model B24 is our best seller.", "Model B3'25 sold out.", "Unit 3'25"]) expect(couldHoldCapFigure(f), f).toBe(true);
    expect(capHoldsIn("We raised '1500000' in the seed.", [1_500_000])).toBe(true);
    expect(capHoldsIn("W2000 options granted", [2_000])).toBe(true);
  });

  // Round 11 R11-3: the word safe in lower case, as YC's own papers write it ("post-money safe"), after a
  // named qualifier or before notes, agreements or instruments; the ordinary word safe stays free.
  it("finds a count of safes in lower case after a named qualifier or before notes", () => {
    for (const f of [
      "We closed 14 post-money safes from angels.",
      "14 safe notes",
      "14 uncapped safes",
      "14 MFN safes",
      "14 YC safes",
      "14 pre money safes",
      "14 Post-Money Safes",
      "We signed 12 safe agreements.",
      "12 safe instruments",
    ]) expect(capSafeCountIn(f), f).toBe(true);
    for (const f of [
      "We run 12 safe houses for women.",
      "We completed 1,000 safe rides last month.",
      "There are 10 safe harbours on the route.",
      "12 safes",
      "14 fire-proof safes",
      "We signed 10 safe harbor agreements.",
      "14 post-money safety checks",
      "Our 2023 post-money safe converted.",
    ]) expect(capSafeCountIn(f), f).toBe(false);
  });

  // Round 11 R11-4: outstanding, angel and Crowd as qualifiers, and a label with outstanding or notes, a
  // bracket or a dash before the number.
  it("finds a count of SAFEs after outstanding, angel or Crowd, and after more labels", () => {
    for (const f of [
      "We have 14 outstanding SAFEs.",
      "14 Crowd SAFEs on Republic",
      "We issued 1,200 Crowd SAFEs.",
      "14 angel SAFEs",
      "SAFEs outstanding: 14",
      "SAFEs (14)",
      "SAFEs - 14",
      "SAFE notes: 14",
    ]) expect(capSafeCountIn(f), f).toBe(true);
    for (const f of ["SAFEs (3)", "SAFEs - 3", "We have 14 outstanding invoices.", "14 angel investors and SAFEs", "Crowd of 14 at the SAFE talk"]) expect(capSafeCountIn(f), f).toBe(false);
  });

  // Round 11 R11-5: a batch letter, FY or a quarter label before a qualifier and a SAFE word is a date,
  // as it is before a SAFE word alone; a number after any other letter, or money, still counts.
  it("reads a batch, FY or quarter label before a qualifier and a SAFE as a date", () => {
    for (const f of ["Our W24 YC SAFE converted.", "Our S24 MFN SAFE converted at the seed.", "Our FY24 post-money SAFE converted.", "We took the YC S24 SAFE.", "Our Q3'25 SAFE converted."]) expect(capSafeCountIn(f), f).toBe(false);
    for (const f of ["We closed a $500,000 post-money SAFE with one angel.", "We closed a $500,000 SAFE with one angel.", "Model B24 SAFEs", "W24 batch: 14 YC SAFEs"]) expect(capSafeCountIn(f), f).toBe(true);
  });

  // Round 12 R12-1: a bracket counts only when it closes right after the number, a dash only when the
  // number ends the clause, and neither takes a year, so the ordinary words after SAFE stay free.
  it("takes a bracket or a dash label only around a count that ends there, never a year", () => {
    for (const f of [
      "We raised $500K on a post-money SAFE (20% discount, $8M cap).",
      "We used YC's post-money SAFE (2018) for every angel.",
      "Our first SAFE (2023) converted at the seed.",
      "We closed our pre-seed on a SAFE \u2014 24 months of runway.",
      "SAFE (12 month maturity)",
      "We raised on SAFEs - 18 months of runway left.",
      "Our SAFE \u2013 2024 \u2013 converted at the seed.",
      "SAFEs - 2023",
      "SAFE (10 investors)",
    ]) expect(capSafeCountIn(f), f).toBe(false);
    for (const f of [
      "SAFEs (14)",
      "SAFEs ( 14 )",
      "SAFEs - 14",
      "SAFEs \u2013 14",
      "SAFEs \u2014 14",
      "SAFEs \u2013 14.",
      "SAFEs \u2014 14, all post money.",
      "SAFEs - 14; notes - 3",
      "SAFEs - 14\nNotes - 3",
      "(SAFEs - 14)",
      "SAFEs outstanding (14)",
      "SAFEs: 14",
      "SAFEs outstanding: 14",
      "SAFE notes: 14",
      "SAFEs: 14, all post money.",
      "Number of SAFEs: 1,400",
      "SAFEs (2,023)",
    ]) expect(capSafeCountIn(f), f).toBe(true);
  });

  // Round 12 R12-5: after a named qualifier, the word safe in lower case counts only at the end of the
  // words, before punctuation, or before notes, agreements or instruments; safes, the plural, as before.
  it("reads lower case safe after a named qualifier as a SAFE only where a SAFE ends", () => {
    for (const f of [
      "12 YC safe spaces",
      "We have 12 capped safe withdrawals a month.",
      "Our 10 post-money safe bets paid off.",
      "We keep 12 uncapped safe margins.",
      "Our 2023 post-money safe converted.",
    ]) expect(capSafeCountIn(f), f).toBe(false);
    for (const f of [
      "We closed 14 post-money safes from angels.",
      "14 safe notes",
      "14 post-money safe notes",
      "14 YC safe agreements",
      "We hold 14 post-money safe.",
      "14 MFN safe, all from angels",
      "14 post-money safe",
      "14 Post-Money Safes",
      "14 uncapped safes outstanding",
    ]) expect(capSafeCountIn(f), f).toBe(true);
  });

  // Round 12 R12-4: existing, unconverted, signed, standard and issued as qualifiers; issued and count as
  // label words, and notes outstanding; a label after a named qualifier and safes in lower case; a number in
  // brackets right before SAFE; and a table cell. No other word between a count and SAFE.
  it("finds a count of SAFEs after more qualifiers, labels, a bracket and a table cell", () => {
    for (const f of [
      "Our 14 existing SAFEs convert at the seed.",
      "14 unconverted SAFEs",
      "14 signed SAFEs",
      "14 standard SAFEs",
      "We have 14 issued SAFEs.",
      "14 existing post-money SAFEs",
      "SAFEs issued: 14",
      "SAFE count: 14",
      "SAFE notes outstanding: 14",
      "SAFE count (14)",
      "fourteen (14) SAFEs",
      "fourteen (14) post-money SAFEs",
      "(14) SAFEs",
      "Post-money safes: 14",
      "post-money safes outstanding: 14",
      "Post-money safes (14)",
      "| SAFEs | 14 |",
      "| SAFE count | 14 |",
      "| SAFEs | 1,400",
      "| SAFEs | 14 |\n| Notes | 3 |",
    ]) expect(capSafeCountIn(f), f).toBe(true);
    for (const f of [
      "12 month SAFE",
      "20 percent SAFE discount",
      "SAFE count: 3",
      "fourteen (3) SAFEs",
      "(2023) SAFEs",
      "| SAFEs | 3 |",
      "| SAFE | 2023 |",
      "| SAFEs | 14 months |",
      "14 existing safe houses",
      "Our standard SAFE (2018) converted.",
    ]) expect(capSafeCountIn(f), f).toBe(false);
  });

  // Round 12, the colon too: every label form, with any label word, takes a whole number that no percentage or
  // time follows and that is no year, so terms written after a label stay free; a money figure after a colon counts.
  it("takes a label's number only when it is no percentage, time or year, in every label form", () => {
    for (const f of [
      "Post-money SAFE: 20% discount, $8M cap.",
      "SAFE: 2018 YC form",
      "SAFE terms: 24 months to conversion",
      "SAFEs: 12-month maturity",
      "| SAFE | 20% discount |",
      "SAFE: 12.5% discount",
      "SAFEs – 12.5% discount",
      "SAFE: 20 percent discount",
      "SAFE: 20 per cent discount",
      "SAFE: 30 days to sign",
      "SAFE notes: 24 months",
      "SAFEs outstanding: 18 months on average",
      "SAFEs issued: 2019",
      "SAFE count: 2 years",
      "Post-money safes: 20% discount",
      "SAFEs: 12‑month maturity",
      "SAFEs: 10 weeks",
    ]) expect(capSafeCountIn(f), f).toBe(false);
    for (const f of [
      "SAFEs: 14",
      "SAFE count: 14",
      "SAFEs issued: 1,200",
      "SAFEs: 14 (all post-money)",
      "| SAFEs | 14 |",
      "SAFE notes outstanding: 14",
      "SAFE: $500,000",
      "SAFE: €500.000",
      "SAFE: USD 500,000",
      "SAFEs: 14, all post money.",
      "Post-money safes: 14",
      "SAFEs: 2,019",
    ]) expect(capSafeCountIn(f), f).toBe(true);
  });

  // Round 12 R12-7: a long run of digits grouped with spaces is tried once, from its first digit, so the
  // time it takes grows in step with its length (80 KB took seconds before), in the count and label forms.
  it("reads a long run of space grouped digits next to SAFE in time with its length", () => {
    const run = "1" + " 000".repeat(20_000);
    for (const [shape, text, held] of [
      ["count", run + " x", false],
      ["count before SAFEs", run + " SAFEs", true],
      ["colon", "SAFEs: " + run, true],
      ["dash", "SAFEs - " + run + " x", false],
      ["table", "| SAFEs | " + run + " x", false],
      ["bracket", "(" + run + " x", false],
      ["answers at the cap", ("1" + " 000".repeat(1_374)).slice(0, 5_500).repeat(30), false],
    ] as const) {
      const at = performance.now();
      expect(capSafeCountIn(text), shape).toBe(held);
      expect(performance.now() - at, shape).toBeLessThan(1_000);
    }
  });

  // Known limits, pinned: a count from 1900 to 2099 with no thousands mark reads as a year before a SAFE
  // word, and a count in words isn't read.
  it("pins the Known limits: a bare count like a year, and a count in words", () => {
    for (const f of ["We have 2023 SAFEs.", "fourteen SAFEs", "Fourteen SAFEs from angels"]) expect(capSafeCountIn(f), f).toBe(false);
    expect(capSafeCountIn("We have 2,023 SAFEs.")).toBe(true);
  });

  // Round 9 C1: a role after a year in a bio, or an English word that starts like another language's
  // count word, is a year in a date, never a count; M2's sentences still hold.
  it("reads a year before a role or an English word as a year, and a count word after it as a count", () => {
    for (const f of [
      "Seit 2019 Mitglied des Vorstands.",
      "Seit 2016 Gr\u00fcnderin und Gesch\u00e4ftsf\u00fchrerin.",
      "Seit 2020 Investor bei mehreren Startups.",
      "Seit 2018 Gesellschafter der Acme GmbH.",
      "Od 2019 cz\u0142onek zarz\u0105du.",
      "Od 2015 inwestor i za\u0142o\u017cyciel.",
      "Zij is sinds 2019 lid van de raad van bestuur.",
      "Hon \u00e4r sedan 2019 medlem i styrelsen.",
      "Han er siden 2019 medlem av styret.",
      "Hun er siden 2019 medlem af bestyrelsen.",
      "Desde 2019 cuenta con el apoyo de inversores.",
      "Desde 2019 conta com o apoio de investidores anjo.",
      "Depuis 2019 membre du conseil d'administration.",
      "Dal 2019 socio fondatore.",
      "In 2021 clinical trials began at two hospitals.",
      "In 2023 contactless payments overtook cash.",
      "In 2024 quota attainment reached its best level.",
      "In 2022 parts shortages slowed production.",
      "Since 2019 collaborating with the NHS on triage.",
      "In 2020 accounting moved to a new system.",
      "By 2025 actionable insights",
      "In 2020 user growth tripled.",
    ]) {
      expect(couldHoldCapFigure(f), f).toBe(false);
      expect(capHoldsIn(f, [2015, 2016, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]), f).toBe(false);
    }
    for (const f of ["Poolen \u00f6kade till 2000 optioner.", "Mamy jeszcze do 2000 opcji w puli.", "bis 2000 Optionen", "hasta 2000 opciones", "Seit 2019 2000 Mitglieder.", "We grew by 2000 members."]) {
      expect(couldHoldCapFigure(f), f).toBe(true);
      expect(capHoldsIn(f, [2000]), f).toBe(true);
    }
  });

  // Round 9 C2: "auf" and "a" join two numbers, not two years.
  it("holds the end of a range after a word that only joins two numbers", () => {
    for (const f of ["Der Optionspool wurde von 1950 auf 2000 erh\u00f6ht.", "Ampliamos el pool desde 1950 a 2000 este a\u00f1o."]) {
      expect(capHoldsIn(f, [2000]), f).toBe(true);
      expect(couldHoldCapFigure(f), f).toBe(true);
    }
    for (const f of ["We grew from 2019 to 2021.", "Von 2019 bis 2021 wuchsen wir.", "Desde 2019 hasta 2021 crecimos.", "From 2019 through 2021."]) expect(couldHoldCapFigure(f), f).toBe(false);
  });

  // Round 9 R9-2: "a \u00e9t\u00e9" is has been, never the summer; the summer is a season only written as one.
  it("reads \u00e9t\u00e9 as the summer only when written as one, and French counts of titres, BSPCE and BSA", () => {
    for (const f of ["Le pool de BSPCE a \u00e9t\u00e9 de 2000.", "Le nombre d'actions a \u00e9t\u00e9 de 2000 au total.", "Le capital social a \u00e9t\u00e9 de 1950, en actions ordinaires.", "Ils ont \u00e9t\u00e9 2000 \u00e0 souscrire.", "La valorisation a \u00e9t\u00e9 de 1950 k\u20ac."]) {
      expect(capHoldsIn(f, [2000, 1950, 1_950_000]), f).toBe(true);
      expect(couldHoldCapFigure(f), f).toBe(true);
    }
    for (const f of ["l'\u00e9t\u00e9 2025", "l\u2019\u00e9t\u00e9 2025", "d'\u00e9t\u00e9 2025", "en \u00e9t\u00e9 2025", "\u00c9t\u00e9 2025", "printemps 2026", "Printemps de 2026"]) expect(couldHoldCapFigure(f), f).toBe(f === "Printemps de 2026");
    for (const f of ["depuis 2019 2000 titres", "depuis 2000 BSPCE", "depuis 2000 BSA"]) expect(capHoldsIn(f, [2000]), f).toBe(true);
  });

  // Round 9 C4: a year's last two digits as a date label; nit 1: a bare batch or cohort year.
  it("reads two digits after a batch letter, FY or an apostrophe as a year, and a year before batch or cohort", () => {
    for (const f of ["We joined YC W24.", "Y Combinator S25 batch", "YC F24", "YC X25", "Our plan for FY26 is break even.", "Our plan for FY 26.", "FY2026", "Launched in Q3 '25.", "H1 \u201925", "Techstars London '24", "Class of '25", "2025 batch", "2024 cohort"]) {
      expect(couldHoldCapFigure(f), f).toBe(false);
      expect(capHoldsIn(f, [24, 25, 26, 2024, 2025, 2026]), f).toBe(false);
    }
    // A count or a figure beside a letter is still held: "24 hires", "B24" names no batch.
    for (const f of ["We made 24 hires.", "Model B24 sold 24 units.", "We have 25 SAFEs."]) expect(couldHoldCapFigure(f), f).toBe(true);
  });

  it("holds a decimal of three or more digits by its leading digits, rounded or cut short, within floating point", () => {
    // Rounded: 19,850,000 shows as 19.9; cut short: as 19.8, and 1,235,999 as 1.235.
    for (const f of ["Post money 19.9.", "Post money 19.8.", "Post money $19.8M.", "Post money 19.8 million dollars."]) expect(capHoldsIn(f, [19_850_000]), f).toBe(true);
    expect(capHoldsIn("Post money of $1.235M.", [1_235_999])).toBe(true);
    expect(capHoldsIn("We have 12.37M shares fully diluted.", [12_375_000])).toBe(true);
    for (const f of ["Post money 19.7.", "Post money 20.1."]) expect(capHoldsIn(f, [19_850_000]), f).toBe(false);
    expect(capHoldsIn("Post money of $1.234M.", [1_235_999])).toBe(false);
    // 1.15 / 0.01 is 114.99999999999999 in floating point: still 115, so 1.14 never holds it.
    expect(capHoldsIn("Our 409A is 1.14 a share.", [1.15])).toBe(false);
    expect(capHoldsIn("Our 409A is 1.15 a share.", [1.15])).toBe(true);
  });

  it("never holds or matches a multiple, a percentage or an ordinal, on any read", () => {
    const twelve: CapValue = { meaning: "capFullyDiluted", connector: "Ledgerly", connectionId: "dcn_cccccccccccccccccccc", money: false, currency: null, value: 12 };
    for (const f of ["Our last fund returned 12x.", "12× revenue", "Revenue grew 12 times.", "A 12-fold return.", "Up 12 pc.", "Up 12%.", "Our 12th hire."]) {
      expect(capHoldsIn(f, [12]), f).toBe(false);
      expect(couldHoldCapFigure(f), f).toBe(false);
      expect(capSpansIn(f, [twelve]), f).toEqual([]);
    }
    expect(capHoldsIn("We trade at a 20x revenue multiple.", [19.85])).toBe(false);
  });

    it("could hold any figure of two significant digits while the cap table can't be read, but never a year, a percentage or a multiple", () => {
    for (const f of ["We have 7,450 shares.", "Pool: 950.", "19,850,000 post money.", "CHF 12.4M.", "We raised $2.5M."]) expect(couldHoldCapFigure(f), f).toBe(true);
    // Digits however their marks group them, and any script's digits, once read as ASCII.
    for (const f of ["Post money: 19,850000.", "Post money: 19.850,000.", "We have 12,3456 users.", "Post money: 19,850\u00ad000.", "١٩٬٨٥٠٬٠٠٠"]) expect(couldHoldCapFigure(f), f).toBe(true);
    // A leading zero shows nothing: "03" is one digit.
    expect(couldHoldCapFigure("Due 03/2026.")).toBe(false);
    for (const f of ["We are 3 founders.", "Founded in 2019.", "We grew 40% a month.", "A 12-percent stake.", "Up 12 pc.", "3x in a year.", "We serve cafés."]) expect(couldHoldCapFigure(f), f).toBe(false);
    // One significant digit counts with a currency or a scale word, as the shared matcher's rule, since it could be a cap figure of exactly that value.
    for (const f of ["We raised $2M.", "Valued at 8 million.", "Strike price €2."]) expect(couldHoldCapFigure(f), f).toBe(true);
    expect(capHoldsIn("We raised $2M.", [2_000_000])).toBe(true);
    // Only at exactly its value, and never bare: "8 M" with no currency is 8, not a scale.
    expect(capHoldsIn("We raised $2M.", [1_950_000, 2_100_000])).toBe(false);
    expect(capHoldsIn("We have 2 offices.", [2])).toBe(false);
    expect(capHoldsIn("Sizes 8 M and 12 L.", [8_000_000])).toBe(false);
  });
});

describe("the hold's balance", () => {
  it("reads a comma before exactly three digits as a thousands mark, so round thousands never hold against a small count", () => {
    for (const f of ["We serve 4,000 clinics.", "We sold 1,250 units.", "We have 2.000 users."]) expect(capHoldsIn(f, [1, 2, 4, 1.25]), f).toBe(false);
    expect(capHoldsIn("We granted 4,000 options.", [4_000])).toBe(true);
    expect(capHoldsIn("19,85 Millionen", [19_850_000])).toBe(true);
  });

  it("holds a decimal with three or more digits by its first digits whatever follows, and any other at face value or with its scale", () => {
    for (const f of ["19.85", "$19.85 mil", "19.85 km", "Post money valuation (USD millions): 19.85"]) expect(capHoldsIn(f, [19_850_000]), f).toBe(true);
    for (const f of ["₹12.4 Cr", "124 lacs", "₹124 L", "12.4億"]) expect(capHoldsIn(f, [124_000_000, 12_400_000]), f).toBe(true);
    for (const f of ["1,985万円", "$19 million 850 thousand", "nineteen million eight hundred and fifty thousand dollars"]) expect(capHoldsIn(f, [19_850_000]), f).toBe(true);
    // Known limit, as in D1: no join across a comma, in figures or words.
    for (const f of ["$19 million, 850 thousand", "nineteen million, eight hundred and fifty thousand dollars"]) expect(capHoldsIn(f, [19_850_000]), f).toBe(false);
    // A whole number never holds by its first digits: 1985 isn't 19,850,000, nor 2 thousand 2.
    for (const f of ["We have 1985 users.", "2 thousand users"]) expect(capHoldsIn(f, [19_850_000, 2]), f).toBe(false);
    // A range gives its scale to both ends.
    expect(capHoldsIn("We are raising 1.5 to 2 million.", [1_500_000])).toBe(true);
  });
});

describe("blanking the figures that are the cap table's", () => {
  it("blanks the union of spans that overlap, keeping every position", () => {
    // A join over both parts, and each part on its own, as the shared reader may give them.
    const text = "Post money $19 million 850 thousand, then 4.";
    const at = text.indexOf("$");
    const join = { at, end: at + "$19 million 850 thousand".length };
    expect(blanked(text, [join, { at, end: at + 11 }, { at: at + 12, end: join.end }])).toBe(`Post money ${" ".repeat(join.end - at)}, then 4.`);
    expect(blanked(text, [{ at: at + 12, end: join.end }, join])).toBe(blanked(text, [join]));
  });

  it("never flags figures whose spans share a code between them", () => {
    const chf = (value: number): CapValue => ({ meaning: "capPostMoney", connector: "Ledgerly", connectionId: "dcn_cccccccccccccccccccc", money: true, currency: "CHF", value });
    const text = "We raised 1,500,000 CHF 2,000,000 later.";
    const spans = capSpansIn(text, [chf(1_500_000), chf(2_000_000)]);
    expect(spans.length).toBe(2);
    expect(spans[0]!.end).toBeGreaterThan(spans[1]!.at);
    const check = { values: [chf(1_500_000), chf(2_000_000)], shown: [], unchecked: null };
    expect(answerWarnings(text, "How much have you raised?", undefined, [], check).map((w) => w.code)).not.toContain("figures");
  });
});

describe("a copy of a figure as the list printed it", () => {
  const spans = (text: string, shown: string[]) => capShownSpansIn(text, shown).map((s) => text.slice(s.at, s.end));

  it("is the whole figure, with any run of spaces, and never part of another", () => {
    expect(spans("We have 10,000,000 shares fully diluted.", ["10,000,000"])).toEqual(["10,000,000"]);
    expect(spans("Post money was CHF\u00a012,400,000.", ["CHF 12,400,000"])).toEqual(["CHF\u00a012,400,000"]);
    expect(spans("We have 4 share classes.", ["4"])).toEqual(["4"]);
    for (const [text, shown] of [
      ["We are worth 1,500,000,000.", "1,500,000"],
      ["We are worth 21,500,000.", "1,500,000"],
      ["We made $1,000,000 in revenue last year.", "1,000,000"],
      ["Our market is worth €10,000,000 a year.", "10,000,000"],
      ["Our market is worth CHF 10,000,000 a year.", "10,000,000"],
      ["Our market is worth 10,000,000 EUR a year.", "10,000,000"],
      // A code the shared matcher reads in lower case, a currency word, or a scale after a hyphen makes it money.
      ["Our market is worth chf 10,000,000 a year.", "10,000,000"],
      ["Our market is worth 10,000,000 usd a year.", "10,000,000"],
      ["Our market is worth 10,000,000 US dollars a year.", "10,000,000"],
      ["We closed a 10,000,000-dollar round.", "10,000,000"],
      ["Our market is worth 10,000,000 Mio. a year.", "10,000,000"],
      ["We grew 2-percent a week.", "2"],
      ["We hit $2M ARR.", "2"],
      ["We hit 2k paying users.", "2"],
      ["We have 2 million users.", "2"],
      ["We grow 2% a week.", "2"],
      ["We grow 2 percent a week.", "2"],
      ["We grew 4x last year.", "4"],
      ["We spend $600,000k on ads.", "$600,000"],
      ["It costs $1.5 a month.", "1"],
    ] as const) {
      expect(spans(text, [shown]), `${shown} in ${text}`).toEqual([]);
    }
  });

  it("keeps a count by a word that is a code only in capitals, as the shared matcher reads it", () => {
    // "all" and "top" are codes (ALL, TOP) only in capitals: in lower case the figure is still the count.
    expect(spans("We have all 10,000,000 shares.", ["10,000,000"])).toEqual(["10,000,000"]);
    expect(spans("All 4 SAFEs convert.", ["4"])).toEqual(["4"]);
    expect(spans("Our top 4 SAFEs convert.", ["4"])).toEqual(["4"]);
    expect(spans("ALL 10,000,000 shares.", ["10,000,000"])).toEqual([]);
  });

  it("leaves a made up figure around a small count flagged", () => {
    const check = { values: [], shown: ["1", "2", "4"], unchecked: null };
    for (const text of ["We reached $1M in annual revenue last year.", "We reached $2M in annual revenue last year.", "Revenue grew 2x and we have 1 million users.", "We grow 2% a week.", "We grew 4x last year."]) {
      expect(answerWarnings(text, "What traction do you have?", undefined, [], check).map((w) => w.code), text).toContain("figures");
    }
    expect(answerWarnings("We have 4 share classes and 2 SAFEs.", "What traction do you have?", undefined, [], check).map((w) => w.code)).not.toContain("figures");
  });
});
