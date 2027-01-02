import type { FindFilter } from "@/lib/connectors/manifest";
import { dayWords } from "@/lib/views/words";

/**
 * Find investors' words: the board's suggestion and button, the panel, its messages and what Vizzy
 * says. Pure and client safe; the help page (investors-and-funding, #find-investors) quotes them.
 * House style (src/lib/content/writingRules.ts): no dashes as punctuation, none of the AI tells. No
 * tool is named here: its name comes from its manifest.
 */

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
const list = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

/** How far back "Closed a fund" can look, in months. */
export const CLOSED_MONTHS = [6, 12, 24] as const;
export type ClosedMonths = (typeof CLOSED_MONTHS)[number];

/** How long a firm stays on A person at each firm after it was added, in days. */
export const FOUND_DAYS = 30;

export const FIND_WORDS = {
  button: "Find investors",
  connect: "Connect",
  notForUs: "Not for us",
  tool: "Search with",
  stage: "Stage",
  anyStage: "Any stage",
  sector: "Sector",
  anySector: "Any sector",
  where: "Where",
  anywhere: "Anywhere",
  regions: "Regions",
  countries: "Countries",
  closed: "Closed a fund",
  anyTime: "Any time",
  search: "Search",
  searching: "Searching…",
  before: "Pick what fits, then press Search. Nothing is sent before that.",
  profile: "Profile",
  website: "Website",
  here: "Already in Companies",
  repeat: "Same firm as one above",
  noSite: "No website of its own, so it can't be added here",
  none: "No firms match. Try fewer filters, or a wider place.",
  reviewing: "Getting them ready…",
  uses: "Uses 1 more read. Nothing is added yet.",
  openCompanies: "Open Companies",
  pasteAList: "Paste a list",
  close: "Close",
  // A person at each firm (RAISE_FOUND_FIRMS_ENABLED).
  addPeople: "Add a person at each",
  atEach: "A person at each firm",
  loading: "Loading…",
  lookOnLinkedIn: "Look on LinkedIn",
  firstName: "First name",
  lastName: "Last name",
  reach: "LinkedIn page or work email",
  addToBoard: "Add to the board",
  adding: "Adding…",
  putOnBoard: "Put them on the board",
  someoneElse: "Add someone else",
  onBoard: "On the board",
  draftIntro: "Draft an intro",
  openPage: "Open their page",
  showMore: "Show more",
  restLater: "The others come up once these have someone.",
  tryAgain: "Try again",
  allDone: `Every firm added from a search in the last ${FOUND_DAYS} days has someone on the board.`,
} as const;

/** Why a search, a review or Not for us didn't work, by code, where the connection has no words of its own. */
export const FIND_MESSAGES = {
  forbidden: "Only admins can find investors.",
  rate_limited: "That's a lot of searches. Wait a while, then try again.",
  invalid_input: "Pick from the lists, then search again.",
  not_set_up: "Your board isn't set up for raising any more. Set it up in Settings, Data model, then try again.",
  not_connected: "That tool isn't connected any more. Reload to see what is.",
  pick_some: "Tick at least one firm first.",
  firms_gone: "The firms you ticked aren't in the tool's answer any more. Search again.",
  all_here: "Every firm you ticked is already in Companies.",
  too_large: "Those firms hold too much for one card. Tick fewer, then review them again.",
  tools_not_loaded: "Your tool for finding investors didn't load. Refresh the page to try again.",
  // A person at each firm (RAISE_FOUND_FIRMS_ENABLED).
  firms_not_loaded: "The firms that still need a person didn't load.",
  firm_gone: "That firm isn't in Companies any more.",
  name_needed: "Add their first name.",
  reach_needed: "Add their LinkedIn page or work email.",
  bad_reach: "That isn't a LinkedIn page or an email address. A page looks like linkedin.com/in/jo-example.",
  company_page: "That's the firm's page. Add the person's own, such as linkedin.com/in/jo-example, or their work email.",
  person_gone: "They aren't in People any more.",
  not_in_everyone: "They left, or their sign-up was removed, so the board can't show them. Add someone else there.",
  board_changed: "Your board's stages changed just now. Try again.",
  not_placed: "They're in People, but didn't go on the board. Try Put them on the board.",
  slow_down: "That's a lot of people at once. Wait a while, then try again.",
  failed: "That didn't work. Try again.",
} as const;
export type FindMessage = keyof typeof FIND_MESSAGES;

/** The words for a refusal: the connection's own where it gives some, else ours, else that it didn't work. */
export function findErrorText(data: unknown): string {
  const d = (data ?? {}) as { error?: unknown; message?: unknown };
  if (typeof d.message === "string" && d.message) return d.message;
  return typeof d.error === "string" && Object.hasOwn(FIND_MESSAGES, d.error) ? FIND_MESSAGES[d.error as FindMessage] : FIND_MESSAGES.failed;
}

/** What a tool searches by, as one phrase: "stage, sector and place". */
export function byWords(filters: readonly FindFilter[]): string {
  const has = (f: FindFilter) => filters.includes(f);
  return list([has("stage") ? "stage" : null, has("sector") ? "sector" : null, has("country") || has("region") ? "place" : null].filter((w): w is string => !!w)) || "latest close";
}

/** The suggestion, before a tool is connected: "Find investors that fit by stage, sector and place with Fund Finder. A free account is enough." */
export const suggestLine = (tool: string, filters: readonly FindFilter[], note?: string | null) => `Find investors that fit by ${byWords(filters)} with ${tool}.${note ? ` ${note}` : ""}`;

/** Beside the panel's title: "from Fund Finder". */
export const fromTool = (tool: string) => `from ${tool}`;

/** A firm's fund: "€40M fund, target", with the kind of size it is where the tool says. */
export const sizeWords = (size: string, kind: string | null) => `${size} fund${kind ? `, ${kind.toLowerCase()}` : ""}`;

/** When a firm last closed a fund: "last close 2 Oct 2026". */
export const closeWords = (day: string) => `last close ${dayWords(day)}`;

/** How much of the plan is used: "3 of your 300 reads used, starting again on 1 Jan 2027"; null when the tool doesn't say how many. */
export function usageLine(u: { used: number | null; limit: number | null; left: number | null; resetsOn: string | null } | null): string | null {
  if (!u) return null;
  const used = u.used ?? (u.limit !== null && u.left !== null ? Math.max(0, u.limit - u.left) : null);
  if (used === null) return u.left === null ? null : `${plural(u.left, "read", "reads")} left${u.resetsOn ? ` until ${dayWords(u.resetsOn)}` : ""}`;
  if (u.limit === null) return `${plural(used, "read", "reads")} used`;
  return `${used.toLocaleString("en-GB")} of your ${plural(u.limit, "read", "reads")} used${u.resetsOn ? `, starting again on ${dayWords(u.resetsOn)}` : ""}`;
}

/** Under Stage, when it starts at the round of the brand's investor deck: "Seed comes from your investor deck." */
export const stageFromDeck = (stage: string) => `${stage} comes from your investor deck.`;

export const closedOption = (months: number) => (months % 12 === 0 ? (months === 12 ? "In the last year" : `In the last ${months / 12} years`) : `In the last ${months} months`);

/** How many are shown, and how to see the rest: "Showing 10 of 35 that match. Pick a country to see the others." */
export function showingLine(shown: number, matched: number | null, more: boolean, narrow: "country" | "filter"): string {
  const rest = narrow === "country" ? "Pick a country to see the others." : "Add a filter to see the others.";
  if (matched !== null && matched > shown) return `Showing ${shown.toLocaleString("en-GB")} of ${matched.toLocaleString("en-GB")} that match. ${rest}`;
  if (more) return `Showing the first ${shown.toLocaleString("en-GB")} that match. ${rest}`;
  return shown === 1 ? "1 firm matches." : `${shown.toLocaleString("en-GB")} firms match.`;
}

/** Rows the tool gave with no name. */
export const unnamedLine = (n: number) => `${plural(n, "row", "rows")} had no name, so ${n === 1 ? "it isn't" : "they aren't"} shown.`;

export const tickLabel = (firm: string) => `Pick ${firm}`;

/** The button under the results: "Review 2 firms". */
export const reviewButton = (n: number) => `Review ${plural(n, "firm", "firms")}`;

/** Firms ticked that the tool's second answer no longer holds, over the card. */
export function goneLine(names: readonly string[]): string {
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  const who = list(more > 0 ? [...shown, `${more} more`] : shown);
  return `${who} ${names.length === 1 ? "isn't" : "aren't"} in the tool's answer any more, so ${names.length === 1 ? "it was" : "they were"} left out.`;
}

/** What each company it adds keeps as where it came from: "Fund Finder on 24 Dec 2026". */
export const foundSource = (tool: string, day: string) => `${tool} on ${dayWords(day)}`;

const NEXT = "Next: a person at each firm. The board shows people, so a firm appears there once you add a partner.";
/** After the add, on the last screen: why the board looks the same, and what to do next. `…Here`: where Find investors has its own page (RAISE_BRIEF_ENABLED), which links to no profile. */
export const NEXT_LINE = `${NEXT} Open its profile to see who that is, then paste their LinkedIn page or work email.`;
export const NEXT_LINE_HERE = `${NEXT} ${FIND_WORDS.button} has Add a person beside each, with a link to look for them on LinkedIn.`;

/** On the board, while firms any admin added from a search have nobody on it: "3 firms added from a search have nobody on the board yet." */
export const nobodyLine = (n: number) => `${plural(n, "firm", "firms")} added from a search ${n === 1 ? "has" : "have"} nobody on the board yet.`;

/** Under the list's title: where they start, and who writes to them. Someone in People already can be on a list the brand emails, so it speaks of the add alone. */
export const startLine = (stage: string) => `They start in ${stage}. Adding them sends nothing: you write to them yourself.`;

/** Someone already in People at the firm, offered first. */
export const worksThere = (name: string) => `${name} is in People and works there.`;
export const moreThere = (n: number) => `${plural(n, "more person", "more people")} there ${n === 1 ? "is" : "are"} in People.`;

/** After an add: new to People, already in People, or already on the board. */
export type AtFirmOutcome = "added" | "placed" | "here";
export const placedLine = (outcome: AtFirmOutcome, name: string, stage: string) =>
  outcome === "added" ? `${name} starts in ${stage}.` : outcome === "placed" ? `${name} was already in People. They start in ${stage}.` : `${name} was already on the board, in ${stage}.`;

/** Someone in People who is at another firm: nothing is changed. `stageField`: Stage's name, for someone who isn't on the board yet. */
export const elsewhereLine = (name: string, firm: string, stageField: string | null) =>
  stageField
    ? `${name} is already in People, at ${firm}. Nothing was changed. To put them on the board, set ${stageField} on their page.`
    : `${name} is already on the board, at ${firm}. Nothing was changed.`;

/** How many firms the list shows of those that wait. */
export const showingFirms = (shown: number, of: number) => `Showing ${shown.toLocaleString("en-GB")} of ${plural(of, "firm", "firms")}.`;

/** A source a tool gives ends in the day of the search (foundSource). */
const FOUND_ON = / on \d{1,2} [A-Z][a-z]{2,3} \d{4}$/;
/** Where a list is from, as the person typed it, inside a sentence: "an event list". */
export const inSentence = (source: string) => source.replace(/^(an?|the|my|our|your)\s/i, (w) => w.toLowerCase());
/** On someone added there, after who added them and when: ", at a firm found with Fund Finder on 24 Dec 2026", or from the list it was pasted from. */
export const atFirmFound = (source: string) => `, at a firm ${FOUND_ON.test(source) ? `found with ${source}` : `from ${inSentence(source)}`}`;
/** Where a firm in Companies came from when nothing says: on its people, who were typed in. */
export const YOUR_LIST = "your list of investors";

/** What Vizzy's tool says where the panel's own words don't fit a chat. `…Here`: where Find investors has its own page (RAISE_BRIEF_ENABLED). */
export const FIND_AGENT = {
  noneConnected: "No tool that finds investors is connected. An admin can connect one from the board on People › Investors.",
  noneConnectedHere: "No tool that finds investors is connected. An admin can connect one under Find investors, on People › Investors, which also shows who on your own lists fits what you're raising.",
  notYours: "Only an admin can find investors, so I can't search for you.",
  needsNone: FIND_WORDS.allDone,
  needsNoneAdded: `No firm was added from a search in the last ${FOUND_DAYS} days, so none is waiting for a person.`,
  needsHow: "Add a person at each, on the board on People › Investors, takes a first name and their LinkedIn page or work email.",
  needsHowHere: "Find investors, on People › Investors, shows them with Add a person beside each. It takes a first name and their LinkedIn page or work email.",
  needsNoBoard: "This brand has no investor board, so no firm is waiting for a person.",
} as const;

/** A filter Vizzy named that the tool doesn't take: "Fund Finder has no stage called growth. Pick one from choices." */
export const noChoiceLine = (tool: string, filter: "stage" | "sector", said: string) => `${tool} has no ${filter} called ${said}. Pick one from choices.`;
export const cantFilterLine = (tool: string, by: string) => `${tool} can't search by ${by}.`;
export const noPlaceLine = (tool: string, said: string) => `${tool} has no place called ${said}. Give a country's full English name, or a region from choices.`;
export const noToolLine = (said: string) => `No connected tool that finds investors is called ${said}. Pick one from choices.`;

/** Every string above, for the house style test. */
export const ALL_FIND_STRINGS: readonly string[] = [
  ...Object.values(FIND_WORDS),
  ...Object.values(FIND_MESSAGES),
  suggestLine("Fund Finder", ["stage", "sector", "country"], "A free account is enough."),
  suggestLine("Fund Finder", ["closedSince"]),
  fromTool("Fund Finder"),
  sizeWords("€40M", "Target"),
  sizeWords("€40M", null),
  closeWords("2026-10-02"),
  usageLine({ used: 3, limit: 300, left: 297, resetsOn: "2027-01-01" })!,
  usageLine({ used: 3, limit: null, left: null, resetsOn: null })!,
  usageLine({ used: null, limit: null, left: 1, resetsOn: "2027-01-01" })!,
  stageFromDeck("Seed"),
  ...CLOSED_MONTHS.map(closedOption),
  showingLine(10, 35, true, "country"),
  showingLine(10, null, true, "filter"),
  showingLine(1, 1, false, "country"),
  showingLine(4, 4, false, "country"),
  unnamedLine(1),
  unnamedLine(2),
  tickLabel("Larch Capital"),
  reviewButton(1),
  reviewButton(2),
  goneLine(["Larch Capital"]),
  goneLine(["Larch Capital", "Teal Ventures", "Moss Partners", "Fern Fund"]),
  foundSource("Fund Finder", "2026-12-24"),
  NEXT_LINE,
  NEXT_LINE_HERE,
  nobodyLine(1),
  nobodyLine(3),
  startLine("Research"),
  worksThere("Jo Example"),
  moreThere(1),
  moreThere(2),
  placedLine("added", "Jo Example", "Research"),
  placedLine("placed", "Jo Example", "Research"),
  placedLine("here", "Jo Example", "Contacted"),
  elsewhereLine("Jo Example", "Teal Ventures", "Stage"),
  elsewhereLine("Jo Example", "Teal Ventures", null),
  showingFirms(10, 35),
  `Added by hand by Jo Example on Fri 25 Dec${atFirmFound("Fund Finder on 24 Dec 2026")}.`,
  `Added by hand by Jo Example on Fri 25 Dec${atFirmFound(YOUR_LIST)}.`,
  ...Object.values(FIND_AGENT),
  noChoiceLine("Fund Finder", "stage", "growth"),
  cantFilterLine("Fund Finder", "sector"),
  noPlaceLine("Fund Finder", "Atlantis"),
  noToolLine("Acme"),
];
