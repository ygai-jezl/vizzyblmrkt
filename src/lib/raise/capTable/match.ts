import type { UseRead } from "@/lib/connectors/byUse";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { CAP_MEANINGS_MATCHED, NOT_A_FIGURE, NOT_A_FIGURE_BEFORE, capFigureReadingsIn, capFiguresIn, capValuesOf, normaliseFigureText, type CapReading, type CapValue } from "@/lib/raise/capFigures";

/** The meanings D1's matcher compares (a check compares these, and each round's cash, which D2 adds). */
export const CAP_MATCHED: readonly string[] = CAP_MEANINGS_MATCHED;

/**
 * The one place the cap table in application drafts uses the shared cap figure reader and matcher
 * (src/lib/raise/capFigures.ts: currency, precision, scales, number words), so a change to its
 * signatures is fixed here only. Every figure here is read by it: this file reads no number itself. Application answers are where the cap table's figures are offered on purpose, so
 * they match every figure the read gives: every row (`all`), not only today's, since an application
 * asks about past rounds too, and money raised in each round, which the matcher's own list leaves
 * out. Whether an answer is held out of brand search has its own, more lenient match on the shared
 * reader's readings (capHoldsIn, couldHoldCapFigure); whether a figure is flagged as made up keeps
 * the shared matcher's rules.
 * Pure, and reads nothing.
 */

export type { CapValue };

/** The figures an application answer's figures are matched against, from one read of the cap table across its lists. */
export function capAnswerValues(reads: ReadonlyArray<Pick<UseRead, "connectionId" | "connector" | "rows">>, meanings: readonly MeaningKey[]): CapValue[] {
  const matched: readonly MeaningKey[] = CAP_MEANINGS_MATCHED;
  // Money the shared list leaves out on purpose for decks, such as money raised: offered here.
  const more = meanings.filter((m) => !matched.includes(m) && MEANINGS[m].unit === "money");
  const own = reads.flatMap((read) =>
    read.rows.flatMap((row) =>
      more.flatMap((meaning): CapValue[] => {
        const value = row.m[meaning];
        return typeof value === "number" && Number.isFinite(value) ? [{ meaning, connector: read.connector, connectionId: read.connectionId, money: true, currency: row.keys.currency ?? null, value }] : [];
      }),
    ),
  );
  const out = capValuesOf(reads, { all: true });
  for (const v of own) if (!out.some((o) => o.meaning === v.meaning && o.value === v.value && o.currency === v.currency)) out.push(v);
  return out;
}

/**
 * Where some words hold one of those figures, in order, as the shared matcher reads them: it reads
 * digits of any script and places each span where it was written, and never reads a percentage, a
 * multiple or an ordinal as a figure (its own lists, NOT_A_FIGURE).
 */
export function capSpansIn(text: string, values: readonly CapValue[]): Array<{ at: number; end: number }> {
  return capFiguresIn(text, values).map(({ at, end }) => ({ at, end }));
}

/** Horizontal white space, as the shared reader reads a word on its number's own line. */
const H = "[^\\S\\r\\n\\u2028\\u2029]";
/** A letter of a script that puts spaces between words: a word from the lists ends where such a word does. */
const LETTER = "[\\p{sc=Latin}\\p{sc=Cyrillic}\\p{sc=Greek}\\p{sc=Arabic}]";
const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Words from the shared lists as one pattern, longest first: a space in one may be any horizontal space or none. */
const anyOf = (words: readonly string[]) => [...new Set(words)].sort((a, b) => b.length - a.length).map((w) => escapeRe(w).replace(/ /g, `${H}?`)).join("|");
const listed = (kind: keyof typeof NOT_A_FIGURE) => Object.values(NOT_A_FIGURE[kind]).flat();

/** Directly before a figure, part of it: a currency sign, a letter, a digit, a digit and a grouping, decimal or fraction mark, or a sign and a space. */
const PART_BEFORE = /(?:[\p{Sc}\p{L}\p{N}]|\p{N}[.,'’/]|\p{Sc}[\s  ])$/u;
/** Directly after a figure, part of it: a letter, a digit, more groups, decimals or a fraction, a range's other end ("4-5", or with an en dash), a percent sign or a currency sign. */
const PART_AFTER = /^(?:[\p{L}\p{N}%\p{Sc}]|[.,'’/\-\u2013]\p{N})/u;
/**
 * A percentage, a multiple or an ordinal from the shared lists on either side, after any spaces, a
 * hyphen or a dash ("4 th", "%12"): the shared reader takes an ordinal only right after a number.
 */
const LISTED_AFTER = new RegExp(`^[\\s\\u00a0\\u202f\\u2013-]*(?:${anyOf([...listed("percent"), ...listed("multiple"), ...listed("ordinal")])})(?!${LETTER}|\\d)`, "iu");
const LISTED_BEFORE = new RegExp(`(?:${anyOf(NOT_A_FIGURE_BEFORE)})[\\s\\u00a0\\u202f]*$`, "u");
/** A minus sign right before a figure: "-$1,500,000", "−420,000" is another figure. */
const MINUS_BEFORE = /[-−‒–—﹣－]$/u;
/** A unit after a figure: "12 km", "4 kg", "950 m²". A copy counts things, never measures them. */
const UNIT_AFTER = /^[\s  ]*(?:km|cm|mm|kg|mg|g|mi|ft|lbs?|oz|ml|l|kwh|kw|mw|gw|tb|gb|mb|kb|ms|sec|min|hrs?|h|m²|km²|m2|km2|㎡|°[cf]?)(?![\p{L}\p{N}])/iu;
/** The word after a copy, past spaces, a line break, a hyphen or a dash: what the shared reader is asked about (scaledBy). */
const NEXT_WORD = /^[\s  –—-]*(\p{L}+\.?)/u;

/** A printed figure or a figure's words as the copy guard compares them: read only, any run of spaces as one. */
const asPrinted = (text: string) => normaliseFigureText(text.trim()).replace(/\s+/gu, " ");
/** A count as printed: digits and their marks only, with no sign, code or scale. */
const COUNT_FORM = /^[\d\s,.'’]+$/u;

/**
 * Whether the word after a copy is a scale, asked of the shared reader with the copy on one line
 * before it, and with a currency before a count, since some scales are read only with money ("2
 * Cr", "2 L", "12 M", "2 bil"): the figure it reads reaches into the word. A scale on the next line
 * or after a dash is asked about too, so a copy next to one is never taken as the copy.
 */
const scaleAsked = new Map<string, boolean>();
function scaledBy(printed: string, count: boolean, after: string): boolean {
  const word = after.match(NEXT_WORD)?.[1];
  if (!word) return false;
  const probe = `${count ? "₹" : ""}${printed} ${word}`;
  let scaled = scaleAsked.get(probe);
  if (scaled === undefined) {
    scaled = capFigureReadingsIn(probe).some((f) => f.at === 0 && f.end > probe.length - word.length);
    if (scaleAsked.size > 1_000) scaleAsked.clear();
    scaleAsked.set(probe, scaled);
  }
  return scaled;
}

/**
 * Where some words hold a figure exactly as the application's list printed it ("CHF 1,500,000",
 * "₹15,00,000", "4"): a figure the shared reader reads whose whole span, any run of spaces as one,
 * is a printed figure. Its span takes in a sign, a code, a currency word or a scale the reader
 * reads with it ("$2", "€10,000,000", "2 million", "10,000,000 dólares"), so those are other
 * figures. Nothing else that would make it another figure may sit by it either: a letter, a digit,
 * more groups or a sign directly by it, a percentage, a multiple or an ordinal from the shared
 * lists, a minus sign, a unit, or a scale on the next line. A part of a number in two parts is never
 * a copy on its own. So a figure copied from the list is always known, in any currency or grouping,
 * and a made up one around it is still flagged.
 */
export function capShownSpansIn(words: string, shown: readonly string[]): Array<{ at: number; end: number }> {
  const printed = new Set(shown.map(asPrinted).filter(Boolean));
  if (!printed.size) return [];
  const figures = capFigureReadingsIn(words);
  const out: Array<{ at: number; end: number }> = [];
  for (const f of figures) {
    if (figures.some((g) => g !== f && g.at <= f.at && g.end >= f.end && g.end - g.at > f.end - f.at)) continue;
    const text = asPrinted(words.slice(f.at, f.end));
    if (!printed.has(text)) continue;
    const before = words.slice(0, f.at);
    const after = words.slice(f.end);
    if (PART_BEFORE.test(before) || PART_AFTER.test(after)) continue;
    if (LISTED_AFTER.test(after) || LISTED_BEFORE.test(before) || MINUS_BEFORE.test(before) || UNIT_AFTER.test(after)) continue;
    if (scaledBy(text, COUNT_FORM.test(text), after)) continue;
    out.push({ at: f.at, end: f.end });
  }
  return out;
}

/**
 * A count read as an answer may copy it, at face value: grouped by thousands with a comma, a space (a
 * narrow or no break space too, as the copy guard reads any space as one), a point or an apostrophe,
 * and not ("7,450", "7 450", "7.450", "7'450", "7450").
 */
export function capCountForms(counts: readonly number[]): string[] {
  return [...new Set(counts.filter((n) => Number.isInteger(n) && n > 0).flatMap((n) => {
    const grouped = n.toLocaleString("en-US");
    return [grouped, String(n), grouped.replace(/,/g, " "), grouped.replace(/,/g, "."), grouped.replace(/,/g, "'")];
  }))];
}

/** Two values equal within floating point, as the shared matcher compares them. */
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** The fewest significant digits a figure shows to hold, as the shared matcher asks to match. */
const MIN_DIGITS = 2;
/** The fewest significant digits a number with a decimal mark shows to hold by its leading digits, whatever follows it. */
const LEADING_DIGITS = 3;
/** How far below a whole step a quotient may fall in floating point and still be that step, when a figure's digits are cut short. */
const CUT_SLACK = 1e-9;

/**
 * What makes four digits from 1900 to 2099 a year, or a count, in each language a brand writes in
 * (LANGUAGES): `before`, a word right before it ("in 2023", "seit 2019", "vuonna 2019", "grundades
 * 2019"); `months`, a month before it, with a day, a comma or "de" between in some ("May 3, 2023", "3
 * mars 2023", "marzo de 2023"), a trailing "*" for any ending ("maaliskuussa 2023"); `seasons`, a
 * season, a cohort or a class before it, written as a month is ("Spring 2026", "Class of 2025",
 * "Fr\u00fchjahr 2026"); `after`, a word right after it ("2019 gegr\u00fcndet", "2019\u5e74", "Summer 2025
 * batch"); `counts`, what a cap table or an application counts, right after it or after a range to
 * another number, which makes it a count whatever comes before ("bis 2000 Optionen", "von 1950 auf
 * 2400 Optionen"); and `to`, the words of such a range. A space in a word may be any space. D1's own
 * word tables name no shares or options by language (its per share words name a price), so these are
 * D2's own.
 */
interface YearWords {
  before: readonly string[];
  months: readonly string[];
  seasons: readonly string[];
  after: readonly string[];
  counts: readonly string[];
  to: readonly string[];
}
export const YEAR_WORDS: Readonly<Record<string, YearWords>> = {
  en: {
    before: ["in", "since", "by", "from", "until", "till", "through", "founded", "established", "incorporated"],
    months: ["january", "jan", "february", "feb", "march", "mar", "april", "apr", "may", "june", "jun", "july", "jul", "august", "aug", "september", "sept", "sep", "october", "oct", "november", "nov", "december", "dec"],
    after: ["batch", "cohort"],
    seasons: ["spring", "summer", "fall", "autumn", "winter", "class of", "cohort", "batch"],
    counts: ["share", "shares", "option", "options", "unit", "units", "user", "users", "customer", "customers", "client", "clients", "member", "members", "employee", "employees", "hire", "hires", "founder", "founders", "investor", "investors", "subscriber", "subscribers", "patient", "patients", "student", "students", "account", "accounts", "order", "orders", "store", "stores", "site", "sites", "location", "locations", "clinic", "clinics", "download", "downloads", "install", "installs", "seat", "seats", "licence", "licences", "license", "licenses", "warrant", "warrants", "note", "notes", "safe", "safes", "grant", "grants", "holder", "holders", "shareholder", "shareholders", "stockholder", "stockholders", "round", "rounds", "people", "staff"],
    to: ["to", "and"],
  },
  de: {
    before: ["in", "im", "im Jahr", "Jahr", "seit", "bis", "ab", "von", "gegr\u00fcndet", "Anfang", "Mitte", "Ende"],
    months: ["Januar", "J\u00e4nner", "Jan", "Februar", "Feb", "M\u00e4rz", "M\u00e4r", "April", "Apr", "Mai", "Juni", "Jun", "Juli", "Jul", "August", "Aug", "September", "Sept", "Sep", "Oktober", "Okt", "November", "Nov", "Dezember", "Dez"],
    after: ["gegr\u00fcndet", "Kohorte", "Jahrgang"],
    seasons: ["Fr\u00fchjahr", "Fr\u00fchling", "Sommer", "Herbst", "Winter", "Sommersemester", "Wintersemester", "Jahrgang", "Kohorte"],
    counts: ["Aktie*", "Option*", "Anteil*", "Mitarbeiter*", "Mitarbeitende*", "Besch\u00e4ftigte*", "Kunde", "Kunden", "Nutzer*", "Benutzer*", "Mitglied*", "Abonnent*", "Patient*", "Student*", "Studierende*", "Konto", "Konten", "Bestellung*", "Filiale*", "Standort*", "Klinik*", "Praxen", "Download*", "Lizenz*", "Gesellschafter*", "Aktion\u00e4r*", "Investor*", "Gr\u00fcnder*", "Personen", "Leute", "St\u00fcck"],
    to: ["bis", "auf", "und"],
  },
  fr: {
    before: ["en", "depuis", "d\u00e8s", "jusqu'en", "jusqu\u2019en", "\u00e0 partir de", "l'an", "l\u2019an", "fond\u00e9e en", "fond\u00e9 en", "d\u00e9but", "fin"],
    months: ["janvier", "janv", "f\u00e9vrier", "f\u00e9vr", "mars", "avril", "avr", "mai", "juin", "juillet", "juil", "ao\u00fbt", "septembre", "sept", "octobre", "oct", "novembre", "nov", "d\u00e9cembre", "d\u00e9c"],
    after: [],
    seasons: ["printemps", "\u00e9t\u00e9", "automne", "hiver", "promotion", "promo", "cohorte"],
    counts: ["action*", "option*", "parts", "salari\u00e9*", "employ\u00e9*", "collaborat*", "client*", "utilisat*", "membre*", "abonn\u00e9*", "patient*", "\u00e9tudiant*", "compte*", "commande*", "magasin*", "site*", "clinique*", "t\u00e9l\u00e9chargement*", "licence*", "associ\u00e9*", "actionnaire*", "investisseur*", "fondat*", "personnes"],
    to: ["\u00e0", "et"],
  },
  nl: {
    before: ["in", "sinds", "tot", "vanaf", "begin", "eind", "medio", "jaar"],
    months: ["januari", "jan", "februari", "feb", "maart", "mrt", "april", "apr", "mei", "juni", "jun", "juli", "jul", "augustus", "aug", "september", "sept", "sep", "oktober", "okt", "november", "nov", "december", "dec"],
    after: ["opgericht"],
    seasons: ["voorjaar", "lente", "zomer", "najaar", "herfst", "winter", "cohort", "lichting"],
    counts: ["aandel*", "optie*", "medewerker*", "werknemer*", "klant*", "gebruiker*", "lid", "leden", "abonnee*", "pati\u00ebnt*", "student*", "account*", "bestelling*", "winkel*", "vestiging*", "kliniek*", "download*", "licentie*", "aandeelhouder*", "investeerder*", "oprichter*", "mensen", "personen"],
    to: ["tot", "en"],
  },
  es: {
    before: ["en", "desde", "hasta", "a partir de", "el a\u00f1o", "a\u00f1o", "principios de", "finales de", "mediados de"],
    months: ["enero", "ene", "febrero", "feb", "marzo", "mar", "abril", "abr", "mayo", "junio", "jun", "julio", "jul", "agosto", "ago", "septiembre", "setiembre", "sept", "sep", "octubre", "oct", "noviembre", "nov", "diciembre", "dic"],
    after: [],
    seasons: ["primavera", "verano", "oto\u00f1o", "invierno", "cohorte", "promoci\u00f3n", "generaci\u00f3n"],
    counts: ["acciones", "acci\u00f3n", "opci*", "participaci*", "emplead*", "trabajador*", "client*", "usuari*", "miembro*", "socio*", "suscriptor*", "paciente*", "estudiante*", "cuenta*", "pedido*", "tienda*", "sede*", "cl\u00ednica*", "descarga*", "licencia*", "accionista*", "inversor*", "fundador*", "personas"],
    to: ["a", "al", "y", "hasta"],
  },
  it: {
    before: ["nel", "dal", "fino al", "entro il", "a partire dal", "anno", "inizio", "a fine"],
    months: ["gennaio", "gen", "febbraio", "feb", "marzo", "mar", "aprile", "apr", "maggio", "mag", "giugno", "giu", "luglio", "lug", "agosto", "ago", "settembre", "set", "ottobre", "ott", "novembre", "nov", "dicembre", "dic"],
    after: [],
    seasons: ["primavera", "estate", "autunno", "inverno", "coorte", "classe", "edizione"],
    counts: ["azion*", "opzion*", "quote", "dipendent*", "collaborator*", "client*", "utent*", "membr*", "soci", "abbonat*", "pazient*", "student*", "conti", "conto", "ordini", "negozi", "sedi", "clinic*", "download", "licenz*", "azionist*", "investitor*", "fondator*", "persone"],
    to: ["a", "al", "e"],
  },
  pt: {
    before: ["em", "desde", "at\u00e9", "a partir de", "ano", "ano de", "in\u00edcio de", "final de"],
    months: ["janeiro", "jan", "fevereiro", "fev", "mar\u00e7o", "mar", "abril", "abr", "maio", "mai", "junho", "jun", "julho", "jul", "agosto", "ago", "setembro", "set", "outubro", "out", "novembro", "nov", "dezembro", "dez"],
    after: [],
    seasons: ["primavera", "ver\u00e3o", "outono", "inverno", "coorte", "turma", "edi\u00e7\u00e3o"],
    counts: ["a\u00e7\u00f5es", "a\u00e7\u00e3o", "op\u00e7*", "quota*", "funcion\u00e1ri*", "colaborador*", "client*", "usu\u00e1ri*", "utilizador*", "membro*", "s\u00f3ci*", "assinante*", "paciente*", "estudante*", "aluno*", "conta*", "pedido*", "loja*", "cl\u00ednica*", "download*", "licen\u00e7a*", "acionista*", "investidor*", "fundador*", "pessoas"],
    to: ["a", "at\u00e9", "e"],
  },
  sv: {
    before: ["i", "sedan", "till", "fr\u00e5n", "\u00e5r", "grundades", "grundat", "grundad", "startade", "starten av", "slutet av", "b\u00f6rjan av"],
    months: ["januari", "jan", "februari", "feb", "mars", "mar", "april", "apr", "maj", "juni", "jun", "juli", "jul", "augusti", "aug", "september", "sept", "sep", "oktober", "okt", "november", "nov", "december", "dec"],
    after: [],
    seasons: ["v\u00e5ren", "sommaren", "h\u00f6sten", "vintern", "sommar", "h\u00f6st", "vinter", "kohort", "kull"],
    counts: ["aktie*", "option*", "anst\u00e4lld*", "medarbetare*", "kund", "kunder", "kunden", "kunderna", "anv\u00e4ndare*", "medlem*", "prenumerant*", "patient*", "student*", "konto*", "order", "ordrar", "best\u00e4llning*", "butik*", "klinik*", "nedladdning*", "licens*", "aktie\u00e4gare*", "investerare*", "grundare*", "personer", "st"],
    to: ["till", "och"],
  },
  nb: {
    before: ["i", "siden", "til", "fra", "\u00e5r", "grunnlagt", "starten av", "slutten av", "begynnelsen av"],
    months: ["januar", "jan", "februar", "feb", "mars", "mar", "april", "apr", "mai", "juni", "jun", "juli", "jul", "august", "aug", "september", "sept", "sep", "oktober", "okt", "november", "nov", "desember", "des"],
    after: [],
    seasons: ["v\u00e5ren", "sommeren", "h\u00f8sten", "vinteren", "sommer", "h\u00f8st", "vinter", "kohort", "kull"],
    counts: ["aksje*", "opsjon*", "ansatt*", "medarbeider*", "kunde", "kunder", "kunden", "kundene", "bruker*", "medlem*", "abonnent*", "pasient*", "student*", "konto*", "ordre*", "butikk*", "klinikk*", "nedlasting*", "lisens*", "aksjon\u00e6r*", "investor*", "gr\u00fcnder*", "personer", "stk"],
    to: ["til", "og"],
  },
  da: {
    before: ["i", "siden", "til", "fra", "\u00e5r", "grundlagt", "starten af", "slutningen af", "begyndelsen af"],
    months: ["januar", "jan", "februar", "feb", "marts", "mar", "april", "apr", "maj", "juni", "jun", "juli", "jul", "august", "aug", "september", "sept", "sep", "oktober", "okt", "november", "nov", "december", "dec"],
    after: [],
    seasons: ["for\u00e5ret", "sommeren", "efter\u00e5ret", "vinteren", "for\u00e5r", "sommer", "efter\u00e5r", "vinter", "kohorte", "\u00e5rgang"],
    counts: ["aktie*", "option*", "ansat*", "medarbejder*", "kunde", "kunder", "kunden", "kunderne", "bruger*", "medlem*", "abonnent*", "patient*", "studerende", "konto*", "ordre*", "butik*", "klinik*", "download*", "licens*", "aktion\u00e6r*", "investor*", "stifter*", "personer", "stk"],
    to: ["til", "og"],
  },
  fi: {
    before: ["vuonna", "vuodesta", "vuoteen", "vuoden", "perustettu", "alkaen"],
    months: ["tammikuu*", "helmikuu*", "maaliskuu*", "huhtikuu*", "toukokuu*", "kes\u00e4kuu*", "hein\u00e4kuu*", "elokuu*", "syyskuu*", "lokakuu*", "marraskuu*", "joulukuu*"],
    after: ["alkaen", "l\u00e4htien", "asti"],
    seasons: ["kev\u00e4*", "kes\u00e4*", "syksy*", "talv*", "kohortti*", "vuosikurssi*"],
    counts: ["osake*", "osakke*", "optio*", "ty\u00f6ntekij\u00e4*", "asiakas*", "asiakka*", "k\u00e4ytt\u00e4j\u00e4*", "j\u00e4sen*", "tilaaja*", "potila*", "opiskelija*", "tilaus*", "tilauks*", "myym\u00e4l\u00e4*", "klinik*", "latau*", "lisenssi*", "osakkeenomistaja*", "sijoittaja*", "perustaja*", "henkil\u00f6*", "hl\u00f6"],
    to: ["ja"],
  },
  pl: {
    before: ["w", "od", "do", "w roku", "roku", "za\u0142o\u017cona w", "pocz\u0105tku", "ko\u0144ca"],
    months: [
      "stycze\u0144", "stycznia", "luty", "lutego", "marzec", "marca", "kwiecie\u0144", "kwietnia", "maj", "maja", "czerwiec", "czerwca", "lipiec", "lipca",
      "sierpie\u0144", "sierpnia", "wrzesie\u0144", "wrze\u015bnia", "pa\u017adziernik", "pa\u017adziernika", "listopad", "listopada", "grudzie\u0144", "grudnia",
      "styczniu", "lutym", "marcu", "kwietniu", "maju", "czerwcu", "lipcu", "sierpniu", "wrze\u015bniu", "pa\u017adzierniku", "listopadzie", "grudniu",
    ],
    after: ["roku", "r."],
    seasons: ["wiosna", "wiosn\u0105", "wiosny", "lato", "latem", "lecie", "jesie\u0144", "jesieni\u0105", "jesieni", "zima", "zim\u0105", "zimy", "rocznik", "kohorta", "edycja"],
    counts: ["akcj*", "opcj*", "udzia\u0142*", "pracownik*", "pracownik\u00f3w", "klient*", "u\u017cytkownik*", "cz\u0142onk*", "cz\u0142onek", "subskrybent*", "pacjent*", "student*", "studenci", "konto", "konta", "kont", "zam\u00f3wie*", "sklep*", "klinik*", "pobra\u0144", "pobrania", "licencj*", "akcjonariusz*", "udzia\u0142owc*", "inwestor*", "za\u0142o\u017cyciel*", "os\u00f3b", "osoby", "os."],
    to: ["do", "i"],
  },
  ja: { before: [], months: [], after: ["\u5e74"], seasons: [], counts: ["\u682a", "\u4eba", "\u540d", "\u793e", "\u4ef6", "\u500b"], to: [] },
  ko: { before: [], months: [], after: ["\ub144"], seasons: [], counts: ["\uc8fc", "\uba85", "\uac74", "\uac1c", "\uacf3"], to: [] },
};
/** Words from YEAR_WORDS as one pattern, longest first: a space may be any space, and a trailing "*" any ending. */
const yearWords = (words: readonly string[]) =>
  [...new Set(words)].sort((a, b) => b.length - a.length).map((w) => (w.endsWith("*") ? `${escapeRe(w.slice(0, -1))}\\p{L}*` : escapeRe(w).replace(/ /g, "\\s+"))).join("|");
const YEAR_LISTS = Object.values(YEAR_WORDS);
/** What makes four digits from 1900 to 2099 a year: a word, a month or a season before it in any brand language (YEAR_WORDS), a day, a quarter or a half, FY. */
const DATE_WORDS = `(?:(?<![\\p{L}])(?:${yearWords(YEAR_LISTS.flatMap((l) => l.before))})\\s+|(?<![\\p{L}])(?:${yearWords(YEAR_LISTS.flatMap((l) => [...l.months, ...l.seasons]))})\\.?\\s+(?:(?:de|del|di)\\s+)?(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?|(?<![\\p{L}])[qh][1-4]\\s*'?|(?<![\\p{L}])fy\\s*'?|(?<!\\d)\\d{1,2}[/.-])`;
/** A year in a date: that context before it, or the year before it in a range in any brand language ("from 2019 to 2021", "von 2019 bis 2021"). */
const DATE_BEFORE = new RegExp(`(?:${DATE_WORDS}|${DATE_WORDS}(?:19|20)\\d\\d\\s*(?:-|\\u2013|(?:${yearWords(YEAR_LISTS.flatMap((l) => l.to))})(?!${LETTER}))\\s*)$`, "iu");
/** A year by what follows it in a brand language (YEAR_WORDS): "2019 gegründet", "w 2019 roku", "2019年". */
const DATE_AFTER = new RegExp(`^\\s*(?:${yearWords(YEAR_LISTS.flatMap((l) => l.after))})(?!${LETTER})`, "iu");
/**
 * What a cap table or an application counts, in any brand language (YEAR_WORDS counts), right after a
 * number or after a range to another one: then it is a count, never a year, whatever comes before
 * ("grew by 2023 users", "from 1950 to 2023 options", "bis 2000 Optionen", "dal 1950 al 2400 opzioni").
 */
const COUNT_AFTER = new RegExp(
  `^(?:${H}*(?:[-\\u2013~]|(?:${yearWords(YEAR_LISTS.flatMap((l) => l.to))})(?!${LETTER}))${H}*\\d[\\d.,'\u2019]*(?:${H}\\d{3})*)?${H}*(?:${yearWords(YEAR_LISTS.flatMap((l) => l.counts))})(?!${LETTER})`,
  "iu",
);
/** The four digits before a year's last two after a slash or a dash ("2025/26", "FY2025-26"). */
const YEAR_TAIL = /((?:19|20)\d\d)[/\u2013-]$/;
/**
 * Four digits from 1900 to 2099 in a date ("in 2023", "May 2023", "Q3 2023", "by 2023.", "Spring
 * 2026"), and no count after them; or the next year's last two digits after one ("Winter 2025/26").
 */
function yearIn(digits: string, before: string, after: string): boolean {
  const tail = /^\d\d$/.test(digits) ? YEAR_TAIL.exec(before) : null;
  const year = tail?.[1];
  if (tail && year) return (Number(year) + 1) % 100 === Number(digits) && yearIn(year, before.slice(0, tail.index), before.slice(tail.index + 4) + digits + after);
  return /^(?:19|20)\d\d$/.test(digits) && (DATE_BEFORE.test(before) || DATE_AFTER.test(after)) && !COUNT_AFTER.test(after);
}

/** A reading as the hold weighs it: its significant digits, how many it shows, and whether a decimal mark was written. */
interface Weighed {
  value: number;
  precision: number;
  /** The digits shown, with leading zeros left out, and trailing ones too after a decimal mark: "19.80M" 198. */
  sig: string;
  /** Written with a decimal mark: "19.85", "12,4". */
  decimal: boolean;
  /**
   * How many significant digits it shows: at its precision ("4,000" four, "$2.0M" two), but a number
   * with a decimal mark and no scale shows its digits without trailing zeros ("2.000" one, as it may
   * be two thousand).
   */
  digits: number;
  /**
   * One significant digit with a currency or a scale word ("$8M", "2 million", "€2"): it counts, as
   * the shared matcher's rule has it, but holds only a number of exactly its value. A bare one ("8",
   * "8 M" with no currency) never counts.
   */
  exact: boolean;
}

function weighed(r: CapReading): Weighed {
  const steps = String(Math.round(r.value / r.precision)).replace(/^0+/, "");
  const decimal = r.decimals > 0;
  const sig = decimal ? steps.replace(/0+$/, "") : steps;
  const unscaled = near(r.precision, 10 ** -r.decimals);
  const digits = decimal && unscaled ? sig.length : steps.length;
  return { value: r.value, precision: r.precision, sig, decimal, digits, exact: digits < MIN_DIGITS && digits > 0 && (r.currency !== null || !unscaled) };
}

/** A reading the hold weighs: two significant digits shown, or one with a currency or a scale word. */
const counts = (w: Weighed) => w.digits >= MIN_DIGITS || w.exact;

/**
 * Every reading the hold weighs in some words already read (normaliseFigureText), from the shared
 * reader: every figure but a year in a date, every reading but a percentage, a figure above zero,
 * with two significant digits shown, or one with a currency or a scale word.
 */
function heldReadings(text: string, figures: ReturnType<typeof capFigureReadingsIn>): Weighed[] {
  return figures
    .filter((f) => !yearIn(text.slice(f.at, f.end), text.slice(0, f.at), text.slice(f.end)))
    .flatMap((f) => f.readings.filter((r) => !r.percent && r.value > 0).map(weighed))
    .filter(counts);
}

/** A run of digits with any marks between them, however they group, and a space before three: "19,850000", "19.850,000", "12,3456". */
const ANY_RUN = /(?<![\p{N}])\d+(?:(?:[,.'’]|[\s  ](?=\d{3}(?!\d)))\d+)*/gu;
/** Two or more significant digits in a run, leading zeros left out: "03" shows one. */
const twoDigits = (run: string) => run.replace(/\D/g, "").replace(/^0+/, "").length >= MIN_DIGITS;

/** The words from a point to the end of its line, as far as a figure and its scale may run. */
function lineFrom(text: string, at: number): string {
  const rest = text.slice(at, at + 48);
  const end = rest.search(/[\r\n\p{Zl}\p{Zp}]/u);
  return end < 0 ? rest : rest.slice(0, end);
}

const WORD = /^\p{L}{3,}$/u;
/**
 * The reader's own percentage, multiple and ordinal words after a number, as it reads them: a percent
 * or a multiple word after any spaces or a hyphen ("12 Prozent", "12-fach"), signs and an ordinal's
 * letters right after it ("12×", "12th"), and "x" after a space ("12 x"). So "420 000 st", a Swedish
 * count, is no ordinal.
 */
const NOT_A_FIGURE_AFTER = new RegExp(
  `^(?:${H}*-?${H}*(?:${anyOf([...listed("percent"), ...listed("multiple").filter((w) => WORD.test(w))])})|(?:${anyOf([...listed("multiple").filter((w) => !WORD.test(w)), ...listed("ordinal")])})|${H}+[x\u00d7])(?!${LETTER}|\\d)`,
  "iu",
);
/**
 * Whether a run the shared reader reads alone, but not in its words, is no figure because one of the
 * reader's own words for a percentage, a multiple or an ordinal sits next to it ("12 x", "12th",
 * "%12"). Any other run it leaves out in its words, such as one after a plus sign it takes for a phone
 * number ("+1 415 555 0100"), may still be a figure, so the hold weighs it. A plus sign before thousands
 * groups ("+420 000 options") the reader reads itself, so its reading decides: there is one rule.
 */
const listedBeside = (text: string, at: number, end: number) => NOT_A_FIGURE_AFTER.test(text.slice(end, end + 32)) || LISTED_BEFORE.test(text.slice(Math.max(0, at - 16), at));

const moneyAsked = new Map<string, readonly CapReading[]>();
/**
 * A number with no currency, asked of the shared reader as money too: it reads some scales and
 * groupings only with money ("124 lacs", "750 K", "1.5 mln", "1,24,00,000"), and the hold takes any
 * currency or none. The words after it on its line go with it, so its scale is read.
 */
function asMoney(rest: string): readonly CapReading[] {
  const probe = `₹${rest}`;
  let got = moneyAsked.get(probe);
  if (!got) {
    got = capFigureReadingsIn(probe).filter((f) => f.at === 0).flatMap((f) => f.readings);
    if (moneyAsked.size > 2_000) moneyAsked.clear();
    moneyAsked.set(probe, got);
  }
  return got;
}

/**
 * The readings as money of every run of two or more digits that the shared reader read with no
 * currency, or not at all ("1,24,00,000" with no ₹, "+34 912 345 678"), other than a year in a date.
 * A run it read with a currency or as a percentage, or reads alone but not in the words with one of
 * its percentage, multiple or ordinal words beside it (listedBeside), is never asked again.
 */
function moneyReadings(text: string, figures: ReturnType<typeof capFigureReadingsIn>): CapReading[] {
  const out: CapReading[] = [];
  for (const m of text.matchAll(ANY_RUN)) {
    const at = m.index!;
    const end = at + m[0].length;
    if (!twoDigits(m[0]) || yearIn(m[0], text.slice(0, at), text.slice(end))) continue;
    const over = figures.filter((f) => f.at < end && f.end > at);
    if (over.length ? over.some((f) => f.readings.some((r) => r.currency !== null || r.percent)) : capFigureReadingsIn(m[0]).length > 0 && listedBeside(text, at, end)) continue;
    out.push(...asMoney(lineFrom(text, at)));
  }
  return out;
}

/**
 * Whether a figure holds one number: by its leading digits, for a decimal with three or more ("19.85",
 * "12.4"), rounded or cut short ("$19.9M" and "$19.8M" for 19,850,000, "$1.235M" for 1,235,999);
 * one significant digit only at exactly its value ("$8M" for 8,000,000, never 8,100,000); else at
 * the precision it shows.
 */
function holdsNumber(f: Weighed, n: number): boolean {
  if (f.exact) return near(n, f.value);
  if (f.decimal && f.sig.length >= LEADING_DIGITS) {
    const step = 10 ** (Math.floor(Math.log10(n)) - f.sig.length + 1);
    if (Math.round(n / step) === Number(f.sig)) return true;
    // Cut short, within floating point: 1,235,999 / 1,000 is 1,235.999, and 0.29 / 0.01 is 28.999999999999996.
    if (Math.floor(n / step + CUT_SLACK) === Number(f.sig)) return true;
  }
  return near(Math.round(n / f.precision) * f.precision, f.value);
}

/**
 * The hold's own match, deliberately lenient, since a hold costs an answer only its place in brand
 * search: some words hold a cap table figure when a figure the shared reader reads in them, read any
 * way it may be, is a number the cap table gave, with any currency written or none. A reading with a
 * decimal mark and three or more significant digits holds by its leading digits, whatever follows it
 * ("19.85" against 19,850,000, "₹12.4 Cr" against 124,000,000); any other at the precision it shows,
 * at face value or with its scale ("$12M", "124 lacs", "1,985万", "$19 million 850 thousand"), in
 * figures or words; a number with no currency is read as money too (moneyReadings), since the hold
 * takes any currency or none. Two significant digits at least, or one with a currency or a scale word
 * at exactly its value ("$8M" against 8,000,000, the shared matcher's rule), never a percentage, a
 * multiple, an ordinal or a year in a date, and a comma before exactly three digits is a thousands
 * mark, so "4,000" never holds against 4. Whether a figure is flagged as made up keeps the shared matcher's rules (capSpansIn). Pure.
 */
export function capHoldsIn(words: string, numbers: readonly number[]): boolean {
  const caps = numbers.filter((n) => Number.isFinite(n) && n > 0);
  if (!caps.length) return false;
  const text = normaliseFigureText(words);
  const figures = capFigureReadingsIn(text);
  const holds = (f: Weighed) => caps.some((n) => holdsNumber(f, n));
  return heldReadings(text, figures).some(holds) || moneyReadings(text, figures).filter((r) => !r.percent && r.value > 0).map(weighed).some((f) => f.digits >= MIN_DIGITS && holds(f));
}


/**
 * Whether some words already read have a run of two or more significant digits, however its marks
 * group it, that could be a figure: one the shared reader reads in them, unless every reading is a
 * percentage, or one it reads in no figure (a number written in a way no reader takes, such as
 * "19,850000", or one after a plus sign it takes for a phone number, "+1 415 555 0100"), unless it reads
 * the run alone and one of its percentage, multiple or ordinal words sits beside it ("12 x", "12th",
 * listedBeside). A year in a date never holds.
 */
function anyRunIn(text: string, figures: ReturnType<typeof capFigureReadingsIn>): boolean {
  for (const m of text.matchAll(ANY_RUN)) {
    const at = m.index!;
    const end = at + m[0].length;
    if (!twoDigits(m[0]) || yearIn(m[0], text.slice(0, at), text.slice(end))) continue;
    const over = figures.filter((f) => f.at < end && f.end > at);
    if (over.length) {
      if (over.some((f) => f.readings.some((r) => !r.percent))) return true;
      continue;
    }
    if (!capFigureReadingsIn(m[0]).length || !listedBeside(text, at, end)) return true;
  }
  return false;
}

/**
 * Whether some words hold a figure that could be a cap table figure, with none read to tell: kept
 * out of brand search while the cap table can't be read whole. Any reading the hold weighs (two
 * significant digits, at any size, in figures or words, with any currency or none, or one with a
 * currency or a scale word, such as "$8M"), and any run of
 * two or more digits however it is grouped, never a percentage, a multiple, an ordinal or a year in a
 * date. So a read that fails never holds less than one that answers: the two read the same figures.
 */
export function couldHoldCapFigure(words: string): boolean {
  const text = normaliseFigureText(words);
  const figures = capFigureReadingsIn(text);
  return heldReadings(text, figures).length > 0 || anyRunIn(text, figures);
}
