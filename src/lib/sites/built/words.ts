import { BUILT_PAGE_LIMITS as L, type BuiltPageCheckResult } from "@/lib/types/builtPage";
import type { UnpackProblem } from "./unpack";

/**
 * The words of pages built in an editor and saved to YouGrow (Work task 28, SITES_HOSTING_ENABLED):
 * what the upload and the editor's tools answer, what the checks say, and the card. Kept to
 * src/lib/content/writingRules.ts; words.test.ts checks. The help page quotes them as they are here.
 *
 * Pure: plain strings, so the card can use them in the browser.
 */

/** Bytes as the words say them: 940 KB, 1.2 MB. */
export function sizeWords(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000)).toLocaleString("en-GB")} KB`;
  const mb = Math.round(bytes / 100_000) / 10;
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}

const PAGE = sizeWords(L.pageBytes);
const FILE = sizeWords(L.fileBytes);
/** How long an upload pass works, in minutes. */
export const MINUTES = L.passMs / 60_000;

/** The limits in one line, for the tool, the developer page and the help. */
export const LIMITS_LINE = `At most ${L.files} files and ${PAGE} a page, ${FILE} a file, unpacked. Web files only: pages, styles, scripts, pictures and fonts.`;

/** Why a zip was refused. `{name}` is the file it is about. */
export const UNPACK_WORDS: Record<UnpackProblem, string> = {
  not_a_zip: "That isn't a zip. Zip the built folder and send the zip as it is.",
  damaged: "YouGrow couldn't open the zip. It may have been cut short on the way. Zip the folder again and send it again.",
  empty: "The zip has no page files in it. Zip the built folder, with its index.html.",
  too_many_files: `The page has more than ${L.files} files. Send the built folder only, with nothing it doesn't use.`,
  file_too_big: `{name} is over ${FILE}, the most one file can be. Make it smaller, then send the page again.`,
  page_too_big: `The page's files come to more than ${PAGE} together. Make its pictures smaller, then send it again.`,
  bad_path: "{name} isn't a name YouGrow can keep. Use letters, numbers, dashes and dots, with every file inside the page's folder.",
  same_file_twice: "{name} is in the zip twice. Zip the folder again and send it again.",
  project_folder: "The zip holds the whole project ({name}). Build the page, then send only the built folder, such as dist, out or build. Nothing was kept.",
  file_type: "{name} isn't a file a page can hold. Take it out, then send the page again.",
  no_index: "There's no index.html at the top of the folder. Send the folder that holds the page's index.html.",
};

/** What the upload says when it can't take a page, whatever is in it. */
export const UPLOAD_WORDS = {
  off: "Saving pages to YouGrow isn't switched on in this copy.",
  passMissing: "Send the upload pass from save_page_draft in the Authorization header, as Bearer and the pass.",
  passInvalid: "That isn't an upload pass YouGrow gave out. Call save_page_draft for a new one.",
  passOver: `This upload pass has stopped: it works once, for ${MINUTES} minutes, and a newer one replaces it. Call save_page_draft for a new one.`,
  keyStopped: "The key or sign in this pass came from has stopped, so the pass has too. Connect again, then call save_page_draft.",
  readOnly: "The key this pass came from can no longer write back, so nothing was saved.",
  notAllowed: "Hosting pages isn't on for this brand. The people who run this copy of YouGrow turn it on, brand by brand.",
  noStorage: "This copy of YouGrow has nowhere to keep pages in this brand's region yet, so nothing was saved. The people who run it set that up.",
  noPass: "This copy of YouGrow can't give out upload passes yet: its signing key isn't set. The people who run it set that up.",
  ideaMissing: "The idea this page is for isn't there any more, so nothing was saved.",
  tooBig: `The zip is over ${PAGE}. Make the page's files smaller, then send it again.`,
  tooSlow: "The zip took too long to arrive, so nothing was saved. Send it again.",
  cutShort: "The zip didn't arrive whole, so nothing was saved. Send it again.",
  busy: "YouGrow is taking other pages right now. Send it again in a few seconds: the pass still works.",
  tooMany: "Too many pages sent in a short time. Wait a minute, then send it again: the pass still works.",
  unavailable: "YouGrow couldn't save the page just now. Send it again in a minute: the pass still works.",
} as const;

/** What save_page_draft and the upload answer when it went well. */
export const SAVED_WORDS = {
  send: `Zip the built folder and send it to the address with PUT. The pass goes in the Authorization header. It works once, for ${MINUTES} minutes, and only saves this idea's draft. Keep it out of files and commits.`,
  folder: "Change dist to the folder your build makes, such as out or build. For a page with no build, name the folder that holds index.html.",
  replaces: "It replaces the draft that's there now.",
  saved: "Saved as the idea's draft. Nothing is public.",
  fixStops: "Fix what's under stops, build again and save it again with a new pass from save_page_draft: those keep the page from going live.",
  lookItOver: "Nothing YouGrow checked keeps it from going live. Ask your person to look the page over in their browser too. What the checks found is on the idea's Page & widget tab.",
  leftOut: "Left out: hidden files, source maps and files a computer adds by itself.",
} as const;

/** When a draft's checks may be out of date, said wherever they show (drafts.ts, draftNow). */
export const CHECKS_OLD_WORDS = {
  not_now: "Something these checks read has changed, and YouGrow couldn't run them again just now. Look again in a minute.",
  files_gone: "This draft's files aren't there any more, so its checks may be out of date. Save the page again from your editor.",
} as const;

/**
 * What the checks say (checks.ts). `{names}` is what a check is about, `{place}` where the brand
 * sets its privacy policy link and `{url}` that link. The editor's agent and the person on the card
 * read the same words.
 */
export const CHECK_WORDS = {
  title: "The page has a title.",
  noTitle: "The page has no title. Add a <title> to the head of index.html: browser tabs, search results and shared links show it.",
  files: "Every file YouGrow found the page using is in its folder.",
  missingFiles: "The page uses files that aren't in its folder: {names}. Add them, or take out what uses them. Names must match exactly, capitals too.",
  fromTheTop:
    "The page asks for files from the top of the site: {names}. A hosted page has a folder of its own, so its paths must be relative, such as ./assets/app.js. In Vite, set base to \"./\" and build again; other build tools have a setting like it.",
  topInScripts: "The page's scripts name files from the top of the site: {names}. A hosted page has a folder of its own, so they're only found if the script puts that folder in front. Use paths that start with ./, with each file in the page's folder.",
  icons: "The browser tab's icon or the app manifest won't load: {names}. Put it in the page's folder and link to it with a path that starts with ./.",
  deadLinks: "These links lead to pages that aren't in the folder: {names}.",
  topLinks: "These links go to the top of the site, outside the page's own folder: {names}. Start them with ./ instead.",
  waitlist: "This idea's waitlist is on the page.",
  noPageKey: "This idea has no page key yet, so its waitlist can't be on a page. An admin's get_page_kit makes one and gives the code.",
  noWaitlist: "The page has no YouGrow waitlist. Add this idea's with the code from get_page_kit.",
  otherWaitlist: "The waitlist on the page isn't this idea's, or its page key was replaced. Use the code get_page_kit gives for this idea.",
  noScript: "The waitlist is on the page, but the script that draws it isn't. Load sites.js as get_page_kit shows.",
  privacy: "The page links to the brand's privacy policy.",
  noPolicy: "The brand has no privacy policy link yet. Add it in {place}, then link to it on the page.",
  noPrivacyLink: "The page doesn't link to the brand's privacy policy. Add a link to {url}.",
  noOwnForm: "YouGrow found no form of the page's own asking for details.",
  ownForm: "The page asks for people's details itself: {names}. Take that out. Sign ups go through YouGrow's waitlist, which has the consent words and keeps the details safe.",
  ownText: "The page has text fields of its own: {names}. That's fine for a search, a quiz or a calculator. Don't ask for people's details with them: sign ups go through YouGrow's waitlist.",
  noOutsideFiles: "YouGrow found no scripts, fonts or styles from other sites.",
  outsideFiles: "The page loads scripts, fonts or styles from other sites: {names}. A hosted page can't. Put them in the page's folder, or leave them out.",
  outsideInScripts: "The page's scripts name scripts, fonts or styles on other sites: {names}. A hosted page can't load them. If the page uses them, put them in its folder.",
  sendsAway: "The page sends visitors on to another site by itself: {names}. Take out its refresh line. A link people choose to follow is fine.",
  noDescription: "These pictures have no description for people who can't see them: {names}. Add alt text, or alt=\"\" for one that's only decoration.",
  outsideMedia: "Pictures, videos and frames from other sites won't show: {names}. Put pictures in the page's folder.",
  notForPhones: "The page isn't set up for phones: {names}. Add a viewport line to the head: <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">.",
  drawnByScript: "A script draws this page, so YouGrow could read its code but not see what visitors see. Look it over yourself, on a phone too.",
  contrast: "YouGrow can't tell whether the text is easy to read against its background. Check that yourself.",
  tooMuch: "YouGrow couldn't finish checking this page: there's too much in it to read. Make it smaller, such as fewer pages or less code in each, then save it again.",
  /** One field a page asks with, such as "an email field in index.html". */
  fieldIn: "{field} in {file}",
  fields: { email: "an email field", phone: "a phone field", password: "a password field", card: "a card or bank field", file: "a file upload", details: "a field for a name, an address or a message", words: "a text field" },
} as const;

/** What the server adds to its instructions for a brand that may host, and the hosting tools' own words. */
export const HOSTING_INSTRUCTIONS =
  "YouGrow can also keep the page you built, as the idea's draft: call save_page_draft, send the built folder with the pass it gives, and fix what the checks say stops it. check_page reads them again. Saving never makes a page public.";
export const HOSTING_TOOL_WORDS = {
  build: "Build the page as plain files first, with index.html at the top of the folder and relative paths such as ./assets/app.js. In Vite that's base set to \"./\". Next.js builds for the top of a site, so it takes output set to export and assetPrefix set to \"./\", without next/font, and with pictures, fonts and the styles that name them in the public folder, asked for with ./ paths.",
  noDraft: "No page from an editor is saved for this idea yet. save_page_draft saves one.",
} as const;

/**
 * Page from your editor, the card on an idea's Page & widget tab (src/components/admin/sites/BuiltPageCard.tsx).
 * `{one}` is an idea's own word, `{name}` the idea's name and `{editor}` the editor's.
 */
export const BUILT_CARD_WORDS = {
  title: "Page from your editor",
  intro: "Build this {one}'s page in your own editor and save it here as a draft. Saving never makes it public.",
  none: "Nothing saved yet. Set up YouGrow in your editor and build the page there, then ask it:",
  askLabel: "Ask your editor",
  askSave: "Save the page for my YouGrow {one} “{name}” to YouGrow",
  askFix: "Check the page for my YouGrow {one} “{name}”, fix what stops it, then save it again",
  help: "How it works: save the page to YouGrow",
  publishHelp: "How it works: publish it",
  draft: "Draft",
  savedFrom: "Saved from {editor}",
  saved: "Saved",
  checks: "Checks",
  stops: "Something stops this page going live.",
  clear: "Nothing stops this page going live.",
  seeAll: "See all",
  seeFewer: "See fewer",
  unreadable: "YouGrow couldn't read the saved page just now. Reload this page in a minute.",
  /** The intro once the brand can publish from here. */
  introOpen: "Build this {one}'s page in your own editor and save it here as a draft. It goes live when an admin presses Publish.",
  live: "Live version {n}",
  liveBadge: "Live",
  draftWaits: "Draft not published",
  liveSince: "Live since {when}",
  view: "View the page",
  address: "Your brand's address",
  addressPick: "Pick the name of your brand's address. Every page you publish from here goes under it.",
  addressKept: "It stays your brand's: nobody else can ever have it. You can change it later, and the old one sends visitors on to the new one.",
  addressChange: "Change",
  addressSave: "Save address",
  addressSaving: "Saving…",
  addressMember: "Your brand has no address yet. An admin picks one here.",
  publish: "Publish",
  publishing: "Publishing…",
  publishTitle: "Publish this page?",
  publishLine: "The checks run once more, then it goes live at {address} within a minute. Anyone can open it.",
  publishOver: "It replaces version {n}, which stays under Versions.",
  publishTesting: "This {one} is Exploring. Publishing moves it to Testing.",
  published: "Version {n} is live.",
  movedToTesting: "This {one} moved to Testing.",
  draftIsLive: "The draft is what's live. Save a new one from your editor to publish a change.",
  preview: "Preview",
  previewing: "Opening…",
  previewLabel: "Preview link",
  previewLine: "Works until {when}. Anyone with the link can open the page. Sign ups there are tests: they're never counted.",
  previewOld: "This preview shows an earlier draft. Press Preview for the one saved now: this link then stops.",
  previewOpen: "Open the preview",
  previewClose: "Close preview",
  previewClosed: "The preview is closed.",
  offline: "Take offline",
  offlineTitle: "Take the page offline?",
  offlineLine: "Within a minute visitors can't open it any more. Someone who has it open already can still join until they close it. An open preview closes too. Every version stays here, so you can restore one.",
  /** The same for a page that was taken down after a report. */
  offlineDownLine: "This page was taken down after a report. Taken offline, it also stays off once it's restored, until you publish it again. Every version stays here.",
  offlineDone: "The page is offline.",
  versions: "Versions ({n})",
  version: "Version {n}",
  versionFrom: "from {editor}",
  versionRestored: "version {n} again",
  versionsKept: "YouGrow keeps the last {most}.",
  restore: "Restore",
  restoreTitle: "Restore version {n}?",
  restoreLine: "The same page goes live again as a new version, once the checks have run on it. Your draft stays as it is.",
  tryAgain: "Try again",
  tryingAgain: "Trying…",
  cancel: "Cancel",
  memberNote: "Only admins can publish, preview, restore or take the page offline.",
  /** The brand may no longer publish from here, and something of its page is still public. */
  closed: "Publishing from here isn't on for this brand any more. What's live stays live until an admin takes it offline.",
  /** A restore the checks stopped: they read the earlier version, not the draft the card shows. */
  restoreStops: "Version {n} can't go live as it is. {why}",
  results: { stops: "Stops Publish", advice: "Advice", unchecked: "Not checked", passed: "Passed" } satisfies Record<BuiltPageCheckResult, string>,
} as const;

/** What an admin's action on the card says when it can't be done, by the API's reason. */
export const BUILT_ERRORS = {
  draft_changed: "The draft changed since you opened this page. Look at the new one, then publish it.",
  publish_conflict: "Someone else published or took the page offline a moment ago. Look again, then choose.",
  checks_failed: "Something stops this page going live. Fix what's under Checks, then save it again from your editor.",
  taken_down: "The people who run this copy of YouGrow took this page down after a report. It can go live again once they restore it.",
  not_allowed: "Hosting pages isn't on for this brand any more. The people who run this copy of YouGrow turn it on, brand by brand.",
  no_hosting: "This copy of YouGrow has nowhere to publish pages yet. The people who run it set that up.",
  no_address: "Pick your brand's address first, then publish.",
  no_draft: "No page is saved for this one yet. Save it from your editor first.",
  files_gone: "This version's files aren't there any more. Save the page again from your editor, then publish it.",
  version_not_found: "That version isn't there any more. YouGrow keeps the last {versions}.",
  already_live: "That version is live already.",
  not_live: "Nothing of this page is public.",
  no_preview: "The preview is closed already.",
  preview_conflict: "Someone else opened or closed a preview a moment ago. This card shows how it is now.",
  link_only: "A list with only a link has no page.",
  busy: "YouGrow is busy with other pages right now. Nothing changed. Try again in a few seconds.",
  forbidden: "Only your brand's admins can do this.",
  unauthorized: "You're signed out. Reload this page and sign in again.",
  behind: "The page's address hasn't caught up with the last change yet, so visitors may still see it as it was. Try again, or leave it: YouGrow looks again once a day.",
  /** Something went wrong on the way, or no answer came, and the card was read again since. It may have worked all the same. */
  failed: "Something went wrong on the way. This card shows the page as it is now, so look, then try again.",
  /** The same, and the card couldn't be read again either. */
  unsure: "YouGrow can't tell whether that went through. Reload this page to see how it is now.",
} as const;

/** The same for the brand's address: a name that can't be used, or a change that couldn't be made. */
export const ADDRESS_ERRORS = {
  empty: "Type a name for your address.",
  too_short: "Use at least {min} characters.",
  too_long: "Use at most {max} characters.",
  letters: "Use small letters, numbers and single hyphens, starting and ending with a letter or a number.",
  reserved: "That name is kept back. Pick another.",
  taken: "Another brand has that name. Pick another.",
  changed: "Someone on your team changed the address a moment ago. This is the one in use now.",
  too_many: "A brand can have {most} names in all, and this one has. Go back to one it had before.",
  behind: "The name is saved, but the address hasn't caught up yet. Try again, or leave it: YouGrow looks again once a day.",
} as const;

/** How the checks came out, counted: "1 to fix, 5 passed, 2 to look at, 1 we couldn't check." */
export function checksCount(checks: ReadonlyArray<{ result: BuiltPageCheckResult }>): string {
  const n = (r: BuiltPageCheckResult) => checks.filter((c) => c.result === r).length;
  const parts: Array<[number, string]> = [
    [n("stops"), "to fix"],
    [n("passed"), "passed"],
    [n("advice"), "to look at"],
    [n("unchecked"), "we couldn't check"],
  ];
  const said = parts.filter(([count]) => count > 0).map(([count, words]) => `${count} ${words}`);
  return said.length ? `${said.join(", ")}.` : "";
}

/** "14 files", or "1 file". */
export const filesWords = (n: number): string => `${n} ${n === 1 ? "file" : "files"}`;

/** A line with its `{name}` filled in. A function fills it, so a name holding $& stays as it was sent. */
export function builtLine(text: string, names: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (all, k: string) => names[k] ?? all);
}
