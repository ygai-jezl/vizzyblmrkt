import { DRIVE_ACCOUNT_MESSAGES } from "@/lib/connectors/messages";
import { PASTE_LIMITS } from "./parse";
import { pasteErrorText } from "./words";

/**
 * Why a picked Google Sheet can't be read, by code: these words in place of a paste's, or a paste's own.
 * The route answers with them, so the board's page doesn't load them, and the help page quotes them.
 * House style: no dashes, none of the AI tells.
 */
export const SHEET_MESSAGES = {
  ...DRIVE_ACCOUNT_MESSAGES,
  sheet_empty: "The first tab of that sheet has no rows to read. Move your list to the first tab, or pick another sheet.",
  sheet_end: "There are no more rows in that sheet.",
  sheet_gone: "Drive can't find that sheet. Pick it again.",
  sheet_no_access: "Drive won't let YouGrow read that sheet. Pick it again.",
  sheet_too_large: `That sheet is too big to read. Copy up to ${PASTE_LIMITS.rows} rows from it, and use Paste a list.`,
  too_many_columns: `The first tab has more than ${PASTE_LIMITS.columns} columns. Copy the ones you need, and use Paste a list.`,
  too_large: "The next row holds too much for one card. Shorten its longest cells in the sheet, then try again.",
  no_header: "The first row of your list should name the columns, such as Email, First Name or Website.",
} as const;

export function sheetErrorText(error: string): string {
  return Object.hasOwn(SHEET_MESSAGES, error) ? SHEET_MESSAGES[error as keyof typeof SHEET_MESSAGES] : pasteErrorText({ error });
}
