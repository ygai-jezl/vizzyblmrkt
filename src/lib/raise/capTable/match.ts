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
 * "Fr\u00fchjahr 2026", "l'\u00e9t\u00e9 2025", never with "de" after it); `after`, a word right after it ("2019
 * gegr\u00fcndet", "2019\u5e74", "Summer 2025 batch"); `counts`, what a cap table or an application counts,
 * right after it or after a range to another number, which makes it a count whatever comes before
 * ("bis 2000 Optionen", "von 1950 auf 2400 Optionen"), written as it follows a number: plural forms
 * only where the language has them ("Mitglieder", never "Mitglied", so "Seit 2019 Mitglied des
 * Vorstands" is a year), and no ending left open, so no English word that starts like one counts
 * ("clinical", "actionable"); `to`, the words of such a range; and `through`, the words that join two
 * years ("von 2019 bis 2021"), so a range's end is a year only after one of them ("von 1950 auf 2000"
 * is a count). A space in a word may be any space. D1's own word tables name no shares or options by
 * language (its per share words name a price), so these are D2's own.
 */
interface YearWords {
  before: readonly string[];
  months: readonly string[];
  seasons: readonly string[];
  after: readonly string[];
  counts: readonly string[];
  to: readonly string[];
  through: readonly string[];
}
export const YEAR_WORDS: Readonly<Record<string, YearWords>> = {
  en: {
    before: ["in", "since", "by", "from", "until", "till", "through", "founded", "established", "incorporated"],
    months: ["january", "jan", "february", "feb", "march", "mar", "april", "apr", "may", "june", "jun", "july", "jul", "august", "aug", "september", "sept", "sep", "october", "oct", "november", "nov", "december", "dec"],
    after: ["batch", "cohort"],
    seasons: ["spring", "summer", "fall", "autumn", "winter", "class of", "cohort", "batch"],
    counts: ["shares", "options", "units", "users", "customers", "clients", "members", "employees", "hires", "founders", "investors", "subscribers", "patients", "students", "accounts", "orders", "stores", "sites", "locations", "clinics", "downloads", "installs", "seats", "licences", "licenses", "warrants", "notes", "grants", "holders", "shareholders", "stockholders", "rounds", "people", "staff"],
    to: ["to", "and"],
    through: ["to", "and", "through"],
  },
  de: {
    before: ["in", "im", "im Jahr", "Jahr", "seit", "bis", "ab", "von", "gegr\u00fcndet", "Anfang", "Mitte", "Ende"],
    months: ["Januar", "J\u00e4nner", "Jan", "Februar", "Feb", "M\u00e4rz", "M\u00e4r", "April", "Apr", "Mai", "Juni", "Jun", "Juli", "Jul", "August", "Aug", "September", "Sept", "Sep", "Oktober", "Okt", "November", "Nov", "Dezember", "Dez"],
    after: ["gegr\u00fcndet", "Kohorte", "Jahrgang"],
    seasons: ["Fr\u00fchjahr", "Fr\u00fchling", "Sommer", "Herbst", "Winter", "Sommersemester", "Wintersemester", "Jahrgang", "Kohorte"],
    counts: ["Aktien", "Optionen", "Anteile", "Mitarbeiter", "Mitarbeiterinnen", "Mitarbeitende", "Mitarbeitenden", "Besch\u00e4ftigte", "Besch\u00e4ftigten", "Kunden", "Kundinnen", "Nutzer", "Nutzerinnen", "Nutzern", "Benutzer", "Mitglieder", "Mitgliedern", "Abonnenten", "Patienten", "Patientinnen", "Studenten", "Studierende", "Konten", "Bestellungen", "Filialen", "Standorte", "Standorten", "Kliniken", "Praxen", "Downloads", "Lizenzen", "Aktion\u00e4re", "Aktion\u00e4rinnen", "Investoren", "Investorinnen", "Personen", "Leute", "St\u00fcck"],
    to: ["bis", "auf", "und"],
    through: ["bis", "und"],
  },
  fr: {
    before: ["en", "depuis", "d\u00e8s", "jusqu'en", "jusqu\u2019en", "\u00e0 partir de", "l'an", "l\u2019an", "fond\u00e9e en", "fond\u00e9 en", "d\u00e9but", "fin"],
    months: ["janvier", "janv", "f\u00e9vrier", "f\u00e9vr", "mars", "avril", "avr", "mai", "juin", "juillet", "juil", "ao\u00fbt", "septembre", "sept", "octobre", "oct", "novembre", "nov", "d\u00e9cembre", "d\u00e9c"],
    after: [],
    seasons: ["printemps", "l'\u00e9t\u00e9", "l\u2019\u00e9t\u00e9", "d'\u00e9t\u00e9", "d\u2019\u00e9t\u00e9", "en \u00e9t\u00e9", "automne", "hiver", "promotion", "promo", "cohorte"],
    counts: ["actions", "options", "titres", "BSPCE", "BSA", "salari\u00e9s", "salari\u00e9es", "employ\u00e9s", "employ\u00e9es", "collaborateurs", "collaboratrices", "clients", "clientes", "utilisateurs", "utilisatrices", "membres", "abonn\u00e9s", "abonn\u00e9es", "patients", "patientes", "\u00e9tudiants", "\u00e9tudiantes", "comptes", "commandes", "magasins", "sites", "cliniques", "t\u00e9l\u00e9chargements", "licences", "associ\u00e9s", "associ\u00e9es", "actionnaires", "investisseurs", "investisseuses", "fondateurs", "fondatrices", "personnes"],
    to: ["\u00e0", "et"],
    through: ["\u00e0", "et"],
  },
  nl: {
    before: ["in", "sinds", "tot", "vanaf", "begin", "eind", "medio", "jaar"],
    months: ["januari", "jan", "februari", "feb", "maart", "mrt", "april", "apr", "mei", "juni", "jun", "juli", "jul", "augustus", "aug", "september", "sept", "sep", "oktober", "okt", "november", "nov", "december", "dec"],
    after: ["opgericht"],
    seasons: ["voorjaar", "lente", "zomer", "najaar", "herfst", "winter", "cohort", "lichting"],
    counts: ["aandelen", "opties", "medewerkers", "werknemers", "klanten", "gebruikers", "leden", "abonnees", "pati\u00ebnten", "studenten", "accounts", "bestellingen", "winkels", "vestigingen", "klinieken", "downloads", "licenties", "aandeelhouders", "investeerders", "oprichters", "mensen", "personen"],
    to: ["tot", "en"],
    through: ["tot", "en"],
  },
  es: {
    before: ["en", "desde", "hasta", "a partir de", "el a\u00f1o", "a\u00f1o", "principios de", "finales de", "mediados de"],
    months: ["enero", "ene", "febrero", "feb", "marzo", "mar", "abril", "abr", "mayo", "junio", "jun", "julio", "jul", "agosto", "ago", "septiembre", "setiembre", "sept", "sep", "octubre", "oct", "noviembre", "nov", "diciembre", "dic"],
    after: [],
    seasons: ["primavera", "verano", "oto\u00f1o", "invierno", "cohorte", "promoci\u00f3n", "generaci\u00f3n"],
    counts: ["acciones", "opciones", "participaciones", "empleados", "empleadas", "trabajadores", "trabajadoras", "clientes", "usuarios", "usuarias", "miembros", "socios", "socias", "suscriptores", "pacientes", "estudiantes", "cuentas", "pedidos", "tiendas", "sedes", "cl\u00ednicas", "descargas", "licencias", "accionistas", "inversores", "inversoras", "fundadores", "fundadoras", "personas"],
    to: ["a", "al", "y", "hasta"],
    through: ["hasta", "y"],
  },
  it: {
    before: ["nel", "dal", "fino al", "entro il", "a partire dal", "anno", "inizio", "a fine"],
    months: ["gennaio", "gen", "febbraio", "feb", "marzo", "mar", "aprile", "apr", "maggio", "mag", "giugno", "giu", "luglio", "lug", "agosto", "ago", "settembre", "set", "ottobre", "ott", "novembre", "nov", "dicembre", "dic"],
    after: [],
    seasons: ["primavera", "estate", "autunno", "inverno", "coorte", "classe", "edizione"],
    counts: ["azioni", "opzioni", "quote", "dipendenti", "collaboratori", "collaboratrici", "clienti", "utenti", "membri", "soci", "abbonati", "abbonate", "pazienti", "studenti", "studentesse", "conti", "ordini", "negozi", "sedi", "cliniche", "download", "licenze", "azionisti", "investitori", "investitrici", "fondatori", "fondatrici", "persone"],
    to: ["a", "al", "e"],
    through: ["al", "e"],
  },
  pt: {
    before: ["em", "desde", "at\u00e9", "a partir de", "ano", "ano de", "in\u00edcio de", "final de"],
    months: ["janeiro", "jan", "fevereiro", "fev", "mar\u00e7o", "mar", "abril", "abr", "maio", "mai", "junho", "jun", "julho", "jul", "agosto", "ago", "setembro", "set", "outubro", "out", "novembro", "nov", "dezembro", "dez"],
    after: [],
    seasons: ["primavera", "ver\u00e3o", "outono", "inverno", "coorte", "turma", "edi\u00e7\u00e3o"],
    counts: ["a\u00e7\u00f5es", "op\u00e7\u00f5es", "funcion\u00e1rios", "funcion\u00e1rias", "colaboradores", "colaboradoras", "clientes", "usu\u00e1rios", "usu\u00e1rias", "utilizadores", "membros", "s\u00f3cios", "s\u00f3cias", "assinantes", "pacientes", "estudantes", "alunos", "alunas", "contas", "pedidos", "lojas", "cl\u00ednicas", "downloads", "licen\u00e7as", "acionistas", "investidores", "investidoras", "fundadores", "fundadoras", "pessoas"],
    to: ["a", "at\u00e9", "e"],
    through: ["at\u00e9", "e"],
  },
  sv: {
    before: ["i", "sedan", "till", "fr\u00e5n", "\u00e5r", "grundades", "grundat", "grundad", "startade", "starten av", "slutet av", "b\u00f6rjan av"],
    months: ["januari", "jan", "februari", "feb", "mars", "mar", "april", "apr", "maj", "juni", "jun", "juli", "jul", "augusti", "aug", "september", "sept", "sep", "oktober", "okt", "november", "nov", "december", "dec"],
    after: [],
    seasons: ["v\u00e5ren", "sommaren", "h\u00f6sten", "vintern", "sommar", "h\u00f6st", "vinter", "kohort", "kull"],
    counts: ["aktier", "aktierna", "optioner", "optionerna", "anst\u00e4llda", "medarbetare", "kunder", "kunderna", "anv\u00e4ndare", "medlemmar", "medlemmarna", "prenumeranter", "patienter", "studenter", "konton", "ordrar", "best\u00e4llningar", "butiker", "kliniker", "nedladdningar", "licenser", "personer", "st"],
    to: ["till", "och"],
    through: ["till", "och"],
  },
  nb: {
    before: ["i", "siden", "til", "fra", "\u00e5r", "grunnlagt", "starten av", "slutten av", "begynnelsen av"],
    months: ["januar", "jan", "februar", "feb", "mars", "mar", "april", "apr", "mai", "juni", "jun", "juli", "jul", "august", "aug", "september", "sept", "sep", "oktober", "okt", "november", "nov", "desember", "des"],
    after: [],
    seasons: ["v\u00e5ren", "sommeren", "h\u00f8sten", "vinteren", "sommer", "h\u00f8st", "vinter", "kohort", "kull"],
    counts: ["aksjer", "aksjene", "opsjoner", "opsjonene", "ansatte", "medarbeidere", "kunder", "kundene", "brukere", "medlemmer", "medlemmene", "abonnenter", "pasienter", "studenter", "kontoer", "ordrer", "butikker", "klinikker", "nedlastinger", "lisenser", "aksjon\u00e6rer", "investorer", "gr\u00fcndere", "personer", "stk"],
    to: ["til", "og"],
    through: ["til", "og"],
  },
  da: {
    before: ["i", "siden", "til", "fra", "\u00e5r", "grundlagt", "starten af", "slutningen af", "begyndelsen af"],
    months: ["januar", "jan", "februar", "feb", "marts", "mar", "april", "apr", "maj", "juni", "jun", "juli", "jul", "august", "aug", "september", "sept", "sep", "oktober", "okt", "november", "nov", "december", "dec"],
    after: [],
    seasons: ["for\u00e5ret", "sommeren", "efter\u00e5ret", "vinteren", "for\u00e5r", "sommer", "efter\u00e5r", "vinter", "kohorte", "\u00e5rgang"],
    counts: ["aktier", "aktierne", "optioner", "optionerne", "ansatte", "medarbejdere", "kunder", "kunderne", "brugere", "medlemmer", "medlemmerne", "abonnenter", "patienter", "studerende", "konti", "kontoer", "ordrer", "butikker", "klinikker", "downloads", "licenser", "aktion\u00e6rer", "investorer", "stiftere", "personer", "stk"],
    to: ["til", "og"],
    through: ["til", "og"],
  },
  fi: {
    before: ["vuonna", "vuodesta", "vuoteen", "vuoden", "perustettu", "alkaen"],
    months: ["tammikuu*", "helmikuu*", "maaliskuu*", "huhtikuu*", "toukokuu*", "kes\u00e4kuu*", "hein\u00e4kuu*", "elokuu*", "syyskuu*", "lokakuu*", "marraskuu*", "joulukuu*"],
    after: ["alkaen", "l\u00e4htien", "asti"],
    seasons: ["kev\u00e4*", "kes\u00e4*", "syksy*", "talv*", "kohortti*", "vuosikurssi*"],
    counts: ["osaketta", "osakkeet", "osakkeita", "optiota", "optiot", "optioita", "ty\u00f6ntekij\u00e4\u00e4", "ty\u00f6ntekij\u00e4t", "ty\u00f6ntekij\u00f6it\u00e4", "asiakasta", "asiakkaat", "asiakkaita", "k\u00e4ytt\u00e4j\u00e4\u00e4", "k\u00e4ytt\u00e4j\u00e4t", "k\u00e4ytt\u00e4ji\u00e4", "j\u00e4sent\u00e4", "j\u00e4senet", "j\u00e4seni\u00e4", "tilaajaa", "tilaajat", "tilaajia", "potilasta", "potilaat", "potilaita", "opiskelijaa", "opiskelijat", "opiskelijoita", "tilausta", "tilaukset", "tilauksia", "myym\u00e4l\u00e4\u00e4", "myym\u00e4l\u00e4t", "myym\u00e4l\u00f6it\u00e4", "klinikkaa", "klinikat", "klinikoita", "latausta", "lataukset", "latauksia", "lisenssi\u00e4", "lisenssit", "lisenssej\u00e4", "osakkeenomistajaa", "osakkeenomistajat", "osakkeenomistajia", "sijoittajaa", "sijoittajat", "sijoittajia", "henkil\u00f6\u00e4", "henkil\u00f6t", "henkil\u00f6it\u00e4", "hl\u00f6"],
    to: ["ja"],
    through: ["ja"],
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
    counts: ["akcji", "akcje", "opcji", "opcje", "udzia\u0142\u00f3w", "udzia\u0142y", "pracownik\u00f3w", "pracownicy", "klient\u00f3w", "klienci", "u\u017cytkownik\u00f3w", "u\u017cytkownicy", "cz\u0142onk\u00f3w", "cz\u0142onkowie", "subskrybent\u00f3w", "pacjent\u00f3w", "pacjenci", "student\u00f3w", "studenci", "kont", "konta", "zam\u00f3wie\u0144", "zam\u00f3wienia", "sklep\u00f3w", "sklepy", "klinik", "kliniki", "pobra\u0144", "pobrania", "licencji", "licencje", "akcjonariuszy", "akcjonariusze", "udzia\u0142owc\u00f3w", "udzia\u0142owcy", "inwestor\u00f3w", "inwestorzy", "za\u0142o\u017cycieli", "os\u00f3b", "osoby", "os."],
    to: ["do", "i"],
    through: ["do", "i"],
  },
  ja: { before: [], months: [], after: ["\u5e74"], seasons: [], counts: ["\u682a", "\u4eba", "\u540d", "\u793e", "\u4ef6", "\u500b"], to: [], through: [] },
  ko: { before: [], months: [], after: ["\ub144"], seasons: [], counts: ["\uc8fc", "\uba85", "\uac74", "\uac1c", "\uacf3"], to: [], through: [] },
};
/** Words from YEAR_WORDS as one pattern, longest first: a space may be any space, and a trailing "*" any ending. */
const yearWords = (words: readonly string[]) =>
  [...new Set(words)].sort((a, b) => b.length - a.length).map((w) => (w.endsWith("*") ? `${escapeRe(w.slice(0, -1))}\\p{L}*` : escapeRe(w).replace(/ /g, "\\s+"))).join("|");
const YEAR_LISTS = Object.values(YEAR_WORDS);
/** What makes four digits from 1900 to 2099 a year: a word, a month or a season before it in any brand language (YEAR_WORDS), a day, a quarter or a half, FY. */
const DATE_WORDS = `(?:(?<![\\p{L}])(?:${yearWords(YEAR_LISTS.flatMap((l) => l.before))})\\s+|(?<![\\p{L}])(?:${yearWords(YEAR_LISTS.flatMap((l) => l.months))})\\.?\\s+(?:(?:de|del|di)\\s+)?(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?|(?<![\\p{L}])(?:${yearWords(YEAR_LISTS.flatMap((l) => l.seasons))})\\s+|(?<![\\p{L}])[qh][1-4]\\s*'?|(?<![\\p{L}])fy\\s*'?|(?<!\\d)\\d{1,2}[/.-])`;
/**
 * A year in a date: that context before it, or the year before it in a range of years in any brand
 * language, joined by a dash or a word that joins two years ("from 2019 to 2021", "von 2019 bis
 * 2021"), never by one that only joins two numbers ("von 1950 auf 2000" is a count).
 */
const DATE_BEFORE = new RegExp(`(?:${DATE_WORDS}|${DATE_WORDS}(?:19|20)\\d\\d\\s*(?:-|\\u2013|(?:${yearWords(YEAR_LISTS.flatMap((l) => l.through))})(?!${LETTER}))\\s*)$`, "iu");
/** The French summer as a season only when written as one: "l'\u00e9t\u00e9", "d'\u00e9t\u00e9", "en \u00e9t\u00e9" (YEAR_WORDS), or "\u00c9t\u00e9" with its capital, never "a \u00e9t\u00e9" (has been). */
const SUMMER_CAPITAL = /(?<![\p{L}])\u00c9t\u00e9\s+$/u;
/**
 * A year's last two digits as a date label, never a figure: after a batch letter or FY ("W24", "S25",
 * "F24", "X25", "FY26", "FY'26"), or an apostrophe ("'25", "Q3 '25", "H1 '25", "Q3'25").
 */
const SHORT_YEAR_BEFORE = /(?:(?<![\p{L}\p{N}])[WSFX]|(?<![\p{L}\p{N}])[Ff][Yy]\s?['\u2019]?|(?<![\p{L}\p{N}])(?:[QqHh][1-4]\s*)?['\u2019])$/u;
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
/**
 * The words for a SAFE in the languages a brand writes, in capitals only, so the word "safe" never is
 * one ("12 safe houses"): "SAFE", "SAFEs" and "SAFE's" everywhere, and the French "BSA AIR". A hyphen
 * after SAFE makes another word ("SAFE-certified").
 */
const SAFE_WORD = `(?:SAFE(?:s|['\u2019]s)?|BSA[-\u2010\u2011 ]AIR)(?![\\p{L}\\p{N}\\-\u2010\u2011])`;
/** A year right before a SAFE word is a date ("Our 2023 SAFE converted"), never a count of SAFEs. */
const SAFE_AFTER = new RegExp(`^${H}*${SAFE_WORD}`, "u");
/** The four digits before a year's last two after a slash or a dash ("2025/26", "FY2025-26"). */
const YEAR_TAIL = /((?:19|20)\d\d)[/\u2013-]$/;
/**
 * Four digits from 1900 to 2099 in a date ("in 2023", "May 2023", "Q3 2023", "by 2023.", "Spring
 * 2026"), and no count after them; the next year's last two digits after one ("Winter 2025/26"); or
 * two digits as a date label ("YC W24", "FY26", "Q3 '25"); or four before a SAFE word.
 */
function yearIn(digits: string, before: string, after: string): boolean {
  if (/^\d\d$/.test(digits) && SHORT_YEAR_BEFORE.test(before)) return true;
  const tail = /^\d\d$/.test(digits) ? YEAR_TAIL.exec(before) : null;
  const year = tail?.[1];
  if (tail && year) return (Number(year) + 1) % 100 === Number(digits) && yearIn(year, before.slice(0, tail.index), before.slice(tail.index + 4) + digits + after);
  return /^(?:19|20)\d\d$/.test(digits) && (DATE_BEFORE.test(before) || SUMMER_CAPITAL.test(before) || DATE_AFTER.test(after) || SAFE_AFTER.test(after)) && !COUNT_AFTER.test(after);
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

/** A number as it may be written before a SAFE word: digits with any marks, and a space before three. */
const SAFE_NUMBER = `(\\d(?:[\\d.,'\u2019]|[\\s\u00a0\u202f](?=\\d{3}(?!\\d)))*)`;
/**
 * Where a count may start: never right after a digit or a mark, and never at a group of three after a
 * digit and a space, which the number before it already takes ("1 000 000"). So each number is tried
 * once, from its first digit, and a long run of groups takes time in step with its length.
 */
const SAFE_START = `(?<![\\p{N}.,'\u2019])(?!(?<=\\d[\\s\u00a0\u202f])\\d{3}(?!\\d))`;
/** The qualifiers YC's own papers and a cap table name before a SAFE: post money, pre money, uncapped, capped, MFN, YC. */
const SAFE_NAMED = `(?:[Pp]ost(?:[-\u2010\u2011]|${H}+)[Mm]oney|[Pp]re(?:[-\u2010\u2011]|${H}+)[Mm]oney|[Uu]ncapped|[Cc]apped|MFN|YC)`;
/**
 * What may sit between a count and its SAFE word: a named qualifier, outstanding, existing, unconverted,
 * signed, standard, issued, angel, Crowd, or one hyphenated word. Never any other word, so "12 month
 * SAFE" and "20 percent SAFE discount" are free.
 */
const SAFE_QUALIFIER = `(?:${SAFE_NAMED}|[Oo]utstanding|[Ee]xisting|[Uu]nconverted|[Ss]igned|[Ss]tandard|[Ii]ssued|[Aa]ngel|[Cc]rowd|\\p{L}+[-\u2010\u2011]\\p{L}+)`;
/**
 * The word safe in lower case, as YC's own papers write it, only where it can be nothing else: right after
 * a named qualifier ("14 post-money safes"), or right before notes, agreements or instruments ("14 safe
 * notes"). On its own it is the ordinary word ("12 safe houses"). After a named qualifier, safes and
 * safe's are the noun whatever follows ("14 post-money safes from angels"), and safe only at the end of
 * the words or a line, before punctuation other than a hyphen, or before notes, agreements or
 * instruments: before any other word it is the ordinary word ("12 YC safe spaces", "10 post-money safe
 * bets").
 */
const SAFE_LOWER = `(?:[Ss]afes|[Ss]afe['\u2019]s|[Ss]afe(?=${H}*(?:$|[\\r\\n\\u2028\\u2029]|(?![-\u2010\u2011])\\p{P}|(?:[Nn]otes?|[Aa]greements?|[Ii]nstruments?)(?![\\p{L}\\p{N}]))))(?![\\p{L}\\p{N}\\-\u2010\u2011])`;
const SAFE_LOWER_NOTE = `[Ss]afe${H}+(?:[Nn]otes?|[Aa]greements?|[Ii]nstruments?)(?![\\p{L}\\p{N}])`;
/**
 * A count of SAFEs: a number right before a SAFE word, or with one or two qualifiers between ("14
 * post-money SAFEs"), or before the word safe in lower case where it can only be one; the number may be
 * in brackets ("fourteen (14) SAFEs").
 */
const SAFE_COUNT = new RegExp(
  `${SAFE_START}(?:\\(${H}*${SAFE_NUMBER}${H}*\\)|${SAFE_NUMBER})${H}*(?:(?:${SAFE_QUALIFIER}${H}+){0,2}(?:${SAFE_WORD}|${SAFE_LOWER_NOTE})|(?:${SAFE_QUALIFIER}${H}+)?${SAFE_NAMED}${H}+${SAFE_LOWER})`,
  "gu",
);
/**
 * A label's SAFE word, or the word safe in lower case after a named qualifier ("Post-money safes"), then
 * notes, and outstanding, issued or count, or none ("SAFE notes outstanding", "SAFEs issued", "SAFE count").
 */
const SAFE_LABEL_LEAD = `(?:${SAFE_WORD}|${SAFE_NAMED}${H}+${SAFE_LOWER})(?:${H}+[Nn]otes?)?(?:${H}+(?:[Oo]utstanding|[Ii]ssued|[Cc]ount))?${H}*`;
/** The end of a label's number: the end of the words or a line, or what follows it here. */
const SAFE_LABEL_END = (after: string) => `(?=${H}*(?:${after}|[\\r\\n\\u2028\\u2029]|$))`;
/** A currency before a label's number after a colon: a symbol, with letters before it or not ("$", "US$"), or a code ("USD "). */
const SAFE_LABEL_MONEY = `(?:[A-Z]{0,3}\\p{Sc}|[A-Z]{3}${H}?)`;
/**
 * A count of SAFEs after a label: a colon, with a currency or not ("SAFEs: 14", "SAFEs outstanding: 14",
 * "SAFE count: 14", "SAFE: $500,000"), a bracket that closes right after the number ("SAFEs (14)", never
 * "SAFE (20% discount)" or "SAFE (12 month maturity)"), a dash before a number that ends the clause, at
 * the end of the words or a line, or before a full stop, a comma, a semicolon or a closing bracket (a dash
 * then 14 after "SAFEs", never a dash then "24 months of runway" after "a SAFE"), or a table cell, a
 * number alone in the next cell ("| SAFEs | 14 |"). Every form then takes the number only as labelCount
 * says. Indices ("d") give where the number starts.
 */
const SAFE_LABEL = new RegExp(
  `${SAFE_LABEL_LEAD}(?:[:\uff1a]${H}*${SAFE_LABEL_MONEY}?${SAFE_NUMBER}|\\(${H}*${SAFE_NUMBER}${H}*\\)|[-\u2010\u2011\u2012\u2013\u2014\u2212]${H}*${SAFE_NUMBER}${SAFE_LABEL_END("[.,;)]")}|\\|${H}*${SAFE_NUMBER}${SAFE_LABEL_END("\\|")})`,
  "gud",
);
/** The whole number that starts at a point, as SAFE_NUMBER reads it with nothing after to give back. */
const SAFE_NUMBER_AT = new RegExp(SAFE_NUMBER, "uy");
/** Terms after a number, never a count: a percentage or a time, with a hyphen or not ("20% discount", "20 per cent", "24 months", "12-month"). */
const SAFE_TERM_AFTER = new RegExp(
  `^${H}*[-\u2010\u2011]?${H}*(?:[%\uff05]|(?:[Pp]ercent|[Pp]er${H}*[Cc]ent|[Dd]ays?|[Ww]eeks?|[Mm]onths?|[Yy]ears?)(?![\\p{L}\\p{N}]))`,
  "u",
);
/** Marks and spaces after a number's last digit. */
const TRAILING_MARKS = /[^\d]+$/u;
/**
 * Whether a label's number, starting at a point, is a count of SAFEs, in every label form and after every
 * label word: two or more significant digits, the whole number but for marks after its last digit (never
 * "12" of "12.5%", which a dash's clause end could give back), no year from 1900 to 2099 written without a
 * thousands mark ("SAFE: 2018 YC form", "Our first SAFE (2023)"), and no percentage or time after it
 * ("SAFE: 20% discount", "SAFEs: 12-month maturity").
 */
function labelCount(text: string, at: number, run: string): boolean {
  SAFE_NUMBER_AT.lastIndex = at;
  const whole = (SAFE_NUMBER_AT.exec(text)?.[1] ?? "").replace(TRAILING_MARKS, "");
  if (whole !== run.replace(TRAILING_MARKS, "")) return false;
  return twoDigits(whole) && !/^(?:19|20)\d\d$/.test(whole) && !SAFE_TERM_AFTER.test(text.slice(at + whole.length, at + whole.length + 32));
}
/**
 * Whether some words have a number of two or more digits next to a SAFE word, a count or money ("We
 * closed 14 SAFEs", "14 post-money safes", "12 BSA AIR", "SAFEs: 14", "a $500,000 SAFE"), never a year
 * or a date label before one ("Our 2023 SAFE", "Our W24 YC SAFE", "Our FY24 post-money SAFE"): held
 * while the cap table's count of SAFEs couldn't be read, whatever else was read (capHoldOf). Pure.
 */
export function capSafeCountIn(words: string): boolean {
  const text = normaliseFigureText(words);
  for (const m of text.matchAll(SAFE_COUNT)) {
    const run = (m[1] ?? m[2])!;
    const before = text.slice(0, m.index);
    if (!twoDigits(run) || /^(?:19|20)\d\d$/.test(run)) continue;
    if ((/^\d\d$/.test(run) && SHORT_YEAR_BEFORE.test(before)) || labelRun(run, before)) continue;
    return true;
  }
  for (const m of text.matchAll(SAFE_LABEL)) {
    const group = [1, 2, 3, 4].find((i) => m[i] !== undefined)!;
    if (labelCount(text, m.indices![group]![0], m[group]!)) return true;
  }
  return false;
}

/** A run of digits with any marks between them, however they group, and a space before three: "19,850000", "19.850,000", "12,3456". */
const ANY_RUN = /(?<![\p{N}])\d+(?:(?:[,.'’]|[\s  ](?=\d{3}(?!\d)))\d+)*/gu;
/** A quarter or a half glued to a year's two digits by an apostrophe is one label ("Q3'25", "H1'25"), never a run. */
const labelRun = (run: string, before: string) => /^[1-4]['\u2019]\d\d$/.test(run) && /(?<![\p{L}\p{N}])[QqHh]$/u.test(before);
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
    if (!twoDigits(m[0]) || yearIn(m[0], text.slice(0, at), text.slice(end)) || labelRun(m[0], text.slice(0, at))) continue;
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
    if (!twoDigits(m[0]) || yearIn(m[0], text.slice(0, at), text.slice(end)) || labelRun(m[0], text.slice(0, at))) continue;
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
