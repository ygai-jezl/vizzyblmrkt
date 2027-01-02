import { dayInEnglish } from "@/lib/raise/docs/english";
import { FIND_MESSAGES, inSentence } from "@/lib/raise/find/words";
import { BRIEF_LIMITS, type BriefRound, type BriefStage, type RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import { moneyWords } from "./cheques";
import { ROUND_LABEL, SECTOR_LABEL, withThe } from "./labels";
import { deciding, HAS_TO, type Check, type Checks, type FilterKey, type Sorted } from "./match";
import type { FirmLine } from "./read";

/**
 * Find investors' own page on People, Investors (RAISE_BRIEF_ENABLED): what the brand is raising, the
 * firms on its lists that fit, and the ways to add more. Words it shares with the board and a
 * connected tool stay in find/words.ts. Pure and client safe; the help page quotes them. House style
 * (src/lib/content/writingRules.ts): no dashes as punctuation, none of the AI tells.
 */

const count = (n: number) => n.toLocaleString("en-GB");
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const either = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`);
const both = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

export const BRIEF_WORDS = {
  back: "Back to the board",
  raising: "What you're raising",
  change: "Change",
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  round: "Round",
  amount: "How much",
  currency: "Currency",
  sectors: "What you do",
  firstSector: "Pick what you do",
  anotherSector: "Add another",
  upTo: `Up to ${BRIEF_LIMITS.sectors}`,
  country: "Country",
  pickCountry: "Pick a country",
  stage: "Where you are",
  lists: "From your lists",
  addFirst: "Add investors to look through",
  moreWays: "More ways to add investors",
  /** Under the ways to add them: why a firm on a list may not be here. */
  needsSite: "Each firm needs a web address. You can paste a list again: nothing is added twice.",
  programme: "Apply to a programme",
  saveFirst: "Save what you're raising to see which of them fit.",
  leaveOut: "Press one to leave it out",
  seeBoard: "See where they are on the board",
  onlyFits: "Show only the ones that fit",
  nobodyOnly: "Only firms with nobody on the board",
  everyoneHas: "Every firm here has someone on the board.",
  nobodyThere: "You have nobody there yet.",
  addPerson: "Add a person",
  partial: "Some firms couldn't be read, so a few may be missing here.",
  /** Beside each way to add investors, on a brand with none. */
  pasteWay: "From Google Sheets, Excel or a CSV, 50 rows at a time",
  publicWay: "Copy 10 to 30 that suit you from a free directory",
  toolWay: "From the tool you connected",
} as const;

export const ROUND_HINT: Readonly<Record<BriefRound, string | null>> = { pre_seed: "an idea or a first version", seed: "first customers", series_a: "growing fast", later: null };
export const STAGE_LABEL: Readonly<Record<BriefStage, string>> = { idea: "Still an idea", running: "Up and running" };

/** Beside an answer YouGrow filled in, where it came from. */
export const BRIEF_FROM = { round: "From your investor deck", sectors: "From your brand map", country: "From your time zone", stage: "From About your business" } as const;

/** What each answer still needs before it can be saved. */
export const BRIEF_NEEDS = {
  round: "Pick a round.",
  amount: `Type the whole amount, such as 250,000. It can be from ${count(BRIEF_LIMITS.amountMin)} to ${count(BRIEF_LIMITS.amountMax)}.`,
  sectors: "Pick at least one thing you do.",
  country: "Pick your country.",
  stage: "Pick where you are.",
} as const;
export type BriefNeed = keyof typeof BRIEF_NEEDS;
/** Under an amount in a currency nobody can pick here. */
export const notOffered = (currency: string) => `${currency} isn't on the list of currencies. Type the amount in one that is.`;

/** Why it didn't load or save, by code. */
export const BRIEF_MESSAGES = {
  forbidden: "Only admins can change what you're raising.",
  invalid_input: "Check each answer, then save again.",
  not_set_up: FIND_MESSAGES.not_set_up,
  slow_down: "That's a lot of changes at once. Wait a while, then save again.",
  failed: "That didn't save. Try again.",
  brief_not_loaded: "What you're raising didn't load.",
  firms_not_loaded: "Your lists didn't load.",
  tools_not_loaded: "Tools that find investors didn't load. Refresh the page to try again.",
} as const;
export function briefErrorText(data: unknown): string {
  const { error } = (data ?? {}) as { error?: unknown };
  return typeof error === "string" && Object.hasOwn(BRIEF_MESSAGES, error) ? BRIEF_MESSAGES[error as keyof typeof BRIEF_MESSAGES] : BRIEF_MESSAGES.failed;
}

/** The answers on one line: "Pre-seed, £250,000 · Home · United Kingdom · still an idea". `country`: its name. */
export const savedLine = (a: RaiseBriefAnswers, country: string): string =>
  [`${ROUND_LABEL[a.round]}, ${moneyWords(a.amount, a.currency)}`, a.sectors.map((s) => SECTOR_LABEL[s]).join(", "), country, STAGE_LABEL[a.stage].toLowerCase()].join(" · ");

/** Take a sector off: read out, as its button shows only the sector. */
export const takeOff = (sector: string) => `Take off ${sector}`;

export const firmsCount = (n: number) => `${count(n)} ${plural(n, "firm", "firms")}`;

/** A filter as its button says it. */
export function filterLabel(key: FilterKey, a: RaiseBriefAnswers, country: string): string {
  if (key === "round") return ROUND_LABEL[a.round];
  if (key === "sector") return either(a.sectors.map((s) => SECTOR_LABEL[s]));
  if (key === "country") return country;
  return key === "cheque" ? `Cheques that suit ${moneyWords(a.amount, a.currency)}` : "Backs ideas";
}
/** And after "Without". */
function withoutLabel(key: FilterKey, a: RaiseBriefAnswers, country: string): string {
  if (key === "country") return withThe(country);
  return key === "cheque" ? "the cheque size" : key === "idea" ? "backing ideas" : filterLabel(key, a, country);
}

/** "2 match". */
export const matchLine = (n: number) => `${count(n)} ${plural(n, "matches", "match")}`;
/** Those that fit and somebody has written to: under the ones that match, or in their place. */
export const writtenLine = (n: number) => `You've written to ${count(n)} more that ${plural(n, "fits", "fit")}.`;
export const allWritten = (n: number) => (n === 1 ? "You've written to the only one that fits." : `You've written to all ${count(n)} that fit.`);

/** When nothing fits: "None of your 24 firms fit all of this. Without Home, 6 do." */
export function noneFit(n: number, without: Sorted<unknown>["without"], a: RaiseBriefAnswers, country: string): string {
  const said = n === 1 ? "Your one firm doesn't fit all of this." : `None of your ${count(n)} firms fit all of this.`;
  if (!without) return `${said} Leave a filter out, or add more investors.`;
  const left = `Without ${withoutLabel(without.filter, a, country)}`;
  return `${said} ${n === 1 ? `${left}, it does.` : `${left}, ${count(without.fit)} ${plural(without.fit, "does", "do")}.`}`;
}

/** A firm whose list does say something beside one of `keys`, only nothing that tells whether it fits. */
export const inOtherWords = (f: { checks: Checks }, keys: readonly FilterKey[]): boolean => keys.some((k) => f.checks[k]?.verdict === "unknown" && f.checks[k]?.says !== null);

/** When no firm can be told by its rounds or its sectors. `said`: a list has words for them, only none that tell. */
export function silentLine(n: number, said: boolean): string {
  const [these, they] = n === 1 ? ["this firm", "it backs"] : [`these ${count(n)} firms`, "they back"];
  // Pasting again never changes a value that is there.
  if (said) return `YouGrow can't tell which rounds or sectors ${these} ${plural(n, "backs", "back")}. On ${plural(n, "its", "each firm's")} page in Companies, use words such as Pre-seed, Health or Home.`;
  return `T${these.slice(1)} ${plural(n, "doesn't", "don't")} say which rounds or sectors ${they}. Paste ${n === 1 ? "it with its web address" : "them with their web addresses"} and Stage, Sector and Country columns. Nothing already there changes.`;
}

/** Those not among the matches: "15 don't fit. 7 don't say which rounds or sectors they back." `on`: the filters in use. */
export function restLine(n: { out: number; unsaid: number; unread: number }, on: readonly FilterKey[]): string {
  const quiet = n.unsaid - n.unread;
  const asked = either([...(on.includes("round") ? ["rounds"] : []), ...(on.includes("sector") ? ["sectors"] : [])]);
  return [
    n.out ? `${count(n.out)} ${plural(n.out, "doesn't", "don't")} fit.` : null,
    quiet ? `${count(quiet)} ${plural(quiet, "doesn't", "don't")} say ${asked ? `which ${asked} ${plural(quiet, "it backs", "they back")}` : "enough to tell"}.` : null,
    n.unread ? `From the words on your lists, YouGrow can't tell if ${count(n.unread)} ${plural(n.unread, "other fits", "others fit")}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/** The line over the firms that fit, or what stands in their place, and the line about the others. `on`: the filters in use. */
export function listLines(sorted: Sorted<Pick<FirmLine, "checks" | "hides">>, a: RaiseBriefAnswers, country: string, on: readonly FilterKey[]): { said: string; rest: string } {
  const { matches, written, unsaid, out, silent, without } = sorted;
  const all = matches.length + written.length + unsaid.length + out.length;
  // One firm in words of its own doesn't send anyone to the pages of all the others.
  if (silent) return { said: silentLine(all, unsaid.filter((f) => inOtherWords(f, HAS_TO)).length * 2 >= unsaid.length), rest: "" };
  const others = restLine({ out: out.length, unsaid: unsaid.length, unread: unsaid.filter((f) => f.hides || inOtherWords(f, deciding(on))).length }, on);
  if (!matches.length) return { said: written.length ? allWritten(written.length) : noneFit(all, without, a, country), rest: others };
  return { said: matchLine(matches.length), rest: [written.length ? writtenLine(written.length) : "", others].filter(Boolean).join(" ") };
}

/** More investors than the page looks at. */
export const newestOnly = (total: number, shown: number) => `You have ${count(total)} investors. This looks at the newest ${count(shown)}.`;

export const seeAll = (n: number) => `See all ${count(n)}`;
/** The firms under See all, in groups. */
export const GROUP_WORDS = { matches: "They fit", written: "You've written to them", unsaid: "YouGrow can't tell", out: "They don't fit" } as const;

/** The kinds of investor a sentence can name. Any other is shown in the list's own words. */
const KINDS: ReadonlyArray<readonly [string, RegExp]> = [
  ["a fund", /^((micro|seed|pre seed|early stage) )?(vcs?|venture( capital(ist)?s?)?|funds?)( (firm|fund)s?)?$/],
  ["an angel group", /^((business )?angels? (investor )?(group|network|syndicate|club)|syndicate)s?$/],
  ["an angel", /^(business )?angels?( investors?)?$/],
  ["an accelerator", /^accelerators?$/],
  ["an incubator", /^incubators?$/],
  ["a family office", /^family offices?$/],
  ["a private equity firm", /^(pe|private equity)( (firm|fund)s?)?$/],
];
const kindWords = (kind: string): string => KINDS.find(([, re]) => re.test(kind.toLowerCase().replace(/[^a-z]+/g, " ").trim()))?.[0] ?? kind;

/** Words a list has for no place in particular. */
const NO_PLACE = /^(remote|global|worldwide|anywhere|international|online|virtual|various|multiple|none|n\/?a|tbc|tbd|unknown|[\p{P}\p{S}\s]*)$/iu;

/** A day as the browser's own clock has it: "4 Jan", with the year outside this one. */
function dayHere(iso: string | null, now: Date): string {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return "";
  const here = (d: Date) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  return dayInEnglish(here(at).toISOString(), here(now));
}

/** How a firm came to Companies: "from an event list, 4 Jan". What a tool found already says its day. */
function fromWords({ from, addedAt }: Pick<FirmLine, "from" | "addedAt">, now: Date): string {
  if (from?.via === "tool" && from.source) return `from ${from.source}`;
  const day = dayHere(addedAt, now);
  const how =
    from?.via === "paste"
      ? `from ${from.source ? inSentence(from.source) : "a pasted list"}`
      : from && from.via !== "tool"
        ? "added by hand"
        : "";
  if (!how) return day && `added ${day}`;
  return day ? `${how}, ${day}` : how;
}

/** Beside a firm's name: "a fund in Leeds · from an event list, 4 Jan". */
export function firmLine(f: Pick<FirmLine, "kind" | "where" | "from" | "addedAt">, now: Date): string {
  const place = f.where && !NO_PLACE.test(f.where) ? `in ${withThe(f.where)}` : null;
  return [[f.kind && kindWords(f.kind), place].filter(Boolean).join(" "), fromWords(f, now)].filter(Boolean).join(" · ");
}

const NOT_KNOWN: Readonly<Record<FilterKey, string>> = { round: "Rounds not known", sector: "Sectors not known", country: "Country not known", cheque: "Cheque not known", idea: "" };
/** Read out after a chip's words, as how it fits is otherwise only a mark. */
export const VERDICT_WORDS = { fits: "fits", out: "doesn't fit", unknown: "can't tell if it fits" } as const;

/** What a firm's list says beside one filter. Only one in use says that it isn't known, and never who might not back ideas. */
export const chipWords = (key: FilterKey, check: Check | undefined, inUse: boolean): string | null => check?.says ?? ((inUse && NOT_KNOWN[key]) || null);

/** Where a firm stands with someone there: `atStage` is a stage that doesn't say whether they've been written to. */
export const notWritten = (name: string) => `${name}. Nobody has written to them yet.`;
export const atStage = (name: string, stage: string) => `${name} is on the board, in ${stage}.`;
export const onBoardAt = (stage: string) => `On the board, in ${stage}.`;
export function inPeople(names: readonly string[], more: number): string {
  const who = both(more ? [...names, `${count(more)} more`] : names);
  return `${who} ${names.length + more === 1 ? "is" : "are"} in People, but not on the board.`;
}

/** What Vizzy says about these lists in chat, where the page's own words name someone or show a button. */
export const LISTS_AGENT = {
  noBoard: "This brand has no investor board, so there are no investors to look through.",
  saveFirst: `${BRIEF_WORDS.raising} isn't saved yet, so I can't say which investors fit it. An admin saves it under Find investors, on People › Investors.`,
  none: "There are no investors on your lists yet. Find investors, on People › Investors, shows the ways to add some.",
  toWrite: "Someone there is on the board, and nobody has written to them yet.",
} as const;
/** In a stage of the brand's own, which doesn't say whether they've been written to. */
export const someoneAt = (stage: string) => `Someone there is on the board, in ${stage}.`;
export const thereCount = (n: number) => `${count(n)} ${plural(n, "person", "people")} there ${plural(n, "is", "are")} in People, but not on the board.`;
/** The fields Vizzy may not read, so what they say isn't in its answer. `canTick`: an admin can let it, where text fields are on. */
export function cantRead(fields: readonly string[], canTick: boolean): string {
  const shown = fields.slice(0, 3);
  const names = both(fields.length > shown.length ? [...shown, `${count(fields.length - shown.length)} more`] : shown);
  const say = `I can't read ${names}, so I left out what ${plural(fields.length, "it says", "they say")}. Find investors shows it.`;
  return canTick ? `${say} An admin can tick Vizzy can read this field for ${plural(fields.length, "it", "each")}, in Settings › Data model.` : say;
}

/** A connected tool's own search, opened from here: "Search with Fund Finder". */
export const searchWith = (tools: readonly string[]) => (tools.length === 1 ? `Search with ${tools[0]}` : "Search your connected tools");
/** Under its filters: which of them the answers above filled in, and the sectors it has no word for. */
export function startedFrom(picked: readonly string[], none: { tool: string; sectors: readonly string[] } | null): string {
  const said = picked.length ? `${both(picked)} ${plural(picked.length, "comes", "come")} from ${BRIEF_WORDS.raising}.` : "";
  return [said, none ? `${none.tool} has no sector called ${either(none.sectors)}, so pick the nearest or leave it at any.` : ""].filter(Boolean).join(" ");
}

/** Every string above, for the house style test. */
const REFILLS: RaiseBriefAnswers = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home", "clothes"], country: "GB", stage: "idea" };
const FILTERS: readonly FilterKey[] = ["round", "sector", "country", "cheque", "idea"];
const JAN = new Date("2027-01-05T12:00:00.000Z");
export const ALL_BRIEF_STRINGS: readonly string[] = [
  ...Object.values(BRIEF_WORDS),
  ...Object.values(ROUND_LABEL),
  ...Object.values(SECTOR_LABEL),
  ...Object.values(ROUND_HINT).filter((w): w is string => !!w),
  ...Object.values(STAGE_LABEL),
  ...Object.values(BRIEF_FROM),
  ...Object.values(BRIEF_NEEDS),
  notOffered("CHF"),
  ...Object.values(BRIEF_MESSAGES),
  ...Object.values(GROUP_WORDS),
  ...Object.values(VERDICT_WORDS),
  ...FILTERS.flatMap((k) => [filterLabel(k, REFILLS, "United Kingdom"), noneFit(24, { filter: k, fit: 6 }, REFILLS, "United Kingdom"), chipWords(k, undefined, true)]).filter((w): w is string => !!w),
  savedLine(REFILLS, "United Kingdom"),
  savedLine({ ...REFILLS, stage: "running" }, "United Kingdom"),
  takeOff("Home"),
  ...[1, 24].flatMap((n) => [firmsCount(n), matchLine(n), writtenLine(n), allWritten(n), noneFit(n, null, REFILLS, "United Kingdom"), silentLine(n, false), silentLine(n, true)]),
  noneFit(1, { filter: "sector", fit: 1 }, REFILLS, "United Kingdom"),
  noneFit(24, { filter: "sector", fit: 1 }, REFILLS, "United Kingdom"),
  restLine({ out: 1, unsaid: 2, unread: 1 }, ["round"]),
  restLine({ out: 15, unsaid: 7, unread: 3 }, FILTERS),
  restLine({ out: 0, unsaid: 7, unread: 0 }, []),
  newestOnly(2_340, 2_000),
  seeAll(24),
  firmLine({ kind: "VC", where: "Leeds", from: { via: "paste", source: "An event list" }, addedAt: "2027-01-04T12:00:00.000Z" }, JAN),
  firmLine({ kind: "Angel network", where: "UK", from: { via: "form", source: null }, addedAt: "2026-12-04T12:00:00.000Z" }, JAN),
  firmLine({ kind: "Family office", where: null, from: { via: "paste", source: null }, addedAt: null }, JAN),
  firmLine({ kind: "Accelerator", where: null, from: null, addedAt: "2027-01-04T12:00:00.000Z" }, JAN),
  firmLine({ kind: "Angel", where: null, from: { via: "tool", source: "Fund Finder on 24 Dec 2026" }, addedAt: null }, JAN),
  firmLine({ kind: "Incubator", where: null, from: null, addedAt: null }, JAN),
  notWritten("Jo Example"),
  atStage("Jo Example", "Shortlist"),
  onBoardAt("Contacted"),
  inPeople(["Jo Example"], 0),
  inPeople(["Jo Example", "Sam Sample"], 2),
  ...Object.values(LISTS_AGENT),
  someoneAt("Shortlist"),
  thereCount(1),
  thereCount(2),
  cantRead(["Focus"], true),
  cantRead(["Focus", "HQ", "Thesis", "Ticket"], false),
  searchWith(["Fund Finder"]),
  searchWith(["Fund Finder", "Fund Index"]),
  startedFrom(["Seed"], null),
  startedFrom(["Seed", "Health", "United Kingdom"], null),
  startedFrom(["Seed"], { tool: "Fund Finder", sectors: ["Home", "Clothes"] }),
];
