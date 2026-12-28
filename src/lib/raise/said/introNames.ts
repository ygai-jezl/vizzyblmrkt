import { EMAIL_LIKE, identityScrubber, isEverydayName } from "@/lib/audience/identityScrubber";

/**
 * The words in a brand's intros that may name someone (Work task 32, piece 2), so intro learning
 * can take them out before a model sees the intros and refuse a learned rule that still
 * holds one. The edits learner and the one writer both use it, on the same intros, so the learner
 * never adopts what the writer would refuse. Pure: safe anywhere.
 *
 * A word may name someone when it is written with a capital where a sentence doesn't call for one
 * ("Tom suggested", "I loved Balderton's note on Monzo"), or stands on a line of its own with at
 * most two others, as a sign off's name does ("Priya"). At the start of a sentence (after a
 * greeting's comma too) or in an email's subject a capital tells nothing, so a word there counts
 * only when the intros never write it in lower case. Words everyone capitalises (I, most months,
 * LinkedIn) and the plain words a sentence or a rule starts with never count on their own. Two or
 * more capitalised words together in the middle of a sentence count as a name even when each is a
 * plain word ("First Round").
 *
 * Firms and introducers come from the person's own fields: the Firm's distinctive words and Route
 * in's capitalised words, taken out in any case by an identityScrubber (so "firstminute" and a firm
 * in a script without capitals go too), the Firm's whole name as a phrase, and its initials.
 *
 * Other languages: their greetings, sign offs and small words are plain words, and a greeting's
 * comma and an opening quote or "¿" start a sentence. In German, where every noun has a capital,
 * the nouns read as names: they are taken out and a rule that holds one is refused, the careful
 * side.
 *
 * What the model sees is scrubbed harder than a rule is checked (introPairs.ts): each investor's
 * own name parts in any case in their own intro, and a firm's or introducer's plain words wherever
 * they have a capital. So the check on what it writes can stay narrow and keep plain rules.
 *
 * It is a net, not a proof: a third person's name typed in lower case only, or one that is also a
 * plain word at the start of a sentence, can reach the model; a rule that still holds two names
 * together is refused. The person's own name and address go by
 * identityScrubber, in any case, before this runs.
 */

/**
 * A word: letters with their marks, and an apostrophe inside it ("Don't", "O'Brien"). Digits split
 * words.
 */
const WORD = /\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)*/gu;
/** A possessive or "is" ending, taken off before a word is read: "Balderton's" is read as "Balderton". */
const S_ENDING = /['’]s$/i;
/** A contraction's ending: "Don't", "I'm", "we're", "you'll"; read as a name only when what comes before isn't a small word ("Tom'll"). */
const CONTRACTION = /['’](?:t|re|ve|ll|d|m)$/i;
/** What comes before a contraction's ending in the small words: "Don't", "I'm", "We'd", "That'll". */
const CONTRACTION_BASES = new Set(
  "don can won isn aren wasn weren didn doesn haven hasn hadn couldn wouldn shouldn mustn needn shan ain i you we they he she it that there here what who where how when why let y".split(" "),
);
/** Scripts written without spaces, where a name is found inside a run of text, not as a word of its own. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Letters with no accent to take off, read as identityScrubber reads them: "Søren" as "soren". */
const UNMARKED: Record<string, string> = { ı: "i", ł: "l", ø: "o", đ: "d", ð: "d", þ: "th", æ: "ae", œ: "oe", ß: "ss" };

/**
 * A word as it is compared: no accents, no case. A word in a script without spaces keeps its marks
 * and is only composed (NFC), so Hangul, kana and Thai stay whole and can be found in the text.
 */
export const foldWord = (word: string): string => (UNSPACED.test(word) ? word.normalize("NFC").toLowerCase() : foldText(word));

/** A text with no accents and no case, whatever script it holds ("Søren, 山田" gives "soren, 山田"). */
export const foldText = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/’/g, "'")
    .toLowerCase()
    .replace(/[ıłøđðþæœß]/g, (c) => UNMARKED[c] ?? c);

/** Written with a capital and at least one small letter: "Tom", "LinkedIn", "McKay". Not "AI", not "I". */
const capitalised = (word: string) => /^\p{Lu}/u.test(word) && /\p{Ll}/u.test(word);
const lowerCase = (word: string) => word === word.toLowerCase() && word !== word.toUpperCase();
/** In a script without capitals (Arabic, Hebrew, Devanagari, Chinese…): a capital can't tell a name there. */
const caseless = (word: string) => word.toLowerCase() === word.toUpperCase();
/** Written all in capitals, two letters or more: "NFX", "JB". */
const allCaps = (word: string) => word.length >= 2 && word === word.toUpperCase() && !caseless(word);

/**
 * Words that name nobody on their own: greetings and sign offs, the small words, the plain words a
 * sentence, an opener, an ask or a rule starts with, most months, languages, and the raise's own
 * words. Words that are also common first names (May, Will, Mark, June, April, August) are left off
 * on purpose: at the start of a sentence they still pass when the intros use them in lower case,
 * and in the middle of one their capital says they are a name. "Hope" is the one exception, for
 * "Hope you're well".
 */
const COMMON = new Set(
  (
    // Greetings, sign offs and the small words.
    "hi hello hey dear morning afternoon evening thanks thank cheers best regards warm warmly kind sincerely yours all team folks everyone the an " +
    "me my mine we us our ours you your he him his she her hers they them their theirs it its this that these those there here " +
    "what which who whom whose when where why how if so but and or nor yet as at by for from in into of off on onto out over to up with without " +
    "about above after again against before below between both during each few further just more most no not now once only other same some such " +
    "than then too very can could did do does doing done had has have having is are was were be been being am would shall should might must " +
    "also any another anyone anything because even ever every given however indeed instead let lets like many much never next none often perhaps " +
    "please quite rather really since still sure though although through thus together until upon usually via whether while within yes ok okay well " +
    // Openers and asks.
    "hope following quick great good glad happy excited thrilled delighted pleased grateful honoured honored impressed curious keen lovely nice " +
    "love loved enjoyed saw read heard noticed spotted met came come coming reaching reach writing write wanted want wondering worth fancy feel " +
    "free appreciate appreciated mind sorry apologies congrats congratulations hopefully ideally honestly basically actually certainly definitely " +
    "absolutely totally maybe probably likely imagine picture consider recently currently today tomorrow yesterday later soon already finally " +
    "first second third last lastly plus otherwise anyway meanwhile separately additionally regarding despite unlike " +
    "building working running raising launching helping making scaling growing thinking looking always hoping interested previously kindly " +
    "sometimes generally typically especially particularly obviously clearly simply truly genuinely personally excuse forgive pardon enclosed " +
    "speaking talking getting seeing reading hearing forward meeting based besides beyond whilst several lots huge massive fan admirer longtime " +
    "speak trust sharing circling book booking wishes slot back existing product products launch launched introduced lawyer accountant user users " +
    "client clients customer customers company startup community program programme accelerator incubator cohort batch alumni school university " +
    "college job worked boss manager social proof story index update updates fundraising " +
    "reached messaged followed asked emailed connected pinged contacted wrote referred " +
    // The words a rule starts with.
    "open keep say mention lead end ask name use start close add cut avoid make give show put share offer sign refer link note state explain " +
    "tell include drop skip swap try aim focus frame highlight address reference personalise personalize stick limit match finish begin mirror " +
    "point call cite prefer replace remove trim shorten stay quote spell sum summarise summarize tie connect craft draft phrase word sound tone " +
    "soften sharpen tighten lighten vary lean flag anchor build bring cover leave lose move place pick pitch save send set split take talk test " +
    "turn wrap introduce introducing introduction intro intros attached attaching find found see seen get got go going know knowing think thought " +
    "subject subjects greeting greetings signoff length notes emails messages message sentences sentence lines line paragraphs paragraph " +
    "questions question asks calls numbers figures links names title case plain lower upper short long brief simple clear direct specific " +
    "follow reply replies thread nudge chase new old big small real true key main top latest recent early late " +
    // Days, months, languages and the raise's own words.
    "monday tuesday wednesday thursday friday saturday sunday january february july september october november december " +
    "english british american linkedin email re fwd fw ps series seed pre round raise raising deck founder founders investor investors one two three " +
    // Titles, which go before a name and are not one.
    "mr mrs ms miss mx dr prof sir madam herr frau senor senora sr sra srta monsieur madame mme mlle signor signora senhor senhora meneer mevrouw dhr mevr " +
    // Greetings, sign offs, small words and openers in the other languages intros are often written in;
    // not ones that are also names (Ella, Les, Al, Del, Des, Elle, Che, Vi, Til, Una, Uma, Lo, Mi, Son,
    // Dia, Nur, Bin, Bei, Im, Du, Su, Le, Ma, Tu, Ola, Kara, Gentile).
    "hola buenos buenas dias tardes noches estimado estimada estimados querido querida queridos yo usted ustedes el nosotros nosotras ellos " +
    "mis tus nuestro nuestra nuestros nuestras la los las un unos unas y o pero con sin para por de en como cuando " +
    "donde que porque muy bien es esta estan estamos estoy soy somos gracias saludo saludos abrazo abrazos atentamente cordialmente espero queria " +
    "quisiera gustaria encantaria hablamos hablar escribo escribirte te nos se ya tambien hoy manana " +
    "bonjour bonsoir salut coucou cher chere chers je j'espere j'ai j'aimerais j'ecris vous nous il ils elles on au aux et ou mais avec " +
    "pour dans sur chez est sont suis sommes etes merci cordialement salutations amities bonne journee qui tres votre vos notre nos mon mes ce cette c'est n'hesitez " +
    "hallo liebe lieber liebes sehr geehrte geehrter geehrten guten tag morgen abend ich du er wir ihr sie ihnen ihre ihren ihrem ihrer dein deine " +
    "euch uns unser unsere mein meine der die das den dem ein eine einen einem einer und oder aber mit fur zum zur auf am aus nach uber von " +
    "vom wie wenn dass ist sind hat haben wird werden kann konnen mochte mochten wurde gerne gern viele gruße grußen gruß schone besten herzliche herzlichen " +
    "danke vielen dank freundlichen mfg lg hoffe schon noch auch nicht " +
    "oi bom boa tarde noite prezado prezada prezados senhor eu voce voces ele os um uns umas e mas sem no na nas do da dos das muito " +
    "obrigado obrigada abraco abracos atenciosamente gostaria tudo " +
    "ciao buongiorno buonasera salve gentili egregio io noi voi lui gli uno grazie cordiali saluti spero vorrei lhe " +
    "hoi beste geachte heer ik wij jij je het een en of maar met voor op hoop groeten vriendelijke bedankt niet geen nooit " +
    "hej hejsan hei kære jag och men med tack takk halsningar vanliga venlig hilsen mvh " +
    "hiya howdy warmest kindest buona giornata ate breve groetjes amicalement muchas muchos favour favor choose ditch opt"
  )
    .split(" ")
    .map(foldWord),
);

/** Plain words added to COMMON since an introducer's name was first read: their name still keeps them, as it always did. */
const PLAIN_SINCE = new Set(["lhe", "niet", "geen", "nooit"]);

/** The short names people are often called by, for a first name in a record ("thomas" gives "tom" and "tommy"). */
const SHORT_NAMES = new Map(
  (
    "thomas:tom,tommy michael:mike,mick,mikey,mikael david:dave,davey,davy katherine:kate,katie,kat,kath catherine:kate,katie,cat,cath " +
    "kathryn:kate,katie,kat andrew:andy,drew joseph:joe,joey josephine:jo,josie stephen:steve,stevie steven:steve,stevie " +
    "anthony:tony antony:tony william:will,bill,billy,liam,wills robert:rob,bob,bobby,robbie richard:rich,rick,ricky,richie " +
    "james:jim,jimmy,jamie elizabeth:liz,lizzie,beth,betty,eliza,libby margaret:maggie,meg,peggy,maisie jennifer:jen,jenny,jenna " +
    "christopher:chris,kit christina:chris,tina christine:chris,tina nicholas:nick,nicky nicola:nicky,nic alexander:alex,xander,sandy " +
    "alexandra:alex,lexi,sandra,sandy benjamin:ben,benji,benny daniel:dan,danny danielle:dani matthew:matt,matty samuel:sam,sammy " +
    "samantha:sam,sammy jonathan:jon,jonny,johnny john:johnny,jack edward:ed,eddie,ted,ned charles:charlie,chas,chuck patrick:pat,paddy " +
    "patricia:pat,patty,trish peter:pete timothy:tim,timmy jacob:jake joshua:josh nathan:nate,nat nathaniel:nate,nat natalie:nat,talia " +
    "zachary:zach,zack gregory:greg jeffrey:jeff geoffrey:geoff kenneth:ken,kenny lawrence:larry,laurie ronald:ron,ronnie " +
    "donald:don,donny douglas:doug frederick:fred,freddie gerald:gerry harold:harry,hal henry:harry,hank leonard:leo,len,lenny " +
    "raymond:ray vincent:vince francis:frank,fran frances:fran,frankie gabriel:gabe gabriella:gabby,gabi gabrielle:gabby,gabi " +
    "susan:sue,suzy,susie deborah:deb,debbie rebecca:becky,becca,bex victoria:vicky,tori,vic abigail:abby,abi jessica:jess,jessie " +
    "olivia:liv,livvy isabella:izzy,bella,isa isabel:izzy,bella eleanor:ellie,nell,nora emily:em,emmy caroline:carrie,caro " +
    "theodore:theo,ted kimberly:kim pamela:pam dorothy:dot,dottie jacqueline:jackie,jacqui suzanne:suzy,sue amanda:mandy " +
    "melissa:mel melanie:mel stephanie:steph,stef christian:chris kristina:kris,tina kristen:kris maximilian:max,maxi " +
    "maxwell:max sebastian:seb,bastian oliver:ollie,olly benedict:ben,benny cameron:cam timothée:tim dominic:dom,nic " +
    "nicolas:nico,nick alessandro:ale,sandro francesco:franco,checco giuseppe:beppe,pino guillermo:memo,guille alejandro:alex,ale " +
    "francisco:paco,fran,pancho jose:pepe ignacio:nacho manuel:manu,manolo antonio:toni,tony,toño fernando:nando " +
    "eduardo:edu,dudu roberto:beto,rober jessamine:jess wilhelm:willi,wim johannes:hannes,jan,johan katharina:kathi,kati,katja " +
    "elisabeth:lisa,liesl,elise aleksandr:sasha,sanya dmitri:dima mikhail:misha"
  )
    .split(" ")
    .map((entry) => {
      const [name, shorts] = entry.split(":") as [string, string];
      return [foldWord(name), shorts.split(",").map(foldWord)] as const;
    }),
);

/** Short names that are a word before they are anyone's name ("a kit", "a memo", "in Jan", Portuguese "em", Italian "bella"). */
const SHORT_WORDS = new Set("ale bella cat chuck dot edu em jan kit maxi memo nacho".split(" "));
/** Short names that are a word in another language a team may write in ("meer dan drie", "ik ben", "um tom direto"). */
const SHORT_ELSEWHERE = new Set("ben dan ed kat ken liv tom toni vince".split(" "));

/**
 * Name parts that are also small words in the languages rules are written in ("Per", "Le", "Van",
 * "Di", "Del", "Al", "Su"): like a particle, they count only written with a capital mid sentence, so
 * "One idea per sentence." and "Commencez par le prénom." stay.
 */
const NAME_WORDS = new Set(
  "per le la les lo el al del della delle dello di da do dos das du des de den der dem ten ter te van von vom zu ibn bin bint abu su ma mi tu man so to un una".split(" "),
);

/**
 * First names and surnames that are plain words in English or the other languages rules are written
 * in ("una pregunta clara", "al massimo", "their latest post", "um tom direto", "niet meer dan drie
 * zinnen"): read like English everyday names, so a rule in lower case keeps them. The person's own
 * scrubber, and for a short one `takeOut`, still take them out of what the model sees.
 */
const OTHER_NAMES = "clara claro claire chiara massimo franco franca wil post petit leal blanco blanca bianco bianca rosa rosso rossi santos cruz paz luz sol mar flor leon prado campos vega rio monte amor pilar esperanza gloria felix blanc roux grand fort marchand bakker visser klein groot jong boer koning costa rocha lima pinto branco flores fiore sereno felice giusto".split(" ");
/**
 * Small words, greetings and plain rule words of those languages that are also names (Uma, Son, Mai,
 * Elke, Toon, Cara, Ora): everyday for a person's name, but not names an English intro is full of
 * (Tom, Dan, Ella), which a short name's own tier keeps. In a firm's name or Route in they are words
 * of a name, as before ("Inbound via our sales team", "Me la presentó una amiga").
 */
const OTHER_SMALL = "uma una son ola dia che elle vi mai lei dai tan nao meer lange elke toon ton min gentile cortes nada sales said cara caro kort snel bueno buena clair pronto chiaro curto corto presto ora".split(" ");
const OTHER_EVERYDAY = new Set([...OTHER_NAMES, ...OTHER_SMALL]);
/** The everyday names of those languages a firm's or introducer's word may be, as before. */
const OTHER_EVERYDAY_FIELD = new Set(OTHER_NAMES);

/** Whether a folded name is a plain word in one of the other languages rules are written in (OTHER_EVERYDAY). */
export const isOtherEveryday = (f: string): boolean => OTHER_EVERYDAY.has(f);

/** The first names of SHORT_NAMES, whole and short, that aren't words too. */
const FIRST_NAMES = new Set([...SHORT_NAMES].flat(2).filter((f) => !COMMON.has(f) && !isEverydayName(f) && !OTHER_EVERYDAY.has(f) && !SHORT_WORDS.has(f)));
/**
 * How a first name many people have is told in a text, as a NameSet's tier: `any` for one that is
 * nothing else ("daniel", "liz"), `cap` for one that is a word in another language ("Tom", "Dan"),
 * and null for any other word, a name that is an everyday word too ("will", "kit"). Not every name.
 */
export const firstNameTier = (f: string): "any" | "cap" | null => (!FIRST_NAMES.has(f) ? null : SHORT_ELSEWHERE.has(f) ? "cap" : "any");

/** Titles: the word after one is a name ("Frau Müller", "Dr. Patel"), even where a capital tells nothing. */
const TITLES = new Set("mr mrs ms miss mx dr prof sir madam herr frau senor senora sr sra srta monsieur madame mme mlle signor signora senhor senhora meneer mevrouw dhr mevr".split(" "));

/**
 * Initials written in capitals that are everyday writing, not a firm or a person ("AI", "US
 * spelling", "CEO"): never matched as one on their own.
 */
const ACRONYMS = new Set(
  "us uk eu usa ai ps ok hr pr it tv vc cv id ux ui qa ml vr ar am pm hq cc bcc dm ip pc pa ea os tam sam som sdk sla sso url ppc cpc cpm ctr kyc aml esg okr ceo cto cfo coo cmo cpo cso vp svp evp gm arr mrr api roi kpi faq nda cta saas gdpr seo mvp gtm smb sme crm erp ipo lp gp sdr ae nps dau mau ltv cac aov gmv yoy mom qoq ytd eta asap fyi tbd pdf".split(
    " ",
  ),
);

/** Words in a firm's name that name no one firm: dropped from the Firm field, so "the fund" stays a plain phrase. */
const FIRM_GENERIC = new Set(
  "the and of a an seed pre fund funds capital ventures venture vc partners partner investments investment invest investors holdings group management angels angel labs lab llp ltd inc llc lp gp family office trust advisors advisers equity growth global asset assets syndicate network club studio foundation associates company co".split(
    " ",
  ),
);

/** Where an intro goes, which Route in can name beside the introducer: never a name in a rule. */
const CHANNELS = new Set(["linkedin", "email", "twitter", "x", "slack", "whatsapp", "zoom", "phone"]);

/** A word's part that is read, or null for a small word's contraction: "Balderton's" gives "Balderton", "Tom'll" gives "Tom", "Don't" gives null. */
function baseOf(token: string): string | null {
  if (S_ENDING.test(token)) return token.slice(0, -2);
  if (CONTRACTION.test(token)) {
    const base = token.replace(CONTRACTION, "");
    return CONTRACTION_BASES.has(foldWord(base)) ? null : base;
  }
  return token;
}

/**
 * A word: where it starts (`at`), where its token starts before any elision (`from`: "D'" in
 * "D'Souza"), and for a word with an elision its other fold (`alt`): the part after it for a word
 * kept whole ("atelier" for "L'atelier"), the whole token for a word cut there ("d'souza" for
 * "D'Souza"), so a record and an intro that elide differently still match.
 */
type Word = { at: number; from: number; raw: string; base: string; f: string; alt?: string };

/**
 * The words of a text with where they start, each read through baseOf; small words' contractions and
 * single letters left out. With `elide` false each word is read whole, as the reader once read
 * them, for a text's case and its plain words ("d'avril" is no sighting of "avril").
 */
function wordsOf(text: string, elide = true): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(WORD)) {
    // French and Italian elision: the word after "d'", "l'", "qu'" or "dell'" is a word of its own ("d'Alven", "dell'Atomico").
    // Not before an English ending, where the "prefix" is the word ("Nell's", "Dell's", "all'll"), nor
    // in a capitalised word whose rest is in lower case, which is a name of its own ("D'souza", "N'diaye").
    const elided = ELISION.exec(m[0])?.[0].length ?? 0;
    const whole = /^\p{Lu}/u.test(m[0]) && !/^\p{Lu}/u.test(m[0].slice(elided));
    const elides = elide && elided > 0 && !ENGLISH_ENDING.test(m[0].slice(elided));
    const cut = elides && !whole ? elided : 0;
    const raw = m[0].slice(cut);
    const base = baseOf(raw);
    // The other fold: after the elision for a word kept whole, the whole token for a word cut at one
    // ("d'souza" for "d'souza" or "D'Souza"), so either matches a set that holds the other.
    const rest = elides ? baseOf(whole ? m[0].slice(elided) : m[0]) : null;
    const alt = rest && rest.length >= 2 ? foldWord(rest) : undefined;
    if (base && base.length >= 2) out.push({ at: m.index + cut, from: m.index, raw, base, f: foldWord(base), ...(alt ? { alt } : {}) });
  }
  return out;
}

/** An elided small word before an apostrophe, in French and Italian: "l'", "d'", "qu'", "jusqu'", "dell'", "all'", "un'". */
const ELISION = /^(?:[cdjlmnst]|qu|jusqu|lorsqu|puisqu|quoiqu|dell|dall|nell|sull|all|coll|quell|un|gl)['’](?=\p{L})/iu;
/** What follows an apostrophe in English: a possessive or a contraction, never a word of its own. */
const ENGLISH_ENDING = /^(?:s|t|d|m|ll|re|ve)$/iu;

/**
 * A word's fold for asking whether it is a plain word or a name: for a word cut at an elision whose
 * stem or whole token is a plain word, its whole token ("d'hoop" for "D'Hoop", "j'ai" for "J'Ai"),
 * as before, so a surname isn't read as the plain word "hoop", nor "J'Ai" as a name "Ai".
 */
const nameFold = (w: Word): string => (w.at > w.from && w.alt && (COMMON.has(w.f) || COMMON.has(w.alt)) ? w.alt : w.f);

/** Whether a folded word is one that names no one firm ("capital", "partners", "and"). */
export const isFirmGeneric = (f: string): boolean => FIRM_GENERIC.has(f);

/** Whether a folded word is a plain word: one a sentence or a rule may hold in any case without naming anyone. */
export const isPlainWord = (f: string): boolean => COMMON.has(f);

/** A text's words, folded, less those a firm's name never names a firm by ("Meadow Seed Fund" gives "meadow"). */
export function firmWords(firm: string): string[] {
  return wordsOf(firm)
    .filter((w) => !FIRM_GENERIC.has(w.f))
    .map((w) => w.f);
}

/** A firm's whole name as phrases, folded: with and without its generic ending ("First Round Capital" gives "first round capital" and "first round"). */
export function firmPhrases(firm: string): string[] {
  const words = wordsOf(firm).map((w) => w.f);
  if (words.length < 2) return [];
  const out = new Set([words.join(" ")]);
  let end = words.length;
  while (end > 0 && FIRM_GENERIC.has(words[end - 1]!)) end -= 1;
  if (end >= 2) out.add(words.slice(0, end).join(" "));
  return [...out];
}

/** A name's parts, folded ("Jane Okafor" gives "jane" and "okafor"). */
export function nameParts(name: string): string[] {
  return wordsOf(name).map((w) => w.f);
}

/**
 * How a word that may name someone is matched in a text, by how sure it is:
 *
 * - `any`: in any case ("ben" in "hey ben"): a person's own name part that isn't an everyday word.
 * - `greeted`: in any case right after a greeting or sign off, in English or another language ("hey will", "hola grace"), else as `cap`: a name that is also an everyday word.
 * - `cap`: written as a name (with a capital, or in a script without capitals) anywhere, or in any case after a greeting; words and phrases ("first round").
 * - `mid`: written with a capital in the middle of a sentence only: a plain word that is a name here ("given Craft's focus", not "Craft a short opener").
 * - `upper`: a firm's initials, and a firm or introducer written in capitals, matched in capitals ("USV's focus", "NFX", "JB"; "ask" stays a word even for All Seasons Kapital).
 *
 * `greeted` also counts a word opening a line or a sentence with a comma, dash, colon or "!" after
 * it, as a name is when addressed ("mark, quick one"). `greeted` and `cap` also count a word that
 * isn't a plain word after a sign off's comma or line break ("Cheers,\ntom"), and `cap` a word in
 * capitals. `any` never counts everyday initials written in capitals ("AI" for someone called Ai,
 * "US", "TAM"). Words in a script without spaces are matched anywhere in a text, in every tier.
 */
export interface NameSet {
  any: Set<string>;
  greeted: Set<string>;
  cap: Set<string>;
  mid: Set<string>;
  upper: Set<string>;
}

const TIERS = ["any", "greeted", "cap", "mid", "upper"] as const;

export const emptyNameSet = (): NameSet => ({ any: new Set(), greeted: new Set(), cap: new Set(), mid: new Set(), upper: new Set() });

/** One NameSet holding every word of the ones given. */
export function joinNameSets(...sets: NameSet[]): NameSet {
  const out = emptyNameSet();
  for (const s of sets) for (const tier of TIERS) for (const w of s[tier]) out[tier].add(w);
  return out;
}

/**
 * Where each word of a person's fields goes in a NameSet. Their own name: a particle written in
 * lower case ("de", "van") mid sentence only; a plain word (Do, Call, Hope) or an everyday name
 * (Will, Grace) mid sentence, after a greeting or when addressed; any other part in any case.
 * Their firm and introducer: out of the words the model sees in any case (`takeOut`), or wherever
 * written with a capital for plain words and everyday names (`takeOutCap`); a rule counts a firm's
 * word and an everyday name only mid sentence, and an introducer written with a capital in Route in
 * as a name; the firm's whole name as a phrase, and its initials and any word it writes in capitals
 * in capitals. `own` is their name's parts, out of their own intros in any case.
 */
export function fieldNames(
  person: { name: string; firm: string; introducer: string },
  isEnglishEveryday: (f: string) => boolean,
): { names: NameSet; takeOut: Set<string>; takeOutCap: Set<string>; own: Set<string>; introducer: string; introducerStems: string; checkName: string } {
  const isEveryday = (f: string) => isEnglishEveryday(f) || OTHER_EVERYDAY.has(f);
  const isFieldEveryday = (f: string) => isEnglishEveryday(f) || OTHER_EVERYDAY_FIELD.has(f);
  const names = emptyNameSet();
  const takeOut = new Set<string>();
  const takeOutCap = new Set<string>();
  const own = new Set(wordsOf(person.name).map((w) => w.f));
  // A short name the team may write for them ("tom" for Thomas, "ben" for Benjamin): out of their
  // own intros in any case, and counted after a greeting or when addressed ("tom, quick one").
  for (const part of [...own]) {
    for (const short of SHORT_NAMES.get(part) ?? []) {
      own.add(short);
      names.greeted.add(short);
    }
  }
  for (const [i, w] of wordsOf(person.name).entries()) {
    const f = w.f;
    // A surname cut at an elision ("D'Amico" read as "amico") counts by its whole fold in any case, as
    // before, and its stem, often a plain word ("amico", "heureux"), only written with a capital mid
    // sentence; the model never sees the stem (`takeOut`), so a rule like "Usa un tono da amico." stays.
    if (w.at > w.from && w.alt) {
      names.any.add(w.alt);
      names.mid.add(f);
      takeOut.add(f);
      continue;
    }
    // Only a first name is greeted or addressed by; a surname that is a word ("Short", "Price") counts only mid sentence.
    const greets = (g: string) => {
      if (i === 0) names.greeted.add(g);
    };
    // A particle ("do", "de", "van") counts only written with a capital mid sentence, so "Do not
    // open with Dear." stays; an everyday name the same, and after a greeting or when addressed, so
    // "Max two short paragraphs." stays. The model never sees either in their own intros (`own`).
    if (lowerCase(w.base) || NAME_WORDS.has(f)) names.mid.add(f);
    else if (COMMON.has(f)) {
      names.mid.add(f);
      greets(f);
    } else if (isEveryday(f)) {
      greets(f);
      names.mid.add(f);
      // A short one ("Uma", "Tom") the person's scrubber leaves in lower case is out of every intro in any case.
      if (f.length <= 3 && !isEnglishEveryday(f)) takeOut.add(f);
    } else if (f.length <= 3) {
      // A short part ("Kai", "Ivo") counts written as a name, after a greeting or when addressed, so a
      // word it spells in another language stays in a rule; the model never sees it in any case.
      names.cap.add(f);
      greets(f);
      takeOut.add(f);
    } else names.any.add(f);
  }
  // Route in's plain words that say where, not who ("from LinkedIn"), never count: a rule says them often.
  // A word with an elision counts by both its folds ("l'atelier" and "atelier"), as an intro may
  // elide it the other way ("L'atelier" kept whole, "l'atelier" or "L'Atelier" cut); not by a fold
  // that is a plain word ("est" in "C'est", "un" in "D'un ami").
  const both = (ws: Word[]) =>
    ws.flatMap((w) => (w.alt && !COMMON.has(w.alt) && !isFieldEveryday(w.alt) ? [w, { ...w, base: w.alt, f: w.alt, alt: undefined }] : [w]));
  const introducer = both(wordsOf(person.introducer)).filter((w) => !FIRM_GENERIC.has(w.f) && !CHANNELS.has(w.f));
  const firm = both(wordsOf(person.firm)).filter((w) => !FIRM_GENERIC.has(w.f));
  const words = [...firm.map((w) => ({ w, person: false })), ...introducer.map((w) => ({ w, person: capitalised(w.base) || caseless(w.base) }))];
  for (const { w, person: named } of words) {
    const f = nameFold(w);
    // A firm or introducer written in capitals ("NFX", "JB") is matched in capitals too.
    if (allCaps(w.base) && !ACRONYMS.has(f)) {
      names.upper.add(f);
      takeOut.add(f);
    }
    // A plain word or an everyday name ("Index", "Les", "Will") is out of what the model sees wherever
    // it has a capital, and counts in a rule only mid sentence or written as a name.
    if (COMMON.has(f)) {
      names.mid.add(f);
      takeOutCap.add(f);
    } else if (isFieldEveryday(f)) {
      names.mid.add(f);
      takeOutCap.add(f);
    } else {
      // An introducer written as a name in Route in ("Sam") counts as one anywhere; a firm's word, or
      // Route in's lower case words, only mid sentence.
      (named ? names.cap : names.mid).add(f);
      takeOut.add(f);
    }
  }
  // The firm's whole name as a phrase; in any case too unless every word is a plain word ("long hill's note", not "the first round").
  for (const ph of firmPhrases(person.firm)) {
    names.cap.add(ph);
    if (!ph.split(" ").every((f) => COMMON.has(f))) names.any.add(ph);
  }
  // The firm's initials, with and without its generic ending ("KP", "YC", "USV"), single letters
  // included; not ones that spell a plain word or everyday initials ("ASK", "US").
  const letters = [...person.firm.matchAll(WORD)].map((m) => foldWord(m[0]));
  let end = letters.length;
  while (end > 0 && FIRM_GENERIC.has(letters[end - 1]!)) end -= 1;
  for (const ws of [letters, letters.slice(0, end)]) {
    const initials = ws.map((l) => l[0]).join("");
    if (ws.length >= 2 && !ACRONYMS.has(initials) && !COMMON.has(initials)) names.upper.add(initials);
  }
  // The introducer as a person: Route in's words written as a name that aren't how-words or channels
  // ("Tom" from "Tom introduced us over email last week", nothing from "LinkedIn message").
  // Their name goes to the scrubber in order exactly as before: each token whole, and only the tokens
  // read as a name before, so it reads run together as before ("anadsa" for "Ana D'Sa", "tomwu" for
  // "Tom Wu, met at l'Atelier"). A second copy, which only ever hides more, puts each word cut at an
  // elision by its stem unless that is a plain word ("Ana Sa", "Tom Wu Atelier").
  const asWritten = wordsOf(person.introducer, false)
    .filter((w) => !FIRM_GENERIC.has(w.f) && !CHANNELS.has(w.f) && (capitalised(w.base) || caseless(w.base)))
    .filter((w) => !COMMON.has(w.f) || PLAIN_SINCE.has(w.f))
    .map((w) => w.base);
  const kept = introducer.filter((w) => (capitalised(w.base) || caseless(w.base)) && !COMMON.has(nameFold(w)));
  const wholeOf = (w: Word) => `${person.introducer.slice(w.from, w.at)}${w.base}`;
  const asStems = kept.flatMap((w) =>
    w.at === w.from ? [w.base] : !COMMON.has(w.f) ? [w.base] : capitalised(wholeOf(w)) ? [wholeOf(w)] : [],
  );
  const written = asWritten.join(" ");
  const stems = asStems.join(" ");
  // Their name for the check on what the model writes, without particles, so "de la" alone names nobody.
  // A surname cut at an elision goes whole, as before ("D'Amico", not "Amico").
  const checkName = wordsOf(person.name)
    .filter((w) => !lowerCase(w.base) && !NAME_WORDS.has(w.f))
    .map((w) => `${person.name.slice(w.from, w.at)}${w.base}`)
    .join(" ");
  return { names, takeOut, takeOutCap, own, introducer: written, introducerStems: stems === written ? "" : stems, checkName };
}

/** What a shared sign in is called by ("Marketing", "The Data Team"): in a name they name a job, and nobody. */
const JOB_WORDS = new Set("accounts admin billing content data design engineering finance growth hr info legal marketing media office operations ops owner social studio support tech".split(" "));
/** First names that open many a plain phrase in lower case ("we will price it", "it may rain", "do hope"). */
const HELPERS = new Set(["will", "may", "do"]);

/**
 * A person known by name, as the loops that show nobody's name match them in any text
 * (src/lib/loops/editLoops/articleText.ts): their whole name and each part of it, in any case, and the
 * short names their first name is often made into ("Tom" for Thomas). A part that is a word too counts
 * only with a capital, so "we will wait" and "Price matters more" stay: a first name anywhere
 * ("Will"), any other part inside a sentence ("Price", "Per"), as are a part that opens many a
 * sentence ("Hope", "Love") and a short name that is a word ("Bill" for William). Any other plain word
 * ("van", or "Team" in a byline) counts only in the whole name.
 */
export function personNames(name: string): NameSet {
  const set = emptyNameSet();
  const isEveryday = (f: string) => isEverydayName(f) || OTHER_SMALL.includes(f);
  const words = wordsOf(name);
  for (const [i, w] of words.entries()) {
    if (JOB_WORDS.has(w.f)) continue;
    if (w.alt && !COMMON.has(w.alt)) set.any.add(w.alt);
    if (COMMON.has(w.f)) {
      if (isEveryday(w.f)) set.mid.add(w.f);
    } else if (i === 0 && isEveryday(w.f)) set.cap.add(w.f);
    else (NAME_WORDS.has(w.f) || isEveryday(w.f) ? set.mid : set.any).add(w.f);
  }
  const parts = words.map((w) => w.f);
  for (const short of SHORT_NAMES.get(parts[0] ?? "") ?? []) set[firstNameTier(short) ?? "mid"].add(short);
  // A whole name goes however it is typed ("grace rose"), but for one that a sentence may hold as plain words ("will price").
  const isWord = (f: string) => COMMON.has(f) || JOB_WORDS.has(f);
  const plain = parts.every(isWord) || (HELPERS.has(parts[0]!) && parts.every((f) => isWord(f) || NAME_WORDS.has(f) || isEveryday(f)));
  if (parts.length > 1) (plain ? set.cap : set.any).add(parts.join(" "));
  // In a script without spaces a name may be written with one or without.
  if (UNSPACED.test(name)) for (const whole of [name.trim(), name.replace(/\s+/g, "")]) set.any.add(foldWord(whole));
  return set;
}

/**
 * Links, as the loops' text check reads them (src/lib/loops/textCheck.ts), in any script and from
 * the token's first letter ("renée.okafor.vc", not "rené" and a link): scrubIntroText takes them
 * out whole, so none reaches the model and no piece of a name is left beside one.
 */
const LINK_PART = String.raw`[\p{L}\p{N}\p{M}_-]`;
export const LINK = new RegExp(
  String.raw`(?<![\p{Lu}\p{Ll}\p{Lt}\p{N}\p{M}_])(?:https?:\/\/|www\.)\S+` +
    String.raw`|(?<!${LINK_PART})${LINK_PART}+(?:\.${LINK_PART}+)*\.(?:com|net|org|io|ai|app|dev|shop|store|info|biz|xyz|online|site|co|ly|me|uk|de|fr|eu|nl|ca|au|vc|fund|capital|gg|tech)(?![\p{L}\p{N}\p{M}_])(?:\/\S*)?` +
    String.raw`|(?<!${LINK_PART})${LINK_PART}+(?:\.${LINK_PART}+)*\.[a-z]{2,}\/\S*`,
  "giu",
);
/** Handles ("@sam_k", "@Søren"), however long: scrubIntroText takes them out whole. */
export const HANDLE = /(?<![\p{Lu}\p{Ll}\p{Lt}\p{M}\p{N}_.])@[\p{L}\p{N}_][\p{L}\p{N}\p{M}_.-]+/gu;
/** An address spelled out in words ("priya at kestrel dot vc"): scrubIntroText takes it out as an address. */
export const SPELLED_EMAIL = /[\p{L}\p{N}._%+-]+[ \t]+at[ \t]+[\p{L}\p{N}-]+(?:[ \t]+dot[ \t]+[\p{L}\p{N}-]+)+/giu;
/** A scrubber for no one: it takes out every address, typed or written out ("priya [at] kestrel [dot] vc"), as every scrubber does. */
export const ADDRESSES = identityScrubber({});

/**
 * A line as names are read from it: without an address whose "@" sits between two words
 * ("Contact@Clinicly.es", "will@clinicly.example.test"), links and handles, as the reader always
 * took them out. An address in any other shape is read as written, as it always was, so a name in
 * it is a name ("Priya @ clinicly.io", "Priya (at) kestrel (dot) vc", "Priya%40kestrel.vc"). Words
 * joined by a dot or an "@" that are none of these ("day.Priya", "thanks@Priya") reach the model,
 * so they are read. A link goes only where the reader always took it out (NOT_WORDS), so a name
 * glued to one in an accented letter is read as before ("José" in "me presentó José.Me").
 */
const namesOf = (line: string): string => {
  const noAddress = line.replace(EMAIL_LIKE, (m) => (/\S@\S/u.test(m) ? " ".repeat(m.length) : m));
  const before = new Uint8Array(line.length);
  for (const m of line.matchAll(NOT_WORDS)) before.fill(1, m.index, m.index + m[0].length);
  let out = "";
  let from = 0;
  for (const m of noAddress.matchAll(LINK)) {
    out += noAddress.slice(from, m.index);
    for (let i = m.index; i < m.index + m[0].length; i++) out += before[i] ? " " : noAddress[i];
    from = m.index + m[0].length;
  }
  return (out + noAddress.slice(from)).replace(HANDLE, (m) => " ".repeat(m.length));
};

/**
 * Links, addresses, handles and words joined by dots, as the reader takes them out whole before it
 * reads a line's shape: whether a line is a sign off's name, whether a text is written in capitals,
 * and which words in it are plain. The words of these tokens are still read as names (namesOf).
 */
const NOT_WORDS = /\b(?:https?:\/\/|www\.)\S+|\S+@\S+|(?<![\w.])@\S+|\b[\w-]+(?:\.[\w-]+)+\b(?:\/\S*)?/gi;

/**
 * A line as plain words are read from it: without the tokens above, nor anything else shaped like
 * an address, a link or a handle, so their lower case words say nothing about case ("priya [at]
 * kestrel [dot] vc", "@clinicly/priya", a link's "acme").
 */
const plainOf = (line: string): string =>
  ADDRESSES(line.replace(NOT_WORDS, " ").replace(SPELLED_EMAIL, " "))
    .replace(/\[email\]/g, " ")
    .replace(LINK, " ")
    .replace(HANDLE, " ");

/** One side of an intro: an email's subject and body, or a note's body. */
export interface IntroSide {
  subject?: string;
  body: string;
}

/**
 * A greeting and a name before a comma, read folded: the word after the comma starts the sentence
 * ("Hi Ben, Hope you're well", "Hola Luis, Espero que…", "Bonjour Luis, J'espère…").
 */
const GREETING_COMMA =
  /^(?:hi|hello|hey|hiya|heya|yo|dear|morning|afternoon|evening|good morning|good afternoon|good evening|hola|buenos dias|buenas tardes|buenas|estimad[oa]s?|querid[oa]s?|bonjour|bonsoir|salut|coucou|cher|chere|chers|hallo|liebe[rs]?|sehr geehrte[rn]?|guten tag|guten morgen|moin|servus|hoi|beste|geachte|ciao|buongiorno|buonasera|salve|gentile|gentili|caro|cara|ola|oi|bom dia|boa tarde|prezad[oa]s?|hej|hejsan|hei|kaere|kare|kara)(?![\p{L}'])[^,.!?]*,$/u;
/** What follows a name when someone is addressed by it: "mark, …", "rose - …", "max! …". Not a colon: "Price: leave the round size out." */
const ADDRESSED = /^[ \t]*(?:[,!]|[-–—][ \t])/u;
/** A greeting or sign off word, read folded, for a name written straight after it in any case ("hey will", "hola grace", "speak soon tom"). */
const GREETING = new Set(
  "hi hello hey hiya heya yo dear morning afternoon evening thanks thank cheers soon hola buenos buenas dias tardes estimado estimada querido querida bonjour bonsoir salut coucou cher chere merci hallo liebe lieber geehrte geehrter tag morgen moin servus danke hoi beste geachte ciao buongiorno buonasera salve gentile caro cara ola oi dia prezado prezada obrigado obrigada hej hejsan hei kære kare kara tack takk"
    .split(" ")
    .map(foldWord),
);
/**
 * Greetings that are also names only in another language ("Olá" and Ola, "Dia", "Gentile"): out of
 * what the model sees in any case wherever they name someone (`otherEveryday` in introPairs.ts), so
 * one mid sentence in a rule is the greeting ("Comece com Olá"). Not a firm's or introducer's plain
 * word that is a greeting ("Morgen", "Cheers"), which the model sees in lower case.
 */
const GREETING_NAMES = new Set([...GREETING].filter((f) => OTHER_EVERYDAY.has(f)));
/** Greetings and sign offs in Title Case, for a run of capitals that is one ("Reserve Kind Regards", "Distinti Saluti", "Hartelijke Groeten"); not "best", a surname too. */
const CLOSINGS = new Set(
  [...GREETING, ..."regards warmest warmly kindest sincerely yours respectfully gracias grazie saluti saludo saludos groeten cordialement salutations atentamente atenciosamente cordiali cordialmente abrazos abracos".split(" ")].map(foldWord),
);
/** A sign off, for a name after its comma or line break ("Best,\ntom"): the greetings and a few more. */
const SIGN_OFF = new Set([...GREETING, ...["best", "regards", "warmest", "warmly", "kindest", "sincerely", "yours"].map(foldWord)]);


const TRIM_END = /[\s"'“”‘’()[\]*•>-]+$/u;
const TRIM_START = /^[\s"'“”‘’()[\]*•>-]+/u;
/** An opening quote or a Spanish opening mark straight before a word: what follows starts a sentence ("'Te escribo…'", "« Nous aidons »", "¿Hablamos?"). */
const OPENING = /(?:(?:^|[\s([{])["']|[“‘«„‚‹¿¡])[ \t]*$/u;

/**
 * Whether the word at `at` in `line` starts a sentence: nothing before it on the line, a full stop,
 * question or exclamation mark, colon or semicolon, an opening quote or mark, or a greeting's comma.
 */
function atStart(line: string, at: number): boolean {
  // Only the last stretch before a word can say a sentence starts there; a greeting is short.
  const raw = line.slice(Math.max(0, at - 160), at);
  if (OPENING.test(raw)) return true;
  const before = raw.replace(TRIM_END, "").trimEnd();
  if (before === "" || /[.!?:;]$/.test(before)) return true;
  return at <= 160 && GREETING_COMMA.test(foldWord(before.replace(TRIM_START, "")));
}

/**
 * atStart on a line whose blanks (a link or an address taken out, keeping the line's length) are
 * closed up to one space first, so a long link before a word doesn't fill the stretch atStart looks
 * at ("… [link] Will and I wrote it").
 */
function closedUp(line: string): { starts: (at: number) => boolean } {
  const at = new Int32Array(line.length + 1);
  let text = "";
  for (let i = 0; i < line.length; i++) {
    at[i] = text.length;
    if (/[ \t]/.test(line[i]!) && /[ \t]$/.test(text)) continue;
    text += line[i];
  }
  at[line.length] = text.length;
  return { starts: (i: number) => atStart(text, at[i]!) };
}

/** atStart for a word anywhere in a text of several lines. */
function startsSentence(text: string, at: number): boolean {
  const from = text.lastIndexOf("\n", at - 1) + 1;
  return atStart(text.slice(from), at - from);
}

/** Whether a text starts most of its sentences with a capital, as cased writing does; "hey tom, quick one. open to a call?" doesn't. */
function writesCapitals(text: string): boolean {
  let upper = 0;
  let lowerStarts = 0;
  for (const line of text.replace(NOT_WORDS, " ").split("\n")) {
    const words = wordsOf(line, false);
    // A greeting, a sign off and a name's line are often kept from the draft: they tell nothing.
    if (words.length <= 3) continue;
    for (const w of words) {
      if (caseless(w.base) || !atStart(line, w.at) || SIGN_OFF.has(w.f)) continue;
      // "Hi Ada, we fill…": a word after a greeting's comma is often in lower case in cased writing.
      if (/,[ \t]*$/.test(line.slice(0, w.at))) continue;
      if (lowerCase(w.base)) lowerStarts += 1;
      else upper += 1;
    }
  }
  // A tie, or no sentence to go by, reads as lower case: the careful side.
  return upper > lowerStarts;
}

/** The most words a phrase that names a firm holds ("Kleiner Perkins Caufield Byers"): longer runs are checked only this far. */
const PHRASE_MAX = 6;

/**
 * Whether two words are joined by `gap` (spaces, or a title's full stop and spaces): in `text`, or in
 * `before`, the same line read as before, where the gap in `text` holds a space, so an address or a
 * handle between two tokens joins them as it always did, and words glued in one token stay apart.
 */
function joins(text: string, before: string | undefined, prev: Word, w: Word, gap: RegExp): boolean {
  const between = text.slice(prev.at + prev.raw.length, w.from);
  return gap.test(between) || (before !== undefined && /[ \t]/.test(between) && gap.test(before.slice(prev.at + prev.raw.length, w.from)));
}

/** Runs of two or more capitalised words (or, with `caps`, words in capitals) with only spaces or tabs between them, on one line. */
function runsOf(text: string, words: readonly Word[], opts: { caps?: boolean; before?: string } = {}): Word[][] {
  const runs: Word[][] = [];
  let run: Word[] = [];
  const counts = (w: Word) => capitalised(w.base) || Boolean(opts.caps && allCaps(w.base));
  for (const w of words) {
    const prev = run[run.length - 1];
    const joined = prev && prev.base === prev.raw && joins(text, opts.before, prev, w, /^[ \t]+$/);
    if (counts(w) && (run.length === 0 || joined)) run.push(w);
    else {
      if (run.length >= 2) runs.push(run);
      run = counts(w) ? [w] : [];
    }
  }
  if (run.length >= 2) runs.push(run);
  return runs;
}

/**
 * A token whose words are joined as in a handle, a file name or a number rather than written in a
 * sentence ("priya.okonkwo", "priya-notes.pdf", "priya92", "#priya", "priya+deals", "signal:priya"):
 * a dot, "@", "#", "+", "_" or colon between letters or digits, a digit touching a letter, or a "#"
 * or "@" first. Not an emoji, a slash, an asterisk, a quote, a comma or a figure across a hyphen
 * ("chat🙂", "physio/dental", "*clinics*", "12-clinic").
 */
const JOINED = /[\p{L}\p{M}\p{N}][.@#+_:][\p{L}\p{N}]|\p{L}\p{M}*\p{N}|\p{N}\p{L}|(?:^|[("'“‘«[¿¡])[#@]/u;
/** A token ends at a space or at an em or en dash ("clinics—physio and dental—fill"). */
const TOKEN = /[^\s—–]+/gu;

/**
 * Letters, digits, underscores and hyphens joined by dots, as the reader took them out before it
 * read words joined by a dot ("clinicly.es", "2.1", "Traction_Report.pdf", "CLINICLY.ES"). Its
 * letters are a-z only, so it stops at an accent ("Zoë.Smith" is not one).
 */
const DOTTED = /\b[\w-]+(?:\.[\w-]+)+\b(?:\/\S*)?/g;
const FILE_TYPES = "pdf|docx?|xlsx?|csv|pptx?|key|numbers|pages|txt|md|rtf|odt|ods|odp|png|jpe?g|gif|webp|heic|svg|mp4|mov|zip";
/** A file name's ending, in lower case or in capitals ("Traction_Report.pdf", "DECK.PDF"; not "Zoë.Numbers"). */
const FILE_ENDING = new RegExp(String.raw`\.(?:${FILE_TYPES})$|\.(?:${FILE_TYPES.toUpperCase()})$`);

/**
 * The words in these intros written as names, folded, with phrases of plain words that are a name
 * together ("first round"): a NameSet's `cap` tier. See the file's comment for the rules.
 */
export function namedWords(sides: readonly IntroSide[]): Set<string> {
  const lower = new Set<string>();
  const sure = new Set<string>();
  const unsure = new Set<string>();
  // An unsure word cut at an elision ("L'Heureux" in a subject, read as "heureux") is judged by its
  // whole fold, as before, and counts as that: its stem in lower case is a plain word ("je serais
  // heureux"), not proof of one, and the whole fold still matches either way it is written.
  const doubt = (w: Word) => unsure.add(w.at > w.from && w.alt ? w.alt : w.f);
  // A name cut at an elision counts by its whole fold too, as before ("d'ray" beside "ray" for
  // "D'Ray"), so a stem that is an everyday name ("ray", "mark") doesn't leave it out in lower case.
  const name = (w: Word) => {
    sure.add(nameFold(w));
    if (w.at > w.from && w.alt) sure.add(w.alt);
  };
  const read = (text: string, subject: boolean, cased: boolean) => {
    for (const raw of text.split("\n")) {
      const line = namesOf(raw);
      // A text written in lower case throughout ("hey tom, priya and i…") says nothing about a word's
      // case, nor does a word in an address, a link or a handle, or one joined to another as in a
      // file name ("priya.okonkwo").
      if (cased) for (const [token] of plainOf(raw).matchAll(TOKEN)) if (!JOINED.test(token)) for (const w of wordsOf(token, false)) if (lowerCase(w.base)) lower.add(w.f);
      const dotted = [...line.matchAll(DOTTED)].map((m) => ({ from: m.index, to: m.index + m[0].length, file: FILE_ENDING.test(m[0]) }));
      const within = (w: Word, file: boolean) => dotted.some((d) => d.file === file && w.at >= d.from && w.at < d.to);
      // A file name's words are never read, as names or as plain words, as before ("Traction_Report.pdf").
      const words = wordsOf(line).filter((w) => !within(w, true));
      // A line of one to three capitalised words, such as a sign off's name, read without its links,
      // addresses, handles and dotted words, as before ("Will — clinicly.es", "Will email:will@…",
      // "Churn: 2.1%/mo"); a symbol counts ("-Will", "Priya :)").
      const own = wordsOf(raw.replace(NOT_WORDS, " "));
      // A sentence starts at a word only where the line read as before agrees: an address or a handle
      // took the full stop after it with it ("jez@clinicly.example.test. Priya will join"). A word
      // that reading took out is judged on this line alone.
      const before = raw.replace(NOT_WORDS, (m) => " ".repeat(m.length));
      const wide = closedUp(line);
      const narrow = closedUp(before);
      const startHere = (at: number) => wide.starts(at) && (before[at] !== line[at] || narrow.starts(at));
      const nameLine = !subject && own.length > 0 && own.length <= 3 && own.every((w) => capitalised(w.base));
      // The words the line read as before reads too. A title and a run are judged among them as well,
      // so a word left over from a token that reading took out whole ("mailto" or "cc" before an
      // address, "mark" of "mark@kestrel") doesn't come between them, as it never did.
      const kept = (w: Word) => before[w.at] === line[w.at];
      const keptBefore: Array<Word | undefined> = [];
      words.reduce<Word | undefined>((last, w, i) => {
        keptBefore[i] = last;
        return kept(w) ? w : last;
      }, undefined);
      words.forEach((w, i) => {
        if (!capitalised(w.base) || COMMON.has(nameFold(w))) return;
        // A word joined by a dot, which the reader once skipped, is a name only if it is never
        // written in lower case, as at a sentence's start ("day.Priya", but not "Physio.Club").
        if (within(w, false)) {
          doubt(w);
          return;
        }
        // A title before a name, and a run of names, are joined where the line read as before joins
        // them, across a space: an address or a handle went whole with its brackets or quotes
        // ("Dr. (okafor@…) Okafor", "Mark (@markhill) Hill"), while words glued in one token stay
        // apart ("Zoë@Clinicly"). That reading takes out all this one does, and more.
        const titled = [words[i - 1], keptBefore[i]].some((prev) => prev && TITLES.has(prev.f) && joins(line, before, prev, w, /^\.?[ \t]+$/));
        if (nameLine || titled) name(w);
        else if (subject || startHere(w.at)) doubt(w);
        else name(w);
      });
      if (subject) continue;
      const runWords = words.filter((w) => !within(w, false));
      for (const run of [...runsOf(line, runWords, { before }), ...runsOf(line, runWords.filter(kept), { before })]) {
        const plain = run.filter((w) => !COMMON.has(nameFold(w)));
        // Two names together, or a name beside one at the start of a sentence: each is a name.
        if (plain.length >= 2 || plain.some((w) => sure.has(nameFold(w)))) for (const w of plain) name(w);
        // Plain words together in the middle of a sentence ("from First Round"): a name as a phrase.
        // Not on a short line of capitals, which is a sign off ("All The Best"); a firm's name is
        // short, so not a longer run either. Where its first word starts a sentence as the line was
        // read before, the phrase as read then too ("@ada_t, Our First Round partner").
        const first = run[0]!;
        const mids = [startHere(first.at) ? run.slice(1) : run, ...(kept(first) && narrow.starts(first.at) ? [run.slice(1)] : [])];
        for (const mid of mids)
          if (!nameLine && mid.length >= 2 && mid.length <= PHRASE_MAX && mid.every((w) => COMMON.has(nameFold(w)))) sure.add(mid.map((w) => w.f).join(" "));
      }
      // And the phrases the line gives read wholly as before: whole tokens, its links, addresses and
      // handles taken out and nothing more, so a word this reading cuts or takes out ("d'Europe", the
      // "(dot) com" of a typed address) doesn't join a phrase to the word beside it.
      const asBefore = raw.replace(NOT_WORDS, " ");
      const wordsBefore = wordsOf(asBefore, false);
      if (wordsBefore.length > 3 || !wordsBefore.every((w) => capitalised(w.base)))
        for (const run of runsOf(asBefore, wordsBefore)) {
          const mid = atStart(asBefore, run[0]!.at) ? run.slice(1) : run;
          if (mid.length >= 2 && mid.length <= PHRASE_MAX && mid.every((w) => COMMON.has(w.f))) sure.add(mid.map((w) => w.f).join(" "));
        }
    }
  };
  for (const side of sides) {
    const cased = writesCapitals(`${side.subject ?? ""}\n${side.body}`);
    if (side.subject) read(side.subject, true, cased);
    read(side.body, false, cased);
  }
  for (const f of unsure) if (!lower.has(f)) sure.add(f);
  return sure;
}

/** Whether a word in a text is written as a name would be: with a capital, or in a script without capitals. */
const asName = (base: string) => capitalised(base) || caseless(base);

/** Which words of a text (by index) are words of `set`, each by its tier. */
function namedAt(text: string, set: NameSet, opts: { rule?: boolean } = {}): { words: Word[]; hits: Set<number> } {
  const words = wordsOf(text);
  const hits = new Set<number>();
  words.forEach((w, i) => {
    const prev = words[i - 1];
    const between = prev ? text.slice(prev.at + prev.raw.length, w.from) : "";
    const afterGreeting = Boolean(prev && GREETING.has(prev.f) && /^[ \t]+$/.test(between));
    // After a sign off's comma or line break ("Cheers,\ntom"): only a name that isn't a plain word ("Hi, hope you're well" stays).
    // In a rule, only a name that stands alone after it ("Sign off with Best, grace."), so "Begin met Hoi, dan de voornaam." stays.
    const alone = !opts.rule || /^[ \t]*(?:[.,!?;:)\]"'’”»*]|\r?\n|$)/.test(text.slice(w.at + w.raw.length));
    const afterSignOff = Boolean(prev && SIGN_OFF.has(prev.f) && !COMMON.has(nameFold(w)) && alone && /^[ \t]*,?[ \t]*(?:\r?\n[ \t]*)?$/.test(between) && /[,\n]/.test(between));
    // Addressed: opening a line or a sentence, with a comma, dash, colon or "!" straight after it ("mark, quick one").
    const addressed = startsSentence(text, w.at) && ADDRESSED.test(text.slice(w.at + w.raw.length, w.at + w.raw.length + 8));
    const acronym = ACRONYMS.has(w.f) && w.base === w.base.toUpperCase();
    const greeted = afterGreeting || afterSignOff;
    const holds = (tier: ReadonlySet<string>) => tier.has(w.f) || (w.alt !== undefined && tier.has(w.alt));
    if (
      (holds(set.any) && !acronym) ||
      (holds(set.greeted) && (greeted || addressed)) ||
      (holds(set.cap) && (asName(w.base) || (allCaps(w.base) && !acronym) || greeted)) ||
      // A greeting that is also a name ("Comece com Olá", Ola Nordmann) is the greeting here: the model never sees the name.
      (holds(set.mid) && capitalised(w.base) && !startsSentence(text, w.at) && !GREETING_NAMES.has(w.f)) ||
      (holds(set.upper) && allCaps(w.base))
    )
      hits.add(i);
  });
  // Phrases held in any case ("long hill"): words with only spaces or tabs between them, however written.
  let longestAny = 0;
  for (const c of set.any) if (c.includes(" ")) longestAny = Math.min(PHRASE_MAX, Math.max(longestAny, c.split(" ").length));
  if (longestAny >= 2) {
    for (let a = 0; a < words.length; a++) {
      let joined = words[a]!.f;
      for (let b = a + 1; b < Math.min(words.length, a + longestAny); b++) {
        const prev = words[b - 1]!;
        if (prev.base !== prev.raw || !/^[ \t]+$/.test(text.slice(prev.at + prev.raw.length, words[b]!.from))) break;
        joined += ` ${words[b]!.f}`;
        if (set.any.has(joined)) for (let k = a; k <= b; k++) hits.add(k);
      }
    }
  }
  // Phrases only as long as the longest the set holds, so a long line of capitals costs little.
  let longest = 0;
  for (const c of set.cap) if (c.includes(" ")) longest = Math.min(PHRASE_MAX, Math.max(longest, c.split(" ").length));
  if (longest >= 2) {
    const index = new Map(words.map((w, i) => [w, i]));
    for (const run of runsOf(text, words, { caps: true })) {
      for (let a = 0; a < run.length; a++) {
        for (let b = a + 2; b <= Math.min(run.length, a + longest); b++) {
          if (set.cap.has(run.slice(a, b).map((w) => w.f).join(" "))) for (const w of run.slice(a, b)) hits.add(index.get(w)!);
        }
      }
    }
  }
  return { words, hits };
}

/** A set's words in a script without spaces, longest first: matched anywhere in a text. */
const unspacedOf = (set: NameSet) =>
  TIERS.flatMap((t) => [...set[t]])
    .filter((n) => UNSPACED.test(n))
    .sort((a, b) => b.length - a.length);

/** The text with every word of `set` put as `mark`, each by its tier, a possessive or contraction kept ("[name]'s"). */
export function markNamed(text: string, set: NameSet, mark = "[name]"): string {
  const { words, hits } = namedAt(text, set);
  let out = "";
  let from = 0;
  words.forEach((w, i) => {
    if (!hits.has(i)) return;
    out += `${text.slice(from, w.at)}${mark}`;
    from = w.at + w.base.length;
  });
  out += text.slice(from);
  const unspaced = unspacedOf(set);
  if (unspaced.length > 0) {
    out = out.normalize("NFC");
    for (const n of unspaced) out = out.split(n).join(mark);
  }
  return out;
}

/** Whether a learned rule holds a word of `set`, by its tier ("Mention Tom first" does, "keep the point short" doesn't). */
export function holdsNamed(text: string, set: NameSet, opts: { rule?: boolean } = {}): boolean {
  if (namedAt(text, set, opts).hits.size > 0) return true;
  const composed = text.normalize("NFC").toLowerCase();
  return unspacedOf(set).some((n) => composed.includes(n));
}

/** The text with every word of `words` (folded) put as `[name]` in any case, and each in a script without spaces wherever it appears. */
export function markWords(text: string, words: ReadonlySet<string>): string {
  if (words.size === 0) return text;
  const set = { ...emptyNameSet(), any: new Set(words) };
  return markNamed(text, set);
}

/**
 * Whether a learned rule holds two or more capitalised words together, at least one of them not a
 * plain word ("Will Price", not "British English" or "Use Oxford").
 */
export function holdsNameRun(text: string): boolean {
  for (const line of text.split("\n")) {
    const words = wordsOf(line);
    for (const run of runsOf(line, words)) {
      // A plain word starting the sentence is the sentence's, not the name's ("Use Oxford commas"). A
      // greeting elsewhere in a run counts, as before, as it may be a name ("Kara Long"), so "Comece
      // com Bom Dia" is refused. So is any first word before a greeting and only plain words ("Usa Hola en LinkedIn", "Évitez Cher");
      // not before plain words alone, which may be a surname or a firm's ending ("Chen Long", "Kestrel Seed").
      const rest = run.slice(1);
      // A greeting that is no plain word may be a surname ("Marco Gentile", "Ana Caro"), so it keeps the first word.
      const plainRest = rest.some((w) => CLOSINGS.has(w.f)) && rest.every((w) => COMMON.has(nameFold(w)) || (CLOSINGS.has(w.f) && !GREETING.has(w.f)));
      const named = atStart(line, run[0]!.at) && (COMMON.has(nameFold(run[0]!)) || plainRest) ? run.slice(1) : run;
      if (named.length >= 2 && named.some((w) => !COMMON.has(nameFold(w)))) return true;
    }
  }
  return false;
}
