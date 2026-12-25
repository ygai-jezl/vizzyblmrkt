import { BUILT_PAGE_LIMITS as L } from "@/lib/types/builtPage";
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
const MINUTES = L.passMs / 60_000;

/** The limits in one line, for the tool, the developer page and the help. */
export const LIMITS_LINE = `At most ${L.files} files and ${PAGE} a page, ${FILE} a file, unpacked. Web files only: pages, styles, scripts, pictures and fonts.`;

/** Why a zip was refused. `{name}` is the file it is about. */
export const UNPACK_WORDS: Record<UnpackProblem, string> = {
  not_a_zip: "That isn't a zip. Zip the built folder and send the zip as it is.",
  damaged: "YouGrow couldn't open the zip. It may have been cut short on the way. Zip the folder again and send it again.",
  empty: "The zip has no page files in it. Zip the built folder, with its index.html.",
  too_many_files: `The page has more than ${L.files} files. Send the built folder only, with nothing it doesn't use.`,
  file_too_big: `{name} is over ${FILE}, the most one file can be. Make it smaller, then send the page again.`,
  too_big: `The page's files come to more than ${PAGE} together. Make its pictures smaller, then send it again.`,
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
  leftOut: "Left out: hidden files, source maps and files a computer adds by itself.",
} as const;

/** A line with its `{name}` filled in. A function fills it, so a name holding $& stays as it was sent. */
export function builtLine(text: string, names: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (all, k: string) => names[k] ?? all);
}
