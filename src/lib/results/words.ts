/**
 * What One number, one week says (BRAND_RESULT_ENABLED), on Insights, Home and the quarter's goal.
 * The help page quotes these, so the two never drift apart. Client safe: words only.
 */
export const RESULT_WORDS = {
  // Picking the number.
  pickTitle: "What do you want more of?",
  pickLead: "Pick one. You'll see it every week, with what you did to move it.",
  signups: "Waitlist sign-ups",
  payments: "Payments taken",
  app: "Something in your app",
  appHint: "Such as a booking or a first order",
  appChoose: "Choose an action",
  site: "Something on your site",
  siteHint: (tool: string) => `Such as a booking or an order, from ${tool}`,
  siteChoose: "Choose what to count",
  siteLooking: (tool: string) => `Checking what's marked in ${tool}`,
  /** What Google Analytics calls something a site marks as worth counting. */
  nothingMarked: (tool: string) => `Nothing is marked as a key event in ${tool} yet. Mark a booking or an order there, then reload this page.`,
  /** Google Analytics marks purchases by itself, so there can be a list without what they are after. */
  notListed: (tool: string) => `Not here? Mark it as a key event in ${tool}, then reload this page.`,
  /** The number they have, when it isn't in the list any more: it is counted by its name, marked or not. */
  notMarkedNow: (tool: string) => `The one you have isn't marked as a key event in ${tool} any more. YouGrow still counts it.`,
  /** The one thing an app has named or a site marks, where several say only where they are from. */
  oneAction: (name: string, source: string) => `${name}, from ${source}`,
  countedByUs: "Counted by YouGrow",
  from: (source: string) => `From ${source}`,
  /** One of several accounts with a tool, as Settings, Connections names it. */
  toolFor: (tool: string, account: string) => `${tool} for ${account}`,
  /** Where the name alone doesn't say which: it has none, or another has it too. */
  connectedOn: (day: string) => ` (connected on ${day})`,
  accountChoose: "Choose an account",
  connect: "Connect",
  connectTool: (tool: string) => `Connect ${tool}`,
  notShared: (tool: string) => `${tool} isn't shared with your team and Vizzy yet`,
  share: "Share it",
  notWorking: (tool: string) => `${tool} isn't working just now`,
  fix: "Fix it",
  noActions: (product: string) => `${product} is connected, but hasn't named any actions yet`,
  setUp: "Set it up",
  notChecked: "We couldn't check this just now. Reload the page to try again.",
  lastWeek: (said: string) => `${said} last week`,
  /** Early in the week, for what a tool may still add to. */
  soFar: (said: string) => `${said} so far`,
  about: (n: string) => `About ${n}`,
  countingLast: "Counting last week",
  /** Early in the week a tool may still be on its last day. */
  lastNotIn: "Last week isn't all in yet",
  notCounted: "We couldn't count last week just now",
  use: "Use this number",
  keep: "Keep the number I have",
  member: "Only an admin can change this.",
  failed: "Couldn't save. Try again.",
  notOffered: "That can't be counted any more. Reload the page and pick another.",
  // The week.
  cardTitle: "What we did, what moved",
  weekOf: "Week of",
  showTable: "Show as a table",
  change: "Change the number",
  unread: "We couldn't read this just now. Reload the page to see it.",
  noNumber: "No number for this week",
  checkTool: "Check it",
  /** For an action in the catalog that has never arrived. */
  neverSent: (product: string) => `${product} hasn't sent this yet, so there's nothing to count.`,
  wentOut: "What went out",
  /** What somebody put up by hand can't be seen from here. */
  nothingOut: "We didn't see anything go out that week.",
  /** Never that it brought nobody: somebody it brought can come without being seen. */
  noneTraced: "None traced",
  noLink: "It had no tagged link in it",
  rest: "We can't trace the rest",
  /** What is left may have come from a link with no tag, or through the brand's own form, which says nothing of how. */
  restWhy: "They came another way or later, or we couldn't see how",
  /** An app's action: the number holds each time, and a person is only counted once beside what brought them. */
  restWhyApp: "They came another way or later, did it more than once, or we couldn't see how",
  showMore: (n: string) => `Show ${n} more`,
  leftOut: (n: string) => `${n} more that there was no room for`,
  cameFromIt: (n: string) => `Came from it: ${n}`,
  howSignups: "People who signed up on the page your link opened or the one after it, or from your article.",
  /** On a copy that doesn't tag links, so an article is all that can be seen. */
  howArticles: "People who signed up from your article.",
  howEvent: "People who clicked a link in an email from one of your journeys, and did it within a day.",
  /** Google Analytics goes on putting a visit straight to the site down to the link before it, for up to 90 days. */
  howAction: "Each time it was done by someone whose last link to your site was one you sent or posted, or in a visit that began on your article.",
  /** On a copy that doesn't tag links, so the page a visit began on is all there is to go by. */
  howActionArticles: "Each time it was done in a visit that began on your article.",
  noTrace: (tool: string) => `${tool} doesn't say which link a payment came from, so we can't tell what brought it.`,
  /** For something done on the site, whose tool would say, in a week it didn't. */
  notTraced: (tool: string) => `We couldn't read what brought them from ${tool}.`,
  /** While a week waits for that alone. */
  numberIn: (tool: string) => `${tool} gave the number, but not what brought it.`,
  /** In place of a total and a rest: a 0 would read as if it had brought nobody. */
  noneSeen: "We didn't see anyone come from what went out, so we can't tell what brought them.",
  tooFew: "That's too few to judge by. Keep going before you drop anything.",
  /** Beside a week with none, for something done on the site: it may only look quiet. Only of the days looked at, as the card stays up for a week. */
  lastOne: (day: string, end: string, tool: string) => `The last one before that week was on ${day}. If you had any between then and ${end}, they didn't reach ${tool}.`,
  noneBefore: (end: string, tool: string) => `There were none in the 3 months before that week either. If you had any by ${end}, they didn't reach ${tool}.`,
  inexact: (tool: string) => `${tool} says this number isn't exact.`,
  /** What brought them, for something done on the site. */
  inexactTrace: (tool: string) => `${tool} says what brought them isn't exact, so something may be missing.`,
  /** Turned off by whoever runs the copy, so nobody here can put it right. */
  off: (tool: string) => `This copy of YouGrow doesn't read this from ${tool} just now. Whoever runs it can turn it on.`,
  /** Of what went out with no count beside it: an app can't see a post, and a newsletter's readers have joined. */
  cantTell: "Where there's no number, we can't tell.",
  capped: "There was more than we can look through, so something may be missing.",
  ask: "Ask Vizzy what to do next",
  /** What the button asks. */
  askVizzy: "What should we do this week?",
  // Home and the quarter's goal.
  homePick: "Pick one number",
  homePickHint: "See it here every week",
  homeUnread: "We couldn't read this just now",
  goalKnow: "How we'll know",
  goalPick: "Pick your one number",
  /** What went out with no name of its own. */
  untitled: "Untitled",
  goneJourney: "A deleted journey",
} as const;

/** What sign-ups come from, as a source beside a product's or a tool's name. */
export const OUR_NAME = "YouGrow";
