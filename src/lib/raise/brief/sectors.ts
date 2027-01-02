import { SECTOR_KEYS, type SectorKey } from "@/lib/types/raiseBrief";
import { SECTOR_LABEL } from "./labels";
import { allRead, cellOf, lexiconOf, phrasesIn, saying, standsAlone, wordsIn, type Hit, type Item, type Said } from "./phrases";

/**
 * What a business does, in 24 plain sectors, and the other words investors' lists use for each
 * (RAISE_BRIEF_ENABLED). Any sector stands for every one. Code only, no AI. Pure.
 *
 * Adding a word: write it as a list would ("Digital health"). Capitals, accents, hyphens and a plural
 * s don't matter. The first entry to claim a phrase keeps it, and a longer phrase is read before a
 * shorter one inside it ("home care" is Health, "home" is Home).
 * - OWN: another name for the whole sector. A firm that leaves it out is ruled out.
 * - PART: something in it. It fits, is shown in the list's own words, and left out rules out nobody,
 *   as "no crypto" says little about an accounting app.
 * - ALONE: an everyday word that is a sector only when it stands by itself ("Space", never "the
 *   health space").
 */

const OWN: Readonly<Record<SectorKey, readonly string[]>> = {
  software: ["software", "saas", "software as a service", "computer software"],
  ai: ["ai", "artificial intelligence", "machine learning", "ml"],
  money: ["finance", "fintech", "fin tech", "financial technology", "financial services", "financial"],
  health: ["health", "healthcare", "health care", "healthtech"],
  food_drink: ["food", "drink", "food and beverage", "food and bev", "f and b", "foodtech"],
  home: ["home", "homeware", "household"],
  clothes: ["clothes", "clothing", "fashion", "fashiontech", "apparel"],
  beauty: ["beauty", "beautytech", "cosmetics"],
  shops: ["shops", "retail", "retailtech", "ecommerce", "e commerce", "online selling", "online retail"],
  travel: ["travel", "traveltech", "tourism"],
  property: ["property", "proptech", "prop tech", "real estate", "realestate"],
  education: ["education", "edtech", "ed tech"],
  work: ["future of work"],
  climate: ["climate", "climatetech", "cleantech", "clean tech", "greentech", "green tech"],
  transport: ["transport", "transportation"],
  farming: ["farming", "farm", "agriculture", "agritech", "agri tech", "agtech", "ag tech"],
  making: ["manufacturing", "hardware"],
  games_media: [],
  sport: ["sport", "sports", "sportstech"],
  family: ["children", "childrens", "kids"],
  pets: ["pets", "pet", "pettech"],
  science: ["science"],
  security: ["security", "cybersecurity", "cyber security", "cyber"],
  good_causes: ["social good", "social impact", "social enterprise", "tech for good"],
};

const PART: Readonly<Record<SectorKey, readonly string[]>> = {
  software: [
    "apps", "mobile apps", "web apps", "devtools", "dev tools", "developer tools", "no code", "low code", "open source", "api", "data", "big data", "analytics", "productivity", "automation", "infrastructure software", "cloud infrastructure",
    "data infrastructure", "digital infrastructure", "it infrastructure", "it services", "information technology", "crm", "erp", "martech", "marketing tech", "marketing technology", "adtech", "ad tech", "salestech", "sales tech",
    "legaltech", "legal tech", "regtech", "govtech", "gov tech",
  ],
  ai: ["deep learning", "gen ai", "genai", "llm", "nlp", "computer vision"],
  money: [
    "banking", "retail banking", "payments", "insurance", "home insurance", "insurtech", "insurance tech", "lending", "wealth", "wealthtech", "accounting", "tax", "crypto", "cryptocurrency", "web3", "web 3", "blockchain", "defi", "digital assets",
  ],
  health: [
    "medtech", "med tech", "medical", "medicine", "medical devices", "pharma", "pharmaceuticals", "pharmaceutical", "therapeutics", "diagnostics", "femtech", "fem tech", "clinic", "dental", "dentist", "dentistry", "hospital", "social care",
    "health it", "healthcare it", "elderly care", "care homes", "home care", "homecare", "age tech", "agetech", "longevity", "nutrition", "vitamins", "supplements", "physio", "physiotherapy", "therapy",
  ],
  food_drink: [
    "beverage", "non alcoholic", "alcohol free", "soft drinks", "energy drinks", "food delivery", "alcohol", "beer", "wine", "coffee", "tea", "bakery", "restaurant", "cafe", "cloud kitchen", "dark kitchen", "ghost kitchen", "fish and chips",
    "catering", "grocery", "snacks", "confectionery", "chocolate", "sugar free", "vegan", "vegetarian", "alternative protein", "alt protein", "plant based", "meal kits",
  ],
  home: ["cleaning products", "cleaning", "household goods", "home improvement", "furniture", "lighting", "interiors", "interior design", "home services", "plumbing", "kitchen", "kitchenware", "garden", "gardening", "diy", "home decor", "candles"],
  clothes: ["footwear", "shoes", "jewellery", "jewelry", "textiles", "luxury", "luxury goods", "menswear", "womenswear", "sportswear"],
  beauty: ["skincare", "skin care", "haircare", "hair care", "hairdresser", "barber", "personal care", "salon", "make up", "makeup", "grooming", "fragrance", "perfume"],
  shops: ["marketplace", "social commerce", "shopping", "point of sale"],
  travel: ["hotels", "holidays", "vacation", "leisure", "accommodation"],
  property: ["housing", "construction", "contech", "con tech", "built environment", "architecture", "smart buildings"],
  education: ["educational", "e learning", "elearning", "training", "schools", "tutoring", "university", "language learning"],
  work: ["hr", "hr tech", "hrtech", "human resources", "recruitment", "recruiting", "hiring", "gig economy", "workforce", "coworking", "staffing"],
  climate: [
    "clean energy", "green energy", "energy", "energytech", "energy transition", "energy efficiency", "renewables", "renewable energy", "solar", "battery", "energy storage", "sustainability", "sustainable", "environmental", "carbon", "carbon capture", "net zero", "decarbonisation", "decarbonization",
    "circular economy", "recycling", "oil and gas", "utilities", "biodiversity",
  ],
  transport: [
    "mobility", "micromobility", "logistics", "supply chain", "supplychain", "shipping", "freight", "last mile", "automotive", "autotech", "electric vehicles", "electric bikes", "ev", "aviation", "maritime", "drones", "cycling",
  ],
  farming: ["agricultural", "aquaculture", "forestry", "fishing"],
  making: [
    "industrial", "industrials", "industry 4 0", "robotics", "robots", "iot", "internet of things", "electronics", "consumer electronics", "semiconductors", "sensors", "3d printing", "advanced materials", "chemicals", "wearables", "photonics",
    "telecoms", "telecommunications", "materials and resources", "mining", "metals",
  ],
  games_media: [
    "games", "gaming", "video games", "mobile games", "mobile gaming", "esports", "e sports", "media", "digital media", "entertainment", "music", "film", "tv", "publishing", "podcasts", "creator economy", "social media", "social network", "ar vr", "vr", "virtual reality",
    "augmented reality", "metaverse", "creative industries", "photography",
  ],
  sport: ["fitness", "gym", "yoga", "pilates", "personal training", "personal trainer"],
  family: ["family tech", "families and children", "childcare", "baby", "babies", "babytech", "parents", "parenting", "parent tech", "toys"],
  pets: ["pet care", "pet food", "dog", "dog food", "dog grooming", "cat food", "animal health", "vet", "veterinary"],
  science: ["space tech", "spacetech", "quantum", "quantum computing", "nanotech", "nanotechnology", "genomics", "synthetic biology", "techbio", "university spinouts", "spinouts", "nuclear", "fusion"],
  security: ["infosec", "information security", "defence", "defense", "defencetech", "defensetech", "dual use", "public safety", "military"],
  good_causes: ["charity", "charities", "non profit", "nonprofit", "not for profit", "civic tech", "civictech", "philanthropy", "international development"],
};

const ALONE: Partial<Record<SectorKey, readonly string[]>> = {
  software: ["mobile", "cloud", "it", "collaboration", "workflow"],
  ai: ["agents", "ai agents"],
  money: ["money", "bank", "credit", "investing"],
  health: ["care", "ageing", "aging"],
  food_drink: ["spirits"],
  clothes: ["accessories"],
  beauty: ["hair"],
  shops: ["commerce"],
  travel: ["events"],
  property: ["facilities"],
  education: ["learning", "skills"],
  work: ["work", "jobs", "talent", "careers", "freelance"],
  climate: ["environment", "nature", "water", "waste", "wind", "reuse", "refills"],
  transport: ["delivery", "auto", "rail", "cars", "vehicles", "bikes"],
  farming: ["agri"],
  making: ["materials", "engineering", "packaging", "chips"],
  games_media: ["video", "news", "content", "creators", "ar", "art", "culture", "design"],
  sport: ["running", "outdoors"],
  family: ["family", "families"],
  science: ["space", "bio", "research"],
  security: ["identity", "fraud", "government"],
  good_causes: ["community", "inclusion", "accessibility", "disability"],
};

const EVERYDAY: readonly SectorKey[] = ["food_drink", "home", "clothes", "beauty", "shops", "travel", "games_media", "sport", "family", "pets"];
/** Everyday things that aren't made of software: nobody calls a bakery tech. */
const GOODS: readonly SectorKey[] = ["food_drink", "home", "clothes", "beauty", "sport", "family", "pets"];
const DEEP: readonly SectorKey[] = ["science", "ai", "making"];

/** Words that name two or three sectors at once. They count as a part of each. */
const SEVERAL: ReadonlyArray<readonly [readonly SectorKey[], readonly string[]]> = [
  [["travel", "food_drink"], ["hospitality"]],
  [["software", "games_media"], ["marketing", "advertising", "sales and marketing", "marketing and sales", "advertising and marketing"]],
  [["farming", "food_drink"], ["agrifood", "agri food", "agrifoodtech"]],
  [["health", "science"], ["biotech", "bio tech", "biotechnology", "life sciences"]],
  [["health", "sport", "beauty"], ["wellness", "wellbeing", "well being"]],
  [["transport", "science"], ["aerospace"]],
  [["good_causes", "climate"], ["social and environmental impact", "social environmental impact", "social and environmental"]],
  [["food_drink", "climate"], ["food waste"]],
  [["food_drink", "health"], ["healthy food", "healthy eating", "food and nutrition"]],
  [["money", "good_causes"], ["financial inclusion"]],
  [["home", "making"], ["smart home"]],
  [["making", "farming", "climate"], ["natural resources"]],
  [["games_media", "making"], ["communications", "communication services"]],
];

const TECH: readonly SectorKey[] = ["software", "ai", "money", "security", "making", "work"];
const others = (...of: ReadonlyArray<readonly SectorKey[]>) => SECTOR_KEYS.filter((k) => !of.some((ks) => ks.includes(k)));

/**
 * Words that cover many. `sectors`: those it plainly means, so they fit. `maybe`: those it can mean
 * too, so it never rules them out. Any other sector is ruled out by a list that says nothing else.
 * `leaves`: those a list that leaves it out ("no consumer") doesn't back.
 */
const WIDE: ReadonlyArray<{ sectors: readonly SectorKey[]; maybe: readonly SectorKey[]; leaves?: readonly SectorKey[]; words: readonly string[] }> = [
  {
    sectors: EVERYDAY,
    maybe: others(EVERYDAY),
    leaves: EVERYDAY,
    words: ["consumer", "b2c", "d2c", "dtc", "direct to consumer", "consumer goods", "consumer products", "consumer brands", "consumer tech", "consumer technology", "consumer services", "consumer internet", "consumer retail", "consumer discretionary", "lifestyle"],
  },
  {
    sectors: ["food_drink", "home", "beauty", "family", "pets"],
    maybe: ["health", "clothes", "shops", "farming"],
    leaves: ["food_drink", "home", "beauty", "family", "pets"],
    words: ["cpg", "consumer staples", "consumer packaged goods", "fmcg", "fast moving consumer goods"],
  },
  { sectors: TECH, maybe: others(TECH, GOODS), leaves: ["software", "ai"], words: ["technology", "tech", "digital", "internet", "tmt"] },
  { sectors: TECH, maybe: others(TECH, GOODS), words: ["b2b", "business to business", "enterprise", "business services"] },
  { sectors: TECH, maybe: others(TECH), words: ["tech enabled", "technology enabled", "tech enabled services", "tech enabled business"] },
  { sectors: DEEP, maybe: ["software", "health", "climate", "transport", "farming", "security"], leaves: DEEP, words: ["deep tech", "deeptech", "deep science", "frontier tech", "hard tech", "hardtech"] },
  { sectors: ["good_causes", "climate", "health", "education"], maybe: others(["good_causes", "climate", "health", "education"]), words: ["impact", "impact investing", "sustainable development"] },
];

/** Any sector, said in full: it holds whatever is named beside it ("Sector agnostic, mostly climate"). */
const ANY = [
  "any sector", "any industry", "all sectors", "all industries", "every sector", "agnostic", "sector agnostic", "industry agnostic", "generalist", "multi sector", "cross sector", "various sectors", "open to all", "no preference",
  "no sector preference", "no specific sector", "no sector focus", "no specific focus", "no particular focus", "no particular sector", "no set focus", "no focus", "not sector specific", "no restrictions",
];
/** Any sector in one everyday word, when the list names nothing else ("Everything except gambling"). */
const ANY_WEAK = ["any", "all", "every", "general", "generic", "various", "multiple", "diverse", "diversified", "broad", "everything", "anything", "open", "opportunistic", "mixed"];

/** What a list often leaves out and is none of the 24: "Anything but gambling" is any sector. Named by itself it is a word nobody here can place. */
const ELSEWHERE = ["gambling", "betting", "casinos", "tobacco", "vaping", "weapons", "firearms", "adult content", "adult entertainment", "pornography", "cannabis", "fossil fuels"];

/** Words that only say which ones of a sector, and never name another: "Generative AI", "Women's health", "Fashion brands". */
const KINDS = new Set(
  wordsIn(
    "generative applied advanced vertical horizontal modern emerging early next new gen generation innovative innovation global international local independent small medium large women female men male mental public private personal professional commercial " +
      "residential brands goods equipment devices supplies processing production management online premium organic natural ethical traditional specialist",
  ),
);

/** `leaves`: the sectors that leaving it out rules out. */
interface Names {
  sectors: readonly SectorKey[];
  as: "own" | "part" | "alone" | "wide";
  maybe?: readonly SectorKey[];
  leaves?: readonly SectorKey[];
}
type Means = Names | { any: "full" | "weak" };

const LEXICON = lexiconOf<Means>([
  ...SECTOR_KEYS.map((k) => [{ sectors: [k], as: "own" as const, leaves: [k] }, [SECTOR_LABEL[k], ...OWN[k]]] as const),
  ...SECTOR_KEYS.map((k) => [{ sectors: [k], as: "part" as const }, PART[k]] as const),
  ...SEVERAL.map(([sectors, words]) => [{ sectors, as: "part" as const }, words] as const),
  ...SECTOR_KEYS.map((k) => [{ sectors: [k], as: "alone" as const }, ALONE[k] ?? []] as const),
  // "Tools for brands" is no brand.
  [{ sectors: EVERYDAY, as: "alone" as const }, ["brands"]] as const,
  ...WIDE.map(({ words, ...wide }) => [{ ...wide, as: "wide" as const }, words] as const),
  [{ sectors: [], as: "part" as const }, ELSEWHERE] as const,
  [{ any: "full" as const }, ANY] as const,
  [{ any: "weak" as const }, ANY_WEAK] as const,
]);

type SectorHit = Hit<Names>;
const isPlain = (h: Hit<Means>) => "sectors" in h.means && (h.means.as === "own" || h.means.as === "part");

/**
 * What counts of what an item names. An everyday word counts only by itself. A wide one beside a
 * plain one, or in a bracket after it, only says more about it, unless "and" is between them:
 * "Consumer health" and "Health (B2B)" are Health, "Consumer and health" is both.
 */
function countedIn(item: Item<Means>): SectorHit[] {
  const plain = item.hits.some(isPlain);
  const about = !!item.of?.hits.some(isPlain);
  const counts = (h: SectorHit) => isPlain(h) || (h.means.as === "alone" ? standsAlone(item.words, h) : !about && (!plain || standsAlone(item.words, h)));
  return item.hits.filter((h): h is SectorHit => "sectors" in h.means).filter(counts);
}

const read = (value: string) => cellOf(value, (words) => phrasesIn(words, LEXICON));

/** The sectors a value names. */
export function readSectors(value: string): Said<SectorKey> {
  const { items, less } = read(value);
  const out = saying<SectorKey>((k) => SECTOR_LABEL[k]);
  let wide = false;
  for (const item of items) {
    const counted = countedIn(item);
    const known = allRead(item, (h) => !("sectors" in h.means) || h.means.as !== "alone" || counted.some((c) => c.from === h.from), KINDS);
    let named = false;
    for (const { means, from } of counted) {
      if (item.how[from] === "out") for (const k of means.leaves ?? []) out.not.add(k);
      if (item.how[from] === "unsure") for (const k of means.sectors) out.doubt.add(k);
      if (item.how[from] !== "in" || !means.sectors.length) continue;
      named = true;
      wide ||= means.as === "wide";
      // "Crypto fintech" is shown as the list has it, not as the whole sector.
      for (const k of means.sectors) out.names(k, item.text, means.as === "own" && known && !counted.some((c) => c.means.as === "part" && c.means.sectors.includes(k)));
      for (const k of means.maybe ?? []) out.maybe.add(k);
    }
    const any = item.hits.flatMap((h) => ("any" in h.means && item.how[h.from] === "in" ? [h.means.any] : []));
    out.rest(item, { named, read: known, any: any.includes("full") ? "full" : any.length ? "weak" : null });
  }
  return out.said({ less, narrowed: wide });
}

/** The sectors a brand's own category names ("Home refill delivery" is Home), in the order they come, at most `max`. Never one from a word that covers several. */
export function sectorsOf(category: string, max: number): SectorKey[] {
  const named = read(category).items.flatMap((item) => countedIn(item).filter((h) => item.how[h.from] === "in" && h.means.as !== "wide" && h.means.sectors.length === 1));
  return [...new Set(named.map((h) => h.means.sectors[0]!))].slice(0, max);
}
