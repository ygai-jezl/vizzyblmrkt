import type { UseRead } from "@/lib/connectors/byUse";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";

/**
 * Matching figures against a brand's own cap table figures, given figures already read: pure, with
 * no reader (src/lib/raise/capTableStaysOut.test.ts holds that). The raise check
 * (capTableMatch.ts) uses it for what Vizzy writes, and an application answer can use it for what
 * it shows, with the cap figures its own read gave.
 *
 * - Matched: today's figures only. The fully diluted shares, the authorized shares and the pool
 *   reserved and available as totals, the price per share in force, the latest round's post
 *   money, and SAFEs and notes outstanding as totals; never one share class, one plan, a past
 *   round or an old valuation (capValuesOf; `all` gives every row, for a caller that shows them).
 *   Never money raised (capCashRaised, left out on purpose, as decks show it), nor the count of
 *   SAFEs, nor a count under 10,000.
 * - A figure showing two or more significant digits matches when the cap figure, rounded to the
 *   precision it shows, is it: $19,850,000 is "$20M" and "$19.9M", never "$19M". One showing one
 *   significant digit counts only with a currency or a scale word, and then only exactly: "$2M",
 *   "2 million" and "₹2 crore" match a cap figure of exactly that value, and a bare "2" never counts
 *   (the owner's rule, round 11b).
 * - Money matches only with a currency shown, its own ("$" for any dollar or a peso written with it, the yen sign for yen or yuan,
 *   "cents" for any, "US cents" for US dollars). A count matches only with none. A price per share
 *   matches only exactly, with a currency, in cents, or said "per share". A percent never matches.
 * - Forms read here only (madeUpFigures in src/lib/raise/said/intro.ts keeps its own rule):
 *   - digits with comma, space, apostrophe or dot groups and decimals, and lakh groups
 *     ("15,00,000") only with the rupee sign or INR;
 *   - k, m, Mio., mln, million(s), bn, b, billion(s), lakh(s) and crore(s), joined by a space or a
 *     hyphen; mm and mn, and k, m or b after a space, only with a currency;
 *   - scientific notation, cents, and numbers in words ("twenty million", "nineteen point eight
 *     five million", "one and a half million", "a hundred and twenty thousand");
 *   - a currency before or after, in brackets or not, or after a hyphen ("12-million-dollar"): a
 *     sign, "US dollars" or "U.S. dollars", and any ISO 4217 code ("CHF 12M", "12M CHF"); a code
 *     in lower case only for the common ones (usd, gbp, eur, cad, aud, nzd, inr, sgd, chf, jpy,
 *     cny, hkd, sek, nok, dkk), and only at the start of a word, so "fraud" or "all" says none.
 * - A number typed or charted matches only a cap figure it equals, however few digits it shows, with
 *   its unit and a currency for money. Before anything is read, one could match only as money with a
 *   currency or as a count of 10,000 or more.
 * - Only figures new in their own place are matched (capPlaceMatches): a figure that matches a cap
 *   figure an old figure in that place matched too, showing it no more closely, never blocks. The
 *   same value in another unit or currency is new.
 */

/** The cap figures matched: every one but money raised and the count of SAFEs. */
export const CAP_MEANINGS_MATCHED = ["capFullyDiluted", "capAuthorizedShares", "capPoolReserved", "capPoolAvailable", "capFmvPerShare", "capPostMoney", "capConvertiblesInvested", "capNotesOutstanding"] as const satisfies readonly MeaningKey[];
/** Counts below this would match ordinary numbers. */
const SMALL_COUNT = 10_000;
/** The fewest significant digits a figure shows to match by rounding; fewer count only exactly, with a currency or a scale word (see fewDigitsCount). */
const MIN_DIGITS = 2;
/** Figures read today as one total across rows (each share class, each plan; the convertibles summary). */
const TOTALS: ReadonlySet<string> = new Set(["capAuthorizedShares", "capPoolReserved", "capPoolAvailable", "capConvertiblesInvested", "capNotesOutstanding"]);

/** One of the brand's cap figures to match against: its meaning, where it came from, and its currency when it is money. */
export interface CapValue {
  meaning: MeaningKey;
  connector: string;
  connectionId: string;
  money: boolean;
  currency: string | null;
  value: number;
}

/** What one place of a write holds. */
export interface CapPlace {
  /** Where it goes, as the refusal names it: "slides.3.points.2", "answer", "wins.1". */
  where: string;
  /** The place it is, for what was there before: the same slide and part, field or answer. `where` when left out. */
  key?: string;
  /** Its words. */
  text?: string;
  /** Its numbers as typed or charted, with their unit and currency when known. */
  values?: ReadonlyArray<{ value: number | null; unit?: string; currency?: string | null }>;
}

/** A figure in some words that matches a cap figure: where it is in the words, and which figure. */
export interface CapFigure {
  at: number;
  end: number;
  meaning: MeaningKey;
  connector: string;
}

/** A currency shown: an ISO code, "$" for any dollar or a peso written with it, ANY for cents, or null for none. */
const ANY = "*";
/**
 * One way to read a figure: its value, the precision it shows, its currency, and whether it is a
 * percent or said per share. `weak`: money only from a code that is a word too (Rs, PHP, COP) with
 * no scale, group of thousands or cents to say it is money, so before anything is read it could
 * match only as a count would. `big`: the scale it ends with when nothing follows it ("$19
 * million"), so a smaller part right after it may join it ("$19 million 850 thousand"). `scale`: the
 * scale word it was read with, when it was. `thousands`: one dot group read as a group of thousands
 * ("850.000" as 850,000), which shows three more whole digits than it has before the dot.
 */
type Reading = { value: number; precision: number; currency: string | null; percent: boolean; perShare: boolean; decimals: number; weak?: boolean; big?: number; scale?: number; thousands?: boolean };
/**
 * A figure: one number where it is written, with one span (a code or sign before it that a reading
 * uses, its digits or words, its scale, a code after it that a reading uses, and "a share"), and
 * every way it may be read. It matches when any of its readings does. A code between two figures is
 * read by both, each with it and without it, so both spans hold it.
 */
type Figure = { at: number; end: number; readings: Reading[] };

const latestDay = (rows: ReadonlyArray<UseRead["rows"][number]>) => rows.reduce<string | null>((d, r) => (r.keys.day && (!d || r.keys.day > d) ? r.keys.day : d), null);

/**
 * The cap figures to match against, from the reads of a cap table (readByUse with
 * equity.cap_table, across): today's figures by default (see above), or with `all` every row and
 * the totals. Each money figure has its row's currency; a count under 10,000 is left out.
 */
export function capValuesOf(reads: ReadonlyArray<Pick<UseRead, "connectionId" | "connector" | "rows">>, opts: { all?: boolean } = {}): CapValue[] {
  const out: CapValue[] = [];
  const add = (read: Pick<UseRead, "connectionId" | "connector">, meaning: MeaningKey, value: number, currency: string | null) => {
    const money = MEANINGS[meaning].unit === "money";
    if (!out.some((v) => v.meaning === meaning && v.value === value && v.currency === (money ? currency : null))) out.push({ meaning, connector: read.connector, connectionId: read.connectionId, money, currency: money ? currency : null, value });
  };
  for (const read of reads) {
    for (const meaning of CAP_MEANINGS_MATCHED) {
      const rows = read.rows.filter((r) => typeof r.m[meaning] === "number" && Number.isFinite(r.m[meaning]));
      if (!rows.length) continue;
      const valueOf = (r: (typeof rows)[number]) => r.m[meaning] as number;
      const currencyOf = (r: (typeof rows)[number]) => r.keys.currency ?? null;
      if (TOTALS.has(meaning)) {
        const byCurrency = new Map<string | null, number>();
        for (const r of rows) byCurrency.set(currencyOf(r), (byCurrency.get(currencyOf(r)) ?? 0) + valueOf(r));
        for (const [currency, total] of byCurrency) add(read, meaning, total, currency);
        if (opts.all) for (const r of rows) add(read, meaning, valueOf(r), currencyOf(r));
        continue;
      }
      let today = rows;
      if (!opts.all && meaning === "capFmvPerShare") {
        // The price in force: an active valuation, never an expense accounting value (asc718).
        const active = rows.filter((r) => r.keys.status === "active" && r.keys.priceType !== "asc718");
        today = active.length || rows.some((r) => r.keys.status) ? active : rows.filter((r) => r.keys.day === latestDay(rows));
      } else if (!opts.all) {
        const day = latestDay(rows);
        today = day ? rows.filter((r) => r.keys.day === day) : rows;
      }
      for (const r of today) add(read, meaning, valueOf(r), currencyOf(r));
    }
  }
  return out.filter((v) => v.money || v.value >= SMALL_COUNT);
}

/** A brand language's words for a figure (see FIGURE_WORDS). */
export type FigureWords = {
  thousand: readonly string[];
  million: readonly string[];
  billion: readonly string[];
  /**
   * The words for a currency written after a number, by the currency each says: an ISO code, or "$"
   * for any dollar (or a peso written with "$"), "kr" for any krona or krone, "fr" for any franc and "peso" for any peso.
   */
  money: Readonly<Record<string, readonly string[]>>;
  /** The language's number words, read before its scale words (see NumberWords). English has WORDS instead. */
  numbers?: NumberWords;
};

/**
 * A brand language's words for a number, read only right before one of the language's scale words
 * ("acht Millionen Euro", "ośmiu milionów złotych", "huit millions d'euros"), never alone ("zwölf
 * Euro" stays words). From the language's grammar: zero to twenty, each ten and a hundred in their
 * standard forms and in every form they take before a scale word, and the hundreds where the language
 * says them in one word. Parts join as the language writes them: in one word ("zweihundert",
 * "dreiundzwanzig", "tjugotvå", "ventidue", "kaksikymmentäkaksi"), with a hyphen ("vingt-deux") or
 * with spaces ("treinta y dos", "dwadzieścia dwa"). A form with a hyphen is read from its parts.
 */
export type NumberWords = {
  /** Each number's forms by its value, with a space between forms. */
  words: Readonly<Record<number, string>>;
  /** The words that join a ten and a one, or the hundreds and the rest ("treinta y dos", "vingt et un", "cento e vinte"), with a space between them. */
  and?: string;
  /** Whether a one comes before its ten, joined inside one word ("dreiundzwanzig", "drieëntwintig", "toogtyve"); apart they are two numbers ("zwischen zwei und zwanzig"). */
  onesFirst?: boolean;
  /** The tens a teen follows to make the number between them (French "soixante-douze" 72, "quatre-vingt-onze" 91). */
  teensAfter?: readonly number[];
};

/** Finnish words in their singular cases, nominative to abessive: a number's case goes on the words after it, always in the singular ("19,85 miljoonaa dollaria", "miljoonan euron", "miljoonalla eurolla"). */
const FI = {
  miljoona: "miljoona miljoonan miljoonaa miljoonassa miljoonasta miljoonaan miljoonalla miljoonalta miljoonalle miljoonana miljoonaksi miljoonatta",
  miljardi: "miljardi miljardin miljardia miljardissa miljardista miljardiin miljardilla miljardilta miljardille miljardina miljardiksi miljarditta",
  tuhat: "tuhat tuhannen tuhatta tuhannessa tuhannesta tuhanteen tuhannella tuhannelta tuhannelle tuhantena tuhanneksi tuhannetta",
  dollari: "dollari dollarin dollaria dollarissa dollarista dollariin dollarilla dollarilta dollarille dollarina dollariksi dollaritta",
  euro: "euro euron euroa eurossa eurosta euroon eurolla eurolta eurolle eurona euroksi eurotta",
  kruunu: "kruunu kruunun kruunua kruunussa kruunusta kruunuun kruunulla kruunulta kruunulle kruununa kruunuksi kruunutta",
} satisfies Record<string, string>;
const fi = (w: keyof typeof FI, before = "") => FI[w].split(" ").map((x) => before + x);

/**
 * Finnish numbers in the same twelve cases, nominative to abessive. A number agrees with the scale
 * word after it ("kahdeksan miljoonaa", "kahdeksalla miljoonalla"); a teen adds "toista" to its one
 * in any case ("kahdeksantoista", "kahdeksallatoista"), a ten puts ten in the same case after its one,
 * the partitive in the nominative ("kaksikymmentä", "kahdellakymmenellä"), and a hundred is its one
 * and "sata" ("kaksisataa"), read from the two words.
 */
const FI_NUMBERS: readonly string[] = [
  "nolla nollan nollaa nollassa nollasta nollaan nollalla nollalta nollalle nollana nollaksi nollatta",
  "yksi yhden yhtä yhdessä yhdestä yhteen yhdellä yhdeltä yhdelle yhtenä yhdeksi yhdettä",
  "kaksi kahden kahta kahdessa kahdesta kahteen kahdella kahdelta kahdelle kahtena kahdeksi kahdetta",
  "kolme kolmen kolmea kolmessa kolmesta kolmeen kolmella kolmelta kolmelle kolmena kolmeksi kolmetta",
  "neljä neljän neljää neljässä neljästä neljään neljällä neljältä neljälle neljänä neljäksi neljättä",
  "viisi viiden viittä viidessä viidestä viiteen viidellä viideltä viidelle viitenä viideksi viidettä",
  "kuusi kuuden kuutta kuudessa kuudesta kuuteen kuudella kuudelta kuudelle kuutena kuudeksi kuudetta",
  "seitsemän seitsemän seitsemää seitsemässä seitsemästä seitsemään seitsemällä seitsemältä seitsemälle seitsemänä seitsemäksi seitsemättä",
  "kahdeksan kahdeksan kahdeksaa kahdeksassa kahdeksasta kahdeksaan kahdeksalla kahdeksalta kahdeksalle kahdeksana kahdeksaksi kahdeksatta",
  "yhdeksän yhdeksän yhdeksää yhdeksässä yhdeksästä yhdeksään yhdeksällä yhdeksältä yhdeksälle yhdeksänä yhdeksäksi yhdeksättä",
  "kymmenen kymmenen kymmentä kymmenessä kymmenestä kymmeneen kymmenellä kymmeneltä kymmenelle kymmenenä kymmeneksi kymmenettä",
];
const FI_SATA = "sata sadan sataa sadassa sadasta sataan sadalla sadalta sadalle satana sadaksi sadatta";
function finnishNumbers(): Record<number, string> {
  const cases = FI_NUMBERS.map((x) => x.split(" "));
  const tenAfterOne = cases[10]!.map((x, c) => (c === 0 ? cases[10]![2]! : x));
  const out: Record<number, string> = Object.fromEntries(cases.map((forms, v) => [v, forms.join(" ")]));
  for (let one = 1; one <= 9; one++) {
    out[10 + one] = cases[one]!.map((x) => `${x}toista`).join(" ");
    if (one >= 2) out[one * 10] = cases[one]!.map((x, c) => x + tenAfterOne[c]).join(" ");
  }
  out[100] = FI_SATA;
  return out;
}
/** Italian tens drop their last vowel before uno and otto ("ventuno", "trentotto"). */
const IT_TENS: Record<number, string> = { 20: "venti", 30: "trenta", 40: "quaranta", 50: "cinquanta", 60: "sessanta", 70: "settanta", 80: "ottanta", 90: "novanta" };
const italianElided = () => Object.fromEntries(Object.entries(IT_TENS).flatMap(([t, w]) => [[Number(t) + 1, `${w.slice(0, -1)}uno`], [Number(t) + 8, `${w.slice(0, -1)}otto`]]));

/**
 * Each brand language's words for a figure (src/lib/signals/markets.ts LANGUAGES): a thousand, a
 * million and a billion in every form a number takes before them, and the US dollar, the euro and
 * the language's own currencies in every form after a number. From CLDR 48, as Node's ICU 78 gives
 * it: the compact long and short forms of 1, 2, 5, 12, 22, 25 and 1.5 of each scale (one for each
 * plural category), and each currency's display names in each plural category. Polish and Finnish
 * add the case forms from their grammars: Polish takes the genitive singular after a decimal ("1,5
 * miliona"), the nominative plural after 2 to 4, the genitive plural after 5 or more and other
 * cases after a preposition, so every case of both numbers is here; Finnish takes the partitive
 * singular after a number and agrees in every other case, always in the singular (FI). Left out:
 * short forms that are other words after a number ("12 t" and Swedish "12 tn" are tonnes), "real"
 * and "won", which are English words ("reais" and "Brazilian real" are read), and Chinese,
 * Japanese and Korean scales other than as HAN reads them. mm, mn, md, mds, mdr, mia and "mill"
 * with no dot count only with a currency, and "mil" is read both ways (see digitsFound). mln, Mln.
 * and mln., the standard short form in Polish, Dutch, Italian and others, and "mill." with its dot,
 * the short form in Norwegian and Spanish, are a million for a count too. Polish "dol." is dollars,
 * as the press writes it ("24,6 mln dol."). Each language but English, Japanese and Korean has its
 * number words too (NumberWords); English reads them with WORDS, and Japanese and Korean number words
 * ("八億円") are a known limit.
 */
export const FIGURE_WORDS: Readonly<Record<string, FigureWords>> = {
  en: {
    thousand: ["thousand", "thousands", "k"],
    million: ["million", "millions", "m", "mm", "mn.", "mill."],
    billion: ["billion", "billions", "b", "bn.", "bil.", "bln."],
    money: {
      $: ["dollar", "dollars"],
      USD: ["US dollar", "US dollars", "U.S. dollar", "U.S. dollars", "American dollar", "American dollars"],
      CAD: ["Canadian dollar", "Canadian dollars"],
      AUD: ["Australian dollar", "Australian dollars"],
      NZD: ["New Zealand dollar", "New Zealand dollars"],
      SGD: ["Singapore dollar", "Singapore dollars"],
      HKD: ["Hong Kong dollar", "Hong Kong dollars"],
      EUR: ["euro", "euros"],
      GBP: ["pound", "pounds", "pound sterling", "pounds sterling", "British pound", "British pounds"],
      INR: ["rupee", "rupees", "Indian rupee", "Indian rupees"],
    },
  },
  de: {
    thousand: ["Tausend", "Tsd."],
    million: ["Million", "Millionen", "Mio."],
    billion: ["Milliarde", "Milliarden", "Mrd.", "Md.", "Mia."],
    money: {
      $: ["Dollar", "Dollars"],
      USD: ["US-Dollar", "US-Dollars", "amerikanische Dollar", "amerikanischen Dollar"],
      EUR: ["Euro", "Euros"],
      CHF: ["Franken", "Schweizer Franken"],
      GBP: ["Pfund Sterling", "britische Pfund", "britischen Pfund"],
    },
    numbers: {
      words: {
        0: "null", 1: "ein eine einen einem einer eines eins", 2: "zwei zwo", 3: "drei", 4: "vier", 5: "fünf", 6: "sechs", 7: "sieben", 8: "acht", 9: "neun", 10: "zehn",
        11: "elf", 12: "zwölf", 13: "dreizehn", 14: "vierzehn", 15: "fünfzehn", 16: "sechzehn", 17: "siebzehn", 18: "achtzehn", 19: "neunzehn", 20: "zwanzig",
        30: "dreißig dreissig", 40: "vierzig", 50: "fünfzig", 60: "sechzig", 70: "siebzig", 80: "achtzig", 90: "neunzig", 100: "hundert",
      },
      and: "und",
      onesFirst: true,
    },
  },
  fr: {
    thousand: ["mille", "millier", "milliers", "k"],
    million: ["million", "millions", "M"],
    billion: ["milliard", "milliards", "Md.", "Mds"],
    money: {
      $: ["dollar", "dollars"],
      USD: ["dollar des États-Unis", "dollars des États-Unis", "dollar américain", "dollars américains", "dollar US", "dollars US"],
      CAD: ["dollar canadien", "dollars canadiens"],
      EUR: ["euro", "euros"],
      fr: ["franc", "francs", "francs CFA"],
      CHF: ["franc suisse", "francs suisses"],
      GBP: ["livre sterling", "livres sterling"],
    },
    numbers: {
      words: {
        0: "zéro", 1: "un une", 2: "deux", 3: "trois", 4: "quatre", 5: "cinq", 6: "six", 7: "sept", 8: "huit", 9: "neuf", 10: "dix",
        11: "onze", 12: "douze", 13: "treize", 14: "quatorze", 15: "quinze", 16: "seize", 17: "dix-sept", 18: "dix-huit", 19: "dix-neuf", 20: "vingt vingts",
        30: "trente", 40: "quarante", 50: "cinquante", 60: "soixante", 70: "soixante-dix septante", 80: "quatre-vingt quatre-vingts huitante octante", 90: "quatre-vingt-dix nonante", 100: "cent cents",
      },
      and: "et",
      teensAfter: [60, 80],
    },
  },
  nl: {
    thousand: ["duizend"],
    million: ["miljoen", "miljoenen", "mln."],
    billion: ["miljard", "miljarden", "mld.", "mrd."],
    money: { $: ["dollar", "dollars"], USD: ["Amerikaanse dollar", "Amerikaanse dollars"], EUR: ["euro", "euro's"] },
    numbers: {
      words: {
        0: "nul", 1: "een één", 2: "twee", 3: "drie", 4: "vier", 5: "vijf", 6: "zes", 7: "zeven", 8: "acht", 9: "negen", 10: "tien",
        11: "elf", 12: "twaalf", 13: "dertien", 14: "veertien", 15: "vijftien", 16: "zestien", 17: "zeventien", 18: "achttien", 19: "negentien", 20: "twintig",
        30: "dertig", 40: "veertig", 50: "vijftig", 60: "zestig", 70: "zeventig", 80: "tachtig", 90: "negentig", 100: "honderd",
      },
      and: "en ën",
      onesFirst: true,
    },
  },
  es: {
    thousand: ["mil"],
    million: ["millón", "millones", "mill.", "MM"],
    billion: ["mil millones", "millardo", "millardos"],
    money: {
      $: ["dólar", "dólares"],
      USD: ["dólar estadounidense", "dólares estadounidenses", "dólar americano", "dólares americanos"],
      EUR: ["euro", "euros"],
      peso: ["peso", "pesos"],
      MXN: ["peso mexicano", "pesos mexicanos"],
      GBP: ["libra esterlina", "libras esterlinas"],
    },
    numbers: {
      words: {
        0: "cero", 1: "uno un una", 2: "dos", 3: "tres", 4: "cuatro", 5: "cinco", 6: "seis", 7: "siete", 8: "ocho", 9: "nueve", 10: "diez",
        11: "once", 12: "doce", 13: "trece", 14: "catorce", 15: "quince", 16: "dieciséis dieciseis", 17: "diecisiete", 18: "dieciocho", 19: "diecinueve", 20: "veinte",
        21: "veintiuno veintiún veintiun veintiuna", 22: "veintidós veintidos", 23: "veintitrés veintitres", 24: "veinticuatro", 25: "veinticinco", 26: "veintiséis veintiseis", 27: "veintisiete", 28: "veintiocho", 29: "veintinueve",
        30: "treinta", 40: "cuarenta", 50: "cincuenta", 60: "sesenta", 70: "setenta", 80: "ochenta", 90: "noventa", 100: "cien ciento",
        200: "doscientos doscientas", 300: "trescientos trescientas", 400: "cuatrocientos cuatrocientas", 500: "quinientos quinientas", 600: "seiscientos seiscientas", 700: "setecientos setecientas", 800: "ochocientos ochocientas", 900: "novecientos novecientas",
      },
      and: "y",
    },
  },
  it: {
    thousand: ["mille", "mila"],
    million: ["milione", "milioni", "Mln."],
    billion: ["miliardo", "miliardi", "Mld.", "Mrd."],
    money: {
      $: ["dollaro", "dollari"],
      USD: ["dollaro statunitense", "dollari statunitensi", "dollari americani", "dollari USA"],
      EUR: ["euro"],
      fr: ["franco", "franchi"],
      CHF: ["franco svizzero", "franchi svizzeri"],
      GBP: ["sterlina", "sterline"],
    },
    numbers: {
      words: {
        0: "zero", 1: "uno un una", 2: "due", 3: "tre tré", 4: "quattro", 5: "cinque", 6: "sei", 7: "sette", 8: "otto", 9: "nove", 10: "dieci",
        11: "undici", 12: "dodici", 13: "tredici", 14: "quattordici", 15: "quindici", 16: "sedici", 17: "diciassette", 18: "diciotto", 19: "diciannove",
        ...IT_TENS, ...italianElided(), 100: "cento",
      },
    },
  },
  pt: {
    thousand: ["mil", "milhar", "milhares"],
    million: ["milhão", "milhões", "mi"],
    billion: ["bilhão", "bilhões", "mil milhões", "bi"],
    money: {
      $: ["dólar", "dólares"],
      USD: ["dólar americano", "dólares americanos", "dólares norte-americanos"],
      EUR: ["euro", "euros"],
      BRL: ["reais", "real brasileiro", "reais brasileiros"],
    },
    numbers: {
      words: {
        0: "zero", 1: "um uma", 2: "dois duas", 3: "três tres", 4: "quatro", 5: "cinco", 6: "seis", 7: "sete", 8: "oito", 9: "nove", 10: "dez",
        11: "onze", 12: "doze", 13: "treze", 14: "catorze quatorze", 15: "quinze", 16: "dezesseis dezasseis", 17: "dezessete dezassete", 18: "dezoito", 19: "dezenove dezanove", 20: "vinte",
        30: "trinta", 40: "quarenta", 50: "cinquenta", 60: "sessenta", 70: "setenta", 80: "oitenta", 90: "noventa", 100: "cem cento",
        200: "duzentos duzentas", 300: "trezentos trezentas", 400: "quatrocentos quatrocentas", 500: "quinhentos quinhentas", 600: "seiscentos seiscentas", 700: "setecentos setecentas", 800: "oitocentos oitocentas", 900: "novecentos novecentas",
      },
      and: "e",
    },
  },
  sv: {
    thousand: ["tusen"],
    million: ["miljon", "miljoner", "milj.", "mn."],
    billion: ["miljard", "miljarder", "md", "mdr"],
    money: { $: ["dollar", "dollarn"], USD: ["amerikansk dollar", "amerikanska dollar"], EUR: ["euro", "euron"], SEK: ["krona", "kronor", "kronan", "svensk krona", "svenska kronor"], kr: ["kr", "kr."] },
    numbers: {
      words: {
        0: "noll", 1: "en ett", 2: "två", 3: "tre", 4: "fyra", 5: "fem", 6: "sex", 7: "sju", 8: "åtta", 9: "nio", 10: "tio",
        11: "elva", 12: "tolv", 13: "tretton", 14: "fjorton", 15: "femton", 16: "sexton", 17: "sjutton", 18: "arton", 19: "nitton", 20: "tjugo",
        30: "trettio", 40: "fyrtio", 50: "femtio", 60: "sextio", 70: "sjuttio", 80: "åttio", 90: "nittio", 100: "hundra",
      },
      and: "och",
    },
  },
  nb: {
    thousand: ["tusen"],
    million: ["million", "millioner", "mill."],
    billion: ["milliard", "milliarder", "mrd."],
    money: { $: ["dollar", "dollaren"], USD: ["amerikansk dollar", "amerikanske dollar"], EUR: ["euro", "euroen"], kr: ["krone", "kroner", "kr", "kr."], NOK: ["norsk krone", "norske kroner"] },
    numbers: {
      words: {
        0: "null", 1: "en ett én ei", 2: "to", 3: "tre", 4: "fire", 5: "fem", 6: "seks", 7: "sju syv", 8: "åtte", 9: "ni", 10: "ti",
        11: "elleve", 12: "tolv", 13: "tretten", 14: "fjorten", 15: "femten", 16: "seksten", 17: "sytten", 18: "atten", 19: "nitten", 20: "tjue tyve",
        30: "tretti tredve", 40: "førti", 50: "femti", 60: "seksti", 70: "sytti", 80: "åtti", 90: "nitti", 100: "hundre",
      },
      and: "og",
      onesFirst: true,
    },
  },
  da: {
    thousand: ["tusind", "tusinde"],
    million: ["million", "millioner", "mio."],
    billion: ["milliard", "milliarder", "mia."],
    money: { $: ["dollar", "dollaren"], USD: ["amerikansk dollar", "amerikanske dollar"], EUR: ["euro", "euroen"], kr: ["krone", "kroner", "kr", "kr."], DKK: ["dansk krone", "danske kroner"] },
    numbers: {
      words: {
        0: "nul", 1: "en et én ét", 2: "to", 3: "tre", 4: "fire", 5: "fem", 6: "seks", 7: "syv", 8: "otte", 9: "ni", 10: "ti",
        11: "elleve", 12: "tolv", 13: "tretten", 14: "fjorten", 15: "femten", 16: "seksten", 17: "sytten", 18: "atten", 19: "nitten", 20: "tyve",
        30: "tredive", 40: "fyrre fyrretyve", 50: "halvtreds halvtredsindstyve", 60: "tres tresindstyve", 70: "halvfjerds halvfjerdsindstyve", 80: "firs firsindstyve", 90: "halvfems halvfemsindstyve", 100: "hundrede",
      },
      and: "og",
      onesFirst: true,
    },
  },
  fi: {
    thousand: [...fi("tuhat"), "tuh."],
    million: [...fi("miljoona"), "milj."],
    billion: [...fi("miljardi"), "mrd."],
    money: {
      $: fi("dollari"),
      USD: fi("dollari", "Yhdysvaltain "),
      EUR: fi("euro"),
      kr: fi("kruunu"),
      SEK: fi("kruunu", "Ruotsin "),
      NOK: fi("kruunu", "Norjan "),
      DKK: fi("kruunu", "Tanskan "),
    },
    numbers: { words: finnishNumbers() },
  },
  pl: {
    thousand: ["tysiąc", "tysiąca", "tysiącowi", "tysiącem", "tysiącu", "tysiące", "tysięcy", "tysiącom", "tysiącami", "tysiącach", "tys."],
    million: ["milion", "miliona", "milionowi", "milionem", "milionie", "miliony", "milionów", "milionom", "milionami", "milionach", "mln."],
    billion: ["miliard", "miliarda", "miliardowi", "miliardem", "miliardzie", "miliardy", "miliardów", "miliardom", "miliardami", "miliardach", "mld."],
    money: {
      $: ["dolar", "dolara", "dolarowi", "dolarem", "dolarze", "dolary", "dolarów", "dolarom", "dolarami", "dolarach", "dol."],
      USD: ["dolar amerykański", "dolara amerykańskiego", "dolary amerykańskie", "dolarów amerykańskich"],
      EUR: ["euro"],
      PLN: [
        "zł", "złoty", "złotego", "złotemu", "złotym", "złote", "złotych", "złotymi", "złoty polski", "złotego polskiego", "złote polskie", "złotych polskich",
        "złotówka", "złotówki", "złotówce", "złotówkę", "złotówką", "złotówek", "złotówkom", "złotówkami", "złotówkach",
      ],
    },
    numbers: {
      words: {
        0: "zero zera zeru zerem zerze", 1: "jeden jedna jedno jednego jednej jednemu jednym jedną", 2: "dwa dwie dwóch dwu dwom dwóm dwoma dwiema", 3: "trzy trzech trzem trzema", 4: "cztery czterech czterem czterema",
        5: "pięć pięciu pięcioma", 6: "sześć sześciu sześcioma", 7: "siedem siedmiu siedmioma", 8: "osiem ośmiu ośmioma", 9: "dziewięć dziewięciu dziewięcioma", 10: "dziesięć dziesięciu dziesięcioma",
        11: "jedenaście jedenastu jedenastoma", 12: "dwanaście dwunastu dwunastoma", 13: "trzynaście trzynastu trzynastoma", 14: "czternaście czternastu czternastoma", 15: "piętnaście piętnastu piętnastoma",
        16: "szesnaście szesnastu szesnastoma", 17: "siedemnaście siedemnastu siedemnastoma", 18: "osiemnaście osiemnastu osiemnastoma", 19: "dziewiętnaście dziewiętnastu dziewiętnastoma", 20: "dwadzieścia dwudziestu dwudziestoma",
        30: "trzydzieści trzydziestu trzydziestoma", 40: "czterdzieści czterdziestu czterdziestoma", 50: "pięćdziesiąt pięćdziesięciu pięćdziesięcioma", 60: "sześćdziesiąt sześćdziesięciu sześćdziesięcioma",
        70: "siedemdziesiąt siedemdziesięciu siedemdziesięcioma", 80: "osiemdziesiąt osiemdziesięciu osiemdziesięcioma", 90: "dziewięćdziesiąt dziewięćdziesięciu dziewięćdziesięcioma", 100: "sto stu stoma",
        200: "dwieście dwustu dwustoma", 300: "trzysta trzystu trzystoma", 400: "czterysta czterystu czterystoma", 500: "pięćset pięciuset", 600: "sześćset sześciuset", 700: "siedemset siedmiuset", 800: "osiemset ośmiuset", 900: "dziewięćset dziewięciuset",
      },
    },
  },
  ja: {
    thousand: ["千"],
    million: ["百万", "\u30df\u30ea\u30aa\u30f3"],
    billion: ["十億"],
    money: { $: ["ドル"], USD: ["米ドル", "USドル"], EUR: ["ユーロ"], JPY: ["円", "日本円"] },
  },
  ko: {
    thousand: ["천"],
    million: ["백만"],
    billion: ["십억"],
    money: { $: ["달러"], USD: ["미국 달러"], EUR: ["유로"], KRW: ["원", "대한민국 원"] },
  },
};
/** Chinese, Japanese and Korean: read by HAN and CJK_BIG, never as a scale word. */
const CJK_WORD = /[\p{sc=Han}\p{sc=Hangul}]/u;
const tableWords = (kind: "thousand" | "million" | "billion") => Object.values(FIGURE_WORDS).flatMap((l) => l[kind]).filter((w) => !CJK_WORD.test(w));
/** A scale as SCALES keys it: lower case, no spaces or dots. */
const scaleKey = (w: string) => w.toLowerCase().replace(/[\s.]/g, "");
/** A currency word as SIGNS keys it: lower case, no dots, a space for a hyphen, none before "$". */
const signKey = (w: string) => w.toLowerCase().replace(/\./g, "").replace(/[\s-]+/g, " ").replace(/ (?=\$)/g, "");
const TABLE_SCALES: Record<string, number> = Object.fromEntries([...tableWords("thousand").map((w) => [scaleKey(w), 1e3]), ...tableWords("million").map((w) => [scaleKey(w), 1e6]), ...tableWords("billion").map((w) => [scaleKey(w), 1e9])]);
const TABLE_MONEY = Object.values(FIGURE_WORDS).flatMap((l) => Object.entries(l.money).flatMap(([currency, words]) => words.map((w) => [w, currency] as const)));
/** The scale and the currency a word says in one ("198,5 MSEK", "TEUR 19.850", "500 kEUR", "12 Mkr"), before or after a number. */
const FUSED: Record<string, readonly [scale: number, currency: string]> = Object.fromEntries([
  ...Object.entries({ k: 1e3, t: 1e3, m: 1e6, md: 1e9, mrd: 1e9 }).flatMap(([s, scale]) => ["sek", "nok", "dkk", "isk", "eur", "usd", "chf", "gbp", "pln"].map((c) => [s + c, [scale, c.toUpperCase()]])),
  ["tkr", [1e3, "kr"]],
  ["mkr", [1e6, "kr"]],
  ["mdkr", [1e9, "kr"]],
]);
const FUSED_WORDS = Object.keys(FUSED).sort((a, b) => b.length - a.length).join("|");
/**
 * More of them read only after a number, as before one they are other words: French "24,6 Me" (only
 * so, with its capital and a decimal or group mark, as "10 Me" is often something else), "24 600 t\u20ac"
 * and German "24.600 T\u20ac", and kroner as Danish, Swedish and Norwegian shorten them ("87,5 mio.kr.",
 * "198,5 mnkr"; "87.500 t.kr." is tkr), and Spanish "MDD", millones de d\u00f3lares as the Mexican
 * financial press writes it ("24.6 MDD"). Keyed as SCALES are.
 */
const FUSED_AFTER: Record<string, readonly [scale: number, currency: string]> = { me: [1e6, "EUR"], "t\u20ac": [1e3, "EUR"], miokr: [1e6, "kr"], mnkr: [1e6, "kr"], mdd: [1e6, "USD"] };
const fusedOf = (unit: string) => FUSED[unit] ?? FUSED_AFTER[unit];

/** Signs and words for a currency, in lower case with no dots and a space for a hyphen ("U.S.-Dollar" is "us dollar"). "$" is any dollar or a peso written with it, "¥" yen or yuan. */
const SIGNS: Record<string, string> = { ...Object.fromEntries(TABLE_MONEY.map(([w, c]) => [signKey(w), c])), ...Object.fromEntries(Object.entries(FUSED).map(([w, [, c]]) => [w, c])), $: "$", us$: "USD", $us: "USD", "us dollar": "USD", "us dollars": "USD", c$: "CAD", ca$: "CAD", a$: "AUD", au$: "AUD", nz$: "NZD", s$: "SGD", hk$: "HKD", r$: "BRL", rmb: "CNY", rs: "INR", "£": "GBP", "€": "EUR", "₹": "INR", "¥": "¥", dollar: "$", dollars: "$", pound: "GBP", pounds: "GBP", euro: "EUR", euros: "EUR",
  // Dollars in Spanish, Portuguese, Italian, Romanian, Polish, Turkish, Indonesian and Vietnamese, and the signs written after a number in Chinese, Japanese and Korean.
  dólar: "$", dólares: "$", dolar: "$", dolares: "$", dolari: "$", dolary: "$", dolara: "$", dolarów: "$", dollari: "$", "đô la": "$", "đôla": "$",
  美元: "USD", 美金: "USD", 米ドル: "USD", usドル: "USD", "us ドル": "USD", ドル: "$", 달러: "$", 원: "KRW", 人民币: "CNY", 元: "CNY", 日元: "JPY", 円: "JPY", 欧元: "EUR", 歐元: "EUR", ユーロ: "EUR", 유로: "EUR",
  // Kronor and kroner ("kr" any krona or krone), the euro in Finnish and the zloty.
  kr: "kr", kronor: "SEK", krona: "SEK", kroner: "kr", krone: "kr", euroa: "EUR", zł: "PLN", złotych: "PLN", złote: "PLN", złoty: "PLN",
  // Dollars and euros in Arabic.
  دولار: "$", دولارات: "$", "دولار أمريكي": "USD", يورو: "EUR",
  // Francs (any, "Franken" Swiss), rupees, yen, libras (pounds), roubles, riyals and dirhams, written after a number, and euros and rupees before one too.
  franc: "fr", francs: "fr", franken: "CHF", rupee: "INR", rupees: "INR", yen: "JPY", libra: "GBP", libras: "GBP",
  ruble: "RUB", rubles: "RUB", rouble: "RUB", roubles: "RUB", "\u0440\u0443\u0431\u043b\u0435\u0439": "RUB", "\u0440\u0443\u0431\u043b\u044f": "RUB", "\u0440\u0443\u0431\u043b\u044c": "RUB",
  "\u0631\u064a\u0627\u0644": "riyal", "\u062f\u0631\u0647\u0645": "dirham",
  // Francs before a number ("Fr. 2", "SFr 2"), and the rand ("R 2", weak, see figureOf).
  fr: "fr", sfr: "CHF", r: "ZAR",
  // Currency signs with one currency each ("₩" and full width "￦" are won; the rial sign any riyal or rial, the rupee sign rupees). Any other sign reads as any currency (see currencyOf).
  "\ufdfc": "riyal", "\u20a8": "INR", "₩": "KRW", "₪": "ILS", "₺": "TRY", "₱": "PHP", "₽": "RUB", "₴": "UAH", "₦": "NGN", "₫": "VND", "฿": "THB", "₸": "KZT", "₼": "AZN", "₾": "GEL", "₡": "CRC", "֏": "AMD", "৳": "BDT",
  "៛": "KHR", "₲": "PYG", "₵": "GHS", "₭": "LAK", "₮": "MNT", "؋": "AFN", "\ua838": "INR", "\u0bf9": "INR", "\u0af1": "INR" };
/** Codes read in any case, as people write them in lower case too. */
const ANY_CASE: ReadonlySet<string> = new Set(["USD", "GBP", "EUR", "CAD", "AUD", "NZD", "INR", "SGD", "CHF", "JPY", "CNY", "HKD", "SEK", "NOK", "DKK"]);
/** Every ISO 4217 code this runtime knows (Carta gives a cap table's currency as one): any other than ANY_CASE counts only written in capitals. */
const ISO: ReadonlySet<string> = new Set([...ANY_CASE, ...(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : [])]);
/**
 * Codes that are English words or common abbreviations too ("ALL 10,240,000", "10,240,000 SAR units"
 * for stock appreciation rights, "IRR" for a return, "TMT" or "SDG" in a deck): read both ways, as
 * money in that currency and as a plain number.
 */
const WORDLIKE: ReadonlySet<string> = new Set(["ALL", "AMD", "BAM", "BOB", "COP", "CUP", "GEL", "IRR", "MAD", "MOP", "PEN", "PHP", "RUB", "SAR", "SDG", "SOS", "TMT", "TOP", "TRY"]);
/**
 * Currency words that are ordinary words after a number too: as money, weak unless a scale word, a
 * group of thousands or two decimals says it is money, and as a plain number only beside weak money
 * (figureOf), so "12 z\u0142otymi medalami" reads both ways and "1,84 mln z\u0142otych" as money only.
 * Polish "zloty" in the forms that are also the adjective golden ("12 z\u0142otymi medalami", "12
 * z\u0142otych medali"), and Finnish "kruunu" alone, also a crown ("120 kruunua" may be dental crowns).
 * "z\u0142" and "Ruotsin kruunua" are money only. "sterling" is money only with pounds, a pound sign or
 * GBP ("12 pounds sterling", "\u00a312M sterling"), never alone ("925 sterling silver").
 */
const WEAK_WORDS: ReadonlySet<string> = new Set(["z\u0142oty", "z\u0142otego", "z\u0142otemu", "z\u0142otym", "z\u0142ote", "z\u0142otych", "z\u0142otymi", ...FI.kruunu.split(" ")]);
/** Every code, for the patterns: matched in any case, then kept only as currencyOf says. */
const CODES = [...ISO].map((c) => c.toLowerCase()).join("|");

/**
 * The currency a sign, word or code says, or null: a code other than ANY_CASE only in capitals, so
 * "all" or "top" says none, and a currency sign with no one currency ("¤", "₿") any. Brackets
 * around it are dropped.
 */
function currencyOf(raw: string | undefined): string | null {
  const said = (raw ?? "").replace(/[()]/g, "").trim();
  if (!said) return null;
  const plain = signKey(said);
  if (Object.hasOwn(SIGNS, plain)) return SIGNS[plain]!;
  if (/^\p{Sc}$/u.test(plain)) return ANY;
  const code = said.toUpperCase();
  return ISO.has(code) && (ANY_CASE.has(code) || said === code) ? code : null;
}

/**
 * What a sign that could be several currencies may be narrowed to by a code after the number: "$12M
 * CAD", the yen sign and JPY, or "kr" and NOK. "$" is the sign of the Mexican, Argentine, Chilean,
 * Colombian, Uruguayan, Dominican and Cuban pesos too, as Intl writes MXN in es-MX ("$24,600,000.00").
 */
const NARROWS: Record<string, ReadonlySet<string>> = {
  $: new Set(["USD", "CAD", "AUD", "NZD", "SGD", "HKD", "MXN", "ARS", "CLP", "COP", "UYU", "DOP", "CUP"]),
  "\u00a5": new Set(["JPY", "CNY"]),
  kr: new Set(["SEK", "NOK", "DKK", "ISK"]),
  fr: new Set(["CHF", "XOF", "XAF", "XPF", "CDF", "RWF", "BIF", "DJF", "GNF", "KMF"]),
  riyal: new Set(["SAR", "QAR", "OMR", "YER", "IRR"]),
  dirham: new Set(["AED", "MAD"]),
  peso: new Set(["MXN", "COP", "ARS", "CLP", "PHP", "UYU", "DOP", "CUP"]),
};

/**
 * A figure's currency from what is before it and after it: the one before wins, and one after only
 * narrows a "$", a yen sign or a sign of any currency before it to one of the currencies it could
 * be, or replaces a code before that is a word too (`wordBefore`). So "$19.85M EUR equivalent" stays
 * dollars, "$12M CAD" is Canadian and "TOP 19.85M USD" is US dollars.
 */
function currencyBetween(before: string | null, after: string | null, wordBefore = false): string | null {
  if (!before) return after;
  return after && (before === ANY || NARROWS[before]?.has(after) || wordBefore) ? after : before;
}
/** A code written as itself that is a word too ("PHP", "TRY"), never a sign or a word for the same currency ("₱", "₺", "rubles", "\u0440\u0443\u0431\u043b\u0435\u0439"). */
const wordCode = (c: Code | undefined, code: string | null) => !!c && !!code && WORDLIKE.has(code) && c.text.replace(/[()]/g, "").trim().toUpperCase() === code;
/** A currency word after a number that is an ordinary word too (WEAK_WORDS). */
const weakWord = (c: Code | undefined) => !!c && WEAK_WORDS.has(c.text.replace(/[()]/g, "").trim().toLowerCase());

/** Scales, by the unit as written in lower case with no spaces or dots, in the languages YouGrow writes that use digits with a scale word or sign. */
const SCALES: Record<string, number> = {
  ...TABLE_SCALES,
  ...Object.fromEntries(Object.entries(FUSED).map(([w, [scale]]) => [w, scale])),
  k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, mln: 1e6, mio: 1e6, million: 1e6, millions: 1e6, b: 1e9, bn: 1e9, billion: 1e9, billions: 1e9, lakh: 1e5, lakhs: 1e5, crore: 1e7, crores: 1e7,
  // A hundred and a dozen, and a grand: a thousand, in money ("$12 grand", or any currency when none is shown at the end of a clause, see digitsFound).
  hundred: 1e2, dozen: 12, grand: 1e3,
  // A billion as "bil" and "bln", only with a currency, as Swedish "12 bil" is 12 cars.
  bil: 1e9, bln: 1e9,
  // Indian short forms, and crore and lakh in Hindi, read only with rupees: "₹1.98 Cr", "Rs 15 L", "15 lacs", "₹12 \u0915\u0930\u094b\u0921\u093c".
  cr: 1e7, crs: 1e7, lac: 1e5, lacs: 1e5, l: 1e5, "\u0915\u0930\u094b\u0921\u093c": 1e7, "\u0932\u093e\u0916": 1e5,
  // "mil" is a million in English and a thousand in Spanish and Portuguese, so with a currency it is read both ways and without one as a thousand (see digitsFound); "mill" a million.
  mill: 1e6,
  // Brazilian "mi" and "bi" ("R$ 12 mi", "US$ 1,2 bi"), only right after an amount in R$, US$ or BRL, as "10 mi" is miles and "$12 mi hijo" my son.
  mi: 1e6, bi: 1e9,
  // German, Spanish, French, Italian, Portuguese, Dutch, Polish, Romanian, Turkish, Indonesian, Vietnamese, Russian and Ukrainian.
  tausend: 1e3, tsd: 1e3, mila: 1e3, mii: 1e3, tys: 1e3, bin: 1e3, ribu: 1e3, nghìn: 1e3, ngàn: 1e3, тыс: 1e3, тис: 1e3,
  // French and Italian, Dutch, Swedish and Norwegian, Danish, Finnish and Polish thousands.
  mille: 1e3, duizend: 1e3, tusen: 1e3, tusind: 1e3, tuhat: 1e3, tuhatta: 1e3, tysiąc: 1e3, tysiące: 1e3, tysięcy: 1e3,
  millionen: 1e6, millones: 1e6, millón: 1e6, millon: 1e6, milione: 1e6, milioni: 1e6, milion: 1e6, miliony: 1e6, milionów: 1e6, milioane: 1e6, milhão: 1e6, milhões: 1e6, miljoen: 1e6, milyon: 1e6, juta: 1e6, triệu: 1e6,
  // Swedish, Norwegian and Danish, and Finnish millions.
  miljon: 1e6, miljoner: 1e6, millioner: 1e6, miljoona: 1e6, miljoonaa: 1e6, milj: 1e6,
  млн: 1e6, миллион: 1e6, миллиона: 1e6, миллионов: 1e6, мільйон: 1e6, мільйона: 1e6, мільйонів: 1e6,
  milmillones: 1e9, milliard: 1e9, milliards: 1e9, milliarde: 1e9, milliarden: 1e9, mrd: 1e9, miliardo: 1e9, miliardi: 1e9, miliard: 1e9, miliardy: 1e9, miliardów: 1e9, miliarde: 1e9, bilhão: 1e9, bilhões: 1e9, miljard: 1e9, mld: 1e9, milyar: 1e9, miliar: 1e9, tỷ: 1e9, tỉ: 1e9,
  miljarder: 1e9, milliarder: 1e9, miljardi: 1e9, miljardia: 1e9,
  // Arabic: a thousand, a million and a billion.
  ألف: 1e3, الف: 1e3, آلاف: 1e3, مليون: 1e6, ملايين: 1e6, مليار: 1e9, مليارات: 1e9, بليون: 1e9,
  ...Object.fromEntries(Object.entries(FUSED_AFTER).map(([w, [scale]]) => [w, scale])),
  // Swedish thousand, million and billion kronor ("12 Mkr"): a scale and a currency in one.
  tkr: 1e3, mkr: 1e6, mdkr: 1e9,
  млрд: 1e9, миллиард: 1e9, миллиарда: 1e9, миллиардов: 1e9, мільярд: 1e9, мільярда: 1e9, мільярдів: 1e9,
  // Chinese, Japanese and Korean: ten thousand, a hundred million, ten million, a million and a thousand.
  万: 1e4, 萬: 1e4, 만: 1e4, 億: 1e8, 亿: 1e8, 억: 1e8, 千万: 1e7, 千萬: 1e7, 천만: 1e7, 百万: 1e6, 百萬: 1e6, 백만: 1e6, 千: 1e3, 천: 1e3,
};
/** Units that read as a scale only with a currency shown: "3mm aligners" and "10 m" are lengths, "10 mi" miles and "10 bin" bins. */
const NEEDS_CURRENCY = new Set(["mm", "mn", "mill", "mi", "bi", "bin", "bil", "bln", "md", "mds", "mdr", "mia"]);
/** Units that read as a scale only with rupees shown: "15 L" is litres otherwise. */
const RUPEES_ONLY = new Set(["cr", "crs", "lac", "lacs", "l", "\u0915\u0930\u094b\u0921\u093c", "\u0932\u093e\u0916"]);
const SHORT_UNITS = new Set(["k", "m", "b", "mm", "mn"]);
/** Units that read as a scale only in Brazilian reals or with US$ ("R$ 12 mi", "US$ 1,2 bi", "12 mi BRL"). */
const BRAZILIAN = new Set(["mi", "bi"]);

/** Horizontal white space: a code or a scale is read on its number's own line only. */
const H = "[^\\S\\r\\n\\u2028\\u2029]";
/** A letter of a script that writes words with spaces between them: a code or scale ends where such a word does. Chinese, Japanese and Korean signs need no space after them. */
const LETTER = "[\\p{sc=Latin}\\p{sc=Cyrillic}\\p{sc=Greek}\\p{sc=Arabic}]";

/**
 * What makes a number never a figure, in each language a brand writes in (src/lib/signals/markets.ts
 * LANGUAGES) and in any: a percent, a multiple or an ordinal, by the word or sign written right after
 * it ("12,4 Prozent", "12-fach", "12\u00d7", "12\u00ba"). Percent words may follow a space or a hyphen and
 * multiple words of letters too; signs, the letters of an ordinal and "x" follow the number with
 * nothing between. Carta in the Room reads with these lists too.
 */
export const NOT_A_FIGURE: Readonly<Record<"percent" | "multiple" | "ordinal", Readonly<Record<string, readonly string[]>>>> = {
  percent: {
    any: ["%", "\u2030", "\u2031", "pp", "p.p.", "pc"],
    en: ["percent", "per cent", "percentage points", "percentage point", "pct", "basis points", "basis point", "bps", "bp"],
    de: ["Prozent", "Prozentpunkte", "Prozentpunkt"],
    fr: ["pour cent", "pourcent"],
    nl: ["procent", "procentpunt", "procentpunten"],
    es: ["por ciento", "puntos porcentuales"],
    it: ["per cento", "percento", "punti percentuali"],
    pt: ["por cento", "pontos percentuais"],
    sv: ["procent", "procentenheter"],
    nb: ["prosent", "prosentpoeng"],
    da: ["procent", "procentpoint"],
    fi: ["prosenttia", "prosentti", "prosenttiyksikk\u00f6\u00e4"],
    pl: ["procent", "proc.", "punkt\u00f3w procentowych"],
    ja: ["\u30d1\u30fc\u30bb\u30f3\u30c8"],
    ko: ["\ud37c\uc13c\ud2b8", "\ud504\ub85c"],
  },
  multiple: {
    any: ["\u00d7", "x"],
    en: ["times", "fold"],
    de: ["fach", "mal"],
    fr: ["fois"],
    nl: ["keer", "maal"],
    es: ["veces"],
    it: ["volte"],
    pt: ["vezes"],
    sv: ["g\u00e5nger"],
    nb: ["ganger"],
    da: ["gange"],
    fi: ["kertaa", "kertainen"],
    pl: ["razy", "krotnie"],
    ja: ["\u500d"],
    ko: ["\ubc30"],
  },
  ordinal: {
    any: ["\u00ba", "\u00aa", ".\u00ba", ".\u00aa"],
    en: ["st", "nd", "rd", "th"],
    fr: ["e", "er", "re", "\u00e8me", "eme"],
    ja: ["\u4f4d", "\u756a\u76ee"],
    ko: ["\ubc88\uc9f8", "\uc704"],
  },
};
/** Written right before a number, so it is never a figure: a percent sign as Turkish writes it ("%12,4"), Chinese "\u767e\u5206\u4e4b", or an ordinal ("\u7b2c12\u4f4d", "\uc81c12"). */
export const NOT_A_FIGURE_BEFORE: readonly string[] = ["%", "\u767e\u5206\u4e4b", "\u7b2c", "\uc81c"];
const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A word as a pattern: a space in it may be any horizontal space or none. Longest first, so "Prozentpunkte" is read before "Prozent". */
const patternOf = (words: readonly string[]) => [...new Set(words)].sort((a, b) => b.length - a.length).map((w) => escapeRe(w).replace(/ /g, `${H}?`));
const listed = (kind: keyof typeof NOT_A_FIGURE) => Object.values(NOT_A_FIGURE[kind]).flat();
/** A word or sign that says a percent, as a scale is written; read without spaces or dots, as a unit is. */
const PERCENT = new Set(listed("percent").map((w) => w.toLowerCase().replace(/[\s.]/g, "")));
const LETTERS_ONLY = /^\p{L}{3,}$/u;
/** After a number or its scale: a multiple or an ordinal, so the number is never a figure. `word` is the multiple word, if one. */
const NOT_AFTER = new RegExp(
  `^(?:${H}?-?${H}?(?<word>${patternOf(listed("multiple").filter((w) => LETTERS_ONLY.test(w))).join("|")})|(?:${patternOf([...listed("multiple").filter((w) => !LETTERS_ONLY.test(w)), ...listed("ordinal")]).join("|")})|${H}+(?<sign>[x\u00d7]))(?!${LETTER}|\\d)`,
  "iu",
);
/** A figure right after a word: a currency sign, letters before "$" or a code, then digits ("times $0.21", "times USD 0.21", "times 3"). */
const FIGURE_NEXT = new RegExp(`^${H}+(?:[a-z]{0,2}\\$|[^\\P{Sc}\u00a2]|[a-z]{3}(?=${H}?\\.?\\d))?${H}?\\.?\\d`, "iu");

/**
 * Whether what is right after a number (at `at`) makes it a multiple or an ordinal, never a figure:
 * "12-fach", "10M-fold", "12\u00d7", "12\u00ba", "1,000万倍". "mal" says a multiple only after a bare
 * number with no currency or scale ("USD 12,000,000 mal invertidos" is money), and "times", or "x"
 * after a space ("12 x"), only when no figure follows it ("10,240,000 times $0.21" and "10,240,000 x
 * $0.21" are two figures). "x" after a space and before the end of a clause or a table cell never
 * makes a grouped number of seven or more digits (`big`) a multiple: "19,850,000 x" ends a cell,
 * where "Grew 10,240,000 x faster" is a multiple.
 */
function notAFigureAfter(text: string, at: number, bare: boolean, big = false): boolean {
  const m = NOT_AFTER.exec(text.slice(at, at + 32));
  if (!m) return false;
  const word = m.groups?.word?.toLowerCase();
  if (word === "mal") return bare;
  if (m.groups?.sign && big && /^[^\S\r\n]*(?:[.,;:!?)\]|\t\r\n\u2028\u2029]|$)/.test(text.slice(at + m[0].length, at + m[0].length + 8))) return false;
  if (word === "times" || m.groups?.sign) return !FIGURE_NEXT.test(text.slice(at + m[0].length, at + m[0].length + 24));
  return true;
}
const NOT_BEFORE = new RegExp(`(?:${patternOf(NOT_A_FIGURE_BEFORE).join("|")})$`, "u");

/** Any currency sign but the cent sign, which is read after a number as cents. */
const SIGN = "[^\\P{Sc}\u00a2]";
// A currency before the number: a code (in brackets or not), letters before "$", Rs, kr, Fr., SFr, R or RMB, or a scale and a currency in one
// ("MEUR 19,85"), only at the start of a word, so "fraud 12" names no AUD, and kr or fr never after a dot either, so "naver.co.kr 24/7"
// names no krona ("c.USD 19.85M" is US dollars); or any currency sign.
const PRE = `(?<pre>(?<!${LETTER})(?:us\\$|ca\\$|au\\$|nz\\$|hk\\$|[casr]\\$|rs\\.?(?=${H}?\\d)|(?<!\\.)kr\\.?(?=${H}?\\d)|rmb(?=${H}?\\d)|euros?(?=${H}?\\d)|rupees?(?=${H}?\\d)|(?:${FUSED_WORDS})(?=${H}?\\d)|(?<!\\.)s?fr\\.?(?=${H}?\\d)|r(?=${H}?\\d))|${SIGN}|(?<!${LETTER})(?:${CODES})(?=${H}|\\d)|\\((?:${CODES})\\)(?=${H}?\\d))?${H}?`;
// Lakh groups (15,00,000, kept only with ₹ or INR, and whole before a comma: "₹15,00,000, from"), comma groups, apostrophe groups (12'000'000), space
// groups of exactly three digits after the first, as many as there are, with a decimal point or a decimal comma ("10 240 000 2 classes" is
// 10,240,000 and 2, and "24 600 000,00 €" EUR 24,600,000, as French, Polish, Nordic and Portuguese money is written; a comma then exactly
// three digits is no decimal comma, as "12 410,000%" may be 12 and 410,000; two groups then four digits are a phone number, "415 555 0132", see digitsFound), two or more
// dot groups (10.234.567), one dot group with a decimal comma after it ("500.000,00 €" is EUR 500,000, as German, Spanish, Italian,
// Danish, Dutch and Brazilian money under a million is written; never with more after it, "1.200,1.300"), digits and a fraction sign or a fraction sign alone ("1\u00bd", "\u00be million"), or plain digits with one decimal mark ("0,01985", never 0,019 and 85; a group after a lone 0 is decimals, "0,145"). After
// a currency sign, a decimal with no leading zero too ($.21). Never the middle of a number: no digit,
// dot or comma before it (a dot only after Rs that starts a word, as in Rs.1,98,50,000, never Mrs. or
// hrs.), and no apostrophe group mark after a digit; a quote before a number ('19.85M USD') is fine.
// After a plus sign, only a phone number's shapes are never read (see digitsFound).
const NUM = `(?<![\\d,])(?<!(?<!(?<!${LETTER})rs)\\.)(?<!\\d['\\u2019])(?<num>\\d{1,2}(?:,\\d{2})+,\\d{3}(?!\\d|,\\d)(?:\\.\\d+)?|\\d{1,3}(?:\\.\\d{3}){2,}(?:,\\d+)?|(?!0\\.)\\d{1,3}\\.\\d{3},\\d+(?![.,]\\d)|(?!0,)\\d{1,3}(?:,\\d{3})+(?!\\d)(?:\\.\\d+)?|\\d{1,3}(?:['\\u2019]\\d{3})+(?!\\d)(?:\\.\\d+)?|\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+(?!\\d)(?:\\.\\d+|,(?!\\d{3}(?!\\d))\\d+)?|\\d*[\\u00bc-\\u00be\\u2150-\\u215e]|\\d+(?:[.,]\\d+)?|(?<=${SIGN})\\.\\d+)`;
const LAKHS = /^\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d+)?$/;
/** One dot group: a decimal or a group of thousands ("410.000"); after a lone 0 only a decimal ("0.145"). */
const DOT_GROUP = /^(?!0\.)\d{1,3}\.\d{3}$/;
/** A number in exactly two space groups ("415 555"). */
const SPACE_PAIR = /^\d{1,3}[ \u00a0\u202f]\d{3}$/;
const EXP = "(?:e\\+?(?<exp>\\d{1,2}))?";
/** Words as patterns, as patternOf, with a last dot optional ("Mio." or "Mio"). */
const dotPatterns = (words: readonly string[]) => patternOf(words).map((p) => p.replace(/\\\.$/, "\\.?"));
// A scale word ends where a word does, and never has a digit right after it ("10m2" is an area); "mil millones" before "mil".
// Every brand language's scale words (FIGURE_WORDS), longest first, then a scale and a currency in one ("MSEK"), then the rest.
const UNIT_WORDS = [
  // Scales and currencies in one read only after a number (FUSED_AFTER), first, so "mio.kr." is never "mio" alone.
  "t\\.kr\\.?", "mio\\.?kr\\.?", "mnkr", "mdd", "t\u20ac", "me",
  ...dotPatterns([...tableWords("thousand"), ...tableWords("million"), ...tableWords("billion")]),
  FUSED_WORDS,
  "\u0915\u0930\u094b\u0921\u093c", "\u0932\u093e\u0916",
  ...patternOf(listed("percent")), "hundred", "dozen", "grand", "thousand", "million(?:s|er)?", "billions?", "lakhs?", "crores?", "u\\.?\\s?s\\.?\\s?cents?", "cents?",
  "tausend", "tsd\\.?", "mila", "mille", "mii", "tys\\.?", "tysi(?:ąc|ące|ęcy)", "duizend", "tusen", "tusind", "tuhat(?:ta)?", "bin", "ribu", "nghìn", "ngàn", "тыс\\.?", "тис\\.?",
  "mil\\s+millones", "millionen", "mill[oó]n(?:es)?", "milion(?:[eiy]|ów)?", "milioane", "milh(?:ão|ões)", "miljoen", "miljon(?:er)?", "miljoonaa?", "milj\\.?", "milyon", "juta", "triệu",
  "млн\\.?", "миллион(?:а|ов)?", "мільйон(?:а|ів)?",
  "milliard(?:s|e|en|er)?", "miliard(?:[oiy]|ów|e)?", "miliar", "bilh(?:ão|ões)", "miljard(?:er|ia|i)?", "milyar", "mrd\\.?", "mld\\.?", "t[ỷỉ]",
  "млрд\\.?", "миллиард(?:а|ов)?", "мільярд(?:а|ів)?",
  "آلاف", "ألف", "الف", "ملايين", "مليون", "مليارات", "مليار", "بليون",
  "crs?\\.?", "lacs?", "mio\\.?", "mln\\.?", "mill\\.?", "mil\\.?", "mi", "bil\\.?", "bln\\.?", "bi", "mm", "mn\\.?", "bn\\.?", "k", "m", "b", "l",
  // Pence, spelled out, or "p" right after the number (see digitsFound).
  "pence", "p",
].join("|");
/** Chinese, Japanese and Korean scales, longest first: the big ones, then 千 and 천, which are checked against what follows them. */
const CJK_BIG = ["千万", "千萬", "百万", "百萬", "천만", "백만", "万", "萬", "億", "亿", "만", "억"].join("|");
const CJK_SMALL = "[千천]";
/**
 * What 千 or 천 may have right after it in Han or Hangul: another scale, a currency ("円", "元", "원",
 * "달러", "美元", "米ドル") or a count word ("人", "名", "株", "件", "명", "주", "개", "건"). Before any
 * other ("千葉", "千克", "千米", "千瓦", "천연") it is a word, not a scale. A big scale is read before any
 * word ("12万用户", "3億年", "100만대"), as words that start with one ("万博", "만화") come after a space;
 * and no scale follows a space.
 */
const CJK_NEXT = "(?:[千百十万萬億亿兆천백십만억조]|円|元|원|달러|美元|美金|米ドル|人民币|日元|欧元|歐元|유로|[人名株件명주개건])";
const CJK_ENDS = `(?:(?![\\p{sc=Han}\\p{sc=Hangul}])|(?=${CJK_NEXT}))`;
// A scale word after a space or a hyphen, or none, never with a digit right after it ("10m2" is an area; "10m²"
// and "10m³" are too, see digitsFound, while "$12M¹" is a footnote); a Chinese, Japanese or Korean scale right after the
// digits only, which may have more digits right after it when it is a big one ("1億2000万円"), and only 千 and 천 are checked against the word after them.
const UNIT = `(?:(?<gap>${H}?-?${H}?)(?<unit>${UNIT_WORDS})(?!${LETTER}|\\d)|(?<cjk>(?:${CJK_BIG})|${CJK_SMALL}(?!\\d)${CJK_ENDS})|${H}?(?<cent>¢))?`;
// After the number, or after a hyphen ("12-million-dollar"): a code or a word ("US dollars", "U.S. dollars",
// "US-Dollar", "US$", "U.S.$", "RMB", and "$US" as French writes US dollars, "24 600 000 $US"), in brackets or not, or a sign right after a scale ("12 M$", "1,5 M€").
// Read ahead, never taken: a code between two figures ("19.85M USD 18.2M EUR", "$19.85M (EUR 18.2M)") is
// read by both. "de", "di" or "d'" before it too ("12 millones de dólares", "12 millions d'euros"),
// dollars in other languages, and the signs Chinese, Japanese and Korean write after a number ("12億円").
const POST = `(?<after>(?:(?:${H}|-)?(?:(?:de|di)${H}|d['\\u2019])?\\(?(?<post>${dotPatterns(TABLE_MONEY.map(([w]) => w)).join("|")}|u\\.?${H}?s\\.?(?:${H}|-)?dollars?|u\\.?${H}?s\\.?${H}?\\$(?!\\d)|u\\.?${H}?s\\.?${H}?ドル|rmb|${CODES}|dollars?|d[oó]lar(?:es|i|y|a|ów)?|dollari|đô${H}?la|pounds?|euro(?:s|a)?|francs?|franken|s?fr\\.|rupees?|yen|libras?|r(?:o|)ubles?|\u0440\u0443\u0431\u043b(?:\u0435\u0439|\u044f|\u044c)|\u0631\u064a\u0627\u0644|\u062f\u0631\u0647\u0645|kr(?:onor|ona|oner|one)?\\.?|zł(?:otych|ote|oty)?|米ドル|人民币|美元|美金|日元|欧元|歐元|円|元|ドル|ユーロ|달러|원|유로|دولار(?:ات)?(?:${H}أمريكي)?|يورو|\\$us|${SIGN}(?!\\d))\\)?(?!${LETTER}))?)`;
const SHARE = `(?<share>(?:${H}+(?:a|per|each)${H}+|${H}?\\/${H}?)share(?!${LETTER}))?`;
/** Chinese, Japanese and Korean scales: the small ones count inside a group of ten thousand, the big ones multiply a whole group. */
const HAN_SMALL: Record<string, number> = { 千: 1e3, 百: 1e2, 十: 10, 천: 1e3, 백: 1e2, 십: 10 };
const HAN_BIG: Record<string, number> = { 万: 1e4, 萬: 1e4, 만: 1e4, 億: 1e8, 亿: 1e8, 억: 1e8, 兆: 1e12, 조: 1e12 };
const HN = "(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?";
const HAN_SCALE = "[千百十천백십万萬億亿만억兆조]";
// A number in Chinese, Japanese or Korean parts, read as one ("1億2,400万", "1億2千4百万", "1억 2천만",
// "1万2000"): digits and a scale, then more parts, a group's scale after its small parts, and digits
// with no scale to end it.
const HAN = `(?<han>(?<![\\d,+])${HN}${HAN_SCALE}(?:(?:${H}?${HN}${HAN_SCALE}|[万萬億亿만억兆조])+(?:${HN}(?![\\d,.]))?|${HN}(?![\\d,.])))(?:(?<![千천])|${CJK_ENDS})`;
const DIGITS = new RegExp(`${PRE}\\+?(?:${HAN}|${NUM}${EXP}${UNIT})(?=${POST}${SHARE})`, "giud");

/** A number in Chinese, Japanese or Korean parts, to its value and the step of its last digit: "1億2千4百万" is 124,000,000 to the million. */
function hanNumber(raw: string): { value: number; precision: number } | null {
  let total = 0;
  let group = 0;
  let groupStep = 1;
  let step = 1;
  let lastBig = Infinity;
  let lastSmall = Infinity;
  for (const [, digits, scale] of raw.matchAll(/(\d[\d,]*(?:\.\d+)?)?([千百十천백십万萬億亿만억兆조])?/gu)) {
    if (!digits && !scale) continue;
    const n = digits ? numberOf(digits) : null;
    if (digits && !n) return null;
    const shown = n ? 10 ** -n.decimals : 1;
    const small = scale ? HAN_SMALL[scale] : undefined;
    const big = scale ? HAN_BIG[scale] : undefined;
    if (small) {
      if (!n || small >= lastSmall) return null;
      group += n.value * small;
      groupStep = shown * small;
      lastSmall = small;
    } else if (big) {
      if (big >= lastBig) return null;
      if (n) {
        group += n.value;
        groupStep = shown;
      }
      if (!group) return null;
      total += group * big;
      step = groupStep * big;
      group = 0;
      groupStep = 1;
      lastBig = big;
      lastSmall = Infinity;
    } else if (n) {
      group += n.value;
      groupStep = shown;
    }
  }
  if (group) {
    total += group;
    step = groupStep;
  }
  return total > 0 ? { value: total, precision: step } : null;
}

/** Fraction signs after digits ("1\u00bd"), each with its value and the decimals it shows. */
const FRACTIONS: Record<string, [value: number, decimals: number]> = {
  "\u00bc": [0.25, 2], "\u00bd": [0.5, 1], "\u00be": [0.75, 2], "\u2150": [1 / 7, 2], "\u2151": [1 / 9, 2], "\u2152": [0.1, 1], "\u2153": [1 / 3, 2], "\u2154": [2 / 3, 2], "\u2155": [0.2, 1],
  "\u2156": [0.4, 1], "\u2157": [0.6, 1], "\u2158": [0.8, 1], "\u2159": [1 / 6, 2], "\u215a": [5 / 6, 2], "\u215b": [0.125, 3], "\u215c": [0.375, 3], "\u215d": [0.625, 3], "\u215e": [0.875, 3],
};

/**
 * A number as written, to its value, how many decimals it shows (a fraction sign as many as it is
 * exact to), how many digits are written after a decimal mark (`written`), and whether it groups
 * its thousands.
 */
function numberOf(raw: string): { value: number; decimals: number; written: number; grouped: boolean } | null {
  const fraction = FRACTIONS[raw.slice(-1)];
  if (fraction) return { value: Number(raw.slice(0, -1)) + fraction[0], decimals: fraction[1], written: 0, grouped: false };
  let t = raw.replace(/[   '’]/g, "");
  let grouped = t !== raw;
  if (LAKHS.test(t)) {
    t = t.replace(/,/g, "");
    grouped = true;
  } else if (/^\d{1,3}(?:\.\d{3}){2,}(?:,\d+)?$|^\d{1,3}\.\d{3},\d+$/.test(t)) {
    t = t.replace(/\./g, "").replace(",", ".");
    grouped = true;
  } else if (/^(?!0,)\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t)) {
    t = t.replace(/,/g, "");
    grouped = true;
  } else t = t.replace(",", ".");
  const value = Number(t);
  if (!Number.isFinite(value)) return null;
  const decimals = t.includes(".") ? t.split(".")[1]!.length : 0;
  return { value, decimals, written: decimals, grouped };
}

/** Scales a reading of a count never takes when the figure had a rupee code before it: "Rs 1.2 Cr" is rupees or nothing. */
const INDIAN = new Set(["lakh", "lakhs", "crore", "crores", "cr", "crs", "lac", "lacs", "l", "\u0915\u0930\u094b\u0921\u093c", "\u0932\u093e\u0916"]);

/** A code before or after a number, where it is. */
type Code = { text: string; at: number; end: number };
/**
 * A number found, before it is read: where it is, the codes either side of it, and how to read it
 * in a currency. `read` gives the readings for a currency shown, and whether they take the scale
 * written (so the span runs to it).
 */
type Found = {
  numAt: number;
  numEnd: number;
  /** Where the number and its scale as written end. */
  unitEnd: number;
  pre?: Code;
  post?: Code;
  share?: { end: number };
  /** How many digits the number shows before any decimal mark, for a number in digits ("850,000" six). */
  intDigits?: number;
  /** The number in digits as written ("1,235"). */
  raw?: string;
  read: (currency: string | null, how: { weakCode: boolean; rupeeSaid: boolean }) => { readings: Reading[]; end: number };
};

/**
 * A label's currency and scale, right before a colon and the number on the same line: "Post money
 * (USD): 19,850,000", "Post money, USD: 19.85M", "Post money ($M): 19.85", "Post money [USD]:
 * 19,850,000". A code, a sign or a currency word may be written with or without brackets, and a
 * scale word of any brand language before it or after it ("Bewertung (Mio. USD): 19,85", "(millones
 * de USD)", "(M$)", "(USD mln)", "(USD, millions)", "(\u20ac/mln)", "(millions of USD)", "(in thousands
 * of USD)", "(mln z\u0142)", "(mill. kr)", "(milj. euroa)", "(millions de dollars)", "(\u767e\u4e07\u5186)",
 * "(\uc5b5 \uc6d0)"), a scale and a currency in one ("(TEUR)", "(Mkr)"), or thousands after a sign or
 * a code ("($000)", "($000s)", "(\u00a3000)"); a scale alone only in brackets ("Shares (millions):
 * 10.24"), and a short one ("(M)") only with a currency, as "Length (m): 12" is in metres. "pound",
 * "pounds", "peso" and "pesos" alone are left out, as "Weight (pounds): 120" and "Peso: 1,2 kg" are
 * weights (peso is weight in Spanish, Italian and Portuguese); "pesos" is money only right after a
 * scale word and "de", "di" or "of" (LABEL_PESOS).
 */
const LABEL_SCALE = [...dotPatterns([...tableWords("thousand"), ...tableWords("million"), ...tableWords("billion")]), "thousands?", "millions?", "billions?", "\u5343\u4e07|\u5343\u842c|\u767e\u4e07|\u767e\u842c|\ucc9c\ub9cc|\ubc31\ub9cc|\u5104|\u4ebf|\uc5b5|\u4e07|\u842c|\ub9cc|\u5343|\ucc9c"].join("|");
const LABEL_MONEY = [
  ...dotPatterns(TABLE_MONEY.map(([w]) => w).filter((w) => !/^(?:pounds?|pesos?)$/i.test(w) && !CJK_WORD.test(w))),
  "dollars?", "euros?", "euroa", "kr\\.?", "z\u0142", "\u5186", "\u5143", "\uc6d0", "\ub2ec\ub7ec", "\u30c9\u30eb", "\u7f8e\u5143", "\u30e6\u30fc\u30ed", "\uc720\ub85c",
].join("|");
/**
 * "pesos" in a label right after a scale word and "de", "di" or "of", as Spanish tables head a column
 * "(millones de pesos)", "(miles de pesos)", "(miles de millones de pesos)" or "(mil millones de
 * pesos)", Portuguese and Italian ones "(milh\u00f5es de pesos)", "(milhares de pesos)" or "(milioni di
 * pesos)", and English ones "(in millions of pesos)" or "(in thousands of pesos)". "miles", "milhares" and "migliaia" are thousands here only, as "Distance (miles): 12" is
 * in miles, and "miles de millones" a billion.
 */
const PESOS_SCALES: Record<string, string> = { miles: "thousand", milhares: "thousand", migliaia: "thousand", milesdemillones: "milmillones" };
const LABEL_PESOS = `(?<scaleP>miles${H}+de${H}+millones|miles|milhares|migliaia|${LABEL_SCALE})${H}+(?:de|di|of)${H}+(?<pesos>pesos)`;
const LABEL = new RegExp(
  `(?:(?<open>[(\\[]${H}?)|(?<![\\p{L}\\d$]))(?:in${H}+)?(?:(?<fused>${FUSED_WORDS})|${LABEL_PESOS}|(?:(?<scaleA>${LABEL_SCALE})${H}?(?:(?:de|di|of)${H}+|d['\\u2019])?)?(?:(?<code>${CODES})|(?<sign>(?:us|ca|au|nz|hk|[casr])\\$|${SIGN})|(?<word>${LABEL_MONEY}))?)(?<k>000s?)?(?:${H}?[,/]?${H}?(?<scaleB>${LABEL_SCALE}))?${H}?[)\\]]?${H}?:${H}*$`,
  "iud",
);
function labelOf(text: string, numAt: number): { pre?: Code; unit: string; dotted?: boolean } | null {
  const from = Math.max(0, numAt - 40);
  const line = text.slice(from, numAt);
  const m = LABEL.exec(line.slice(line.search(/[^\r\n\u2028\u2029]*$/)));
  if (!m || !m.groups) return null;
  const g = m.groups;
  const ix = (m as RegExpExecArray & { indices: { groups: Record<string, [number, number] | undefined> } }).indices.groups;
  const said = g.fused ?? g.code ?? g.sign ?? g.word ?? g.pesos;
  const scale = g.scaleA ?? g.scaleP ?? g.scaleB;
  if (!said && !(scale && g.open)) return null;
  const base = from + line.search(/[^\r\n\u2028\u2029]*$/);
  const span = ix.fused ?? ix.code ?? ix.sign ?? ix.word ?? ix.pesos;
  const pre = said && span && currencyOf(said) ? { text: said, at: base + span[0], end: base + span[1] } : undefined;
  if (!pre && !(scale && g.open)) return null;
  // A scale and a currency in one gives both; "000" after a sign or a code is thousands.
  const unit = g.fused && pre ? scaleKey(g.fused) : g.k && pre ? "thousand" : g.scaleP ? (PESOS_SCALES[scaleKey(g.scaleP)] ?? scaleKey(g.scaleP)) : scaleKey(scale ?? "");
  return { pre, unit, ...(!g.fused && !g.k && scale?.trimEnd().endsWith(".") ? { dotted: true } : {}) };
}

/**
 * Words before a phone number, in each language a brand writes in (src/lib/signals/markets.ts
 * LANGUAGES): `nouns` ("Tel.", "Telefon", "puhelin", "\u96fb\u8a71") right before it, with only a dot, a
 * colon, "no." or "nr" between, and `verbs` ("call", "ring", "ll\u00e1menos", "soita") up to 24
 * characters before it on its line. Nouns are the ones that never name anything else before a
 * number, so "Mobile: 1 200 000 users" stays a figure.
 */
export const PHONE_WORDS: Readonly<Record<string, { nouns: readonly string[]; verbs: readonly string[] }>> = {
  en: { nouns: ["phone", "telephone", "tel", "fax", "phone number"], verbs: ["call", "ring", "dial"] },
  de: { nouns: ["Telefon", "Tel", "Telefonnummer", "Fax"], verbs: ["anrufen", "rufen", "ruf"] },
  fr: { nouns: ["t\u00e9l\u00e9phone", "t\u00e9l", "tel", "fax"], verbs: ["appelez", "appeler", "appelle", "appelez-nous", "joindre"] },
  nl: { nouns: ["telefoon", "tel", "telefoonnummer", "fax"], verbs: ["bel", "bellen"] },
  es: { nouns: ["tel\u00e9fono", "tel", "tlf", "tfno", "fax"], verbs: ["llame", "ll\u00e1menos", "ll\u00e1manos", "llamar", "llama"] },
  it: { nouns: ["telefono", "tel", "fax"], verbs: ["chiama", "chiamaci", "chiamare", "chiamateci"] },
  pt: { nouns: ["telefone", "tel", "telem\u00f3vel", "fax"], verbs: ["ligue", "ligar", "liga", "ligue-nos"] },
  sv: { nouns: ["telefon", "tel", "telefonnummer", "fax"], verbs: ["ring", "ringa"] },
  nb: { nouns: ["telefon", "tlf", "tel", "telefonnummer", "faks"], verbs: ["ring", "ringe"] },
  da: { nouns: ["telefon", "tlf", "tel", "telefonnummer", "fax"], verbs: ["ring", "ringe"] },
  fi: { nouns: ["puhelin", "puh", "puhelinnumero", "faksi"], verbs: ["soita", "soittakaa", "soittaa"] },
  pl: { nouns: ["telefon", "tel", "tel. kom", "faks"], verbs: ["zadzwo\u0144", "zadzwoni\u0107", "dzwo\u0144"] },
  ja: { nouns: ["\u96fb\u8a71", "\u96fb\u8a71\u756a\u53f7", "TEL", "FAX"], verbs: ["\u304a\u96fb\u8a71\u304f\u3060\u3055\u3044"] },
  ko: { nouns: ["\uc804\ud654", "\uc804\ud654\ubc88\ud638", "\uc5f0\ub77d\ucc98", "\ud329\uc2a4"], verbs: ["\uc804\ud654\uc8fc\uc138\uc694", "\uc804\ud654\ud558\uc138\uc694"] },
};
/** A phone word as a pattern: a word of letters starts a word, and a verb ends one too. */
const phonePattern = (words: readonly string[], ends: boolean) =>
  [...new Set(words)]
    .sort((a, b) => b.length - a.length)
    .map((w) => (/^\p{sc=Latin}/u.test(w) ? `(?<!${LETTER})` : "") + escapeRe(w).replace(/ /g, `${H}?`) + (ends && /\p{sc=Latin}$/u.test(w) ? `(?!${LETTER})` : ""))
    .join("|");
const PHONE_NOUN = new RegExp(`(?:${phonePattern(Object.values(PHONE_WORDS).flatMap((l) => l.nouns), false)})\\.?(?:${H}*(?:no|nr|number|nummer|numero|n\u00famero|n\u00b0|#)\\.?)?${H}*:?${H}*[(+]?$`, "iu");
const PHONE_VERB = new RegExp(phonePattern(Object.values(PHONE_WORDS).flatMap((l) => l.verbs), true), "iu");
/** Digit groups split by a space or a hyphen, two or more, never starting inside a word ("Q3 77 million", "FY24 12 million"). */
const RUN = /(?<![\p{sc=Latin}\d.,'\u2019])(\+?)(\d+(?:[ \u00a0\u202f-]\d+)+)(?!\d|[.,]\d)/gu;
const lineBefore = (text: string, at: number, reach: number) => {
  const before = text.slice(Math.max(0, at - reach), at);
  return before.slice(before.search(/[^\n\r\u2028\u2029]*$/));
};
/**
 * How many groups of one or two digits a run of space groups has on their own, after reading it as
 * numbers of thousands groups: "91 123 45 67" has two ("45", "67"), and "10 000 000 2 200 000 1 500
 * 000" none, as a short group that starts thousands groups is a number.
 */
function shortGroupsAlone(groups: readonly string[]): number {
  let alone = 0;
  for (let i = 0; i < groups.length; ) {
    let j = i + 1;
    if (groups[i]!.length <= 3) while (j < groups.length && groups[j]!.length === 3) j++;
    if (j === i + 1 && groups[i]!.length <= 2) alone++;
    // A number of a million or more in thousands groups ("1 10 000 000 3") is a figure, never part of a phone number.
    if (j - i >= 3) return 0;
    i = j;
  }
  return alone;
}
/**
 * Where the phone numbers are, as runs of digit groups split by a space or a hyphen that are never
 * figures: a run right after a plus sign whose groups after the first aren't all exactly three digits
 * ("+34 91 123 45 67", "+1 415 555 0132", "+46 8 123 456 78"), or that holds ten digits or more, as a
 * phone number with its country code does ("+34 912 345 678", "+48 123 456 789"), where "+420 000
 * options" and "+19 850 000 USD" are figures; one that starts with a 0 ("044 123 45
 * 67", "08-123 456 78"); space groups with two or more short groups on their own and no number of a
 * million or more ("91 123 45 67", where "10 240 000 2 classes", "10 240 000 12 200 000" and "1 10
 * 000 000 3" are figures); and any run right after a
 * phone noun ("Tel. 612 345 678"), or after a call verb on its line when it isn't one clean number
 * of thousands groups ("Call 12 345 67"). Ascending.
 */
function phoneSpans(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const m of text.matchAll(RUN)) {
    const at = m.index! + m[1]!.length;
    const run = m[2]!;
    const groups = run.split(/[ \u00a0\u202f-]/);
    const spaced = !run.includes("-");
    const clean = spaced && groups[0]!.length <= 3 && groups.slice(1).every((x) => x.length === 3);
    if ((m[1] === "+" && (!clean || run.replace(/\D/g, "").length >= 10)) || groups[0]!.startsWith("0") || (spaced && shortGroupsAlone(groups) >= 2) || PHONE_NOUN.test(lineBefore(text, at, 40)) || (!clean && PHONE_VERB.test(lineBefore(text, at, 24)))) out.push([at, at + run.length]);
  }
  return out;
}
/** Whether plain digits are a phone number: seven or more that start with a 0, six or more right after a phone noun, or seven or more after a call verb on their line. */
function phoneDigits(text: string, at: number, digits: string): boolean {
  if (!/^\d{6,}$/.test(digits)) return false;
  return (digits.length >= 7 && digits.startsWith("0")) || PHONE_NOUN.test(lineBefore(text, at, 40)) || (digits.length >= 7 && PHONE_VERB.test(lineBefore(text, at, 24)));
}

/**
 * A count of people right after a Chinese, Japanese or Korean scale, with no currency: "1천만 명", "1千万人",
 * "1千万名", which is never a cap figure ("1千万人民币" is money, read by its currency).
 */
const peopleAfter = (text: string, at: number, money: boolean) => !money && /^[^\S\r\n]?(?:[\u4eba\uba85]|\u540d(?!\p{sc=Han}))/u.test(text.slice(at, at + 3));

/** The end of a clause: punctuation, a line break or the end of the text, after spaces. */
const CLAUSE_END = /^[^\S\r\n]*(?:[.,;:!?)\]\r\n\u2028\u2029]|$)/;

/** Every number in digits, where it is, with how to read it. `wide(i)` says whether the character at i was written full width. */
function digitsFound(text: string, wide: (i: number) => boolean): Found[] {
  const out: Found[] = [];
  const phones = phoneSpans(text);
  let phone = 0;
  for (const m of text.matchAll(DIGITS)) {
    const g = m.groups ?? {};
    const ix = (m as RegExpMatchArray & { indices: { groups: Record<string, [number, number] | undefined> } }).indices.groups;
    const [numAt, numOnlyEnd] = (ix.han ?? ix.num)!;
    // A label's code, sign or scale before a colon, for a number with no code or sign of its own.
    const label = !g.pre && text.slice(Math.max(0, numAt - 8), numAt).includes(":") ? labelOf(text, numAt) : null;
    // "Euro" before a year is a championship, not money ("Euro 2024").
    const euroYear = !!g.pre && /^euros?$/i.test(g.pre.trim()) && /^(?:19|20)\d\d$/.test(g.num ?? "") && !(ix.unit ?? ix.cjk ?? ix.cent);
    // The rand is a capital R only ("R 2", "R2,500,000").
    const notRand = !!g.pre && g.pre.trim() === "r";
    const pre = g.pre && ix.pre && !euroYear && !notRand ? { text: g.pre, at: ix.pre[0], end: ix.pre[1] } : label?.pre;
    // A scale and a currency in one before the number ("MEUR 19,85") gives its scale to a number with none of its own.
    const preFused = pre && FUSED[pre.text.trim().toLowerCase()] ? pre.text.trim().toLowerCase() : "";
    // "Fr." after a number is francs only after a scale ("15,6 Mio. Fr."), as "12 Fr." may be a Friday.
    const frAlone = !!g.post && /^s?fr\.$/i.test(g.post.trim()) && !(ix.unit ?? ix.cjk);
    const post = g.post && ix.after && !frAlone ? { text: g.post, at: ix.after[0], end: ix.after[1] } : undefined;
    const share = g.share && ix.share ? { end: ix.share[1] } : undefined;
    // A percent sign or an ordinal right before it ("%12,4", "第12位"): never a figure.
    if (NOT_BEFORE.test(text.slice(Math.max(0, numAt - 3), numAt))) continue;
    if (g.han) {
      const h = hanNumber(g.han);
      if (!h || peopleAfter(text, numOnlyEnd, !!(pre || post))) continue;
      const decimals = [...g.han.matchAll(/\.(\d+)/g)].at(-1)?.[1]!.length ?? 0;
      // A scale in it gives its last digits their scale, as a scale word does ("1천만" and "2千万" a scale of ten million, "2.5億" a hundred million); "1万2000" ends in plain digits and has none.
      const scale = Math.round(h.precision * 10 ** decimals);
      const reading = (currency: string | null): Reading => ({ value: h.value, precision: h.precision, currency, percent: false, perShare: !!share, decimals, ...(scale > 1 ? { scale } : {}) });
      out.push({ numAt, numEnd: numOnlyEnd, unitEnd: numOnlyEnd, pre, post, share, read: (shown) => ({ readings: [reading(shown)], end: numOnlyEnd }) });
      continue;
    }
    // After a plus sign, seven or more digits with no groups are a phone number ("+14155550123"); space groups are one
    // as phoneSpans says ("+1 415 555 0123"), and a figure otherwise ("+420 000 options", "+19,850,000 USD", "+500K USD").
    if (text[numAt - 1] === "+" && /^\d{7,}$/.test(g.num!)) continue;
    // Inside a phone number's run of groups, or plain digits that are one (see phoneSpans and phoneDigits).
    // A number with its own scale or currency ("12 10M", "1 21 cents") is a figure all the same.
    while (phone < phones.length && phones[phone]![1] <= numAt) phone++;
    const ownWord = !!(g.unit || g.cjk || g.cent || post || (g.pre && !notRand && !euroYear));
    if ((!ownWord && phone < phones.length && phones[phone]![0] <= numAt) || phoneDigits(text, numAt, g.num!)) continue;
    // Two space groups then a space and four digits are a phone number ("415 555 0132"), not 415,555.
    if (SPACE_PAIR.test(g.num!) && /^[ \u00a0\u202f]\d{4}/.test(text.slice(numOnlyEnd, numOnlyEnd + 5))) continue;
    const n = numberOf(g.num!);
    if (!n) continue;
    const expEnd = ix.exp ? ix.exp[1] : numOnlyEnd;
    const unitSpan = ix.unit ?? ix.cjk ?? ix.cent;
    if (ix.cjk && peopleAfter(text, ix.cjk[1], !!(pre || post))) continue;
    const intDigits = g.num!.split(/[.,](?=\d{1,2}$)|\.(?=\d+$)/)[0]!.replace(/\D/g, "").length;
    // A multiple or an ordinal right after it or its scale ("12-fach", "10M-fold", "12\u00d7", "12\u00ba"): never a figure.
    if (notAFigureAfter(text, unitSpan ? unitSpan[1] : expEnd, !pre && !unitSpan, !unitSpan && n.grouped && intDigits >= 7)) continue;
    // A label's scale counts for a number with no scale of its own, as if written after a space.
    const unitRaw = (g.unit ?? g.cjk ?? g.cent ?? "").toLowerCase().replace(/[\s.]/g, "") || (label?.unit ?? preFused);
    const dotted = g.unit ? g.unit.trimEnd().endsWith(".") : !!label?.dotted;
    // A short unit written full width ("１０ｍ") is a length or a size, as after a space.
    const gap = !!g.gap || (!!ix.unit && wide(ix.unit[0])) || !unitSpan;
    const num = g.num!;
    const tens = 10 ** Number(g.exp ?? 0);
    out.push({
      numAt,
      numEnd: expEnd,
      unitEnd: unitSpan ? unitSpan[1] : expEnd,
      pre,
      post,
      share,
      intDigits,
      raw: g.num!,
      read: (shown, how) => {
        let currency = shown;
        // Lakh groups are read only as rupees.
        if (LAKHS.test(num) && currency !== "INR") return { readings: [], end: expEnd };
        let unit = unitRaw;
        // A short unit after a space or a hyphen, or mm, mn, mil, mill, mi, bi and bin, is a scale only with a currency (mi and bi only in reals or US$),
        // Cr, L or lacs only with rupees, and a count after a rupee code takes no Indian scale.
        // "mill." with its dot is a million for a count too, as mln is ("8,46 mill. aksjer"); "mill" with none needs a currency.
        const needsCurrency = NEEDS_CURRENCY.has(unit) && !(unit === "mill" && dotted);
        if (unit && ((!currency && (needsCurrency || (SHORT_UNITS.has(unit) && gap))) || (RUPEES_ONLY.has(unit) && currency !== "INR") || (!currency && how.rupeeSaid && INDIAN.has(unit)))) unit = "";
        // "42p" is pence only right after the number, with a per share word near ("Strike price: 42p", "42p per share"), as "1080p", "4K 60p" and "page 42p" are not; "42 pence" always is.
        if (unit === "p" && (gap || !unitSpan || !perShareNear(text, { at: numAt, end: unitSpan[1] }))) unit = "";
        // An m with a square or a cube right after it and no currency is an area or a volume ("10m²", "120m²", "10m³"); a footnote after money stays ("$12M²").
        if (unit === "m" && !currency && unitSpan && /^[\u00b2\u00b3]/.test(text.charAt(unitSpan[1]))) unit = "";
        if (BRAZILIAN.has(unit) && currency !== "BRL" && !(currency === "USD" && /^us\$$/i.test(pre?.text.trim() ?? ""))) unit = "";
        // "pc" after a count of four or more digits, or one with a group mark, is pieces ("Common: 7,450 pc"); after a smaller one it is per cent ("12 pc").
        if (unit === "pc" && (intDigits >= 4 || n.grouped)) unit = "";
        // "grand" is a thousand in money only with a currency or at the end of a clause ("We raised 12 grand.", "$12 grand in SAFEs"); before a word it is a word ("12 grand openings", "24 Grand Prix weekends").
        if (unit === "grand" && !currency && !(unitSpan && CLAUSE_END.test(text.slice(unitSpan[1], unitSpan[1] + 8)))) unit = "";
        if (unit === "me" && (g.unit?.trim() !== "Me" || !/[.,\s\u00a0\u202f]/.test(num))) unit = "";
        const end = unit && unitSpan ? unitSpan[1] : expEnd;
        const pence = unit === "p" || unit === "pence";
        // "12 Mkr" says kronor and "198,5 MSEK" Swedish kronor: a currency before it that it narrows gives way, another wins.
        if (fusedOf(unit)) currency = currencyBetween(currency, fusedOf(unit)![1]);
        // "12 grand." is money in some currency.
        if (unit === "grand") currency = currency ?? ANY;
        const percent = PERCENT.has(unit);
        const readings: Reading[] = [];
        // "$12 mil" is twelve million in English and twelve thousand in Spanish and Portuguese ("R$ 12 mil"): read both.
        // With no currency it is a thousand ("750 mil usuarios"), as no one writes a count of millions that way.
        for (let scale of unit === "mil" ? (currency ? [1e6, 1e3] : [1e3]) : [SCALES[unit] ?? 1]) {
          if (/^(?:us)?cents?$|^¢$/.test(unit)) {
            scale = 0.01;
            currency = currency ?? (unit.startsWith("us") ? "USD" : ANY);
          }
          // Pence are hundredths of a pound: "42p" and "42 pence" are GBP 0.42.
          if (pence) {
            scale = 0.01;
            currency = currency ?? "GBP";
          }
          const big = scale >= 1e3 && !post && !share && !percent ? scale : undefined;
          // Money only from a code that is a word too is weak, unless a scale, a group of thousands or cents say it is money.
          // So are pence, as "12 pence" is no cap figure without a per share word ("Strike: 42 pence per share").
          const weak = pence || (how.weakCode && currency !== null && !(scale >= 1e3 || n.grouped || n.decimals === 2));
          readings.push({ value: n.value * tens * scale, precision: 10 ** -n.decimals * tens * scale, currency, percent, perShare: !!share, decimals: n.written, ...(weak ? { weak } : {}), ...(big ? { big } : {}), ...(scale > 1 ? { scale } : {}) });
          // One dot group is a decimal or a group of thousands ("410.000 Optionen", "750.000 €"): read both. The second is weak like a bare number, as nothing says which it is.
          // More dotted parts after it make an address or a version ("192.168.1.1", "1.234.5"), never thousands,
          // and before a Chinese, Japanese or Korean scale the dot is a decimal point ("1.985万" is 19,850).
          if (DOT_GROUP.test(num) && !g.cjk && !/^[.,]\d/.test(text.slice(numOnlyEnd, numOnlyEnd + 2))) {
            const weakToo = how.weakCode && currency !== null && !(scale >= 1e3);
            readings.push({ value: n.value * 1e3 * tens * scale, precision: tens * scale, currency, percent, perShare: !!share, decimals: 0, thousands: true, ...(weakToo ? { weak: weakToo } : {}), ...(scale > 1 ? { scale } : {}) });
          }
        }
        return { readings, end };
      },
    });
  }
  return out;
}

const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const BIG: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9 };
const SCALE_WORD = "(?:hundred|thousand|million|billion)";
const WORD = `(?:${[...Object.keys(SMALL), ...Object.keys(BIG), "hundred", "point"].join("|")})`;
/**
 * Starting with a number, "a" or "half a" before a scale word, then more number words, "and" or "and
 * a half"; a currency code before it ("USD twelve million"), or a code or word after it, after a
 * space or a hyphen ("twelve million USD", "twelve million U.S. dollars", "twelve million US-Dollar",
 * "twelve-million-dollar", "twenty-one US cents"), RMB either side, and "a share" or "/share". On one line.
 */
const WH = `(?:${H}|-)+`;
const WORDS = new RegExp(
  `(?:\\b(?<pre>rmb|${CODES})${H}+)?\\b(?<num>(?:${Object.keys(SMALL).join("|")}|a(?=${WH}${SCALE_WORD})|half${WH}a(?=${WH}${SCALE_WORD}))(?:${WH}(?:and${WH})?(?:a${WH}half|${WORD}))*)\\b(?<pct>${H}*(?:per${H}?cent|percent))?(?=(?<after>(?:${WH}(?<cur>u\\.?${H}?s\\.?(?:${H}|-)?(?:dollars?|cents?)|dollars?|pounds?|euros?|cents?|rmb|${CODES})(?![a-z]))?)(?<share>(?:${H}+(?:a|per|each)${H}+|${H}?\\/${H}?)share\\b)?)`,
  "gid",
);

/** A number in words, with the precision its words show: "twenty million" to the nearest million, "a hundred and twenty thousand" to the nearest thousand. */
function wordFigure(raw: string): { value: number; precision: number; decimals: number; big?: number } | null {
  const words = raw.toLowerCase().split(/[\s-]+/).filter((x) => x && x !== "and");
  let total = 0;
  let current = 0;
  let precision = 1;
  // The precision of the number before a scale word: 1 after "twenty", 100 after "hundred", 0.01 after "point eight five".
  let step = 1;
  let decimals: string | null = null;
  // How many digits were said after the last "point".
  let said = 0;
  // The last scale word, for "a million and a half": half of it, not half of one.
  let lastBig = 0;
  // Whether two numbers were said as hundreds ("nineteen fifty").
  let pairs = false;
  const fraction = () => (decimals ? Number(`0.${decimals}`) : 0);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w === "a") {
      if (words[i + 1] !== "half") current = current || 1;
    } else if (w === "half" && !current && lastBig) {
      total += lastBig / 2;
      precision = lastBig / 10;
    } else if (w === "half") {
      current += 0.5;
      step = 0.1;
    } else if (w === "point") {
      decimals = "";
    } else if (decimals !== null && w in SMALL && SMALL[w]! < 10) {
      decimals += String(SMALL[w]);
      said = decimals.length;
      step = 10 ** -decimals.length;
    } else if (w === "hundred") {
      current = (current + fraction() || 1) * 100;
      decimals = null;
      step = 100;
    } else if (w in BIG) {
      total += (current + fraction() || 1) * BIG[w]!;
      precision = step * BIG[w]!;
      lastBig = BIG[w]!;
      current = 0;
      decimals = null;
      step = 1;
    } else if (decimals !== null) {
      break;
    } else if (w in SMALL) {
      // Twenty and one add ("twenty-one"), as does anything after a hundred or a scale; any other pair is said in hundreds:
      // "nineteen fifty" is 1950 and "one twenty" 120, never 69 or 21. A third part after that ends the number.
      const v = SMALL[w]!;
      const under = current % 100;
      if (under === 0 || (under >= 20 && under % 10 === 0 && v < 10)) current += v;
      else if (current < 100 && !pairs) {
        current = current * 100 + v;
        pairs = true;
      } else break;
      step = 1;
    }
  }
  if (current || decimals) {
    current += fraction();
    precision = step;
  }
  const value = total + current;
  // A number that ends with a scale word ("nineteen million") may be followed by a smaller part, joined in figuresIn.
  if (value === 0 && words.join(" ") === "zero") return { value, precision: 1, decimals: 0 };
  return value > 0 ? { value, precision, decimals: said, big: !current && !decimals && lastBig ? lastBig : undefined } : null;
}

/** One brand language's number words as the reader looks them up (see NumberWords). */
type NumberLang = {
  /** Each word, or part of one, in lower case: its value, or "and" for a word that joins two parts. */
  parts: Map<string, number | "and">;
  longest: number;
  /** Parts that make one number when written together ("dix-sept" 17, "quatre-vingt-dix" 90), longest first. */
  runs: { parts: number[]; value: number }[];
  /** The language's scale words in lower case with no dots, three letters or more ("millionen", "mio", "milionów"), with and without accents. */
  scales: Set<string>;
  /** Its words for a thousand that a number may end in, in one word ("zweitausend", "duemila", "kaksituhatta"). */
  thousands: string[];
  words: NumberWords;
};
const withoutMarks = (w: string) => w.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
const scaleKeys = (list: readonly string[]) => list.map((w) => w.replace(/\./g, "").toLowerCase()).filter((w) => /^\p{L}{3,}$/u.test(w));
const NUMBER_LANGS: readonly NumberLang[] = Object.values(FIGURE_WORDS).flatMap((fw) => {
  const words = fw.numbers;
  if (!words) return [];
  const parts = new Map<string, number | "and">();
  const hyphened: [string, number][] = [];
  for (const [v, forms] of Object.entries(words.words)) {
    for (const form of forms.split(" ").map((x) => x.toLowerCase())) {
      if (form.includes("-")) hyphened.push([form, Number(v)]);
      else parts.set(form, Number(v));
    }
  }
  for (const a of (words.and ?? "").split(" ").filter(Boolean)) parts.set(a, "and");
  const runs = hyphened.map(([form, value]) => ({ parts: form.split("-").map((p) => parts.get(p)), value })).filter((r): r is { parts: number[]; value: number } => r.parts.every((p) => typeof p === "number"));
  runs.sort((a, b) => b.parts.length - a.parts.length);
  const scales = scaleKeys([...fw.thousand, ...fw.million, ...fw.billion]);
  const thousands = fw.thousand.filter((w) => !w.includes(".")).map((w) => w.toLowerCase()).filter((w) => /^\p{L}{4,}$/u.test(w));
  return [{ parts, longest: Math.max(...[...parts.keys()].map((k) => k.length)), runs, scales: new Set([...scales, ...scales.map(withoutMarks)]), thousands, words }];
});
/** Any word ending in a thousand a number may be fused with. */
const ENDS_IN_THOUSAND = new RegExp(`(?:${[...new Set(NUMBER_LANGS.flatMap((l) => l.thousands))].join("|")})$`, "u");
/** Words between the two bounds of a range said in words ("acht bis zehn", "entre treinta y cuarenta"), as RANGE_TO and BETWEEN have them. */
const RANGE_WORDS = new Set(["bis", "und", "oder", "à", "et", "ou", "tot", "en", "a", "al", "y", "o", "e", "até", "till", "och", "eller", "til", "og", "ja", "tai", "do", "i", "lub"]);
/** A word of letters, and what may sit between two words of one number or between it and its scale: spaces on one line, or a hyphen ("vingt-deux", "acht-Millionen-Euro-Runde"). */
const LETTERS = /[\p{L}\p{M}]+/gu;
const WORD_GAP = /^(?:[^\S\r\n]|-)+$/;
/** The most words one number takes ("deux cent quatre-vingt-dix-sept" is six), and the longest word read. */
const MOST_WORDS = 8;
const LONGEST_WORD = 48;

/** The fewest parts that make a whole word ("zweihundertdreiundzwanzig": zwei, hundert, drei, und, zwanzig), or null. Linear in the word's length. */
function partsOf(word: string, nl: NumberLang): (number | "and")[] | null {
  if (word.length > LONGEST_WORD) return null;
  const count: (number | undefined)[] = [0];
  const back: [number, number | "and"][] = [];
  for (let k = 0; k < word.length; k++) {
    if (count[k] === undefined) continue;
    for (let len = 1; len <= nl.longest && k + len <= word.length; len++) {
      const p = nl.parts.get(word.slice(k, k + len));
      if (p === undefined || (count[k + len] !== undefined && count[k + len]! <= count[k]! + 1)) continue;
      count[k + len] = count[k]! + 1;
      back[k + len] = [k, p];
    }
  }
  if (count[word.length] === undefined) return null;
  const out: (number | "and")[] = [];
  for (let k = word.length; k > 0; k = back[k]![0]) out.unshift(back[k]![1]);
  return out;
}

type NumberPart = { v: number } | { and: true; inWord: boolean };
/**
 * The number some parts make, or null when they make none: the hundreds ("doscientos", "zwei
 * hundert"), then "and" if the language joins them ("cento e vinte"), then a ten and its one
 * ("treinta y dos", "vingt-deux", "dwadzieścia dwa"), a one and its ten in one word where the language
 * puts the one first ("dreiundzwanzig"), a French ten and a teen ("soixante-douze"), or a number
 * under a hundred. `hundred` says it ends in a hundred ("zweihundert"), shown to the hundred as
 * WORDS shows "two hundred".
 */
function numberOfParts(given: NumberPart[], nl: NumberLang): { value: number; hundred: boolean } | null {
  const parts: NumberPart[] = [];
  for (let i = 0; i < given.length; ) {
    const run = nl.runs.find((r) => r.parts.every((p, k) => { const x = given[i + k]; return !!x && "v" in x && x.v === p; }));
    if (run) parts.push({ v: run.value });
    else parts.push(given[i]!);
    i += run ? run.parts.length : 1;
  }
  const num = (k: number) => { const x = parts[k]; return x && "v" in x ? x.v : null; };
  const join = (k: number) => { const x = parts[k]; return x && "and" in x ? x : null; };
  let i = 0;
  let total = 0;
  const first = num(0);
  if (first !== null && first >= 100 && first < 1000 && first % 100 === 0) [total, i] = [first, 1];
  else if (first !== null && first >= 1 && first <= 9 && num(1) === 100) [total, i] = [first * 100, 2];
  let hundred = total > 0;
  if (hundred && join(i) && i + 1 < parts.length) i++;
  if (i < parts.length) {
    const v = num(i++);
    if (v === null || v >= 100) return null;
    let rest = v;
    if (v >= 20 && v % 10 === 0) {
      const joined = !!join(i);
      if (joined) i++;
      const one = num(i);
      if (one !== null && one >= 1 && one <= 9) [rest, i] = [v + one, i + 1];
      else if (one !== null && one >= 10 && one <= 19 && nl.words.teensAfter?.includes(v)) [rest, i] = [v + one, i + 1];
      else if (joined) return null;
    } else if (v >= 1 && v <= 9 && nl.words.onesFirst && join(i)?.inWord) {
      const ten = num(i + 1);
      if (ten === null || ten < 20 || ten > 90 || ten % 10) return null;
      [rest, i] = [v + ten, i + 2];
    }
    total += rest;
    hundred = false;
  }
  return i === parts.length && total > 0 ? { value: total, hundred } : null;
}

/**
 * Danish and Norwegian "to" (two) is English "to" too, so it is a number only before a scale word in
 * lower case that a currency or a share word follows ("to mio. kr", "to millioner norske kroner", "to
 * millioner aksjer", "to mia. kroner"), or with a currency right before it ("NOK to millioner"), never
 * in "thanks to Mio", "goes to mill." or "to Mia EUR team". A currency is one figureOf reads (POST).
 * After "mill", the one such scale word that is an English word too, a full stop, a space and a
 * capital letter end the sentence, so nothing after them counts ("Send the grain to mill. USD prices
 * fell."), but a code that ends the clause there still does ("Verdi: to mill. NOK."); after "mio."
 * or "mia." a code is read as ever ("Vi rejste to mio. DKK i konvertible l\u00e5n.").
 */
const TWO_SHARES = /^(?:aksje|aktie|andel|anpart|opsjon|option|warrant)/iu;
const TWO_MONEY_AFTER = new RegExp(`^\\.?${POST}`, "iu");
function twoSaidBefore(text: string, two: { at: number }, scale: { at: number; end: number; low: string }): boolean {
  if (text.slice(scale.at, scale.end) !== scale.low) return false;
  const before = /(?:^|[^\p{L}.])(\p{Sc}|[\p{L}.]+)[^\S\r\n]+$/u.exec(text.slice(Math.max(0, two.at - LONGEST_WORD), two.at))?.[1];
  if (before && currencyOf(before) !== null) return true;
  const after = text.slice(scale.end, scale.end + LONGEST_WORD);
  const sentenceEnds = scale.low === "mill" && /^\.[^\S\r\n]+\p{Lu}/u.test(after);
  const money = TWO_MONEY_AFTER.exec(after);
  if (money?.groups?.post && currencyOf(money.groups.post) !== null && (!sentenceEnds || /^[^\S\r\n]*(?:[.,;:!?)\]]|$)/mu.test(after.slice(money[0].length)))) return true;
  const next = /^\.?[^\S\r\n]*([\p{L}.]+)/u.exec(after)?.[1];
  return !sentenceEnds && !!next && TWO_SHARES.test(next);
}

/** A number said in words before a scale word, where its words are in the normalised text, and its value; `scaleAt` where a thousand in the same word starts. */
type NumberSaid = { at: number; end: number; value: number; hundred: boolean; scaleAt?: number };

/**
 * Every number said in a brand language's words right before one of its scale words, or with a
 * thousand in one word: "acht Millionen Euro", "ośmiu milionów złotych", "treinta y dos millones",
 * "zweihunderttausend Euro", and the lower bound of a range ("acht bis zehn Millionen"). Never a
 * number word alone ("zwölf Euro"), and "million" only after one ("un million", "eine Million"), so
 * English "to million" is never Danish two, nor "to" before any other scale word but as twoSaidBefore
 * says. Linear in the text's length: a number takes at most MOST_WORDS words.
 */
function numbersSaidIn(text: string): NumberSaid[] {
  const words: { at: number; end: number; low: string }[] = [];
  for (const m of text.matchAll(LETTERS)) words.push({ at: m.index!, end: m.index! + m[0].length, low: m[0].toLowerCase() });
  const out: NumberSaid[] = [];
  const taken = new Set<number>();
  const gapAfter = (k: number) => k >= 0 && k + 1 < words.length && WORD_GAP.test(text.slice(words[k]!.end, words[k + 1]!.at));
  const notAfterDigit = (k: number) => !/\d/.test(text[words[k]!.at - 1] ?? "");
  // The longest number in one language ending at word `last`: as many words back as are number words, then the longest of their ends that reads.
  const numberEndingAt = (last: number, nl: NumberLang) => {
    const said: NumberPart[][] = [];
    let first = last + 1;
    for (let k = last; k >= 0 && last - k < MOST_WORDS && !taken.has(k) && (k === last || gapAfter(k)); k--) {
      const parts = partsOf(words[k]!.low, nl);
      if (!parts) break;
      said.unshift(parts.map((p) => (p === "and" ? { and: true as const, inWord: parts.length > 1 } : { v: p })));
      first = k;
    }
    for (let s = first; s <= last; s++) {
      const from = said.slice(s - first);
      if ("and" in from[0]![0]! || !notAfterDigit(s)) continue;
      const n = numberOfParts(from.flat(), nl);
      if (n) return { from: s, ...n };
    }
    return null;
  };
  const take = (from: number, to: number, n: { value: number; hundred: boolean }) => {
    out.push({ at: words[from]!.at, end: words[to]!.end, value: n.value, hundred: n.hundred });
    for (let k = from; k <= to; k++) taken.add(k);
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    for (const nl of NUMBER_LANGS) {
      if (nl.scales.has(w.low) && gapAfter(i - 1)) {
        const n = numberEndingAt(i - 1, nl);
        if (n && (w.low !== "million" || n.value === 1) && (words[i - 1]!.low !== "to" || twoSaidBefore(text, words[i - 1]!, w))) {
          take(n.from, i - 1, n);
          const between = n.from - 1;
          if (RANGE_WORDS.has(words[between]?.low ?? "") && gapAfter(between) && gapAfter(between - 1)) {
            const lower = numberEndingAt(between - 1, nl);
            if (lower) take(lower.from, between - 1, lower);
          }
          break;
        }
      }
      const thousand = !taken.has(i) && w.low.length === w.end - w.at && ENDS_IN_THOUSAND.test(w.low) ? nl.thousands.find((t) => w.low.length > t.length && w.low.endsWith(t)) : undefined;
      const parts = thousand && notAfterDigit(i) ? partsOf(w.low.slice(0, -thousand.length), nl) : null;
      const n = parts && parts[0] !== "and" ? numberOfParts(parts.map((p) => (p === "and" ? { and: true as const, inWord: true } : { v: p })), nl) : null;
      if (thousand && n) {
        out.push({ at: w.at, end: w.end - thousand.length, value: n.value, hundred: n.hundred, scaleAt: w.end - thousand.length });
        taken.add(i);
        break;
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * The text with each number said in words written in digits, each digit placed where its words are
 * ("acht Millionen Euro" read as "8 Millionen Euro"), a space before a thousand in the same word
 * ("zweihunderttausend" as "200 tausend"), and where each number ending in a hundred now is.
 */
function withNumbersSaid(text: string, from: readonly number[], to: readonly number[], wide: readonly boolean[], said: readonly NumberSaid[]) {
  const parts: string[] = [];
  const at2: number[] = [];
  const to2: number[] = [];
  const wide2: boolean[] = [];
  const hundreds: { at: number; end: number; value: number }[] = [];
  const copy = (a: number, b: number) => {
    parts.push(text.slice(a, b));
    for (let k = a; k < b; k++) [at2[at2.length], to2[to2.length], wide2[wide2.length]] = [from[k]!, to[k]!, wide[k]!];
  };
  let pos = 0;
  for (const s of said) {
    copy(pos, s.at);
    const digits = String(s.value);
    const start = at2.length;
    parts.push(digits);
    for (let k = 0; k < digits.length; k++) [at2[at2.length], to2[to2.length], wide2[wide2.length]] = [from[s.at]!, to[s.end - 1]!, false];
    if (s.hundred) hundreds.push({ at: start, end: at2.length, value: s.value });
    if (s.scaleAt !== undefined) {
      parts.push(" ");
      [at2[at2.length], to2[to2.length], wide2[wide2.length]] = [from[s.scaleAt]!, from[s.scaleAt]!, false];
    }
    pos = s.end;
  }
  copy(pos, text.length);
  return { text: parts.join(""), from: at2, to: to2, wide: wide2, hundreds };
}

/** A figure whose number was said ending in a hundred shows it to the hundred ("zweihundert Millionen", as "two hundred million"). */
function shownToTheHundred(f: Figure, hundreds: readonly { at: number; end: number; value: number }[]): Figure {
  const said = hundreds.filter((h) => h.at >= f.at && h.end <= f.end);
  if (said.length !== 1) return f;
  const value = said[0]!.value;
  return { ...f, readings: f.readings.map((r) => (near(r.value, value * (r.scale ?? 1)) ? { ...r, precision: r.precision * 100 } : r)) };
}

/**
 * Characters that show nothing, dropped wherever they are: every format character (zero width spaces
 * and joiners, the word joiner, a soft hyphen, the byte order mark, the marks that set a direction
 * such as LRM, RLM, ALM and the embeddings and isolates, and the rest).
 */
const INVISIBLE = /\p{Cf}/u;
const ND = /\p{Nd}/u;
/** The Arabic thousands separator and comma, decimal separator, and percent and per mille signs, as the matcher reads them. */
const ARABIC_MARKS: Record<string, string> = { "\u066c": ",", "\u060c": ",", "\u066b": ".", "\u066a": "%", "\u0609": "\u2030", "\u060a": "\u2031" };
const MARK = /\p{M}/u;
/** Kept as written: other number signs (superscripts, circled digits, roman numerals) and symbols that are units ("㎡", "㎏"), so normalising never makes one a number and a scale. */
const KEEP = /^[\p{No}\p{Nl}\p{So}]/u;
const LETTER_FIRST = /^\p{L}/u;
/** Full width and half width forms ("１０", "＄", "ｍ"). */
const isWide = (cp: number) => cp >= 0xff00 && cp <= 0xffef;
/** The value of a decimal digit in any script: digits come in runs of ten from zero, so it is its place in its run. */
function digitOf(cp: number): number {
  let start = cp;
  while (start > 0 && cp - start < 60 && ND.test(String.fromCodePoint(start - 1))) start--;
  return (cp - start) % 10;
}
/** A currency sign that NFKC turns into letters (the rial sign "\ufdfc" into Arabic letters, the rupee sign "\u20a8" into "Rs"): kept as the sign, so it reads before a number. */
const SIGN_OF_LETTERS = (cluster: string) => /^\p{Sc}$/u.test(cluster) && /\p{L}/u.test(cluster.normalize("NFKC"));
/** A letter and the marks on it, or any other character, as the matcher reads it. */
function plainOf(cluster: string): string {
  if (KEEP.test(cluster) || cluster.length > 32 || SIGN_OF_LETTERS(cluster)) return cluster;
  const cp = cluster.codePointAt(0)!;
  // Letters are only composed ("triệu" written with combining marks), never turned into other letters, except full width ones.
  return LETTER_FIRST.test(cluster) && !isWide(cp) ? cluster.normalize("NFC") : cluster.normalize("NFKC");
}

/**
 * Text as the matcher reads it, each character with where it came from: digits, signs, marks and
 * spaces in their plain forms (NFKC: "１９" as 19, "＄" as $, a figure, thin or narrow no break space
 * as a space), every decimal digit in any script as 0 to 9 (Arabic, Persian, Devanagari and the
 * rest), the Arabic thousands separator and comma as a comma, its decimal separator as a dot and its
 * percent and per mille signs as % and \u2030, and
 * characters that show nothing dropped wherever they are, so they never split a figure from its
 * marks, its code, its sign or its scale ("USD\u200e 19,850,000"). Letters are composed with their marks only; full width letters are
 * plain letters, and `wide` marks them. Superscripts, circled digits and unit symbols stay as they
 * are, so "10²" is never 102 and "10㎡" never 10 million. Linear in the text's length.
 */
function normalisedWithPlaces(text: string): { text: string; from: number[]; to: number[]; wide: boolean[] } {
  const chars = Array.from(text);
  const parts: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  const wide: boolean[] = [];
  let at = 0;
  const emit = (y: string, start: number, end: number, w: boolean) => {
    parts.push(y);
    for (let k = 0; k < y.length; k++) {
      from.push(start);
      to.push(end);
      wide.push(w);
    }
  };
  for (let i = 0; i < chars.length; ) {
    if (INVISIBLE.test(chars[i]!)) {
      at += chars[i++]!.length;
      continue;
    }
    let cluster = chars[i++]!;
    while (i < chars.length && MARK.test(chars[i]!)) cluster += chars[i++]!;
    const end = at + cluster.length;
    const w = isWide(cluster.codePointAt(0)!);
    let y = "";
    for (const x of plainOf(cluster)) {
      const cp = x.codePointAt(0)!;
      y += cp > 0x7f && ND.test(x) ? String(digitOf(cp)) : (ARABIC_MARKS[x] ?? x);
    }
    emit(y, at, end, w);
    at = end;
  }
  return { text: parts.join(""), from, to, wide };
}

/**
 * The text a figure is read from: the same normalising the matcher does before it reads (see
 * normalisedWithPlaces), never changing what is stored. Carta in the Room reads with this too.
 */
export function normaliseFigureText(text: string): string {
  return /^[\x00-\x7f]*$/.test(text) ? text : normalisedWithPlaces(text).text;
}

/** Every figure in some words, where it is in them: read from the normalised text with numbers said in a brand language's words in digits (numbersSaidIn), with places in the words as written. */
function figuresIn(raw: string): Figure[] {
  const plain = /^[\x00-\x7f]*$/.test(raw);
  const normal = plain ? null : normalisedWithPlaces(raw);
  const said = numbersSaidIn(normal ? normal.text : raw);
  if (plain && !said.length) return figuresInPlain(raw);
  const places = normal ?? { text: raw, from: Array.from(raw, (_, i) => i), to: Array.from(raw, (_, i) => i + 1), wide: Array.from(raw, () => false) };
  const { text, from, to, wide, hundreds } = said.length ? withNumbersSaid(places.text, places.from, places.to, places.wide, said) : { ...places, hundreds: [] };
  const back = (i: number) => (i < from.length ? from[i]! : raw.length);
  const backEnd = (i: number) => (i <= 0 ? 0 : to[i - 1]!);
  return figuresInPlain(text, (i) => !!wide[i]).map((f) => (hundreds.length ? shownToTheHundred(f, hundreds) : f)).map((f) => ({ ...f, at: back(f.at), end: backEnd(f.end) }));
}

/** Every number in words, where it is, with how to read it, from text whose numbers in digits are blanked. */
function wordsFound(text: string): Found[] {
  const out: Found[] = [];
  for (const m of text.matchAll(WORDS)) {
    const g = m.groups ?? {};
    const ix = (m as RegExpMatchArray & { indices: { groups: Record<string, [number, number] | undefined> } }).indices.groups;
    const f = wordFigure(g.num ?? "");
    if (!f) continue;
    // A multiple right after number words, as after digits ("grew twenty-five times.", "a twelve-fold return").
    if (!g.pct && !g.cur && notAFigureAfter(text, ix.num![1], !g.pre)) continue;
    // "twenty-one cents" is 0.21 in some currency, shown to the cent; "US cents" in US dollars.
    const cents = /^(?:u\.?\s?s\.?[\s-]?)?cents?$/i.exec(g.cur ?? "");
    const numAt = ix.num![0];
    const numEnd = cents && ix.after ? ix.after[1] : ix.pct ? ix.pct[1] : ix.num![1];
    const share = g.share && ix.share ? { end: ix.share[1] } : undefined;
    const post = g.cur && !cents && ix.after ? { text: g.cur, at: ix.after[0], end: ix.after[1] } : undefined;
    const scaled = /thousand|million|billion/i.test(g.num ?? "");
    out.push({
      numAt,
      numEnd,
      unitEnd: numEnd,
      pre: g.pre && ix.pre ? { text: g.pre, at: ix.pre[0], end: ix.pre[1] } : undefined,
      post,
      share,
      read: (shown, how) => {
        const currency = cents ? (/^u/i.test(cents[0]) ? "USD" : ANY) : shown;
        const big = f.big && !post && !share && !g.pct ? f.big : undefined;
        const weak = how.weakCode && currency !== null && !scaled;
        const r: Reading = { value: cents ? f.value / 100 : f.value, precision: cents ? f.precision / 100 : f.precision, currency, percent: !!g.pct, perShare: !!share, decimals: f.decimals, ...(weak ? { weak } : {}), ...(big ? { big } : {}), ...(f.big ? { scale: f.big } : {}) };
        return { readings: [r], end: numEnd };
      },
    });
  }
  return out;
}

const readingKey = (r: Reading) => `${r.value.toPrecision(12)}|${r.precision.toPrecision(12)}|${r.currency}|${r.percent}|${r.perShare}|${!!r.weak}|${r.big ?? 0}|${r.scale ?? 0}`;
const unique = (readings: Reading[]) => [...new Map(readings.map((r) => [readingKey(r), r])).values()];

/**
 * A number found, as one figure: read with each currency its codes may give. A code the figure
 * before or after shares, a code that is a word too, Rs and R are each read with the number and
 * without it, so a count before the next figure's code stays a count ("10,000,000 (USD 0.0001
 * par)"). R is the rand only with a scale, a group of thousands or two decimals ("R 2" and "R2" are
 * often something else). `given` reads a second part in the first part's currency ("₹1 Cr 98.5 L").
 */
function figureOf(fd: Found, preShared: boolean, postShared: boolean, given?: string | null): Figure | null {
  const b0 = given !== undefined ? given : fd.pre ? currencyOf(fd.pre.text) : null;
  const a0 = fd.post ? currencyOf(fd.post.text) : null;
  const rupee = given === undefined && !!fd.pre && b0 === "INR" && /^rs\.?$/i.test(fd.pre.text.trim());
  const rand = given === undefined && !!fd.pre && b0 === "ZAR" && fd.pre.text.trim() === "R";
  const preWord = given === undefined && wordCode(fd.pre, b0);
  const weakOnly = !!a0 && !postShared && !wordCode(fd.post, a0) && weakWord(fd.post);
  const postWord = wordCode(fd.post, a0) || (!!a0 && weakWord(fd.post));
  const befores = b0 && given === undefined && (preShared || preWord || rupee || rand) ? [b0, null] : [b0];
  const afters = a0 && (postShared || postWord) ? [a0, null] : [a0];
  const readings: Reading[] = [];
  let at = fd.numAt;
  let end = fd.numEnd;
  for (const b of befores) {
    let weakMoney: Reading[] = [];
    for (const a of afters) {
      const shown = currencyBetween(b, a, preWord);
      const usesPre = !!b && (shown === b || !!(shown && NARROWS[b]?.has(shown)));
      const usesPost = !!a && shown === a;
      const weakCode = given === undefined && (usesPre || usesPost) && (!usesPre || preWord || rupee || rand) && (!usesPost || postWord);
      const got = fd.read(shown, { weakCode, rupeeSaid: b0 === "INR" });
      let kept = rand && usesPre ? got.readings.filter((r) => !r.weak) : got.readings;
      if (a !== null) weakMoney = kept.filter((r) => r.weak);
      // A weak currency word gives a plain number only where its money is weak ("12 z\u0142otymi medalami"), never beside money a scale, a group or two decimals say ("1,84 mln z\u0142otych").
      if (a === null && weakOnly && shown === null) kept = kept.filter((r) => weakMoney.some((m) => m.value === r.value && m.precision === r.precision));
      if (!kept.length) continue;
      readings.push(...kept);
      if (usesPre && given === undefined && fd.pre) at = Math.min(at, fd.pre.at);
      end = Math.max(end, usesPost && fd.post ? fd.post.end : got.end);
    }
  }
  if (!readings.length) return null;
  if (fd.share) end = Math.max(end, fd.share.end);
  return { at, end, readings: unique(readings) };
}

/** What may sit between two parts of one number: spaces alone, or nothing after a Chinese, Japanese or Korean scale. */
const JOIN = /^[ \t]{0,8}$/;

/**
 * Between the two bounds of a range: a hyphen or an en dash with no spaces ("10-12", "1.5\u20132M"), a
 * tilde or a wave dash, or "to" or "or" in a brand language, with spaces ("1,5 bis 2", "1.5 or 2",
 * "1,5 lub 2", "1.5\u301c2", "1.5\u304b\u30892"). Dutch "of" is left out, as English "10 of 12 million" is no range.
 * A spaced dash, or an em dash, sets two things apart ("Chapter 10 \u2014 15 million reasons", "Step 12 - 20M rows").
 */
const RANGE_TO = /^(?:[-\u2013]|[^\S\r\n]*(?:[~\u301c]|\u304b\u3089)[^\S\r\n]*|[^\S\r\n]*(?:\u307e\u305f\u306f|\ub610\ub294)[^\S\r\n]*|[^\S\r\n]+(?:to|bis|\u00e0|a|al|at\u00e9|tot|till|til|do|or|oder|ou|o|eller|tai|lub)[^\S\r\n]+)$/iu;
/** Or "and", when "between" is right before the lower bound ("between 1.5 and 2 million", "zwischen 1,5 und 2 Millionen"). */
const RANGE_AND = /^[^\S\r\n]+(?:and|und|et|y|e|en|och|og|ja|i)[^\S\r\n]+$/iu;
const BETWEEN = /(?:between|zwischen|entre|tra|fra|tussen|mellan|mellom|mellem|mi\u0119dzy)[^\S\r\n]+$/iu;

/**
 * A range's lower bound with no scale, read with its upper bound's scale and currency too, as one
 * more reading: "between 1.5 and 2 million", "1,5 bis 2 Millionen", "1.5\u301c2M" and "$1.2 to 1.4M"
 * read 1.5 as 1,500,000 and $1.2 as $1,200,000 as well. Only a reading no bigger than the upper
 * bound, so "2024-12M" reads nothing more.
 */
function rangeReadings(text: string, lower: Figure, lowerFd: Found, upper: Figure): Reading[] {
  if (lowerFd.post || lower.readings.some((r) => r.percent)) return [];
  const between = text.slice(lower.end, upper.at);
  if (!RANGE_TO.test(between) && !(RANGE_AND.test(between) && BETWEEN.test(text.slice(Math.max(0, lower.at - 16), lower.at)))) return [];
  const out: Reading[] = [];
  // A lower bound with a scale of its own takes only the upper bound's currency ("245억~260억 원", "1,5 mln do 2 mln zł").
  if (lower.readings.some((r) => r.scale)) {
    for (const up of upper.readings) {
      if (!up.currency || up.percent) continue;
      for (const lo of lower.readings) if (lo.scale && !lo.currency && lo.value <= up.value) out.push({ ...lo, currency: up.currency, perShare: lo.perShare || up.perShare, ...(up.weak ? { weak: true } : {}) });
    }
    return out;
  }
  for (const up of upper.readings) {
    if (!up.scale || up.percent) continue;
    for (const lo of lower.readings) {
      const value = lo.value * up.scale;
      if (value > up.value) continue;
      const weak = lo.currency ? lo.weak : up.weak;
      out.push({ value, precision: lo.precision * up.scale, currency: lo.currency ?? up.currency, percent: false, perShare: lo.perShare || up.perShare, decimals: lo.decimals, ...(weak ? { weak } : {}), scale: up.scale });
    }
  }
  return out;
}

/** Every figure in some plain words, where it is: digits as read above, and numbers in words, a number in two parts as one. */
function figuresInPlain(text: string, wide: (i: number) => boolean = () => false): Figure[] {
  const digits = digitsFound(text, wide);
  // The numbers in digits and their scales are blanked, never their codes, so a number in words reads a code beside one. The blank is
  // no space, so number words never read a code past a number in digits ("nineteen million 850 thousand dollars": the dollars are 850 thousand's).
  let rest = "";
  let from = 0;
  for (const d of digits) {
    rest += text.slice(from, d.numAt) + "\u0001".repeat(Math.max(0, d.unitEnd - d.numAt));
    from = Math.max(from, d.unitEnd);
  }
  rest += text.slice(from);
  const found = [...digits, ...wordsFound(rest)].sort((a, b) => a.numAt - b.numAt);
  // A code between two numbers on one line belongs to either.
  const shared = found.map((fd, i) => {
    const next = found[i + 1];
    return !!(fd.post && next?.pre && fd.post.end > next.pre.at && next.pre.end > fd.post.at);
  });
  const out: Figure[] = [];
  // The last part, or the parts joined so far, and whether another part may join it.
  let last: { fig: Figure; open: boolean; joined: boolean } | null = null;
  // The last part on its own, for a range.
  let part: { fig: Figure; fd: Found } | null = null;
  for (const [i, fd] of found.entries()) {
    const fig = figureOf(fd, i > 0 && shared[i - 1]!, shared[i]!);
    if (!fig) continue;
    // A price in a currency written with a decimal comma, with a per share word near: "Preis je Aktie: 1,235 EUR" is 1.235 too.
    if (fd.raw && /^(?!0,)\d{1,3},\d{3}$/.test(fd.raw) && perShareNear(text, fig)) {
      const comma = fig.readings.filter((r) => r.currency && DECIMAL_COMMA.has(r.currency) && !r.scale && !r.percent);
      if (comma.length) fig.readings = unique([...fig.readings, ...comma.map(({ big: _big, ...r }) => ({ ...r, value: r.value / 1e3, precision: r.precision / 1e3, decimals: 3 }))]);
    }
    // Every part is a figure of its own, with its own span.
    out.push(fig);
    if (part) {
      const more = rangeReadings(text, part.fig, part.fd, fig);
      if (more.length) part.fig.readings = unique([...part.fig.readings, ...more]);
    }
    part = { fig, fd };
    const joined: Figure | null = last && last.open && !fd.pre ? joinOf(text, last.fig, fd, fig, shared[i]!) : null;
    if (joined) {
      last = { fig: joined, open: !fd.post && !fd.share, joined: true };
      continue;
    }
    if (last?.joined) out.push(last.fig);
    last = { fig, open: !fd.post && !fd.share, joined: false };
  }
  if (last?.joined) out.push(last.fig);
  if (/\d, \d/.test(text)) out.push(...commaSpaced(text, wide));
  // In order of where each starts, a whole number in parts after its first part.
  return out.sort((a, b) => a.at - b.at || a.end - b.end);
}

/** Currencies written with a decimal comma, and the families that are. */
const DECIMAL_COMMA: ReadonlySet<string> = new Set(["EUR", "CHF", "SEK", "NOK", "DKK", "ISK", "PLN", "CZK", "HUF", "RON", "BGN", "BRL", "ARS", "CLP", "COP", "UYU", "PYG", "IDR", "RUB", "UAH", "TRY", "VND", "kr", "fr", "peso"]);
/**
 * Two or more groups after a comma and a space, each exactly three digits ("19, 850, 000"). One group
 * is a list or an address ("Unit 12, 410 Old Street", "Drottninggatan 12, 111 51"), so it joins none.
 */
const COMMA_SPACED = /(?<![\d.,])\d{1,3}(?:, \d{3}){2,}(?!\d|[.,]\d)/g;
/**
 * Each number written in groups after a comma and a space ("Post money 19, 850, 000", "$19, 850,
 * 000"), read as the number it would be without the spaces, as one more figure over its parts, which
 * stay figures of their own.
 */
function commaSpaced(text: string, wide: (i: number) => boolean): Figure[] {
  const out: Figure[] = [];
  for (const m of text.matchAll(COMMA_SPACED)) {
    const at = m.index!;
    const end = at + m[0].length;
    const from = Math.max(0, at - 16);
    const before = text.slice(from, at);
    const joined = m[0].replace(/, /g, ",");
    const cut = m[0].length - joined.length;
    const back = (i: number) => from + (i <= before.length ? i : i + cut);
    const window = before + joined + text.slice(end, end + 40);
    const fd = digitsFound(window, (i) => wide(back(i))).find((d) => d.numAt === before.length && d.numEnd === before.length + joined.length);
    const fig = fd && figureOf(fd, false, false);
    if (fig) out.push({ at: back(fig.at), end: back(fig.end), readings: fig.readings });
  }
  return out;
}

/**
 * Two parts of one number, as one more figure on top of the parts: a part that ends with a scale and
 * shows it whole ("$19 million", "₹1 Cr"), and a part right after it, with spaces alone between them
 * and no code before it, that fills that scale: it has a smaller scale word ("850 thousand", "98.5 L",
 * read in the first part's currency), or as many digits as the scale has zeros ("850,000" after a
 * million). So "$19 million 850 thousand" and "$19 million 850,000" are $19,850,000, and "$12M 2026"
 * or "10 million 3 months" join nothing. Its only readings are the whole; each part stays a figure
 * with its own span, so a part that is a cap figure on its own still matches. Null when they aren't
 * one number.
 */
function joinOf(text: string, a: Figure, fd: Found, b: Figure, postShared: boolean): Figure | null {
  if (b.at < a.end || b.at - a.end > 8 || !JOIN.test(text.slice(a.end, b.at))) return null;
  const joined: Reading[] = [];
  let end = b.end;
  for (const ra of a.readings) {
    if (!ra.big || ra.percent || ra.precision < ra.big) continue;
    const under = figureOf(fd, false, postShared, ra.currency);
    if (!under) continue;
    for (const rb of under.readings) {
      if (rb.percent || rb.value >= ra.big) continue;
      const fills = rb.scale ? rb.scale < ra.big : (fd.intDigits ?? 0) + (rb.thousands ? 3 : 0) === Math.round(Math.log10(ra.big));
      if (!fills) continue;
      end = Math.max(end, under.end);
      joined.push({ value: ra.value + rb.value, precision: rb.precision, currency: rb.currency, percent: false, perShare: rb.perShare, decimals: rb.decimals, ...(ra.weak ? { weak: true } : {}), ...(rb.big ? { big: rb.big } : {}) });
    }
  }
  if (!joined.length) return null;
  return { at: a.at, end, readings: unique(joined) };
}

/** How many significant digits a reading shows: "$20M" two, "$1M" one, "$19,850,000" eight. */
const shownDigits = (f: Pick<Reading, "value" | "precision">) => String(Math.round(f.value / f.precision)).replace(/^0+/, "").length;
/** Whether a reading showing fewer than MIN_DIGITS counts at all: only with a currency or a scale word ("$2M", "2 million", "\u20b92 crore"; never a bare "2"). */
const fewDigitsCount = (f: Reading) => f.currency !== null || (f.scale ?? 1) > 1;
/** Whether a reading counts: enough significant digits, or fewer with a currency or a scale word. */
const digitsCount = (f: Reading) => shownDigits(f) >= MIN_DIGITS || fewDigitsCount(f);

/**
 * Whether a currency shown is the cap figure's: a "$" any dollar or a peso written with it, a yen sign yen or yuan, cents any.
 * A cap figure the tool gave with no currency it named ("*", kept only for this check) is any
 * currency shown.
 */
const sameCurrency = (shown: string | null, cap: string | null) => shown !== null && cap !== null && (shown === ANY || cap === ANY || (NARROWS[shown]?.has(cap) ?? shown === cap));
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function textMatches(f: Reading, c: CapValue): boolean {
  if (f.percent || f.value <= 0 || !digitsCount(f)) return false;
  if (c.meaning === "capFmvPerShare") return (sameCurrency(f.currency, c.currency) || (f.currency === null && f.perShare)) && near(f.value, c.value);
  if (c.money ? !sameCurrency(f.currency, c.currency) : f.currency !== null || f.perShare) return false;
  // One significant digit matches only exactly: "$2M" is $2,000,000, never $1,950,000.
  return shownDigits(f) < MIN_DIGITS ? near(f.value, c.value) : near(Math.round(c.value / f.precision) * f.precision, f.value);
}
/** Whether a figure matches a cap figure: any of its readings does. */
const figureMatches = (f: Figure, c: CapValue) => f.readings.some((r) => textMatches(r, c));

/**
 * A typed number is exact, so it matches only a cap figure it equals: 20,000,000 never matches a
 * $19,850,000 post money, as a typed 19,850,000 does. Money with the same currency, a count as a count.
 */
function valueMatches(v: { value: number; unit?: string; currency?: string | null }, c: CapValue): boolean {
  if (v.unit === "percent" || !near(v.value, c.value)) return false;
  if (c.money) return v.unit !== "count" && sameCurrency(v.currency ?? null, c.currency);
  return v.unit !== "money";
}

/** Whether a reading could match some cap figure, before any is read: enough digits, and money with a currency (not weak) or a count of 10,000 or more. */
/**
 * Whether a reading could match a cap figure before anything is read. Money from a code that is a
 * word too ("PHP 45") counts only when `weakOk` says so: always for a person who can read the cap
 * table, and for one who can't only with a word for a price per share near it. A reading showing one
 * significant digit counts only when `fewOk` says so: always for a person who can read the cap table
 * (the exact check decides, at the cost of a read), and for one who can't only as money with both a
 * currency and a scale word ("$8M", "\u20ac2 million", "2 Mio. USD") or with a per share word, so
 * "Over 1 million downloads", "Thanks a million" and "$0.05 per message" never refuse their write.
 */
const couldMatch = (f: Reading, weakOk: () => boolean, fewOk: () => boolean) =>
  !f.percent && f.value > 0 && digitsCount(f) && (shownDigits(f) >= MIN_DIGITS || fewOk()) && ((f.currency !== null && (!f.weak || weakOk())) || f.perShare || f.value >= SMALL_COUNT);

/** For a person who can't read the cap table, a reading showing one digit could match only as money with a scale word, or priced per share. */
const fewCouldMatch = (f: Reading, perShareWord: () => boolean) => (f.currency !== null && (f.scale ?? 1) > 1) || f.perShare || perShareWord();

/**
 * Words that say a price per share, in each language a brand writes in (src/lib/signals/markets.ts
 * LANGUAGES) and in any: near money from a code that is a word too, or money showing one digit,
 * they make it a figure that could match for a person who can't read the cap table ("Strike price:
 * PHP 45", "SAR 19.9 strike", "Strike price: $2"). Only words that name a share price: a strike, an
 * exercise price, a fair market value or 409A, a price per share and a share price. A bare word for
 * a price ("Price: $9 per seat", "Preis", "prix", "\u4fa1\u683c") or for a fiscal year ("exercice",
 * "ejercicio") names no share, so it is left out.
 */
export const PER_SHARE_WORDS: Readonly<Record<string, readonly string[]>> = {
  any: ["409A", "FMV", "PPS", "/share"],
  en: ["strike", "strike price", "exercise price", "per share", "a share", "each share", "share price", "price per share", "fair market value"],
  de: ["Strike", "Aus\u00fcbungspreis", "Strike-Preis", "pro Aktie", "je Aktie", "pro Anteil", "je Anteil", "Aktienkurs", "Preis je Aktie", "Verkehrswert", "beizulegender Zeitwert"],
  fr: ["strike", "prix d'exercice", "par action", "prix par action", "juste valeur marchande", "juste valeur"],
  nl: ["strike", "uitoefenprijs", "per aandeel", "prijs per aandeel", "re\u00eble marktwaarde", "re\u00eble waarde"],
  es: ["strike", "precio de ejercicio", "por acci\u00f3n", "precio por acci\u00f3n", "valor razonable de mercado", "valor justo de mercado", "valor razonable"],
  it: ["strike", "prezzo di esercizio", "per azione", "prezzo per azione", "valore equo di mercato", "valore equo"],
  pt: ["strike", "pre\u00e7o de exerc\u00edcio", "por a\u00e7\u00e3o", "pre\u00e7o por a\u00e7\u00e3o", "valor justo de mercado", "valor justo"],
  sv: ["strike", "l\u00f6senpris", "teckningskurs", "per aktie", "aktiekurs", "verkligt marknadsv\u00e4rde", "verkligt v\u00e4rde"],
  nb: ["strike", "innl\u00f8sningskurs", "innl\u00f8sningspris", "tegningskurs", "per aksje", "aksjekurs", "virkelig markedsverdi", "virkelig verdi"],
  da: ["strike", "udnyttelseskurs", "udnyttelsespris", "tegningskurs", "pr. aktie", "per aktie", "aktiekurs", "dagsv\u00e6rdi"],
  fi: ["strike", "merkint\u00e4hinta", "toteutushinta", "per osake", "osakkeelta", "osakekohtainen", "k\u00e4yp\u00e4 markkina-arvo", "k\u00e4yp\u00e4 arvo"],
  pl: ["strike", "cena akcji", "cena emisyjna", "cena wykonania", "za akcj\u0119", "na akcj\u0119", "godziwa warto\u015b\u0107 rynkowa", "warto\u015b\u0107 godziwa"],
  ja: ["\u884c\u4f7f\u4fa1\u683c", "\u682a\u4fa1", "1\u682a", "\u4e00\u682a", "\u516c\u6b63\u5e02\u5834\u4fa1\u5024", "\u516c\u6b63\u4fa1\u5024"],
  ko: ["\ud589\uc0ac\uac00", "\ud589\uc0ac\uac00\uaca9", "\uc8fc\uac00", "\uc8fc\ub2f9", "\uacf5\uc815\uc2dc\uc7a5\uac00\uce58", "\uacf5\uc815\uac00\uce58"],
};
/**
 * Any per share word, as a whole word unless it is Chinese, Japanese or Korean: "SDG 10 is a shared
 * goal" says no "a share", and Swedish, Norwegian and Danish "pris" (French "j'ai pris") and Polish
 * "cena" (Spanish and Italian for dinner) count only in longer forms.
 */
const PER_SHARE = new RegExp(
  [...new Set(Object.values(PER_SHARE_WORDS).flat())]
    .sort((a, b) => b.length - a.length)
    .map((w) => {
      const latin = /^[\p{L}\d]/u.test(w) && !/^[\p{sc=Han}\p{sc=Hangul}\d]/u.test(w);
      return (latin ? `(?<!${LETTER})` : "") + escapeRe(w).replace(/ /g, `${H}?`).replace(/'/g, "['\\u2019]") + (/\p{sc=Latin}$/u.test(w) ? `(?!${LETTER})` : "");
    })
    .join("|"),
  "iu",
);
/** Whether a per share word is near a figure: up to 48 characters either side of it, on its line. */
function perShareNear(text: string, f: Pick<Figure, "at" | "end">): boolean {
  const before = text.slice(Math.max(0, f.at - 48), f.at);
  const after = text.slice(f.end, f.end + 48);
  return PER_SHARE.test(before.slice(before.search(/[^\n\r\u2028\u2029]*$/)) + " " + after.split(/[\n\r\u2028\u2029]/)[0]);
}
/** The same for a typed number, which matches only by equality: money with a currency, or a count of 10,000 or more. */
const couldMatchTyped = (v: { value: number; unit?: string; currency?: string | null }) => v.unit !== "percent" && v.value > 0 && (v.unit === "money" ? !!v.currency : v.value >= SMALL_COUNT);

const keyOf = (p: CapPlace) => p.key ?? p.where;

type Typed = { value: number; unit?: string; currency?: string | null };
/**
 * A reading said the same way: value, precision, currency, percent, per share and scale. The scale
 * counts, as a one digit figure counts only with one: "3e6 shares" before never hides "3 million
 * shares" after, which a reader's exact check compares.
 */
const saidKey = (r: Reading) => `${r.value.toPrecision(12)}|${r.precision.toPrecision(12)}|${r.currency}|${r.percent}|${r.perShare}|${r.scale ?? 1}`;
/** A number typed the same way: value, unit and currency. */
const typedKey = (v: Typed) => `${v.value.toPrecision(12)}|${v.unit ?? null}|${v.currency ?? null}`;

type Held = { readings: Reading[]; said: Set<string>; typed: Typed[]; typedSaid: Set<string> };

/** What each place held before, by its key: its figures' readings and numbers typed. */
function heldBefore(before: readonly CapPlace[]): Map<string, Held> {
  const out = new Map<string, Held>();
  for (const p of before) {
    const had = out.get(keyOf(p)) ?? { readings: [], said: new Set<string>(), typed: [], typedSaid: new Set<string>() };
    for (const f of p.text ? figuresIn(p.text) : []) {
      for (const r of f.readings) {
        had.readings.push(r);
        had.said.add(saidKey(r));
      }
    }
    for (const v of p.values ?? []) {
      if (typeof v.value !== "number") continue;
      had.typed.push({ ...v, value: v.value });
      had.typedSaid.add(typedKey({ ...v, value: v.value }));
    }
    out.set(keyOf(p), had);
  }
  return out;
}

/**
 * Each place's figures and numbers, with what it held before and the readings and numbers that
 * weren't there before said the same way (the same value in another unit or currency is new).
 */
function newIn(places: readonly CapPlace[], before: readonly CapPlace[]) {
  const held = heldBefore(before);
  const none: Held = { readings: [], said: new Set(), typed: [], typedSaid: new Set() };
  return places.map((p) => {
    const had = held.get(keyOf(p)) ?? none;
    const figures = p.text ? figuresIn(p.text) : [];
    const typed = (p.values ?? []).flatMap((v): Typed[] => (typeof v.value === "number" ? [{ ...v, value: v.value }] : []));
    return {
      place: p,
      had,
      figures,
      typed,
      newFigures: figures.map((f) => ({ f, readings: f.readings.filter((r) => !had.said.has(saidKey(r))) })),
      newTyped: typed.filter((v) => !had.typedSaid.has(typedKey(v))),
    };
  });
}

/**
 * Whether any place holds a figure new to it that could match a cap figure, with none read: money
 * with a currency or a count of 10,000 or more, showing at least two significant digits, or one with
 * a currency or a scale word (a number typed matches by equality). When none does, there is nothing to read the cap
 * table for. Money from a code that is a word too ("PHP 45") counts for a person who can read the
 * cap table (`reader`), so the exact check decides for them, and for one who can't only with a per
 * share word near it (PER_SHARE_WORDS). So does one significant digit: for a reader with a currency
 * or a scale word, and for anyone else only as money with both, or with a per share word.
 */
export function capCouldMatch(places: readonly CapPlace[], before: readonly CapPlace[] = [], opts: CouldOptions = {}): boolean {
  return capPlacesThatCouldMatch(places, before, opts).length > 0;
}

/** For whom a place could match: `reader`, a person who can read the cap table, for whom every reading counts. */
export type CouldOptions = { reader?: boolean };

/** The places that hold a figure new to them that could match a cap figure, with none read (as capCouldMatch), in order. */
export function capPlacesThatCouldMatch(places: readonly CapPlace[], before: readonly CapPlace[] = [], opts: CouldOptions = {}): CapPlace[] {
  return newIn(places, before)
    .filter(
      (p) =>
        p.newFigures.some(({ f, readings }) => {
          const perShareWord = () => perShareNear(p.place.text ?? "", f);
          return readings.some((r) => couldMatch(r, () => !!opts.reader || perShareWord(), () => !!opts.reader || fewCouldMatch(r, perShareWord)));
        }) || p.newTyped.some(couldMatchTyped),
    )
    .map((p) => p.place);
}

/**
 * Each figure in some words that matches one of the cap figures, in order: where it is (one span a
 * figure, its codes, digits, scale and "a share" with it, however many ways it reads), and the
 * first cap figure any of its readings matches.
 */
export function capFiguresIn(text: string, values: readonly CapValue[]): CapFigure[] {
  if (!values.length || !text.trim()) return [];
  return figuresIn(text).flatMap((f) => {
    const c = values.find((v) => figureMatches(f, v));
    return c ? [{ at: f.at, end: f.end, meaning: c.meaning, connector: c.connector }] : [];
  });
}

/**
 * One way a figure may be read, for a caller that reads figures itself (Carta in the Room): its
 * value; the step of its last digit shown (`precision`); its currency, an ISO code, or "$" for any
 * dollar or a peso written with "$", "\u00a5" for yen or yuan, "kr" for any krona or krone, "fr" for any franc, "riyal" for any
 * riyal or rial, "dirham" for AED or MAD, "peso" for any peso, "*" for any currency (a sign with no one currency,
 * cents, "grand" with none shown), or null for none; whether it is a percent or a price per share;
 * and how many digits are written after a decimal mark (`decimals`: 1 for "19.8", 0 for
 * "19,800,000").
 */
export interface CapReading {
  value: number;
  precision: number;
  currency: string | null;
  percent: boolean;
  perShare: boolean;
  decimals: number;
}

/**
 * Every figure in some words, read only, in order of where each starts, with every way each may be
 * read: the same figures the matcher reads, with their places as written, single digits and zero
 * included (the matcher's rule on significant digits applies to matching only). A number in two parts
 * gives each part and one more figure for the whole, whose span covers both, so spans may overlap.
 */
export function capFigureReadingsIn(text: string): ReadonlyArray<{ at: number; end: number; readings: readonly CapReading[] }> {
  if (!text.trim()) return [];
  return figuresIn(text).map((f) => {
    const readings = new Map<string, CapReading>();
    for (const { value, precision, currency, percent, perShare, decimals } of f.readings) {
      const r: CapReading = { value, precision, currency, percent, perShare, decimals };
      readings.set(`${saidKey({ ...r })}|${decimals}`, r);
    }
    return { at: f.at, end: f.end, readings: [...readings.values()] };
  });
}

/** The cap figure a number typed or charted matches exactly, or null. */
export function capValueMatch(v: { value: number; unit?: string; currency?: string | null }, values: readonly CapValue[]): CapValue | null {
  return values.find((c) => valueMatches(v, c)) ?? null;
}

/** How closely a reading that matched a cap figure shows it: 0 when it is the figure exactly, else the step it rounds to. */
const shows = (f: { value: number; precision: number }, c: CapValue) => (near(f.value, c.value) ? 0 : f.precision);

/**
 * For each place of a write, the first cap figure it holds that is new to that place: its words,
 * then its numbers. `before` is what each place (by `key`, else `where`) held before, in the
 * brand's own words only: a figure that matches a cap figure is kept only when an old figure there
 * matched that same cap figure, showing it no more closely. So a figure the founder typed, or
 * "$19.85M" rewritten as "$19.9M", never blocks a change that keeps it, but "$20M" sharpened to
 * "$19,850,000" does, and so does "$12M" where "12 million bookings" or "EUR 12M" was.
 */
export function capPlaceMatches(places: readonly CapPlace[], before: readonly CapPlace[], values: readonly CapValue[]): Array<{ where: string; meaning: MeaningKey; connector: string; connectionId: string }> {
  if (!values.length) return [];
  const out: Array<{ where: string; meaning: MeaningKey; connector: string; connectionId: string }> = [];
  for (const { place, had, figures, typed } of newIn(places, before)) {
    // Each cap figure an old reading here matched, and the closest any of them showed it (a number typed is exact).
    const kept = new Map<CapValue, number>();
    const keep = (c: CapValue, step: number) => kept.set(c, Math.min(step, kept.get(c) ?? Infinity));
    for (const r of had.readings) for (const c of values) if (textMatches(r, c)) keep(c, shows(r, c));
    for (const v of had.typed) for (const c of values) if (valueMatches(v, c)) keep(c, 0);
    const keeps = (c: CapValue, step: number) => kept.has(c) && step >= kept.get(c)!;
    let hit: CapValue | undefined;
    for (const f of figures) {
      for (const r of f.readings) hit ??= values.find((c) => textMatches(r, c) && !keeps(c, shows(r, c)));
      if (hit) break;
    }
    hit ??= typed.flatMap((v) => values.filter((c) => valueMatches(v, c) && !keeps(c, 0)))[0];
    if (hit) out.push({ where: place.where, meaning: hit.meaning, connector: hit.connector, connectionId: hit.connectionId });
  }
  return out;
}
