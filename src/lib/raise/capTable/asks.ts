import type { SiteLang } from "@/lib/site/langs";

/**
 * Which application questions are offered the cap table's figures (RULE_DECISIONS.cap_table_asks):
 * a question that asks about funding rounds, money raised, investors, valuation, ownership, shares
 * or the option pool. A fixed rule in code, the same for every brand: the figures are only offered
 * there, and whoever writes the answer chooses what goes in it. A figure put in an answer is saved
 * with it, like anything typed, and kept out of brand search (search.ts). Pure.
 *
 * Phrases, never single words: "share", "safe", "equity", "round", "raise", "invested", "valuation"
 * and "ownership" are everyday words ("share a demo video", "keep patient data safe", "equity and
 * inclusion", "rounds of user testing", "raise awareness", "ownership of your data"), so each counts
 * only in a phrase about money. In each language the site and its assets are written in
 * (SITE_LANGS): a word is matched whole, with letters in any script, except in Japanese, which has no
 * spaces between words.
 */

const L = "\\p{L}\\p{N}";
/** Whole phrases, case and accents as written: no letter or digit just before or after. */
const phrases = (...sources: string[]) => new RegExp(`(?<![${L}])(?:${sources.join("|")})(?![${L}])`, "iu");
/** Phrases inside running text, for a language written without spaces between words. */
const within = (...sources: string[]) => new RegExp(`(?:${sources.join("|")})`, "iu");

const ASKS: Record<SiteLang, readonly RegExp[]> = {
  en: [
    // Money raised: never "raise awareness" or "raise prices".
    phrases(
      "(?:have|has|did)\\s+(?:you|the company|your company|the team|you all)\\s+(?:ever\\s+|already\\s+)?raised?",
      "raised?\\s+(?:to date|so far|in total|money|capital|funds|funding|any (?:money|capital|funding)|a (?:round|seed|pre[\\s-]?seed|series))",
      "(?:amount|money|capital|funds|funding|cash) raised",
      "fund\\s?rais(?:e|es|ed|ing)",
      "funding(?: history| to date| so far)?",
      "financing(?: history| rounds?)?",
      "(?:outside|external|venture|seed|growth|equity|investor|institutional|startup) (?:capital|funding|investment|money|financing)",
      "(?:received|taken|secured|closed|accepted)\\s+(?:any\\s+)?(?:outside\\s+|external\\s+|equity\\s+)?(?:investment|funding|capital|financing)",
      "investment (?:to date|so far|received|history|rounds?|from)",
      "(?:venture|vc|angel|externally|seed)[\\s-]?(?:backed|funded)",
      "bootstrapp(?:ed|ing)",
    ),
    // Rounds: never "rounds of user testing" or "year-round".
    phrases(
      "(?:funding|financing|investment|fundraising|seed|pre[\\s-]?seed|priced|equity|safe|angel|bridge|series [a-f]|last|previous|prior|latest|current|next) rounds?(?! of)",
      "pre[\\s-]?seed",
      "seed (?:stage |round|funding|investment|money|capital|investors?)",
      "series [a-f]",
    ),
    // Investors.
    phrases("investors?", "backers?", "business angels?", "angel (?:investors?|investment|funding|money)", "venture capital(?:ists?)?", "vcs"),
    // Valuation: never "property valuations".
    phrases(
      "(?:current|latest|last|company|company's|your|target|expected|proposed|implied|startup's) valuation",
      "valuation (?:of (?:the|your) (?:company|startup|business)|cap|at)",
      "valued at",
      "pre[\\s-]?money",
      "post[\\s-]?money",
      "409[\\s-]?a",
    ),
    // Ownership and shares: never "share a demo video", "market share" or "equity and inclusion".
    phrases(
      "cap(?:italization|italisation)? tables?",
      "(?:option|equity|esop|employee stock) pools?",
      "stock options?",
      "esop",
      "shareholders?",
      "shareholdings?",
      "share (?:class(?:es)?|capital|structure|register|options?)",
      "(?:fully diluted|outstanding|issued|authori[sz]ed|preferred|common|founders?'?) (?:shares?|stock)",
      "number of shares",
      "dilut(?:ed|ion)",
      "ownership (?:structure|breakdown|split|table|percentages?|stakes?)",
      "equity (?:rounds?|financing|funding|investment|stakes?|split|structure|holdings?|raised|ownership)",
      "(?:how much|what percentage of|what share of)\\s+(?:the\\s+)?(?:equity|company)",
      "what percentage\\s+(?:\\S+\\s+){1,4}own",
      "who owns (?:the |your )?(?:company|business|startup|shares|equity|stakes?)",
      "(?:stake|stakes) in the company",
      "convertible (?:notes?|loans?|debt|instruments?|securities)",
      "safe (?:notes?|agreements?|financing|instruments?)",
    ),
  ],
  de: [
    phrases(
      "finanzierung\\p{L}*",
      "\\p{L}*finanzierungsrunden?",
      "(?:seed|pre[\\s-]?seed|series[\\s-]?[a-f]|serie[\\s-]?[a-f])[\\s-]?runden?",
      "(?:wie ?viel|welches) (?:geld|kapital|investment|risikokapital)",
      "kapital (?:aufgenommen|eingesammelt|erhalten|beschafft)",
      "(?:aufgenommen|eingesammelt)e?s? (?:kapital|geld)",
      "(?:risiko|wagnis|start|beteiligungs)kapital",
    ),
    phrases("investor(?:in|en|innen)?", "geldgeber(?:in|innen)?", "kapitalgeber(?:in|innen)?", "business[\\s-]?angels?"),
    // "Bewertung" is also a rating or review: only the company's valuation.
    phrases("unternehmensbewertung(?:en)?", "bewertung (?:des|ihres|eures|deines) unternehmens", "pre[\\s-]?money", "post[\\s-]?money", "bewertet mit"),
    phrases(
      "cap[\\s-]?table",
      "kapitalisierungstabelle",
      "gesellschafter(?:struktur|liste|innen)?",
      "anteilseigner(?:in|innen)?",
      "beteiligungsstruktur",
      "(?:geschäfts|unternehmens)?anteile",
      "optionspool",
      "mitarbeiterbeteiligung",
      "wandeldarlehen",
      "wem gehört",
      "wie ?viel prozent",
    ),
  ],
  fr: [
    phrases(
      "lev[ée]e?s? de fonds",
      "(?:avez|as)[\\s-]+(?:vous|tu) lev[ée]",
      "(?:montant|fonds|capital|argent) lev[ée]s?",
      "tours? de (?:table|financement)",
      "financements?",
      "(?:pré[\\s-]?|pre[\\s-]?)?amor[çc]age",
      "s[ée]rie [a-f]",
    ),
    phrases("investisseu(?:r|rs|se|ses)", "business angels?", "capital[\\s-]risque"),
    // "Valorisation" is also recovery, as of waste: only the company's valuation.
    phrases("valorisation (?:pr[ée][\\s-]?money|post[\\s-]?money|actuelle|de (?:la|votre|ta) (?:société|entreprise|startup))", "valoris[ée]e? à", "pr[ée][\\s-]?money", "post[\\s-]?money"),
    phrases(
      "table de capitalisation",
      "cap table",
      "r[ée]partition du capital",
      "structure (?:du|de) capital",
      "actionnariat",
      "actionnaires?",
      "capital social",
      "pool d'options",
      "bspce",
      "bsa air",
      "obligations convertibles",
      "quel pourcentage",
      "qui d[ée]tient",
    ),
  ],
  es: [
    phrases(
      "rondas? de (?:financiaci[óo]n|financiamiento|inversi[óo]n)",
      "rondas? (?:semilla|pre[\\s-]?semilla|serie [a-f])",
      "(?:ha|han|habéis|has|hemos)\\s+(?:levantado|recaudado|captado|obtenido)",
      "(?:capital|dinero|fondos) (?:levantado|recaudado|captado)s?",
      "capital riesgo",
      "financiaci[óo]n",
      "financiamiento",
      "(?:cu[áa]nto|qu[ée]) (?:dinero|capital|financiaci[óo]n|inversi[óo]n)",
    ),
    phrases("inversor(?:es|as)?", "inversionistas?", "business angels?", "[áa]ngeles inversores"),
    // "Valoración" is also a rating or assessment: only the company's valuation.
    phrases("valoraci[óo]n (?:pre[\\s-]?money|post[\\s-]?money|actual|de (?:la|su|tu|vuestra) (?:empresa|compañ[íi]a|startup))", "valorad[ao] en", "pre[\\s-]?money", "post[\\s-]?money"),
    phrases(
      "tabla de capitalizaci[óo]n",
      "cap table",
      "estructura (?:accionarial|de capital|societaria)",
      "accionistas?",
      "participaciones",
      "pool de opciones",
      "notas? convertibles?",
      "qu[ée] porcentaje",
      "qui[ée]n posee",
    ),
  ],
  ja: [
    within(
      "資金調達",
      "調達額",
      "調達した",
      "投資家",
      "出資",
      "株主",
      "資本政策",
      "企業価値",
      "評価額",
      "バリュエーション",
      "ストックオプション",
      "持株比率",
      "シード(?:ラウンド|期)",
      "シリーズ[A-FＡ-Ｆ]",
      "キャップテーブル",
      "転換社債",
      "新株予約権",
      "エンジェル投資",
    ),
  ],
  ar: [
    within("جول(?:ة|ات) (?:ال)?تمويل", "تمويل", "المستثمر", "مستثمر", "تقييم (?:ال)?شركة", "جدول رأس المال", "رأس المال", "المساهم", "مساهم", "حقوق الملكية", "الأسهم", "خيارات الأسهم"),
  ],
};

/** The languages the rule reads, for its tests. */
export const ASK_LANGS = Object.keys(ASKS) as SiteLang[];

/** Whether an application question asks about rounds, money raised, investors, valuation or ownership, in any language the rule reads. */
export function asksAboutMoney(question: string): boolean {
  const q = question.normalize("NFKC");
  // SAFE in capitals is the instrument; "safe" in lower case is everyday ("keep patient data safe").
  if (/(?<![\p{L}\p{N}])SAFEs?(?![\p{L}\p{N}])/u.test(q)) return true;
  return ASK_LANGS.some((lang) => ASKS[lang].some((re) => re.test(q)));
}

/** The sentences of an answer: split after . ! or ? before a space, and at each line break. */
const sentencesOf = (text: string) =>
  text
    .normalize("NFKC")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Words in an answer that name one of the figures the cap table read gives (read.ts) beyond the
 * phrases asksAboutMoney reads: a valuation, money raised or invested, notes outstanding, a class of
 * shares, ownership. Only ever lenient: a sentence with one isn't flagged while the read is late.
 */
const ANSWER_WORDS = phrases(
  "valuations?",
  "raised",
  "invested",
  "notes? outstanding",
  "fair market values?",
  "fmv",
  "class(?:es)? of (?:shares?|stock)",
  "ownership",
);

/**
 * The sentences of an answer that talk about the cap table or money raised (a phrase asksAboutMoney
 * reads, or one of ANSWER_WORDS), for a save that couldn't read the cap table in time: their figures
 * may well be the cap table's, so they aren't flagged as made up. Pure.
 */
export function capLikeSentences(answer: string): string[] {
  return sentencesOf(answer).filter((s) => asksAboutMoney(s) || ANSWER_WORDS.test(s));
}
