import { canAddPeople, isAddPersonEnabled, isFieldsEnabled, isVizzyAddPersonEnabled } from "@/lib/audience/peopleFlags";

/**
 * Paste a list on People (RAISE_PASTE_ENABLED, needs New person): an admin pastes rows from a
 * sheet, the app's own code reads them (no AI, nothing paid), and one Review card adds up to 50
 * people and companies, each with where the list is from. Server only, off unless "true": listed
 * "false" in apphosting.yaml and turned on per deployment.
 *
 * Off: no button, no sheet, the admin routes don't exist (404), the agent route is unavailable
 * (503), Review shows no pasted lists and Remove company is hidden. People and companies already
 * added stay, and open lists expire with the tick's sweep as usual.
 */
export function isPasteEnabled(): boolean {
  return isAddPersonEnabled() && process.env.RAISE_PASTE_ENABLED === "true";
}

/**
 * Pasting a list into Ask Vizzy: needs Vizzy's New person drafts too
 * (AUDIENCE_VIZZY_ADD_PERSON_ENABLED), since what is pasted into the chat stays in its history.
 */
export function isVizzyPasteEnabled(): boolean {
  return isPasteEnabled() && isVizzyAddPersonEnabled();
}

/** Whether someone with this role can paste a list here: an admin, with People on screen (canAddPeople). */
export function canPaste(role: string | null | undefined): boolean {
  return isPasteEnabled() && canAddPeople(role);
}

/**
 * Paste keeps everything (PASTE_KEEP_ALL_ENABLED): every pasted column goes somewhere (a field the
 * brand has, a combined Location, or a new field an admin ticks), a LinkedIn profile is enough to
 * add a person (who is never emailed), a re-paste fills empty values, and one look-alike check
 * guards every new field. Off unless "true": the paste and Settings › Data model behave as before.
 */
export function isKeepAllEnabled(): boolean {
  return process.env.PASTE_KEEP_ALL_ENABLED === "true";
}

/** Pasting with every column kept: Paste a list on, and keep-all on. */
export function isPasteKeepAllEnabled(): boolean {
  return isPasteEnabled() && isKeepAllEnabled();
}

/**
 * Paste shows what goes where (PASTE_COLUMN_CHECK_ENABLED, S2d PR 1), on a keep-all paste:
 * - rows with more cells than the header has names keep the extra columns as "Column N (no name)",
 *   left out with a sample, and the card says so (today they are dropped without a word);
 * - the firm's name and web address show a sample beside how they were read;
 * - a column going to a firm that a People field already means is asked, starting at the firm;
 * - a person's place never fills a People field named for a firm (Fund HQ) without asking.
 * Off unless "true": the card reads every sheet as before.
 */
export function isPasteColumnCheckEnabled(): boolean {
  return isPasteKeepAllActive() && process.env.PASTE_COLUMN_CHECK_ENABLED === "true";
}

/**
 * Whether a paste really keeps every column: keep-all on with fields on, since it makes and fills
 * fields. The words (the box, Vizzy's tool, help) follow this, so they never say what isn't so.
 */
export function isPasteKeepAllActive(): boolean {
  return isPasteKeepAllEnabled() && isFieldsEnabled();
}
