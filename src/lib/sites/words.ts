import { z } from "zod";
import { workKeyAppLabel } from "@/lib/work/keys/types";

/**
 * The words of the waitlist on any page: what a refused page is told, and (with the Page & widget
 * section) what the brand reads. Kept to src/lib/content/writingRules.ts; words.test.ts checks.
 * The help page quotes each refusal as it is written here.
 */

/** Why a page's request was refused. Each answers with its own message. */
export type PageRefusal =
  | "page_key_unknown"
  | "page_key_other_launch"
  | "origin_missing"
  | "origin_not_verified"
  | "tests_off"
  | "unknown_tenant"
  | "unavailable"
  | "too_many";

/** A refused page's answer, as the OpenAPI spec documents it. */
export const PageRefusalReplySchema = z.object({
  error: z.enum(["page_key_unknown", "page_key_other_launch", "origin_missing", "origin_not_verified", "tests_off", "unknown_tenant", "unavailable", "too_many"]),
  message: z.string().describe("What the form shows: a reason and what to do."),
});

/** What the form shows when a page's request is refused: a reason and what to do. */
export const PAGE_REFUSALS: Record<PageRefusal, string> = {
  page_key_unknown: "This form's page key isn't one YouGrow knows. It may have been replaced: copy the snippet again from the idea's Page & widget tab.",
  page_key_other_launch: "This page key belongs to another idea. Copy the snippet again from this idea's Page & widget tab.",
  origin_missing: "YouGrow couldn't tell which site this page is on, so the form can't take sign-ups here.",
  origin_not_verified: "This site isn't one of the brand's verified domains, so the form can't take sign-ups here. Add and verify the domain in YouGrow first.",
  tests_off: "Test sign-ups are turned off, so this form can't take sign-ups from this page.",
  unknown_tenant: "This brand isn't taking sign-ups right now.",
  unavailable: "YouGrow couldn't answer just now. Try again in a minute.",
  too_many: "Too many tries from this page. Wait a minute, then try again.",
};

/**
 * Put it on any page, on an idea's Page & widget tab. `{one}` is the word for one idea or launch,
 * `{place}` where the brand verifies its domains (place("sending")).
 */
export const PANEL_WORDS = {
  pill: "Any page",
  title: "Put it on any page",
  intro:
    "Add this {one}'s waitlist to a page you host, such as a Lovable, Webflow or hand made page. It takes the page's font and colours and uses this {one}'s questions, consent words and emails.",
  keyTitle: "Page key",
  keyHelp: "The key is public, like the snippet it sits in. It only works on pages on your verified domains.",
  noKey: "Make a page key to get the snippet.",
  noKeyMember: "An admin can make the page key.",
  make: "Make a page key",
  snippetTitle: "Snippet",
  snippetHelp: "Paste it where the form should go. Load the script once on each page.",
  copy: "Copy snippet",
  copied: "Copied",
  worksOn: "Works on",
  worksOnHelp: "Pages on these verified domains can take sign-ups.",
  noDomains: "No verified domains yet, so real sign-ups can't come in. Add and verify a domain in {place}.",
  addDomain: "Add a domain in {place}",
  tryIt: "Try it on your computer",
  tryItHelp:
    "Open your page from localhost or 127.0.0.1 and every sign-up is a test. Tests never count, send no emails except to your team's own addresses, and are gone after a day. Add the test attribute to try it on a live page.",
  style: "Style",
  styleHelp: "The form uses your page's font and colours. Set --yg-accent, --yg-accent-text, --yg-radius, --yg-border, --yg-gap, --yg-field-bg or --yg-muted to change it.",
  replace: "Replace the key",
  replaceAsk: "Replace this key? Pages with the old key stop taking sign-ups until you paste the new snippet.",
  replaceConfirm: "Replace key",
  cancel: "Cancel",
  loadError: "The page key couldn't be loaded. Refresh the page to try again.",
  failed: "That didn't work. Try again.",
} as const;

/**
 * Page addresses on a launch's Page & widget tab (SITES_TAG_VERIFY_ENABLED): an address a brand
 * can't add DNS records to, proven by a tag on its home page. `{address}` is the address.
 */
export const PAGE_ADDRESS_WORDS = {
  title: "Page addresses",
  /** Page addresses are in beta, open to every brand: a Beta tag beside the title, and this line under its help. */
  beta: "Page addresses are in beta, so how they work may still change. If something looks wrong, tell whoever runs your copy of YouGrow.",
  help: "For pages on an address you can't add DNS records to, such as an app on base44.app. Prove the address with a tag on its home page, and pages there can take sign-ups.",
  none: "No page addresses yet.",
  label: "Address",
  placeholder: "yourapp.base44.app",
  add: "Add a page address",
  memberNote: "An admin can add page addresses.",
  tagStep: "Put this tag in the head of the home page at {address}, publish, then check. If the home page sends visitors to another page, put the tag in the head of every page.",
  copyTag: "Copy tag",
  copied: "Copied",
  check: "Check",
  checking: "Checking",
  remove: "Remove",
  removeAsk: "Remove {address}? Pages there stop taking sign-ups.",
  removeConfirm: "Remove address",
  cancel: "Cancel",
  weekly: "We look for the tag once a week, so leave it in place.",
  states: {
    pending: "Waiting for the tag",
    proven: "Takes sign-ups",
    dropped: "Stopped",
  },
  /**
   * YouGrow reads the page the address sends, following the server's redirects and only on that address. So a
   * home page that sends visitors on has nowhere of its own for the tag, and one that leads to the brand's own
   * domain can't be read.
   */
  results: {
    found: "Tag found. Pages here can take sign-ups.",
    not_in_head: "The tag is on the page but not in its head. Move it into the head, publish, then check again.",
    missing: "No tag on the home page yet. Publish after adding it, then check again. If the home page sends visitors to another page, put the tag in the head of every page.",
    unreachable: "The home page couldn't be read. Make sure the address opens in a browser and is published. If it sends visitors to your own domain, verify that domain instead.",
    taken: "Another brand already uses this address.",
  },
  dropped: {
    tag_gone: "The tag was missing two weeks running, so pages here stopped taking sign-ups. Put it back, then check again. If the home page sends visitors to another page, put the tag in the head of every page.",
    unreachable: "The home page couldn't be read two weeks running, so pages here stopped taking sign-ups. Check again once it opens. If it sends visitors to your own domain, verify that domain instead.",
    taken: "Another brand proved this address, by its tag first or by verifying the domain, so pages here stopped taking sign-ups.",
  },
} as const;

/**
 * The help under Page addresses, naming the address each app builder that is on gives its apps (`hosts`,
 * from appHostsOn()). With none on it names base44.app, as an example.
 */
export function pageAddressHelp(hosts: readonly string[] = []): string {
  return hosts.length ? PAGE_ADDRESS_WORDS.help.replace("base44.app", hosts.join(" or ")) : PAGE_ADDRESS_WORDS.help;
}

/** Words that give one example of an address (the box, and why one was refused), on the first of those hosts. */
export function onExampleHost(text: string, hosts: readonly string[] = []): string {
  return hosts[0] ? text.replace("base44.app", hosts[0]) : text;
}

/** Why adding, checking or removing a page address didn't work. */
export const PAGE_ADDRESS_ERRORS = {
  invalid_address: "That isn't a web address. Type it like yourapp.base44.app.",
  not_https: "Only https addresses can be added.",
  has_port: "Use the address without a port number.",
  reserved: "That address can't be added.",
  already_verified: "That address is already one of your verified domains, so it works as it is.",
  taken: "Another brand already uses this address.",
  too_many: "You have 10 page addresses already. Remove one to add another.",
  too_many_calls: "Too many tries in a minute. Wait a moment and try again.",
  not_found: "That address is no longer on the list. Reload the page to see the list as it is.",
  failed: "That didn't work. Try again.",
} as const;

/** The page a test's confirm link opens when its test page is on a person's own computer. */
export const TEST_CONFIRMED_WORDS = {
  title: "Test confirmed",
  body: "This was a test sign-up: nothing was counted, and it is gone after a day.",
  back: "Back to your test page",
} as const;

/** A panel line with its names filled in. */
/** The Page card on an idea's Overview (SITES_PAGES_ENABLED). `{one}` is the idea word. */
export const PAGE_CARD_WORDS = {
  title: "Your page",
  intro: "Visits and sign-ups on the pages that carry this {one}'s waitlist.",
  days7: "7 days",
  days30: "30 days",
  visits: "Visits",
  signups: "Sign-ups",
  rate: "Sign-up rate",
  ai: "From AI answers",
  pages: "Pages",
  sources: "Where people came from",
  hosted: "Your waitlist page",
  hostedVersion: "Your page, version {n}",
  other: "Other",
  noRate: "No visits yet",
  empty: "No visits in these days yet. Share the {one}'s page or put its waitlist on a page of your own, and visits show here within a minute.",
  help: "How visits are counted",
  failed: "The page numbers couldn't be read just now. Reload the page to try again.",
};

/** Your pages on the Page & widget tab's Any page section (SITES_PAGES_ENABLED). `{one}` is the idea word. */
export const YOUR_PAGES_WORDS = {
  title: "Your pages",
  help: "Pages of your own that carry this {one}'s waitlist. A page with the parts or the embed shows here after its first visit. Connect a page to check it now and again each day.",
  empty: "No pages yet.",
  address: "Page address",
  placeholder: "https://www.example.com/waitlist",
  connect: "Connect a page",
  checking: "Checking the page…",
  checkAgain: "Check again",
  remove: "Remove",
  seen: "Found by a visit",
  connected: "Connected",
  lastVisit: "Last visit {when}",
  noVisit: "No visits yet",
  loadError: "Your pages couldn't be loaded. Reload the page to try again.",
};

/** What each check result says on Your pages: a short label, then what it means and what to do. */
export const PAGE_STATUS_WORDS = {
  live: { label: "Live", text: "The waitlist is on this page." },
  not_seen: {
    label: "Not seen yet",
    text: "The page loads, but its waitlist isn't seen yet. Pages that build themselves in the browser, like Lovable's, confirm on their first visit.",
  },
  not_verified: { label: "Not verified", text: "This page isn't on one of your verified domains, so it can't take sign-ups. Verify its domain, then check again." },
  unreachable: { label: "Couldn't reach it", text: "YouGrow couldn't read this page. Check the address and that the page is public, then check again." },
} as const;

/** What Connect a page, Check again and Remove say when they don't work, by the API's reason. */
export const YOUR_PAGES_ERRORS = {
  invalid_address: "That isn't a page address. Paste the page's full address, starting with https://.",
  https_only: "Only https pages can be checked. Use the page's https address.",
  too_many_checks: "Too many checks in a minute. Wait a moment and try again.",
  too_many_pages: "This {one} has 50 connected pages already. Remove one to connect another.",
  page_not_found: "That page is no longer on the list. Reload the page to see the list as it is.",
  failed: "That didn't work. Try again.",
} as const;

/** Each source's name on the Page card and in Vizzy's answers. */
export const SOURCE_WORDS = {
  search: "Search",
  ai: "AI answers",
  social: "Social",
  email: "Email",
  direct: "Direct",
  other: "Other",
} as const;

export function panelWords(text: string, names: { one?: string; place?: string } = {}): string {
  return text.replace(/\{(one|place)\}/g, (all, k: "one" | "place") => names[k] ?? all);
}

/** The snippet a brand pastes: the script, once, and the form. */
export function pageSnippet(scriptUrl: string, keyId: string): string {
  return `<script src="${scriptUrl}" defer></script>\n<yg-waitlist key="${keyId}"></yg-waitlist>`;
}

/**
 * The Build in Antigravity sheet on a launch's Page & widget tab (SITES_EDITOR_DOOR_ENABLED). `{one}`
 * is the idea word, `{brand}` the brand's name and `{name}` the launch's.
 */
export const EDITOR_DOOR_WORDS = {
  button: "Build in Antigravity",
  title: "Build in Antigravity",
  intro: "Make this {one}'s page in your own AI editor. YouGrow keeps the waitlist, the look and the results.",
  keyTitle: "Make your key",
  keyText: "Make a key for {brand}. It opens Sites, and Work only if you tick it. Never paste the key into a chat.",
  keyOpens: "What the key can do",
  keySites: "read this brand's ideas, look and waitlist, and connect pages",
  keyWork: "tasks, plans and the Log, for when you also plan your work in Antigravity",
  workTick: "Work too",
  recordTick: "Record these chats in Work",
  keyRecord: "each Antigravity conversation shows on Work's Today and on its task, with no transcript",
  makeKey: "Make a key",
  making: "Making the key…",
  shownOnce: "Shown once. Copy it now: YouGrow keeps only a fingerprint, so if you lose it, make a new one.",
  setupTitle: "Set up Antigravity",
  setupWait: "Make the key first: the lines to run come with it.",
  askTitle: "Ask for the page",
  prompt: "Build the page for my YouGrow {one} “{name}”",
  askText: "Your editor's AI reads the {one}, your look and voice, and builds the page with your waitlist in it. You host it wherever you like.",
  liveTitle: "Connect the live page",
  liveText: "Once it's live, your editor connects it to this {one}, or paste its address in Your pages. Its visits and sign ups show on the Page card.",
  canTitle: "It can",
  can: ["Read this {one}, your look, voice and waitlist", "Connect your live page to this {one}", "Read visits and sign ups as totals"],
  cantTitle: "It can't",
  cant: ["Put a page live for you", "See anyone's email address", "Send emails or posts"],
  copy: "Copy",
  copied: "Copied",
  done: "Done",
  signInTitle: "Sign in again to make a key",
  signIn: "Sign in again",
  readOnly: "Your brand's plan connects keys read only, so the editor can read but can't make a page key or connect a page. Writing back comes with Pro.",
  help: "How it works: build your page in Antigravity",
} as const;

/**
 * The editors Build in your editor sets up (Work task 26, website builder 8, while
 * SITES_MORE_EDITORS_ENABLED is on), by the app their key is made for. `cursor` is Grok Build.
 */
export const EDITOR_APPS = ["antigravity", "claude_code", "cursor", "vscode"] as const;
export type EditorApp = (typeof EDITOR_APPS)[number];

export function isEditorApp(value: unknown): value is EditorApp {
  return typeof value === "string" && (EDITOR_APPS as readonly string[]).includes(value);
}

/**
 * Build in your editor's own words; the rest of the sheet keeps EDITOR_DOOR_WORDS. `{editor}` is
 * the picked editor's name.
 */
export const MORE_EDITORS_WORDS = {
  button: "Build in your editor",
  title: "Build in your editor",
  editorTitle: "Your editor",
  editorNote: "Only step 2 changes with your editor. Pick it before you make the key: the key is named for it.",
  about: {
    antigravity: "Records chats in Work",
    claude_code: "Terminal, desktop app or VS Code",
    cursor: "The plugin and both servers",
    vscode: "With GitHub Copilot",
  } satisfies Record<EditorApp, string>,
  keyWork: "tasks, plans and the Log, for when you also plan your work in {editor}",
  keyRecord: "each {editor} chat shows on Work's Today and on its task, with no transcript",
  named: "Named {key} on Work keys.",
  setupTitle: "Set up {editor}",
  help: "How it works: build your page in your editor",
} as const;

/**
 * Build in your editor's How it connects (website builder 9, while MCP_SIGN_IN_ENABLED is on): Sign
 * in with YouGrow, the default, with no key to copy, or With a key, the steps above. `{editor}` is the
 * picked editor's name and `{brand}` the brand's.
 */
export const SIGN_IN_DOOR_WORDS = {
  choiceTitle: "How it connects",
  signIn: "Sign in with YouGrow",
  signInAbout: "No key to copy. Your editor opens YouGrow in your browser to sign in.",
  withKey: "With a key",
  withKeyAbout: "Make a key here and paste it once.",
  /** Added for the two editors Work records chats from. */
  withKeyRecords: "Needed to record your chats in Work.",
  editorNote: "Steps 1 and 2 change with your editor.",
  antigravityAbout: "App, IDE or CLI",
  addTitle: "Add YouGrow to {editor}",
  opens: "What it opens",
  signInTitle: "Sign in",
  /** How each editor signs in, the first time it uses YouGrow's Sites server. */
  steps: {
    claude_code: "Start a new Claude Code chat and run /mcp. Pick yougrow-sites and sign in: your browser opens YouGrow. Pick {brand} and press Allow.",
    antigravity: "In Antigravity, run /mcp, pick yougrow-sites and choose Authenticate: your browser opens YouGrow. Pick {brand} and press Allow, then paste the code Antigravity's page shows into Antigravity.",
    cursor: "Open Customize in Grok Build's sidebar and turn on yougrow-sites. When it asks you to sign in, your browser opens YouGrow: pick {brand} and press Allow.",
    vscode: "Run Chat: Open Customizations, then open MCP Servers. On yougrow-sites, open the … menu and choose Authenticate: your browser opens YouGrow. Pick {brand} and press Allow.",
  } satisfies Record<EditorApp, string>,
  workToo: "Then the same for yougrow-work.",
  grokPort: "Grok Build signs in through port 8787 on this computer. If something else is using it, close that and try again.",
  connected: "Each app you connect shows on Work keys under Connected apps, where you can disconnect it. It stops within a minute.",
  cantRecord: "Record your chats in Work: pick With a key for that",
} as const;

/** An editor's name on the sheet: Cursor by its new name, Grok Build (Cursor). */
export function editorName(editor: EditorApp): string {
  return workKeyAppLabel(editor, true);
}

/** A Build in your editor line with the editor's name in it. */
export function editorLine(text: string, editor: EditorApp): string {
  return text.replace(/\{editor\}/g, () => editorName(editor));
}

/** The address of a launch's Page & widget tab with the sheet open for an editor, where a fresh sign in comes back to. */
export const EDITOR_DOOR_PARAM = "build";
/** With a key on How it connects (website builder 9), for a fresh sign in made to make a key. */
export const EDITOR_DOOR_HOW_PARAM = "how";
export function editorDoorPath(launchId: string, editor: EditorApp, how?: "key"): string {
  return `/admin/launches/${encodeURIComponent(launchId)}/widget?${EDITOR_DOOR_PARAM}=${editor}${how ? `&${EDITOR_DOOR_HOW_PARAM}=${how}` : ""}`;
}

/**
 * A line of the Build in Antigravity sheet with its names filled in: {one} (idea or launch), {brand}
 * and {name}. A function fills each, so a name holding $& or $' stays as it was typed.
 */
export function editorDoorLine(text: string, names: { one: string; brand: string; name: string }): string {
  return text.replace(/\{(one|brand|name)\}/g, (_all, k: "one" | "brand" | "name") => names[k]);
}

/** The key's name: the editor and the launch, cut to a key name's 60 characters. */
export function editorKeyName(launchName: string, editor: EditorApp = "antigravity"): string {
  const name = `${editorName(editor)}: ${launchName.replace(/\s+/g, " ").trim()}`;
  return name.length <= 60 ? name : `${name.slice(0, 59).trimEnd()}…`;
}

/**
 * What the checks on an idea's page say (src/lib/sites/pages/checks.ts). `{place}` is where the
 * brand sets its privacy policy link (place("sending")), `{field}` the block and field a house
 * word is in, `{what}` the text and ground that don't read. The help page quotes each.
 */
export const CHECK_WORDS = {
  privacyMissing: "Add your privacy policy link in {place} first: every page we host links to it.",
  privacyDefault: "This page links to YouGrow's default privacy policy. Add your own in {place}.",
  consentMissing: "The form on this page shows no consent words, so it can't go live. Reload the page and try again.",
  consentOff: "This copy of YouGrow shows no consent words under forms. Say on the page what people agree to when they join.",
  contrast: "Some text doesn't read clearly on its background ({what}). Pick another look.",
  heading: "Give the Hero a heading: it is the page's one main heading.",
  houseWords: "{field} has a dash as punctuation or a phrase that reads as written by AI. Reword it.",
  houseWordsQuote: "{field} has a dash as punctuation or a phrase that reads as written by AI. Quotes stay word for word, so edit or remove it yourself.",
  weight: "This page is heavier than we'd like. Shorten the longest answers or quotes.",
  link: "The footer's contact isn't an https address or an email address. Fix it before you publish.",
  leaderboardOff: "The Leaderboard is on the page, but its leaderboard is off. In Settings, under Gamification, turn on Show the referral leaderboard and give it a Leaderboard length, or remove the block.",
  /** Pictures (SITES_FULL_EDITOR_ENABLED): `{page}` and `{pictures}` are in KB. */
  weightWithPictures: "This page is about {page} KB, plus {pictures} KB of pictures, heavier than we'd like. Shorten the longest answers or quotes.",
  pictureWeight: "This page is about {page} KB, plus {pictures} KB of pictures. Use fewer pictures, or smaller ones.",
  pictureDescription: "{field} has no description. Say what it shows, for people who can't see it.",
  pictureGone: "{field} was deleted, so visitors see none. Choose another picture, or take it off.",
} as const;

type CheckNames = { place?: string; field?: string; what?: string; page?: string; pictures?: string };

/** A check's words with its names filled in. A function fills each, so a name holding $& stays as typed. */
export function checkLine(text: string, names: CheckNames): string {
  return text.replace(/\{(place|field|what|page|pictures)\}/g, (all, k: keyof CheckNames) => names[k] ?? all);
}

/**
 * An idea's page on the admin screens (SITES_EDITOR_ENABLED): the card at the top of the Page &
 * widget tab, the page view, Publish and Versions, and the preview's bar. `{n}` is a version's
 * number, `{one}` the word for one idea or launch, `{address}` the idea's address. The help page
 * quotes the messages.
 */
export const SITE_PAGE_WORDS = {
  cardTitle: "Your page",
  cardIntro: "A page for this {one}, made from its own words. Free, with no AI.",
  make: "Make a page",
  making: "Making…",
  live: "Live version {n}",
  notLive: "Not published yet",
  draftChanged: "Draft changes",
  draftSaved: "Draft saved",
  draftSavedAt: "Draft saved {when}",
  edit: "Edit page",
  view: "View it",
  address: "Address",
  viewTitle: "Your page",
  viewIntro: "This is the draft, and it saves by itself. Visitors see the live version at the {one}'s address until you publish again.",
  checks: "Checks",
  checksNone: "Nothing to fix.",
  stops: "Stops Publish",
  advice: "Advice",
  preview: "Preview",
  publish: "Publish",
  publishing: "Publishing…",
  publishTitle: "Publish version {n}?",
  publishLine: "It goes live at {address} straight away. Everyone with the link sees it.",
  publishTesting: "This {one} is Exploring. Publishing moves it to Testing.",
  publishFirst: "Until now this address showed your sign-up page. From now on it shows this page.",
  cancel: "Cancel",
  published: "Version {n} is live.",
  versions: "Versions",
  versionsNone: "No versions yet. Publish to make the first.",
  versionLine: "Version {n}",
  liveBadge: "Live",
  restoredFrom: "restored from version {n}",
  draftedByVizzy: "drafted by Vizzy",
  restore: "Restore",
  restoreTitle: "Restore version {n}?",
  restoreLine: "It goes live again as a new version and becomes the draft. Changes in the draft since the live version are lost.",
  restored: "Version {n} is live again.",
  previewBar: "Preview: only your team can open this page. Sign-ups here are tests: never counted, gone in a day, and the confirm email goes only to you.",
  memberNote: "Only admins can make, change, publish or restore a page.",
  takenDown: "This page was taken down after a report. Visitors see that it isn't available, and nobody can join from it until it's restored.",
} as const;

/** The editor's words (SITES_EDITOR_ENABLED): changing the words in place, show and hide, the look, the size, undo and saving. */
export const SITE_EDITOR_WORDS = {
  done: "Done",
  intro: "Click any words on the page to change them, or use the fields beside it. Changes save as you go and stay in the draft until you publish.",
  undo: "Undo",
  redo: "Redo",
  saved: "Saved",
  saving: "Saving…",
  waiting: "Saving soon",
  failed: "That didn't save. It tries again when you next change something.",
  conflict: "Someone else changed this draft. Reload to see their changes.",
  invalid: "Not saved yet: fix the field marked below first.",
  reload: "Reload",
  publishWaits: "Publish waits until your changes are saved.",
  look: "Look",
  lookIntro: "Each look lays the page out its own way, in your colours and fonts.",
  size: "Size",
  desktop: "Desktop",
  tablet: "Tablet",
  phone: "Phone",
  fieldsTitle: "Every field",
  show: "Show this block",
  hiddenNote: "Hidden: visitors don't see it.",
  addQuote: "Add a quote",
  removeQuote: "Remove quote {n}",
  addQuestion: "Add a question",
  removeQuestion: "Remove question {n}",
  quotesFull: "Three quotes at most.",
  questionsFull: "Eight questions at most.",
  addStep: "Add a step",
  removeStep: "Remove step {n}",
  moveStepUp: "Move step {n} up",
  stepsFull: "Four steps at most.",
  stepsFew: "Two steps at least.",
  addBenefit: "Add a benefit",
  removeBenefit: "Remove benefit {n}",
  moveBenefitUp: "Move benefit {n} up",
  benefitsFull: "Four benefits at most.",
  benefitsFew: "Two benefits at least.",
  leaderboardNote: "The rows come from the idea's leaderboard: a first name and an initial, and how many each brought in.",
  statusNote: "People type their email to see their place. It works on the live page and in Preview.",
  emptyNote: "Empty blocks don't show on the page.",
  left: (n: number, max: number) => `${n} of ${max}`,
  linkProblem: "Use an email address or an address that starts with https://.",
  countProblem: "Keep {count} where the number goes.",
  countHint: "{count} becomes how many have joined. The line shows once someone has.",
  formNote: "The form works on the live page and in Preview.",
  /** An Image band with no picture yet, in the editor. Visitors don't see the block until it has one. */
  noPicture: "No picture yet. Visitors see this block once it has one.",
  /** The picture picker (SITES_FULL_EDITOR_ENABLED). */
  choosePicture: "Choose a picture",
  changePicture: "Change the picture",
  pickerTitle: (block: string) => `Choose a picture for the ${block}`,
  pickerPageTab: "Page pictures",
  pickerImagesTab: "From Images",
  pickerUpload: "Upload a picture",
  pickerWorking: "Working on it",
  pickerDetails: "Pictures are made smaller here, then kept without their details, such as where and when they were taken.",
  pickerNone: "No page pictures yet. Upload one, or copy one from Images.",
  pickerPublic: "A copy of the image you pick becomes a page picture. Page pictures are public: anyone can see them on the page. The image in Images stays private.",
  pickerImagesNone: "No images in Images yet.",
  pickerCopy: (title: string) => `Copy ${title} to page pictures`,
  pickerCopyShort: "Copy",
  pickerCopied: "Copied to page pictures, and picked. Press Use this picture to put it on the page.",
  pickerMore: "Show more images",
  pickerDelete: (title: string) => `Delete ${title}`,
  pickerDeleteShort: "Delete",
  pickerUse: "Use this picture",
  pickerTakeOff: "Take the picture off",
  pickerCancel: "Cancel",
  pickerCantRead: "We couldn't read this picture. Try a PNG, JPG or WebP.",
  pickerTooBig: "This picture is still over 4 MB after making it smaller. Try a smaller one.",
  pickerFailed: "That didn't work. Try again in a minute.",
  pickerUntitled: "Untitled image",
  pickerWait: "Wait for the picker to finish what it's doing, then pick the file again.",
  pickerUploaded: "Uploaded, and picked. Press Use this picture to put it on the page.",
  pickerAdded: "Added to page pictures. Your pick stays as it was; pick the new one in the list when you want it.",
  pickerDeleted: "Picture deleted.",
  pickerListFailed: "Your page pictures didn't load, so some may be missing here.",
  pickerRetry: "Try again",
  pickerSaveFirst: "If you took it off this page, the draft hasn't saved yet: once it has, try again.",
  pickerNotFound: "We couldn't find that picture. It may be deleted already, or the brand was changed in another tab. Reload the page, then try again.",
  // View a version (SITES_FULL_EDITOR_ENABLED).
  view: "View",
  viewLabel: (n: number) => `View version ${n}`,
  viewingLine: (n: number, day: string, restorable: boolean) => `You're looking at version ${n}, from ${day}.${restorable ? " Nothing changes until you restore it." : ""}`,
  backToDraft: "Back to your draft",
  viewFailed: "Couldn't open that version. Try again.",
  restoreGone: (count: number) =>
    count === 1 ? "A picture in this version was deleted since, so the page goes live without it." : `${count} pictures in this version were deleted since, so the page goes live without them.`,
  /** Under a picture's description field. */
  pictureGone: "This picture was deleted, so the page shows none. Choose another, or take it off.",
  pictureDescriptionNote: "Say what the picture shows, for people who can't see it. Leave it empty only when the picture is decoration.",
  blocksTitle: "Blocks",
  blocksNote: "Select a block here, or click it on the page. Escape lets it go.",
  selectedBadge: "Selected",
  notShown: "Not on the page",
  emptyBlock: "Empty, so not on the page yet",
  selectedLine: (block: string) => `${block} selected`,
  /** The full editor's Blocks list and the selected block's bar (SITES_FULL_EDITOR_ENABLED). */
  blocksNoteFull: "Select a block here or on the page, then use Move up and Move down on its bar, or drag it by its handle. Escape lets it go.",
  dragTitle: "Drag to move",
  blockStates: { first: "Always first", always: "Always on", last: "Always last", shown: "Shown", hidden: "Hidden" },
  moveUp: "Move up",
  moveDown: "Move down",
  moved: (block: string, place: number, total: number, below: string) => `${block} moved to place ${place} of ${total}, below ${below}.`,
  hide: "Hide",
  remove: "Remove",
  showBlock: "Show",
  showBlockLabel: (block: string) => `Show ${block}`,
  removeBlockLabel: (block: string) => `Remove ${block}`,
  hiddenSay: (block: string) => `${block} hidden. Its words are kept.`,
  shownSay: (block: string) => `${block} shown.`,
  removedSay: (block: string) => `${block} removed. Undo brings it back.`,
  addedSay: (block: string, below: string) => `${block} added below ${below}.`,
  /** Undo or Redo of a step that arranged the page, said aloud before what it did. */
  undoneSay: "Undone.",
  redoneSay: "Redone.",
  backSay: (block: string) => `${block} is back on the page.`,
  offSay: (block: string) => `${block} is off the page.`,
  addTitle: "Add a block",
  addNote: "A new block goes below the selected one, or above the Footer.",
  addAllOn: "Every block is on the page.",
  leaderboardNone: "To add this block, turn on Show the referral leaderboard in Settings, under Gamification, and give it a Leaderboard length.",
  /** What each block that can be added shows, in Add a block. */
  blockLines: {
    count: "How many people have joined, in one line.",
    proof: "Up to three quotes from people who tried it.",
    faq: "Questions people ask, with your answers.",
    problem: "The problem the idea solves: a heading and a paragraph.",
    how_it_works: "Two to four steps, in order.",
    benefits: "Two to four reasons to join.",
    leaderboard: "Who has brought in the most people, by first name.",
    status_check: "Lets people who joined check their place.",
    image_band: "One wide picture with a caption.",
  },
  blocks: {
    hero: "Hero",
    waitlist: "Waitlist",
    count: "Count",
    proof: "Proof",
    faq: "FAQ",
    footer: "Footer",
    problem: "Problem",
    how_it_works: "How it works",
    benefits: "Benefits",
    leaderboard: "Leaderboard",
    status_check: "Status check",
    image_band: "Image band",
  },
  fields: {
    eyebrow: "Short line above the heading",
    heading: "Heading",
    lede: "Line under the heading",
    button: "Button",
    waitlistHeading: "Heading over the form",
    waitlistLine: "Line over the form",
    countLine: "Count line",
    quote: "Quote {n}",
    quoteName: "Name, quote {n}",
    quoteFrom: "Where they're from, quote {n}",
    question: "Question {n}",
    answer: "Answer {n}",
    footerLine: "Footer line",
    contact: "Contact",
    sectionHeading: "Heading",
    paragraph: "Paragraph",
    stepTitle: "Step {n} title",
    stepLine: "Step {n} line",
    benefitTitle: "Benefit {n} title",
    benefitLine: "Benefit {n} line",
    sectionLine: "Line under the heading",
    caption: "Caption",
    pictureDescription: "What the picture shows",
  },
} as const;

/** Page pictures (SITES_FULL_EDITOR_ENABLED): what the picture routes answer when they refuse. */
export const PAGE_PICTURE_WORDS = {
  tooLarge: "The picture is over 4 MB. Try a smaller one.",
  badType: "Upload a PNG, JPG or WebP picture.",
  cantRead: "We couldn't read this picture, or it moves. Save it as a still PNG, JPG or WebP.",
  badSize: "A picture can be at most 4096 pixels wide and 4096 tall.",
  limit: "You can keep up to 20 page pictures. Delete one to add another.",
  inUse: "This picture is on a page. Take it off the page first.",
  inUseOn: (idea: string) => `This picture is on the page for ${idea}. Take it off there first.`,
  deleteFailed: "Couldn't delete the picture. Try again.",
  imageGone: "We couldn't read that image. It may have been deleted from Images. Pick another, or try again.",
  failed: "Couldn't save the picture. Try again.",
} as const;

/**
 * The page canvas (SITES_CANVAS_ENABLED): an idea's page at full size beside the Vizzy panel. {idea}
 * is the idea's name, {block} a block's name and {n} the zoom in percent.
 */
export const SITE_CANVAS_WORDS = {
  open: "Open canvas",
  title: "{idea} · page",
  close: "Close canvas",
  closeHint: "Close canvas (Esc)",
  look: "Look",
  editByHand: "Edit by hand",
  zoom: "Zoom",
  zoomOut: "Zoom out",
  zoomIn: "Zoom in",
  fit: "Fit",
  zoomAt: "{n}%",
  pick: "Click a block to ask Vizzy about it.",
  selected: "{block} selected · ask Vizzy about it",
  byHand: "Vizzy can't change the {block} block. Change it in Edit by hand.",
  previewNote: "A preview: its forms and links don't work here.",
  askVizzy: "Ask Vizzy",
  adopted: "Vizzy changed the draft. The canvas shows it now, and visitors see it once you publish.",
  waiting: "Vizzy changed the draft. Reload to see its change.",
  checks: (n: number) => (n === 1 ? "1 check to read" : `${n} checks to read`),
  // Comparing the looks a page plan dealt (VIZZY_SITES_ENABLED), before Vizzy writes.
  openLooks: "Open in canvas",
  looksTitle: "{idea} · looks",
  looks: "Looks",
  looksNote: "Each look with your page's words before Vizzy writes. Pick one, then write the draft from Vizzy's card.",
} as const;

/** A canvas line with its names filled in, each as typed (a $ in an idea's name stays a $). */
export function canvasLine(text: string, names: { idea?: string; block?: string; n?: number }): string {
  return text
    .replace("{idea}", () => names.idea ?? "")
    .replace("{block}", () => names.block ?? "")
    .replace("{n}", () => (names.n === undefined ? "" : String(names.n)));
}

/**
 * Embed & Design's words on where the form's colours come from once the idea's page is live
 * (SITES_FORM_FOLLOWS_PAGE_ENABLED). {look} is the page's look by name.
 */
export const FORM_LOOK_WORDS = {
  follows: "Your embeds take your page's look, {look}, so the form looks the same everywhere. Change the look on the page.",
  own: "Your embeds use your own colours, not your page's look ({look}).",
  ownLabel: "Use my own colours in embeds",
  ownHint: "Off: the Full, Mini and Docked forms and Check your status take the colours your form has on the page.",
  hidden: "Background, button and font colours are hidden while your embeds take your page's look.",
  shared: "The success message and the join button words are your page's too.",
} as const;

/**
 * The tidier Page & widget tab (SITES_FORM_FOLLOWS_PAGE_ENABLED): Your page, then Your form on other
 * sites with its code first. {form} is Full, Mini or Docked.
 */
export const FORM_CODE_WORDS = {
  title: "Your form on other sites",
  intro: "Pick how the form shows, copy its code and paste it into your site. Its colours and words come after.",
  code: "Code to copy",
  copy: "Copy code",
  copied: "Copied",
  paste: "Paste it into your site where the form should go. It shows the {form} form.",
  pasteCheck: "Paste it into your site where people should check their place. It shows Check your status.",
  look: "It takes your page's look.",
} as const;

/** A form code line with the form's kind by name. */
export function formCodeLine(text: string, form: string): string {
  return text.replace("{form}", form);
}

/** A form look line with the page's look by name. */
export function formLookLine(text: string, look: string): string {
  return text.replace("{look}", look);
}

/** What a refused change on an idea's page says, by the API's reason. */
export const SITE_PAGE_ERRORS = {
  publish_conflict: "Someone published a newer version. Reload to see it.",
  checks_failed: "Fix what stops Publish first.",
  page_exists: "This {one} already has a page. Reload to see it.",
  already_live: "That version is already live.",
  version_not_found: "That version isn't there any more. Reload to see the list.",
  link_only: "A link only list keeps its address private, so it has no page.",
  taken_down: "This page was taken down, so it can't be published until it's restored.",
  forbidden: "Only admins can change this page.",
  failed: "That didn't work. Try again in a minute.",
} as const;

/** A page line with its names filled in: {n}, {one}, {address} and {when}. A function fills each, so a name holding $& stays as typed. */
export function sitePageLine(text: string, names: { n?: number; one?: string; address?: string; when?: string }): string {
  return text.replace(/\{(n|one|address|when)\}/g, (all, k: "n" | "one" | "address" | "when") => (names[k] === undefined ? all : String(names[k])));
}

/** Page reports, for the people who run this copy (SITES_PUBLISH_ENABLED, LOOPS_OPERATOR_EMAILS). */
export const PAGE_REPORT_WORDS = {
  title: "Page reports",
  intro: "What visitors sent with Report this page, from every brand in this copy. Take a page down when it breaks the terms: visitors can't see it any more, and nobody can join from it until you restore it.",
  open: "To look at",
  down: "Taken down",
  none: "No reports to look at.",
  noneDown: "No pages taken down.",
  older: "Show older reports",
  /** The list goes on, and this is as far down as it is read. */
  newestOnly: "Only the newest {n} are listed here.",
  view: "View the page",
  /** A page built in an editor, at its brand's own address. */
  viewHosted: "View it at the brand's address",
  behind: "Visitors may still see this page at the brand's own address, or a preview of it: YouGrow couldn't take it off everywhere, or couldn't tell. Try again. YouGrow also tries once a day.",
  restoreBehind: "Restored, but the page isn't back at the brand's own address yet. YouGrow tries again once a day.",
  tryAgain: "Try again",
  takeDown: "Take the page down",
  takeDownConfirm: "Take down {idea} for {brand}? Visitors can't see the page any more, and nobody can join from it until you restore it.",
  dismiss: "Dismiss",
  restore: "Restore the page",
  restoreConfirm: "Put {idea} for {brand} back? Its address shows the page again and people can join.",
  cancel: "Cancel",
  noDetails: "No details given.",
  sent: "Sent {when}",
  takenDownOn: "Taken down {when}",
  ideaGone: "This idea was deleted. If the brand makes it again, its page stays down until you restore it.",
  reviewOne: "1 page report to look at",
  /** Past what a list reads at once, it isn't counted. */
  reviewMore: "More than {n} page reports to look at",
  reviewMany: "{n} page reports to look at",
  reviewDetail: "From Report this page, across every brand in this copy",
  reasons: {
    impersonation: "Pretends to be someone else",
    scam: "A scam, or asks for passwords or payment",
    illegal: "Something illegal",
    spam: "Spam",
    other: "Something else",
  },
} as const;

/** What a refused decision on a page report says, by the API's reason. */
export const PAGE_REPORT_ERRORS = {
  not_open: "Someone already decided on this report. Reload to see it.",
  not_taken_down: "This page isn't taken down any more. Reload to see it.",
  not_found: "That report isn't there any more. Reload to see the list.",
  failed: "That didn't work. Try again in a minute.",
} as const;

