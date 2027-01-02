import { nameKey } from "@/lib/audience/fieldMatch";
import { countryCodes, countryName } from "./countries";
import { allRead, cellOf, JOINS, lexiconOf, phrasesIn, saying, type Hit, type Item, type Lexicon, type Said } from "./phrases";

/**
 * The places an investor's list names (RAISE_BRIEF_ENABLED), as countries: by name ("United
 * Kingdom", "UK", "Austin, TX", "Leeds"), by a part of the world that holds many ("Europe", "DACH"),
 * or anywhere ("Global"). It says where a firm invests, or where it is based. Code only, no AI: a
 * place it doesn't know is unread. Pure.
 *
 * The cities are the ones investors' lists hold most, and only those with one likely country.
 */

const of = (codes: string) => codes.split(" ");
const less = (from: readonly string[], codes: string) => from.filter((c) => !of(codes).includes(c));
const EU = of("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE");
const NORDIC = of("DK FI IS NO SE");
const BALTIC = of("EE LV LT");
const EASTERN = of("AL BY BA BG HR CZ EE HU XK LV LT MD ME MK PL RO RS SK SI UA");
const EUROPE = [...new Set([...EU, ...NORDIC, ...EASTERN, ...of("GB CH LI MC AD SM GI GG JE IM FO TR")])];
const GULF = of("AE BH KW OM QA SA");
const MIDDLE_EAST = [...GULF, ...of("IL JO LB IQ IR PS SY YE TR")];
const NORTH_AFRICA = of("DZ EG LY MA TN");
const SUB_SAHARAN = of("AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ GQ ER SZ ET GA GM GH GN GW KE LS LR MG MW ML MR MU MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG UG ZM ZW");
const AFRICA = [...NORTH_AFRICA, ...SUB_SAHARAN];
const SOUTH_EAST_ASIA = of("BN KH ID LA MY MM PH SG TH TL VN");
const SOUTH_ASIA = of("AF BD BT IN MV NP PK LK");
const ASIA = [...SOUTH_EAST_ASIA, ...SOUTH_ASIA, ...of("CN HK JP KZ KG KR MO MN TW TJ TM UZ GE AM AZ")];
const OCEANIA = of("AU NZ FJ PG SB VU WS TO");
const CENTRAL_AMERICA = of("BZ CR SV GT HN NI PA");
const CARIBBEAN = of("AG BB BS CU DM DO GD HT JM KN KY LC PR TT VC VG VI");
const SOUTH_AMERICA = of("AR BO BR CL CO EC GY PY PE SR UY VE");
const LATIN_AMERICA = ["MX", ...CENTRAL_AMERICA, ...CARIBBEAN, ...SOUTH_AMERICA];
const AMERICAS = ["US", "CA", ...LATIN_AMERICA];

/** Parts of the world: how each is shown, the words lists use for it, the countries in it, and those some lists mean by it too, which it never rules out. */
const REGIONS: ReadonlyArray<readonly [string, readonly string[], readonly string[], (readonly string[])?]> = [
  ["Europe", ["european", "pan european", "europe and israel"], EUROPE],
  // Some lists write EU for Europe.
  ["EU", ["european union", "eea"], EU, EUROPE],
  ["Western Europe", [], of("AT BE CH DE ES FR GB IE IT LI LU MC NL PT"), EUROPE],
  ["Continental Europe", ["mainland europe"], less(EUROPE, "GB IE IM GG JE GI")],
  ["Central Europe", [], of("AT CH CZ DE HU LI PL SI SK"), EUROPE],
  ["Eastern Europe", ["cee", "central and eastern europe", "central eastern europe"], EASTERN, of("AT DE GR CY TR GE AM AZ")],
  ["Northern Europe", [], of("GB IE DK FI IS NO SE EE LV LT"), of("DE NL BE PL")],
  ["Southern Europe", [], of("ES PT IT GR MT CY HR SI"), of("FR TR RS BA ME AL MK BG RO")],
  ["UK and Ireland", ["uki", "ireland and uk", "british isles"], ["GB", "IE"]],
  ["Nordics", ["nordic", "nordic countries", "scandinavia", "scandinavian"], NORDIC],
  ["Baltics", ["baltic", "baltic states"], BALTIC],
  ["DACH", ["dach region", "german speaking"], of("DE AT CH")],
  ["Benelux", [], of("BE NL LU")],
  ["EMEA", ["europe middle east and africa"], [...EUROPE, ...MIDDLE_EAST, ...AFRICA]],
  ["Middle East", [], MIDDLE_EAST, ["EG"]],
  ["Middle East and North Africa", ["mena"], [...MIDDLE_EAST, ...NORTH_AFRICA]],
  ["Gulf", ["gcc"], GULF],
  ["North Africa", [], NORTH_AFRICA],
  ["Sub-Saharan Africa", [], SUB_SAHARAN],
  ["Africa", ["african"], AFRICA],
  ["North America", ["north american", "n america", "us and canada", "usa and canada"], ["US", "CA"], ["MX"]],
  ["Americas", ["the americas", "north and south america", "n and s america"], AMERICAS],
  ["Latin America", ["latam", "latin american"], LATIN_AMERICA],
  ["Central America", ["c america"], CENTRAL_AMERICA, ["MX"]],
  ["South America", ["s america"], SOUTH_AMERICA],
  ["Caribbean", [], CARIBBEAN],
  ["Asia", ["asian"], ASIA, MIDDLE_EAST],
  ["Southeast Asia", ["south east asia", "se asia", "asean"], SOUTH_EAST_ASIA],
  ["South Asia", [], SOUTH_ASIA],
  ["East Asia", [], of("CN HK JP KR MO MN TW")],
  ["Asia Pacific", ["apac"], [...ASIA, ...OCEANIA]],
  ["Australia and New Zealand", ["anz", "australasia"], ["AU", "NZ"]],
  ["Oceania", [], OCEANIA],
];

/** Words that say the whole world by themselves. */
const ANYWHERE = [
  "global", "globally", "worldwide", "world wide", "the world", "any country", "all countries", "every country", "agnostic", "location agnostic", "geography agnostic", "geographically agnostic", "geo agnostic", "country agnostic",
  "region agnostic", "no preference", "no restrictions",
];
/** And those that do only when the list names no place: "anywhere in the UK" is the UK. */
const ANYWHERE_WEAK = ["any", "all", "every", "anywhere", "everywhere", "open", "multiple", "various"];
/** And beside a place they open the list up: "UK and international". */
const ABROAD = ["international", "internationally", "overseas", "abroad"];
/** Parts of the world nobody could list the countries of. */
const UNLISTED = ["global south", "global north"];

/** Other names a country has. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  GB: ["uk", "gbr", "great britain", "britain", "british"], US: ["us", "usa", "united states of america", "america", "american", "the states"], AE: ["uae", "emirates"], NL: ["netherlands", "the netherlands", "holland", "dutch"],
  CZ: ["czech republic", "czechia"], KR: ["south korea", "korea", "republic of korea"], IE: ["republic of ireland", "roi", "eire", "irish"], DE: ["german", "deutschland"], FR: ["french"], ES: ["spanish", "espana"], IT: ["italian", "italia"],
  CH: ["swiss"], TR: ["turkiye", "turkey"], RU: ["russian federation"], CN: ["prc", "mainland china"], HK: ["hong kong sar"], VN: ["viet nam"], CA: ["canadian"], IN: ["indian"], IL: ["israeli"], AU: ["australian"], SA: ["ksa"],
};
/** Parts of a country, by the names lists give them. */
const PARTS: Readonly<Record<string, readonly string[]>> = {
  GB: ["england", "english", "scotland", "scottish", "wales", "welsh", "northern ireland", "n ireland", "greater london"],
  US: ["new england", "midwest", "mid west", "east coast", "west coast", "pacific northwest"],
};

/** States and provinces, by name and by the letters after a city. */
const US_STATES =
  "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming|DC District of Columbia";
const CA_PROVINCES = "ON Ontario|BC British Columbia|QC Quebec|AB Alberta|MB Manitoba|SK Saskatchewan|NS Nova Scotia|NB New Brunswick";
const AU_STATES = "NSW New South Wales|VIC Victoria|QLD Queensland|WA Western Australia|SA South Australia|TAS Tasmania|ACT Australian Capital Territory";
const split = (s: string) => s.split("|").map((x) => [x.slice(0, x.indexOf(" ")), x.slice(x.indexOf(" ") + 1)] as const);
const STATES: ReadonlyArray<{ country: string; code: string; name: string }> = [
  ...split(US_STATES).map(([code, name]) => ({ country: "US", code, name })),
  ...split(CA_PROVINCES).map(([code, name]) => ({ country: "CA", code, name })),
  ...split(AU_STATES).map(([code, name]) => ({ country: "AU", code, name })),
];
/** The first country to have a code keeps it: WA by itself is Washington. */
const STATE_CODES = new Map([...STATES].reverse().map((s) => [s.code, s.country]));
/** Each country's own, for the letters after a city in it: Perth, WA. India's are read only there. */
const CODES_IN = new Map<string, ReadonlySet<string>>([
  ...["US", "CA", "AU"].map((c) => [c, new Set(STATES.filter((s) => s.country === c).map((s) => s.code))] as const),
  ["IN", new Set(of("AP DL GJ HR KA KL MH PB RJ TG TN TS UP WB"))],
]);
/** Letters that are a city's as often as a state's: "London, NY" is two places. */
const CITY_CODES: Readonly<Record<string, string>> = { NY: "US", DC: "US" };
/** Letters that are the country's as often as the state's after a city nobody knows: Germany, India and Israel. After one, any others are the state's: "Boise, ID". */
const EITHER = new Set(["DE", "IN", "IL"]);

const CITIES: Readonly<Record<string, string>> = {
  GB: "London|Manchester|Birmingham|Leeds|Bristol|Edinburgh|Glasgow|Aberdeen|Dundee|Cardiff|Swansea|Belfast|Liverpool|Newcastle|Newcastle upon Tyne|Sheffield|Nottingham|Leicester|Coventry|Oxford|Brighton|Southampton|Exeter|York|Milton Keynes",
  US: "New York|New York City|NYC|Brooklyn|San Francisco|San Francisco Bay Area|Bay Area|Silicon Valley|SF|Palo Alto|Menlo Park|Mountain View|Redwood City|Los Angeles|Santa Monica|San Diego|Seattle|Boston|Austin|Chicago|Miami|Denver|Boulder|Atlanta|Dallas|Houston|Washington DC|Philadelphia|Pittsburgh|Salt Lake City|Nashville|Detroit|Minneapolis|Phoenix|Las Vegas|Raleigh|Washington",
  IE: "Dublin|Cork|Galway|Limerick", FR: "Paris|Lyon|Marseille|Toulouse|Bordeaux|Nantes|Lille|Grenoble", DE: "Berlin|Munich|Munchen|Hamburg|Frankfurt|Cologne|Koln|Dusseldorf|Stuttgart|Leipzig", NL: "Amsterdam|Rotterdam|Utrecht|Eindhoven|The Hague",
  BE: "Brussels|Antwerp|Ghent|Leuven", ES: "Madrid|Barcelona|Valencia|Malaga|Bilbao|Seville", PT: "Lisbon|Lisboa|Porto", IT: "Milan|Milano|Rome|Roma|Turin|Bologna", CH: "Zurich|Geneva|Basel|Lausanne|Zug", AT: "Vienna|Wien", SE: "Stockholm|Gothenburg|Malmo",
  DK: "Copenhagen|Aarhus", NO: "Oslo|Bergen", FI: "Helsinki|Espoo", IS: "Reykjavik", EE: "Tallinn|Tartu", LV: "Riga", LT: "Vilnius|Kaunas", PL: "Warsaw|Krakow|Wroclaw", CZ: "Prague|Brno", HU: "Budapest", RO: "Bucharest|Cluj", BG: "Sofia", GR: "Athens",
  RS: "Belgrade", HR: "Zagreb", SI: "Ljubljana", SK: "Bratislava", UA: "Kyiv|Kiev|Lviv", TR: "Istanbul|Ankara", IL: "Tel Aviv|Jerusalem|Herzliya", AE: "Dubai|Abu Dhabi", SA: "Riyadh|Jeddah", QA: "Doha", EG: "Cairo", MA: "Casablanca", NG: "Lagos|Abuja",
  KE: "Nairobi", GH: "Accra", ZA: "Cape Town|Johannesburg", IN: "Bangalore|Bengaluru|Mumbai|Delhi|New Delhi|Gurgaon|Gurugram|Noida|Hyderabad|Chennai|Pune|Kolkata|Ahmedabad", PK: "Karachi|Lahore", BD: "Dhaka", CN: "Beijing|Shanghai|Shenzhen|Guangzhou|Hangzhou",
  TW: "Taipei", JP: "Tokyo|Osaka|Kyoto", KR: "Seoul", ID: "Jakarta", MY: "Kuala Lumpur", TH: "Bangkok", PH: "Manila", VN: "Ho Chi Minh City|Hanoi", AU: "Sydney|Melbourne|Brisbane|Perth|Adelaide|Canberra", NZ: "Auckland|Wellington|Christchurch",
  CA: "Toronto|Vancouver|Montreal|Ottawa|Calgary|Edmonton", MX: "Mexico City|Guadalajara|Monterrey", BR: "Sao Paulo|Rio de Janeiro|Belo Horizonte", AR: "Buenos Aires", CL: "Santiago", CO: "Bogota|Medellin", PE: "Lima", UY: "Montevideo",
};

type Place = { as: "country" | "part" | "state" | "city"; country: string } | { as: "region"; label: string; countries: readonly string[]; maybe: readonly string[] };
type Means = Place | { as: "code"; code: string } | { as: "unlisted" } | { any: "full" | "weak"; abroad?: true };

let lexicon: Lexicon<Means> | null = null;
/** Every place's words. Put together once, the first time a list is read. */
const placeWords = (): Lexicon<Means> =>
  (lexicon ??= lexiconOf<Means>([
    ...REGIONS.map(([label, words, countries, maybe = []]) => [{ as: "region" as const, label, countries, maybe }, [label, ...words]] as const),
    [{ as: "unlisted" as const }, UNLISTED] as const,
    ...[...countryCodes()].map((country) => [{ as: "country" as const, country }, [countryName(country)!, ...(ALSO[country] ?? [])]] as const),
    ...Object.entries(PARTS).map(([country, names]) => [{ as: "part" as const, country }, names] as const),
    ...Object.entries(CITIES).map(([country, names]) => [{ as: "city" as const, country }, names.split("|")] as const),
    ...STATES.map((s) => [{ as: "state" as const, country: s.country }, [s.name]] as const),
    [{ any: "full" as const }, ANYWHERE] as const,
    [{ any: "weak" as const }, ANYWHERE_WEAK] as const,
    [{ any: "weak" as const, abroad: true as const }, ABROAD] as const,
  ]));

const keys = (words: string) => new Set(words.split(" ").map(nameKey));
/** Before a place, a part of it: "North London", "Northern Italy". Nobody can list the countries in "East Africa" from Africa's. */
const SIDES = keys("north south east west northern southern eastern western northeast northwest southeast southwest central greater upstate");
/** Words that add nothing to a place. */
const PLACE_WORDS = keys("nationwide national wide pan whole entire over regional area metro county co province town office headquarters headquartered");

const isCountry = (code: string) => countryCodes().has(code);
const isCode = (raw: string | undefined): raw is string => /^[A-Z]{2,3}$/.test(raw ?? "") && (isCountry(raw!) || STATE_CODES.has(raw!));

/** What an item's words name. Capitals that nothing but "and" or another place is beside are a country's or a state's letters: "UK, DE", "Australia & NZ". */
function placesIn(words: readonly string[], raw: readonly string[]): Hit<Means>[] {
  const found = phrasesIn(words, placeWords()).map((h): Hit<Means> => {
    if ("any" in h.means) return h;
    // "North West England", "North of England".
    const side = (i: number): number => (SIDES.has(words[i - 1] ?? "") ? side(i - 1) : words[i - 1] === "of" && SIDES.has(words[i - 2] ?? "") ? side(i - 2) : i);
    const from = side(h.from);
    return from === h.from ? h : { means: "country" in h.means ? { as: "part", country: h.means.country } : { as: "unlisted" }, from, to: h.to };
  });
  const named = (i: number) => found.some((h) => i >= h.from && i < h.to);
  const beside = (i: number) => words[i] === undefined || JOINS.has(words[i]) || named(i) || isCode(raw[i]);
  const codes = raw.flatMap((r, i) => (isCode(r) && !named(i) && beside(i - 1) && beside(i + 1) ? [{ means: { as: "code" as const, code: r }, from: i, to: i + 1 }] : []));
  return [...found, ...codes].sort((a, b) => a.from - b.from);
}

export interface PlaceOptions {
  /** What the column says it holds, for letters that are a state's and a country's: CA. */
  heading?: "state" | "country" | null;
  /** It holds one place, so "London, Ontario" is a city and where it is, and not two places. */
  one?: boolean;
}

/** What the letters in a list say, by the city before them ("" for one nobody knows), the country they are in brackets after, and the other places on the list. */
function codeReader(items: ReadonlyArray<Item<Means>>, heading: PlaceOptions["heading"]) {
  const kinds = new Set<"state" | "country">();
  for (const { means: m } of items.flatMap((item) => item.hits)) {
    if ("any" in m || (m.as === "code" && m.code === "NA")) continue;
    if (m.as === "code" ? isCountry(m.code) && !STATE_CODES.has(m.code) : m.as === "country" || m.as === "region") kinds.add("country");
    if (m.as === "code" ? !isCountry(m.code) : m.as === "state") kinds.add("state");
  }
  const among = heading ?? (kinds.size === 1 ? [...kinds][0]! : null);
  return (code: string, city: string | null, inside: string | null): Place | null => {
    // Beside other places it is North America. By itself it says there is nothing to say as often. Never Namibia.
    if (code === "NA") return kinds.size && heading !== "state" ? { as: "region", label: "North America", countries: ["US", "CA"], maybe: ["MX"] } : null;
    if (code === city) return { as: "country", country: code };
    const home = city || inside;
    if (home && CODES_IN.get(home)?.has(code)) return { as: "state", country: home };
    if (CITY_CODES[code] && city !== "" && heading !== "country") return { as: "city", country: CITY_CODES[code] };
    const state = STATE_CODES.get(code);
    if (state && (!isCountry(code) || city || (city === "" && !EITHER.has(code)) || among === "state")) return { as: "state", country: state };
    return isCountry(code) && (!state || among === "country") ? { as: "country", country: code } : null;
  };
}

/** The country of an item that is one city, "" for a place nobody knows, or null for anything else. */
function cityIn(item: Item<Means> | undefined): string | null {
  if (!item?.text) return null;
  const [h, ...more] = item.hits;
  return !h ? "" : !more.length && "as" in h.means && h.means.as === "city" ? h.means.country : null;
}

/** The countries a value names, each with the words to show for it. */
export function readPlaces(value: string, { heading = null, one = false }: PlaceOptions = {}): Said<string> {
  const { items, less } = cellOf(value, placesIn);
  const codeOf = codeReader(items, heading);
  const out = saying<string>((c) => countryName(c) ?? c);
  const placeOf = ({ means: m }: Hit<Means>, city: string | null, of: Item<Means> | null): Place | null => {
    if ("any" in m || m.as === "unlisted") return null;
    const around = of?.hits[0]?.means;
    if (m.as === "code") return codeOf(m.code, city, around && "country" in around ? around.country : null);
    return heading === "state" && m.as === "country" && m.country === "GE" ? { as: "state", country: "US" } : m;
  };

  // A city and the state after it are one place, "Austin, TX", so the city's item is read with the state's. Letters after a city say which one it is: "Paris, TX".
  const cityOf = new Map<Item<Means>, Item<Means>>();
  items.forEach((item, i) => {
    const [before, h] = [items[i - 1], item.hits[0]];
    const city = item.after === "," || item.after === "(" ? cityIn(before) : null;
    if (city === null || !before || h?.from !== 0) return;
    const place = placeOf(h, city, item.of);
    if (place?.as === "state" && (one || !city || city === place.country || (h.means as { as?: string }).as === "code")) cityOf.set(item, before);
    if (place?.as === "country" && one && city && city !== place.country) cityOf.set(item, before);
  });
  const withState = new Set(cityOf.values());

  items.forEach((item, i) => {
    if (withState.has(item)) return;
    const city = cityOf.get(item);
    let [named, known] = [false, allRead(item, (h) => !("abroad" in h.means), PLACE_WORDS)];
    for (const h of item.hits) {
      if ("any" in h.means) continue;
      const place = placeOf(h, h.from ? null : city || item.after === "," || item.after === "(" ? cityIn(city ?? items[i - 1]) : null, item.of);
      if (item.how[h.from] === "unsure") {
        for (const c of !place ? [] : place.as === "region" ? place.countries : [place.country]) out.doubt.add(c);
      } else if (!place) {
        [named, known] = [true, false];
      } else if (item.how[h.from] === "out") {
        // Only by its own name: "UK (outside London)" is still the UK.
        for (const c of place.as === "region" ? place.countries : place.as === "country" ? [place.country] : []) out.not.add(c);
      } else if (place.as === "region") {
        named = true;
        for (const c of place.countries) out.names(c, place.label, false);
        for (const c of place.maybe) out.maybe.add(c);
      } else {
        named = true;
        out.names(place.country, city && !h.from ? `${city.text}, ${item.text}` : item.text, place.as === "country");
      }
    }
    const any = item.hits.flatMap((h) => ("any" in h.means && item.how[h.from] === "in" ? [h.means.any] : []));
    out.rest(item, { named, read: known, any: any.includes("full") ? "full" : any.length ? "weak" : null });
  });
  return out.said({ less });
}
