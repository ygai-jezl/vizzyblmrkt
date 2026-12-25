import type { MeasureKey } from "@/lib/metrics/measures";
import { isEnglishDeck, joinInLanguage } from "./language";
import type { LayoutKey, OutlineId, ScriptPartKey, SectionKey, SourceLabel } from "./types";

/**
 * Every string people see in the Raise kit, in one place, so the help page can quote them and a
 * test checks house style (src/lib/content/writingRules.ts: no dashes as punctuation, none of the
 * AI tells). Plain, short UK English that fits any business: a startup raising a seed round and a
 * plant shop borrowing for new stock read the same words. Pure and client safe.
 */

// ----- Sections, kinds and layouts -------------------------------------------------------------

export const SECTION_LABEL: Record<SectionKey, string> = {
  cover: "Cover",
  problem: "Problem",
  solution: "Solution",
  product: "Product",
  traction: "Traction",
  why_now: "Why now",
  market: "Market",
  competition: "Competition",
  business_model: "Business model",
  go_to_market: "Go to market",
  team: "Team",
  ask: "The ask",
  sales: "Sales",
  use_of_funds: "What the money is for",
  repayment: "How it repays",
};

/** A section inside a sentence: "No traction slide." */
export const SECTION_IN_SENTENCE: Record<SectionKey, string> = {
  cover: "cover",
  problem: "problem",
  solution: "solution",
  product: "product",
  traction: "traction",
  why_now: "why now",
  market: "market",
  competition: "competition",
  business_model: "business model",
  go_to_market: "go to market",
  team: "team",
  ask: "ask",
  sales: "sales",
  use_of_funds: "what the money is for",
  repayment: "how it repays",
};

export const KIND_LABEL: Record<OutlineId, string> = {
  investor_pre_seed: "Investor deck, pre-seed",
  investor_seed: "Investor deck, seed",
  lender_loan: "Lender pack",
};

export const LAYOUT_LABEL: Record<LayoutKey, string> = {
  cover: "Cover",
  statement: "Statement",
  three_points: "Three points",
  big_number: "Big number",
  chart: "Chart",
  compare: "Compare",
  team: "Team",
  ask: "Ask",
};

/** The This slide tab: what each section is for. */
export const GUIDANCE: Record<SectionKey, string> = {
  cover: "What investors look for here: who you are and what you do, in one line.",
  problem: "What investors look for here: a real problem, in your customer's words.",
  solution: "What investors look for here: how you solve it, in one clear sentence.",
  product: "What investors look for here: what it does today, shown simply.",
  traction: "What investors look for here: proof people want it.",
  why_now: "What investors look for here: why this can work now and not five years ago.",
  market: "What investors look for here: how many could buy, worked out from who buys today.",
  competition: "What investors look for here: what people use today, and who you suit better.",
  business_model: "What investors look for here: how you make money.",
  go_to_market: "What investors look for here: how you reach customers, and what works so far.",
  team: "What investors look for here: why you are the people to build it.",
  ask: "Raise to a milestone 12 to 18 months away. Say how much, what it buys and where it gets you.",
  sales: "What a lender looks for here: steady sales they can check.",
  use_of_funds: "What a lender looks for here: exactly what the money buys.",
  repayment: "What a lender looks for here: how repayments fit your sales through the year.",
};

/** A lender pack's own lines for the sections it shares with an investor deck. */
export const LENDER_GUIDANCE: Partial<Record<SectionKey, string>> = {
  cover: "What a lender looks for here: what you sell and how long you've traded.",
  team: "What a lender looks for here: who runs the business day to day.",
  business_model: "What a lender looks for here: how the business makes its money.",
  go_to_market: "What a lender looks for here: how you find customers, and what works so far.",
};

/** Shown on every slide's This slide tab. */
export const SLIDE_RULES = ["One idea a slide. The headline says the point.", "Every number says where it came from."] as const;

export const SOURCE_LABEL_WORDS: Record<SourceLabel, string> = {
  website: "From your website",
  repo: "From your repo",
  brand_map: "From your brand map",
  brand_strategy: "From your brand strategy",
  competitors: "From your competitors",
  team: "From your team list",
  about: "From About your business",
};

// ----- What a draft couldn't see: each becomes a Needs callout on its slide ---------------------

export const MISSING_WORDS = {
  team: "team bios",
  competition: "who you compete with",
  site: "what your website says you do",
  demand: "a number that shows demand",
  market: "how many could buy",
  raise: "how much you're raising",
  borrow: "how much you want to borrow",
  sales: "monthly sales",
  repayment: "how repayments fit your sales",
  /** A lender pack's cover, with RAISE_NUMBERS_ENABLED. */
  trading: "when you started trading",
  /** A lender pack's use of funds, with RAISE_NUMBERS_ENABLED. */
  ownMoney: "how much of your own money goes in",
} as const;
export type MissingKey = keyof typeof MISSING_WORDS;

/** Money a tool gave that a deck can't show: in another currency, or in no one currency. */
export const MONEY_WORDS = {
  otherCurrency: (tool: string, what: string, code: string) => `${tool} gives ${what} in ${code}. Decks show pounds, dollars and euros for now, so type it in one of those.`,
  /** RAISE_MORE_CURRENCIES_ENABLED: the same, naming every currency decks show. */
  otherCurrencyOf: (tool: string, what: string, code: string, shown: readonly string[]) => `${tool} gives ${what} in ${code}. Decks show ${orList(shown)} for now, so type it in one of those.`,
  noCurrency: (tool: string, what: string) => `${tool} gave ${what} without one currency, so type it.`,
} as const;

/** Why a number only a whole month has (churn, net revenue retention) can't be shown, before what happens to it. */
export const MONTH_NUMBER_WORDS = {
  tooFew: (what: string, need: number, month: string, had: number) => `${what} needs at least ${need} customers at the start of the month, and ${month} started with ${had}`,
  none: (tool: string, what: string, month: string) => `${tool} gave no ${what}${month ? ` for ${month}` : ""}`,
  /** Net revenue retention, which has a floor of its own: which of the two it was isn't known here. */
  noneOrFewYearAgo: (tool: string, what: string, month: string, need: number) => `${tool} gave no ${what}${month ? ` for ${month}` : ""}, or fewer than ${need} customers were paying a year before`,
  leftOut: (why: string) => `${why}, so it's left out.`,
} as const;

/** An outline slide's need when nothing else is missing there. */
export const OUTLINE_NEED = "the point of this slide";

/** How every Needs callout starts, before the Need's own words. */
export const NEEDS_LEAD = "Needs: ";

/** The Needs callout on a slide in the editor, while Vizzy can work on decks here. */
export const needCallout = (what: string) => `${NEEDS_LEAD}${what}. Add it here or tell Vizzy.`;

/** The Needs callout when Vizzy can't work on decks here. */
export const needCalloutOnly = (what: string) => `${NEEDS_LEAD}${what}. Add it here.`;

// ----- Numbers ---------------------------------------------------------------------------------

/** A number's name on its slide, for every number in the measure registry (src/lib/metrics/measures.ts). */
export const BLOCK_NAME = {
  waitlistSignups: "Sign-ups to your launches",
  waitlistWeekly: "Sign-ups a week",
  waitlistMonthly: "Sign-ups a month",
  signupGrowth: "Sign-up growth",
  launchSignups: (launch: string | number) => `People on ${launch}`,
  waitlistPeople: "People on your list",
  reachablePeople: "People on your list you may email",
  siteSignups: "People who joined on your site",
  activeProductUsers: (product: string | number) => `Active people on ${product}`,
  productUsers: (product: string | number) => `People signed up to ${product}`,
  activationRate: (product: string | number) => `People who finished getting started on ${product}`,
  inviteSignupRate: "People you invited who signed up",
  ga4Sessions: "Visits to your website",
  cfVisits: "Visits to your website",
  searchClicks: "Clicks from Google Search",
  ga4KeyEvents: "Key actions on your website",
  mrr: "Monthly recurring revenue",
  monthlyRevenue: "Revenue by month",
  payingCustomers: "Paying customers",
  arr: "Annual recurring revenue",
  customerChurn: "Monthly customer churn",
  netRevenueRetention: "Net revenue retention",
  retainedShare: "Still using it after 3 months",
  grossMargin: "Gross margin",
  netBurn: "Net burn",
  runwayMonths: "Months of runway",
  netProfit12m: "Profit, last 12 months",
  debtRepayments: "Loan repayments each month",
  cashFlowForecast: "Cash flow forecast",
  salesForecast: "Sales forecast",
} as const satisfies Record<MeasureKey, string | ((name: string | number) => string)> & Record<string, unknown>;

/** The short name a change note uses for a number. */
export const BLOCK_SHORT = {
  waitlistSignups: "sign-ups",
  signupGrowth: "sign-up growth",
  launchSignups: "people on the launch",
  waitlistPeople: "people on your list",
  reachablePeople: "people you may email",
  siteSignups: "people who joined on your site",
  activeProductUsers: "active people",
  productUsers: "people signed up to the product",
  activationRate: "people who finished getting started",
  inviteSignupRate: "invited people who signed up",
  ga4Sessions: "visits",
  cfVisits: "visits",
  searchClicks: "search clicks",
  ga4KeyEvents: "key actions",
  mrr: "monthly recurring revenue",
  monthlyRevenue: "revenue by month",
  payingCustomers: "paying customers",
  arr: "annual recurring revenue",
  customerChurn: "monthly customer churn",
  netRevenueRetention: "net revenue retention",
  retainedShare: "the share still using it",
  grossMargin: "gross margin",
  netBurn: "net burn",
  runwayMonths: "months of runway",
  netProfit12m: "profit",
  debtRepayments: "loan repayments",
  cashFlowForecast: "cash flow forecast",
  salesForecast: "sales forecast",
  typed: "number",
} as const satisfies Record<MeasureKey | "typed", string>;

/** A number's period on its slide, beside its figure. */
export const PERIOD_WORDS = {
  weeks: (n: number | string, to: number | string) => `${n} weeks to ${to}`,
  months: (n: number | string, to: number | string) => `${n} months to ${to}`,
  days: (n: number | string, to: number | string) => `${n} days to ${to}`,
  /** Active people, by the product's quiet clock. */
  lastDays: (n: number | string) => `in the last ${n} days`,
  allTime: "all time",
  /** Cloudflare samples busy sites, so its visits are an estimate. */
  estimate: "Cloudflare estimate",
  /** A typed loan repayment of none. */
  none: "None",
  /** A share's base, before its date: "of 312 people, as of 28 Nov". */
  ofBase: (n: number | string, who: number | string) => `of ${n} ${who}`,
} as const;

/** Who a share is out of, for its period words. */
export const BASE_WHO: Partial<Record<MeasureKey, string>> = { activationRate: "people", inviteSignupRate: "people invited", customerChurn: "customers" };

export const LABEL_WORDS = {
  seen: "Seen by YouGrow",
  from: (tool: string | number) => `from ${tool}`,
  typed: "Typed by you",
  saidInChat: "said in chat",
  fillsOnSave: "Fills when you save",
} as const;

export const NUMBER_DIALOG = {
  title: "Insert a number",
  waitlist: "Sign-ups to your launches",
  weeks: { 4: "Last 4 weeks", 8: "Last 8 weeks", 12: "Last 12 weeks" },
  weekly: "As a chart, week by week",
  growth: "Sign-up growth",
  growthLine: "The second half of the weeks against the first",
  launch: "People on one launch",
  typed: "Type a number",
  typedName: "What it is",
  typedNamePlaceholder: "Monthly sales",
  typedValue: "Number",
  unit: "Unit",
  units: { count: "People or things", money: "Money", percent: "Percent" },
  currency: "Currency",
  per: "Per",
  pers: { none: "Nothing", month: "A month", year: "A year" },
  from: "Where it's from (optional)",
  fromPlaceholder: "Your till, or another brand",
  several: "Several, one per week or month",
  line: "YouGrow's numbers show as Seen by YouGrow. A number you type shows as Typed by you.",
  noSignups: "No sign-ups in the last 12 weeks.",
  insert: "Insert",
  cancel: "Cancel",
  remove: "Remove",
  // RAISE_NUMBERS_ENABLED: the numbers grouped, typing what a number is, and pasting months.
  forSlide: "For this slide",
  more: "More from YouGrow",
  tools: "From your tools",
  notConnected: "Not connected yet",
  months: { 3: "Last 3 months", 6: "Last 6 months", 12: "Last 12 months" },
  days: { 28: "Last 28 days", 90: "Last 90 days" },
  asOne: "One figure",
  byWeek: "As a chart, week by week",
  byMonth: "As a chart, month by month",
  whatItShows: "What it shows",
  somethingElse: "Something else",
  forMonth: "For which month?",
  severalMonths: "Several, one per month",
  paste: "Paste from a sheet",
  pasteLine: "One a line: the month, then the number. Or the numbers only, oldest first.",
  pasteUse: "Use these",
  pasteNone: "No numbers found in what you pasted.",
  fromAny: "Stripe, your till, your accounts, a spreadsheet",
  typedLine: "Typed numbers show as Typed by you, with where they came from. YouGrow doesn't check them.",
} as const;

/** One line under each number a person can type, in "What it shows". */
export const TYPED_LINES: Partial<Record<MeasureKey, string>> = {
  mrr: "What active subscriptions bring in each month",
  arr: "Recurring revenue you have contracted for a year",
  monthlyRevenue: "What came in each month",
  payingCustomers: "Customers paying now",
  retainedShare: "The share still using it 3 months after they started",
  grossMargin: "Revenue left after the cost of what you sold",
  netBurn: "Money out less money in, last month",
  runwayMonths: "How long the money in the bank lasts at this burn",
  netProfit12m: "Profit over the last 12 months",
  debtRepayments: "What you repay on loans each month",
  cashFlowForecast: "Cash in and out, each of the next 12 months",
  salesForecast: "Sales you expect, each of the next 12 months",
};

// ----- Change notes ----------------------------------------------------------------------------

export const NOTE_WORDS = {
  firstDraft: "First draft by Vizzy.",
  outline: "First outline: each slide says what goes there.",
  putBack: (n: number) => `Put back version ${n}.`,
  unchanged: "Saved with no changes.",
  refreshed: (parts: string[]) => `Numbers refreshed: ${parts.join(", ")}.`,
  /** RAISE_REASONS_ENABLED: a fund's deck, its name and its first note. */
  fundTitle: (title: string, fund: string) => `${title} for ${fund}`,
  madeForFund: (title: string, n: number, fund: string) => `Made from ${title} version ${n}, for ${fund}.`,
  lookChanged: (label: string) => `Look changed to ${label}.`,
} as const;

// ----- Checks (src/lib/raise/docs/checks.ts) ----------------------------------------------------

export const CHECK_WORDS = {
  number_no_source: (n: string) => `A number with no source: "${n}". Insert a number or type it as Typed by you.`,
  number_in_notes: (n: string) => `Your notes say "${n}", which no slide shows. Add it to a slide or take it out.`,
  headline_label: "The headline only names the section. Say the point, so a stranger gets it at a glance.",
  too_many_words: (n: number) => `${n} words on this slide. Keep it to 30 or fewer.`,
  missing_why_now: "No why now slide. Only about half of successful pre-seed decks have one, so it stands out.",
  missing_ask: "No ask slide. Say how much, what it buys and where it gets you.",
  missing_repayment: "No slide on how it repays. Lenders look for that first.",
  missing_section: (section: string) => `No ${section} slide. Most decks like this one have one.`,
  /** A lender pack's sections read as phrases ("what the money is for"), and a lender pack is a pack. */
  missing_section_lender: (section: string) => `No slide on ${section}. Most packs like this one have one.`,
  terms_on_ask: "The ask names a valuation or terms. Leave them off the slide and talk them through in the meeting.",
  cumulative_chart: "This chart only ever goes up, so it reads as a running total. Show each week or month on its own.",
  chart_no_source: "This chart has no source line. Say where the numbers came from.",
  too_many_in_section: (n: number, section: string) => `${n} slides on ${section}. Keep it to 3 at most.`,
  /** Two tools give the subscription numbers: a deck's check, and an investor update's. */
  two_tools: (tools: readonly string[]) => `The subscription numbers here come from ${andList(tools)}, which can count customers and revenue differently. Check they agree, or show only one tool's.`,
  house_style: (found: string) => `Dashes or stock phrases: "${found}". Say it plainly.`,
  /** A deck in another language (RAISE_DECK_LANGUAGES_ENABLED): the checks that read English didn't run. */
  englishOnly: "Some checks only read English, so they didn't run on this deck: words that claim more than their number, and terms on the ask slide. Read those slides for both before you send it.",
  englishOnlyLender: "One check only reads English, so it didn't run on this pack: words that claim more than their number. Read the slides with numbers for that before you send it.",
  /** A language whose number words the figure reader can't read yet (language.ts NOTES_NUMBERS_UNREAD). */
  notesNumbersUnread: (language: string) => `Vizzy can't read ${language} number words yet, so it didn't compare the figures in your notes with your slides. Check each one against its source before you send it.`,
  /** Words that say more than the number behind them (claims.ts), one message a rule. */
  claim_beyond_number: {
    noun: (said: string, counts: string, noun: string) => `This slide says ${said}, but the number counts ${counts}. Say ${noun}.`,
    grain: (said: string, is: string) => `This slide says ${said}, but its number is ${is}.`,
    scope: (said: string, is: string) => `This slide says ${said}, but the number is ${is}.`,
    strength: (said: string) => `This slide says ${said}. Give the number plainly instead.`,
    growth: (said: string) => `This slide says ${said}, but no number on it shows growth.`,
    scale: (said: string) => `This slide says ${said}, but no number on it shows that. Insert a number instead.`,
  },
} as const;

/** The parts of a claim_beyond_number message that say what a number is. */
export const CLAIM_WORDS = {
  counts: {
    waitlistSignups: "sign-ups to all your launches",
    launchSignups: "people on one launch",
    signupGrowth: "the change in sign-ups",
    waitlistPeople: "people on your list",
    reachablePeople: "people on your list you may email",
    siteSignups: "people who joined on your site",
    activeProductUsers: "people active in one product",
    productUsers: "people signed up to one product",
    activationRate: "people who finished getting started",
    inviteSignupRate: "invited people who signed up",
    ga4Sessions: "visits to your website",
    cfVisits: "visits to your website",
    searchClicks: "clicks from search",
    ga4KeyEvents: "key actions on your website",
    mrr: "an amount of money",
    monthlyRevenue: "an amount of money",
    payingCustomers: "paying customers",
    arr: "an amount of money",
    customerChurn: "the share of customers who left in a month",
    netRevenueRetention: "what existing customers pay now against a year ago",
    retainedShare: "the share still using it",
    grossMargin: "a share of revenue",
    netBurn: "an amount of money",
    runwayMonths: "months",
    netProfit12m: "an amount of money",
    debtRepayments: "an amount of money",
    cashFlowForecast: "an amount of money",
    salesForecast: "an amount of money",
  } satisfies Record<MeasureKey, string>,
  is: {
    level: "a count as of now",
    total: (weeks: number | string) => `a total over ${weeks} weeks`,
    totalMonths: (months: number | string) => `a total over ${months} months`,
    /** A level read by month (CONNECTOR_MONTHS_ENABLED): a chart of where it stood at each month's end. */
    levelMonths: (months: number | string) => `each month's figure at that month's end, over ${months} months`,
    totalDays: (days: number | string) => `a total over ${days} days`,
    /** A number only a whole month has: its last finished month's (churn), or the 12 months to its end (net revenue retention). */
    month: "one month's figure",
    year: "one figure for 12 months",
    change: "a change between two halves of the weeks",
    typed: "one figure, not one a week or a month",
  },
  scope: { launch: "one launch's people", product: "one product's people" },
} as const;

export const CHECKS_TAB = {
  /** RAISE_NUMBERS_ENABLED: beside a claim, sends Vizzy the slide and the message. */
  fixWithVizzy: "Fix with Vizzy",
  fixAsk: (message: string) => `Change the words to match the number. ${message}`,
  empty: "Nothing to fix on this slide.",
  line: "Checks are hints. They never stop you saving or presenting.",
  deck: "Whole deck",
} as const;

// ----- Save as PDF -----------------------------------------------------------------------------

/** Shown before an investor deck is saved as a PDF. Exactly the plan's words (a lawyer to confirm). */
export const UK_PROMOTION_REMINDER =
  "Sending this deck to invite investment is a financial promotion in the UK. Send it only to people an exemption covers. Ask your lawyer which one applies.";

export const PDF_WORDS = {
  title: "Before you save",
  needs: (n: number) => `${n} ${n === 1 ? "slide still has" : "slides still have"} Needs. Needs don't print.`,
  print: "In the print window, choose Save as PDF. Chrome or Edge give the cleanest PDF.",
  save: "Save as PDF",
  cancel: "Cancel",
} as const;

// ----- Save to Google Slides (RAISE_SLIDES_EXPORT_ENABLED) -------------------------------------

export const SLIDES_WORDS = {
  button: "Save to Google Slides",
  title: "Before you save",
  /**
   * The file's name in Drive: "Acme seed, version 3". A deck in another language (its language,
   * RAISE_DECK_LANGUAGES_ENABLED) has no English word in it, as its last slide's footer: "Acme, v3",
   * joined with its language's own comma.
   */
  fileName: (title: string, n: number, language?: string) => (isEnglishDeck(language) ? `${title}, version ${n}` : joinInLanguage([title, `v${n}`], language!)),
  eachSave: (title: string, n: number, language?: string) =>
    `Each save makes a new file in your Drive named "${SLIDES_WORDS.fileName(title, n, language)}". YouGrow never changes it afterwards.`,
  /** Under eachSave: whose Drive, by the connection's Google account. */
  goesIn: (account: string) => `It goes in the Drive of ${account}.`,
  needs: (n: number) => `${n} ${n === 1 ? "slide still has" : "slides still have"} Needs. They go in each slide's speaker notes, not on the slide.`,
  save: "Save to Google Slides",
  cancel: "Cancel",
  saving: "Saving to Google Slides. This takes up to a minute.",
  saved: (n: number) => `Saved version ${n} to Google Slides.`,
  open: "Open in Slides",
  saveFirst: "Save your changes first.",
  connectFirst: "Connect Google Drive and Slides first. Each save makes a new file in your Drive.",
  connect: "Connect Google Drive and Slides",
  notSigner: "Only the admin who signed in to this Google account can save to its Drive.",
  /** The page named one Google account, and the save would now go to another (one connected in another tab). */
  accountsChanged: "Your Google accounts changed since this page opened. Reload the page and save again.",
  noPictures: "Saved without the chart pictures: Google couldn't fetch them from this copy of YouGrow.",
  /** Some charts in, some left out. */
  chartsSome: (n: number) => `Saved without ${n === 1 ? "1 chart picture" : `${n} chart pictures`}: Google couldn't add ${n === 1 ? "it" : "them"}.`,
  logoNamed: "Google couldn't add your logo, so the slides use your brand's name.",
  logoMissing: "Saved without your logo: Google couldn't add it or your brand's name.",
  webpLogo: "Slides can't show a WebP logo, so the slides use your brand's name.",
  /** This copy can't hand Google picture links (not https, or no key to seal them). */
  logoOff: "This copy of YouGrow can't send pictures to Google, so the slides use your brand's name instead of your logo.",
  fontSwap: (from: string, to: string) => `Slides doesn't have ${from}, so the slides use ${to}.`,
  /** RAISE_DECK_LANGUAGES_ENABLED: a deck in a language whose letters most brand fonts lack. */
  scriptFont: (language: string, family: string) => `This deck is in ${language}, so the slides use ${family}, which has its letters.`,
  notFilled: "Google made the file but couldn't fill it. Open it in Drive to delete it, then try again.",
  /** Saved, but its line on the deck couldn't be written: the link here is the way to it. */
  notListed: "The copy is in your Drive, but YouGrow couldn't list it in this deck's Versions. Open it from here, or find it in Drive.",
  signInRefused: "Google ended the sign in for this connection. Press Reconnect on it in Connected data, then save again.",
  driveFull: "Your Google Drive is full, so Google couldn't make the file. Free up space in Drive, then save again.",
  refused: "Google refused to make the file.",
  apiOff: "Google refused to make the file. Whoever runs this copy of YouGrow turns on the Google Slides API for it.",
  busy: "Google is busy right now. Try again in a minute.",
  failed: "Google couldn't make the file. Try again in a minute.",
  /** No answer to the create: Google may have made the file anyway. */
  maybeMade: (name: string) => `Google didn't answer in time, and may have made an empty file named "${name}". Look in Drive before you save again.`,
  rateLimited: "You saved several copies just now. Try again in a few minutes.",
  /** A copy in the Versions drawer: "Google Slides copy of version 5, 14 Dec, by you". */
  copyLine: (n: number, date: string, by: "You" | "A teammate" | "Vizzy" = "You") => `Google Slides copy of version ${n}, ${date}, by ${by === "Vizzy" ? by : by.toLowerCase()}`,
  copyOpen: "Open",
  copiesStay: "Copies stay in your Drive when you delete this deck.",
  /** Over a slide's Needs in its speaker notes. */
  stillToAdd: "Still to add",
} as const;

// ----- Content page card and the Raise kit list -------------------------------------------------

export const CARD_WORDS = {
  title: "Raise kit",
  line: "Decks for investors and packs for lenders, drafted from what YouGrow knows about your business.",
  count: (n: number) => (n === 0 ? "No decks yet" : n === 1 ? "1 deck" : `${n} decks`),
  link: "Open Raise kit",
} as const;

export const LIST_WORDS = {
  title: "Raise kit",
  intro: "Decks for investors and packs for lenders. Vizzy drafts from your website, repo, brand map and numbers, and every number says where it came from.",
  legend: "What are you making?",
  investor: "Investor deck",
  preSeed: "Pre-seed, 10 slides",
  seed: "Seed, 12 slides",
  lender: "Lender pack, 5 slides",
  lenderLine: "For a bank or other lender, such as a loan for new stock.",
  brief: "Anything Vizzy should know? (optional)",
  briefPlaceholder: "Such as what the money is for, or who it's for.",
  make: "Make the first draft",
  /** RAISE_DECK_LANGUAGES_ENABLED: New deck's Language row, shown when the brand has a language other than English. */
  language: "Language",
  languageDefault: (name: string) => `${name} (your brand's language)`,
  languageLine: "Vizzy writes the deck in this language, and it stays in it for every version and every copy for a fund.",
  busy: "Vizzy is drafting your deck. This takes about a minute.",
  row: { draft: (n: number) => `Draft, version ${n}`, slides: (n: number) => `${n} slides`, changed: (date: string) => `Changed ${date}` },
  empty: "No decks yet. Make a first draft and Vizzy fills it from what YouGrow knows. Anything missing shows as Needs.",
  plansLink: "See Plan and usage",
} as const;

/** Messages the admin API answers with, as people read them. */
export const RAISE_MESSAGES = {
  notIncluded: "The Raise kit isn't included in this brand's plan.",
  memberOnly: "Only an admin can make or change a deck. You can open, present and save any deck as a PDF.",
  deckLimit: "This brand has 20 decks, the most it can keep. Delete one to make another.",
  rateLimited: "You've made several drafts just now. Try again in a few minutes.",
  outlineOnly: "Vizzy couldn't write the deck just now, so each slide shows what goes there. Try Make the first draft again later.",
  stale: "Someone saved a newer version. Reload to see it, then make your change again.",
  failed: "Something went wrong. Try again.",
  tooLong: "Something on a slide is too long to save. Shorten it and try again.",
  versionNotKept: "This version isn't kept any more. Its note stays in the list.",
  languageNotOffered: "That language isn't one of this brand's languages now. Pick another and try again.",
  deckFull: "This deck is full: the versions you sent take all its room. For the next funds, press Make one for this fund on a person's Intro, or ask Vizzy for a copy of this deck.",
} as const;

// ----- The deck studio -------------------------------------------------------------------------

/** The looks' names and Look panel lines, by key (RAISE_DECK_LOOKS_ENABLED offers all but Clean). Keys are fixed forever. */
export const LOOK_WORDS = {
  clean: { label: "Clean", line: "White slides in your accent colour, fonts and logo." },
  bold: { label: "Bold", line: "Your accent fills the cover and statement slides, with headlines in capitals." },
  dark: { label: "Dark", line: "Near black slides, with your accent lightened until it reads." },
  paper: { label: "Paper", line: "Soft grey paper, thin rules and lighter headlines, with your accent on numbers only." },
} as const;

export const STUDIO_WORDS = {
  deckName: "Deck name",
  look: "Look: from your brand",
  lookLine: "Your logo, accent colour and fonts, from Brand. More looks come later.",
  /** RAISE_REASONS_ENABLED: the Look panel's choice. */
  lookNamed: (label: string) => `Look: ${label}`,
  lookChoice: "Looks",
  lookDefault: "Your default",
  lookMakeDefault: "Use this look for new decks and fund copies",
  lookBrandLine: "Colours, fonts and logo come from Brand.",
  lookApply: "Use this look",
  lookSaved: (label: string, n: number) => `Look changed to ${label}. Saved as version ${n}.`,
  lookDefaultSaved: (label: string) => `${label} is now your default for new decks and fund copies.`,
  lookSaveFirst: "Save your changes first, then change the look.",
  /** RAISE_DECK_LOOKS_ENABLED off, on a deck already in a look it hides. */
  lookHidden: "This deck keeps this look, but it isn't offered now. Pick another to change it.",
  fundDeck: (fund: string) => `For ${fund}`,
  /** A fund's deck: the deck and version it was made from, linked. */
  fundFrom: (title: string | null, n: number) => (title ? `Made from ${title}, version ${n}` : `Made from version ${n}`),
  fundFromGone: "Made from a deck that was deleted",
  openBrand: "Open Brand",
  askVizzy: "Ask Vizzy",
  present: "Present",
  savePdf: "Save as PDF",
  more: "More",
  refresh: "Refresh numbers",
  versions: "Versions",
  download: "Download data",
  delete: "Delete deck",
  slideN: (n: number) => `Slide ${n}`,
  checksDot: (n: number) => `${n} ${n === 1 ? "check" : "checks"}`,
  addSlide: "Add slide",
  moveUp: "Move up",
  moveDown: "Move down",
  removeSlide: "Remove slide",
  speakerNotes: "Speaker notes",
  dismiss: "Dismiss",
  insertNumber: "Insert a number",
  save: "Save changes",
  whatChanged: "What changed? (optional)",
  saved: (n: number) => `Saved as version ${n}.`,
  vizzySaved: (n: number) => `Vizzy saved version ${n}. Your changes here aren't saved.`,
  discardMine: "Discard mine and show it",
  tabs: { slide: "This slide", sources: "Sources", checks: "Checks", talk: "Talk track" },
  sourcesEmpty: "This slide doesn't draw on anything YouGrow holds yet.",
  talkLine: "Speaker notes are your talk track.",
  talkSlide: (words: number, time: string) => `${words} words, about ${time}`,
  talkDeck: (words: number, time: string) => `${words} words, about ${time} at 150 words a minute, our estimate.`,
  rehearse: "Rehearse",
  ask: "Ask Vizzy to change this slide",
  askPlaceholder: "Such as: lead with the weekly growth",
  askPrefix: (n: number, text: string) => `On slide ${n}: ${text}`,
  saveFirst: "Save your changes first.",
  refreshed: (n: number) => `Numbers refreshed as version ${n}.`,
  upToDate: "Every number is up to date.",
  /** A refresh that changed nothing because a number couldn't be brought up to date: the lines under it say which and why. */
  nothingNew: "No number changed.",
  versionsTitle: "Versions",
  versionN: (n: number) => `Version ${n}`,
  byVizzy: "by Vizzy",
  byYou: "by you",
  byTeammate: "by a teammate",
  view: "View",
  putBack: "Put this version back",
  versionsFoot: "Every change is kept as a new version. The first version and the newest 11 are kept whole.",
  deleteConfirm: "Delete this deck and every version? This can't be undone.",
  cancel: "Cancel",
  footer: (n: number, date: string) => `Version ${n}, ${date}`,
} as const;

/** The editor under the slide: field names and the small actions beside them. */
export const EDITOR_WORDS = {
  headline: "Headline",
  points: "Points",
  point: (n: number) => `Point ${n}`,
  addPoint: "Add a point",
  removePoint: "Remove this point",
  columns: "Columns",
  leftTitle: "Left column",
  rightTitle: "Right column",
  addRow: "Add a row",
  removeRow: "Remove this row",
  people: "People",
  name: "Name",
  role: "Role",
  line: "One line",
  addPerson: "Add a person",
  removePerson: "Remove this person",
  layout: "Layout",
  section: "Section",
  full: "A slide holds 3 numbers at most.",
  noRoom: "No room for a number here. Shorten the text first.",
  typedMissing: "Say what it is and type the number.",
  typedSign: (sign: string, code: string | null) =>
    code ? `That number has ${sign} but the amount is in ${code}. Type it without the sign, or choose the currency it's in.` : `That number has ${sign}. Choose Money for an amount, or type it without the sign.`,
  rowLabel: "Label",
  rowValue: "Number",
  launchPick: "Choose one",
  working: "Working",
  saving: "Saving",
  noteSaved: "No change to save.",
  close: "Close",
} as const;

// ----- Pitch scripts (RAISE_SCRIPTS_ENABLED, scripts.ts) ----------------------------------------

/** What each part of a script does, as its label. */
export const SCRIPT_PART_LABEL: Record<ScriptPartKey, string> = {
  hook: "Hook",
  problem: "The problem",
  solution: "What we do",
  proof: "Proof",
  market: "The market",
  why_now: "Why now",
  competition: "Competition",
  team: "The team",
  use_of_funds: "What the money is for",
  repayment: "How it repays",
  ask: "The ask",
  close: "Close",
};

export const SCRIPT_WORDS = {
  card: "Pitch scripts",
  cardLine: "A 1 minute and a 3 minute pitch, written only from this deck, to say out loud.",
  length: (minutes: 1 | 3) => (minutes === 1 ? "1 minute" : "3 minutes"),
  title: (minutes: 1 | 3) => (minutes === 1 ? "1 minute pitch" : "3 minute pitch"),
  notWritten: "not written yet",
  rowLine: (words: number, version: number) => `${words} words · from version ${version}`,
  open: "Open",
  close: "Close",
  rehearse: "Rehearse",
  writeIt: "Write it",
  writeAgain: "Write again",
  copy: "Copy",
  copied: "Copied",
  writing: (minutes: 1 | 3) => `Writing your ${minutes === 1 ? "1 minute" : "3 minute"} pitch. It takes about 20 seconds.`,
  wordsLine: (words: number, time: string) => `${words} words, about ${time}`,
  stale: (from: number, now: number) => `Written from version ${from}. The deck is now at version ${now}.`,
  fromSlides: (slides: string[]) => (slides.length === 1 ? `From slide ${slides[0]}` : `From slides ${slides.slice(0, -1).join(", ")} and ${slides[slides.length - 1]}`),
  /** A slide's place and section: "5 · Traction". */
  slideRef: (n: number, section: string) => `${n} · ${section}`,
  leftOut: (n: number) => `I took out ${n} ${n === 1 ? "sentence" : "sentences"} that said a number this deck doesn't have.`,
  noChecks: "No checks to look at",
  byLine: (by: string, day: string) => `Written by ${by === "Vizzy" ? "Vizzy" : by === "You" ? "you" : "a teammate"}, ${day}`,
  onlyAdmins: "Only admins can write a script. You can open, copy and rehearse it.",
  saveFirst: "Save your changes first. A script is written from the saved deck.",
  /** The script route's refusals, in plain words. */
  errors: {
    not_written: "I couldn't write it just now. Try again in a minute.",
    deck_full: "This deck is too full to keep a script as well. Make a new deck and write the script there.",
    rate_limited: "That's a lot of scripts in a short time. Try again in a few minutes.",
    not_included: "Pitch scripts aren't part of this brand's plan.",
    failed: "Something went wrong. Try again.",
  },
  /** Checks on a script, which never block anything. */
  checks: {
    short: (words: number, min: number, minutes: 1 | 3) => `${words} words is short for ${minutes === 1 ? "1 minute" : "3 minutes"}. Aim for ${min} or more, or write it again.`,
    long: (words: number, max: number, minutes: 1 | 3) => `${words} words runs past ${minutes === 1 ? "1 minute" : "3 minutes"}. Aim for ${max} or fewer, or write it again.`,
    terms: "It names a valuation or terms. Leave them out and talk them through in the meeting.",
    figuresUnread: (language: string) => `Vizzy can't check the numbers in ${language} yet. Check each figure against the deck before you say it.`,
  },
  rehearseWords: {
    partOf: (n: number, total: number) => `Part ${n} of ${total}`,
    partTime: (now: string, target: string) => `This part ${now} of about ${target}`,
    hint: "Arrows or Space to move, T to restart the timer, Esc to leave.",
  },
} as const;

export const PRESENT_WORDS = {
  hint: "Arrows or Space to move, N for notes, T to restart the timer, Esc to leave.",
  slideTime: (now: string, target: string) => `This slide ${now} of about ${target}`,
  totalTime: (now: string, target: string) => `Total ${now} of about ${target}`,
  slideOf: (n: number, total: number) => `Slide ${n} of ${total}`,
  back: "Back",
  next: "Next",
  notes: "Notes",
  restart: "Restart the timer",
  leave: "Leave",
  noNotes: "No speaker notes on this slide.",
} as const;

/** The card Vizzy's chat shows after it saves a deck. */
export const CARD_NOTE = "A draft. Nothing is sent or shared.";

// ----- Vizzy in chat (src/lib/canvas/kinds/raiseDeck.ts) ----------------------------------------

/** What Vizzy relays after it drafts or changes a deck. Vizzy says these, so they speak as "I". */
export const CHAT_WORDS = {
  drafted: (slides: number, kind: string) => `Saved a first draft of ${slides} slides as version 1 (${kind}).`,
  outlineOnly: "I couldn't write the words just now, so each slide says what goes there. Ask me to draft it again later.",
  needs: (n: number, list: string) => `${n} ${n === 1 ? "slide still needs" : "slides still need"} something: ${list}.`,
  noNeeds: "No slide is waiting on anything.",
  checks: (n: number) => (n === 0 ? "No checks to look at." : `${n} ${n === 1 ? "check" : "checks"} to look at on the deck's page.`),
  draftOnly: "It's a draft: nothing is sent or shared.",
  saved: (n: number, note: string) => `Saved version ${n}. ${note}`,
  unchanged: "Nothing changed, so no new version was saved.",
  /** RAISE_NUMBERS_ENABLED: an item the readers expect that the draft couldn't show, what to do, and its link. */
  missingItem: (label: string, says: string, link?: string) => `Missing: ${label}.${says ? ` ${says}` : ""}${link ? ` (${link})` : ""}`,
  upToDate: "Every number is up to date, so no new version was saved.",
  /** The same, when a number couldn't be brought up to date: the warnings say which and why. */
  nothingNew: "No number changed, so no new version was saved.",
  /** RAISE_DECK_LANGUAGES_ENABLED: a language the brand doesn't offer, with the ones it does. */
  languagesOffered: (names: readonly string[]) => `decks here can be in ${orList(names)}. An admin adds another language in Settings › General › Languages`,
  cta: "Open deck",
  /** RAISE_REASONS_ENABLED: a fund's deck made from chat. */
  /** RAISE_SCRIPTS_ENABLED: a pitch script written from chat. */
  scripted: (minutes: 1 | 3, words: number, version: number) =>
    `Wrote the ${minutes === 1 ? "1 minute" : "3 minute"} pitch script, ${words} words, from version ${version}. It is on the deck's Talk track tab, to open, copy and rehearse.`,
  copied: (fund: string, n: number) => `Made a deck for ${fund} from the main deck, version ${n}, in the brand's default look. Read the fund with fund_read, then tune the cover, the ask and the slides about their stage and sectors with revise_raise_doc, putting the fund's fields you use in each ask and nothing else about the fund.`,
} as const;

/** Soft issues after a change: the version still saved. */
export const CHANGE_WARNINGS = {
  layoutHidesNumbers: (n: number) => `Slide ${n}'s layout shows numbers only inside its words: rewrite the slide to use the number, or change its layout to Big number.`,
  noData: (n: number, what: string) => `YouGrow has no ${what} to show yet, so slide ${n} shows a Needs instead.`,
  notRewritten: (n: number) => `I couldn't rewrite slide ${n} just now, so it is as it was.`,
  /** The fix pass after a draft (RAISE_NUMBERS_ENABLED). */
  claimsFixed: (n: number) => `Vizzy changed the words on slide ${n} to match its number.`,
  /** A refresh that couldn't read a tool's number again: the block keeps its figure. `many`: several on the slide, said once. */
  keptFigure: (tool: string | number, n: number | string, day: string | number, many = false) => `${tool} couldn't be read, so slide ${n} keeps its ${day} ${many ? "figures" : "figure"}.`,
  /** The same, when the tool was read and gave none for a reason we can say (MONTH_NUMBER_WORDS). */
  keptWhy: (why: string, n: number | string, day: string | number, many = false) => `${why}, so slide ${n} keeps its ${day} ${many ? "figures" : "figure"}.`,
  /** The same, for a number read from a tool's month rows after they are turned off (CONNECTOR_MONTHS_ENABLED). */
  keptMonthsOff: (n: number | string, day: string | number, many = false) => `Reading by month is off here, so slide ${n} keeps its ${day} ${many ? "figures" : "figure"}.`,
  /** A number with no figure yet, on a save, a draft or a refresh, because its tool couldn't be read. */
  noFigure: (tool: string | number, what: string) => `${tool} couldn't be read just now, so there's no figure yet for ${what}.`,
  /** A refresh whose tool is gone, filled by the other tool that gives the number. */
  movedTool: (n: number | string, what: string, to: string, from: string) => `Slide ${n}'s ${what} now comes from ${to}, as ${from} is no longer connected and shared with your team and Vizzy.`,
  addOutline: (n: number) => `I couldn't write slide ${n} just now, so it says what goes there.`,
  emptyNotes: (n: number) => `I couldn't write new notes for slide ${n} just now, so they are as they were.`,
} as const;

/** Why a change can't be made, each after "Some of that change wasn't valid". */
export const OP_ISSUES = {
  noSlide: (n: number, count: number) => `there is no slide ${n}, the deck has ${count}`,
  noPlace: (n: number, count: number) => `there is no place ${n} to move to, the deck has ${count} slides`,
  tooFew: "a deck keeps at least 3 slides",
  tooMany: "a deck holds at most 16 slides",
  full: (n: number) => `slide ${n} already holds 3 numbers`,
  removed: (n: number) => `slide ${n} is removed in the same change`,
  noPeopleList: "a launch's people need the one People list, which is off here",
  noLaunch: (name: string) => `no launch called "${name}"`,
  needsLaunch: "say which launch",
  notInQuote: (digits: string) => `the number ${digits} isn't in what the person said`,
  /** RAISE_NUMBERS_ENABLED: an amount with no currency, on a deck with no amount to take one from. */
  currencyNeeded: "say which currency: GBP, USD or EUR",
  /** RAISE_MORE_CURRENCIES_ENABLED: the same, naming every currency this deck takes. */
  currencyNeededOf: (codes: readonly string[]) => `say which currency: ${orList(codes)}`,
  /** A currency this deck or update doesn't offer (RAISE_MORE_CURRENCIES_ENABLED is off, or it is none of them). */
  currencyNotOffered: (code: string, codes: readonly string[]) => `amounts here can't be in ${code}: use ${orList(codes)}`,
  aboutUnit: (unit: string | number) => `that number takes the unit ${unit}`,
  aboutNotTyped: "that number can't be typed: choose one from the list",
  noneOnlyDebts: "only loan repayments can be none",
  notFilled: "YouGrow can't fill that number here: type it with typed_number, or choose one get_raise_doc lists",
  noProduct: (name: string | number) => `no product called "${name}"`,
  /** RAISE_NUMBERS_ENABLED: lenders look at sales, never sign-ups. */
  notForLenders: "a lender pack never shows sign-ups or their growth: use people on your list, or type the sales",
  scaledQuote: (digits: string) =>
    `these words name a figure in thousands or millions, so they hold no exact figure: quote only the words with ${digits}, or ask for the exact figure`,
  /** tool_wanted (RAISE_NUMBERS_ENABLED): the slide has no Need for that number. */
  noNeedFor: (n: number, what: string) => `slide ${n} has no Needs for ${what}: name the slide whose Needs ask for it`,
  /** tool_wanted, or a Need's tool on a save: words that look like a key are never kept. */
  looksLikeKey: "that looks like a key: never record keys, ask which tool instead",
  /** A run of months typed from chat: every figure must be in what the person said. */
  seriesNotInQuote: (digits: string) => `the number ${digits} in the months isn't in what the person said`,
  numbersOff: "that change isn't on here",
  /** A level (recurring revenue, customers) over months: only a chart month by month, never one figure. */
  levelMonths: "that number stands as of a day, so its months come only as a chart month by month: add it to a chart slide with no chart yet, or leave months out for today's figure",
  /** customerChurn and netRevenueRetention: a tool's last finished month, never a chart or a window. */
  oneMonthOnly: "that number is one figure, for the last finished month: leave weeks, months and days out",
  unknownLook: (keys: string) => `no such look: use ${keys}`,
} as const;

// ----- What investors and lenders look for, and asking for the rest (RAISE_NUMBERS_ENABLED) -------

/** "Stripe", "Stripe and ChartMogul", "A, B and C". */
export const andList = (names: readonly string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
/** "Stripe", "Google Analytics or Cloudflare", "A, B or C". */
export const orList = (names: readonly string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`);

/** What a kind of number is called in "Nothing in YouGrow reads ... yet", for items a tool can give. */
export const EVIDENCE_TOPIC: Readonly<Record<string, { any: string; sales?: string }>> = {
  recurring_revenue: { any: "revenue" },
  monthly_revenue: { any: "revenue", sales: "sales" },
  paying_customers: { any: "customers" },
  visits: { any: "visits" },
  search: { any: "search clicks" },
  conversion: { any: "conversions" },
};

/** Each item's state, its sentence and its actions: on New deck, on a slide's Needs and in Vizzy's answers. */
export const EVIDENCE_WORDS = {
  expected: { investor: "Investors expect this", lender: "Lenders expect this" },
  helps: "Helps",
  connectTo: (tools: string, what: string) => `Connect ${tools} to show ${what}.`,
  shareTo: (tool: string, what: string) => `Share ${tool} with your team and Vizzy to show ${what}.`,
  checkTo: (tool: string, what: string) => `${tool} couldn't be read. Check it to show ${what}.`,
  nothingReads: (topic: string) => `Nothing in YouGrow reads ${topic} yet.`,
  lenderMonths: "Lenders want 12 months of sales. Type them or paste them from your till or accounts.",
  typed: "Typed on this deck.",
  readLive: (tool: string) => `read from ${tool} once it's on the deck`,
  from: (tool: string) => `from ${tool}`,
  setUp: {
    no_launch: "Start a launch to collect sign-ups.",
    no_product: "Connect your product to count the people using it.",
    no_activity_date: "Your product doesn't send when each person was last active yet.",
    no_steps: "Your product has no getting started steps yet.",
    other: "Nothing to show yet.",
  },
  action: {
    where: "Where does it live?",
    whereMany: "Where do they live?",
    typeIt: "Type it",
    typeThem: "Type them",
    none: "None",
    startLaunch: "Start a launch",
    connectProduct: "Connect your product",
    howToSend: "How to send it",
    howToSteps: "How to add steps",
    connect: (tool: string) => `Connect ${tool}`,
    share: (tool: string) => `Share ${tool}`,
    check: (tool: string) => `Check ${tool}`,
  },
  member: { share: "Ask an admin to share it.", check: "Ask an admin to check it.", add: "Ask an admin to add it." },
  /** A Needs callout's second sentence for an item the readers expect. */
  expectsIt: (audience: "investor" | "lender", stage: "pre_seed" | "seed" | "loan") =>
    audience === "lender" ? "Lenders expect it." : stage === "seed" ? "Investors at seed expect it." : "Investors at pre-seed expect it.",
} as const;

/** New deck's "What we can show" card. */
export const NEW_DECK_WORDS = {
  title: "What we can show",
  line: (kind: "pre_seed" | "seed" | "lender", ready: number, toAdd: number) => {
    const who = kind === "lender" ? "For a lender pack, lenders look for these." : kind === "seed" ? "For a seed deck, investors look for these." : "For a pre-seed deck, investors look for these.";
    return `${who} ${ready} ready, ${toAdd} to add.`;
  },
  ready: "Ready",
  toAdd: "To add",
  typeAfter: "Type it after the draft.",
  typeThemAfter: "Type them after the draft.",
  alsoHeld: (list: string) => `Also held: ${list}.`,
  after: "Anything missing shows as Needs you can fill after.",
  noProfile: "Tell us what you run, so the deck uses your words.",
  settings: "Settings",
  settingsHref: "/admin/account/settings",
  unread: "Your numbers couldn't be read just now. The draft still fills what it can.",
  opensNewTab: "Opens in a new tab",
  /** A lender pack's words no number gives, added after the draft. */
  lenderWords: [
    { label: "When you started trading", says: "Add it to the cover after the draft." },
    { label: "Your own money going in", says: "Add it to the use of funds slide after the draft." },
  ],
} as const;

/** The pick card, "Where does it live?". */
export const WHERE_WORDS = {
  title: {
    recurring_revenue: "Where do your revenue numbers live?",
    monthly_revenue: "Where do your revenue numbers live?",
    paying_customers: "Where do your customer numbers live?",
    visits: "Where do your visits live?",
    search: "Where do your search clicks live?",
    conversion: "Where do your conversions live?",
  } as Readonly<Record<string, string>>,
  sales: "Where do your sales live?",
  connected: "Connected, not shared yet",
  failed: "Couldn't be read",
  could: "Opens in a new tab",
  typeTile: "Type it",
  typeThemTile: "Type them",
  typeLine: "The number, with where it's from.",
  typeMonthsLine: "One for each month, from your till, your accounts or a sheet.",
  paste: "or paste from a sheet",
  notYet: "Not yet",
  notYetLine: "Leave it off this deck for now.",
  notListed: "Not listed? Say which tool",
  placeholder: "Such as Paddle, Chargebee or your accounts",
  placeholderSales: "Such as your till, Square or Xero",
  send: "Send",
  noted: (tool: string) => `Thanks. We noted ${tool} for this deck.`,
  /** The deck has other unsaved changes: the tool goes with them on Save. */
  notedUnsaved: (tool: string) => `Noted ${tool}. Save your changes to keep it.`,
  key: "That looks like a key. Never paste keys here.",
  close: "Close",
} as const;
