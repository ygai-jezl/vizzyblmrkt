/**
 * The words of Brand › Look and of the look links (SITES_LOOKS_ENABLED), kept apart from the
 * screens so the help page and the tests can quote them. Product copy: src/lib/content/writingRules.ts.
 * The deck Look panel keeps its own lines (src/lib/raise/docs/words.ts LOOK_WORDS).
 */

/** Each look's name and its one line on Brand › Look. */
export const PAGE_LOOK_WORDS = {
  clean: { label: "Clean", line: "White, in your colour, fonts and logo. Decks in Clean look as they do today." },
  bold: { label: "Bold", line: "Your colour fills the top and the bands, with headings in capitals." },
  dark: { label: "Dark", line: "Near black, with your colour lightened until it reads." },
  paper: { label: "Paper", line: "Soft grey paper, thin rules and lighter headings." },
  showcase: { label: "Showcase", line: "White with quiet panels in your colour, made for pictures first. Pages only." },
  friendly: { label: "Friendly", line: "A soft ground in your colour, rounded corners and pill buttons. Pages only." },
} as const;

/** Brand › Look's own words. */
export const LOOK_PAGE_WORDS = {
  title: "Look",
  intro:
    "One look for your pages and decks, drawn in your colour and fonts. The waitlist on your own pages takes it, and pages built in your editor link it. Clean, Bold, Dark and Paper are your deck looks too.",
  decksToo: "Decks too",
  yours: "Your look",
  use: "Use this look",
  saving: "Saving…",
  saved: (label: string) => `${label} is now your look.`,
  savedWithDecks: (label: string) => `${label} is now your look, and new decks start in it.`,
  failed: "That didn't save. Try again in a moment.",
  adminsOnly: "Only admins can change the look.",
  sample: "Join the waitlist",
  sampleField: "Your email",
  sampleButton: "Join",
  colours: "Your colours and type",
  mainColour: "your main colour",
  noColour: "No main colour yet, so the looks use a blue.",
  headings: "Headings",
  body: "Body",
  changeColours: "Change in Colours",
  changeFonts: "Change in Fonts",
  contrast: "Every look works out its text, link and button colours from these, so they always read at 4.5 to 1 or more.",
  developers: "For developers and your editor",
  developersLine:
    "Pages built in your editor link your look, so changing it here changes them too. The waitlist on your own pages takes its button colours unless the page sets its own.",
  pickFirst: "Pick a look first. Its links show here once you have.",
  cssLabel: "CSS variables",
  tokensLabel: "Design tokens",
  copy: "Copy",
  copied: "Copied",
} as const;

/** What get_look says when the brand hasn't picked a look. */
export const NO_LOOK_YET = "No look yet. Pick one on Brand › Look.";
