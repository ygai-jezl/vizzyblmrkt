import { exportPickedFile, ownFilesConnections, type DriveExportWhy } from "@/lib/connectors/files";
import type { ServiceDeps } from "@/lib/connectors/service";
import type { TenantContext } from "@/lib/tenant";
import { cleanSource, columnCheckOn, readPaste, type PasteDeps, type PasteListTargetInput, type PasteReadError, type PasteReadResult } from "./batch";
import type { PasteBoardTargetInput } from "./board";
import { mapColumns } from "./columns";
import { cellsUnder, headerOf, PASTE_LIMITS, records, type ParseError, type Sheet } from "./parse";

/**
 * Pick a Google Sheet (isPickSheetEnabled): a sheet picked in Google's Picker, read into the card a
 * paste makes, 50 rows at a time.
 *
 * - Drive gives a Sheet's first tab as CSV (src/lib/connectors/files.ts). It is read again for each 50
 *   rows, and what is kept is what a paste keeps: the rows on the card, never the sheet.
 * - Only through a Google account this admin signed in to, as the Picker opens on that account.
 * - Rows have the sheet's own numbers, so "Row 57" is row 57 there, and a title or a note above the
 *   column names is looked past.
 */

/** Rows looked at for the column names: a title, a date or a note is often above them. */
const NAMES_WITHIN = 10;

/** Which rows of the sheet were read, by its own numbers, and how many with something in them come after. */
export interface SheetPart {
  first: number;
  last: number;
  left: number;
}

/**
 * The row of the column names: the first that fills at least half the columns the rows near the top use. A title or a
 * note above it fills fewer, and gives way to the row under it. Never one further down for the words in it, as Fund and
 * Email are values too.
 */
function namesAt(all: readonly string[][]): number {
  const top = all.flatMap((r, i) => (r.some(Boolean) ? [{ i, r, cells: r.filter(Boolean).length }] : [])).slice(0, NAMES_WITHIN);
  const most = Math.max(...top.map((t) => t.cells));
  const first = top.findIndex((t) => t.cells * 2 >= most);
  const [here, under] = [top[first]!, top[first + 1]];
  if (!under) return here.i;
  const [names, next] = [here, under].map(({ r }) => mapColumns([...r], { person: [], company: [] })).map((m) => ({ row: m.isHeader, known: m.isHeader && m.read.length > 0 }));
  // A title over two columns, a note of two cells over three, or a title over a list of one.
  const title = under.cells > here.cells ? next!.known || (here.cells === 1 && next!.row) : most === 1 && next!.known;
  return title && !names!.known ? under.i : here.i;
}

/** The rows of a tab after one of them (0: from the start), at most `most`, as pasted ones are read. */
export function sheetPart(csv: string, after = 0, opts: { wide?: boolean; most?: number } = {}): { ok: true; sheet: Sheet; part: SheetPart } | { ok: false; error: ParseError } {
  const all = records(csv, 0, ",").map((r) => r.map((c) => c.trim()));
  const filled = all.findIndex((r) => r.some(Boolean));
  if (filled < 0) return { ok: false, error: "empty" };
  const at = namesAt(all);
  const top = headerOf(all.slice(at), opts.wide);
  if (!top.ok) return top;
  const rows = all.flatMap((r, i) => {
    const cells = i > at && i >= after ? cellsUnder(top.header, r) : null;
    return cells ? [{ row: i + 1, cells }] : [];
  });
  const read = rows.slice(0, opts.most ?? PASTE_LIMITS.rows);
  const [first, last] = [read[0], read.at(-1)];
  if (!first || !last) return { ok: false, error: "empty" };
  return { ok: true, sheet: { delimiter: ",", header: top.header, rows: read, ...(top.wider ? { wider: top.wider } : {}) }, part: { first: first.row, last: last.row, left: rows.length - read.length } };
}

export interface SheetReadInput {
  connectionId: string;
  fileId: string;
  /** Read the rows after this one, by the sheet's own number: 0 to start. */
  after: number;
  source: string;
  list?: PasteListTargetInput | null;
  board?: PasteBoardTargetInput | null;
  investors?: boolean;
}

type Refused = { ok: false; status: number; error: PasteReadError | `sheet_${string}` | `drive_${string}` | "not_signer" | "not_found" | "invalid_input" };
export type SheetReadResult = { ok: true; read: Extract<PasteReadResult, { ok: true }>; part: SheetPart } | Refused;

export interface SheetDeps extends PasteDeps {
  /** The connectors' transport, limits and log (tests pass a Drive stub). */
  drive?: Pick<ServiceDeps, "transport" | "limit" | "log">;
}

const refused = (status: number, error: Refused["error"]): Refused => ({ ok: false, status, error });

/** Why Drive gave no text, as the sheet's own trouble or its Google account's (sheetErrors.ts). */
function unread(why: DriveExportWhy): Refused {
  if (why === "off") return refused(404, "not_found");
  if (why === "bad_file" || why === "not_google_file") return refused(400, "invalid_input");
  if (why === "gone" || why === "no_access" || why === "too_large" || why === "empty") return refused(409, `sheet_${why}`);
  if (why === "paused" || why === "disconnected" || why === "signin_ended") return refused(409, `drive_${why}`);
  return refused(503, why === "busy" ? "drive_later" : `drive_${why}`);
}

/** Read the next rows of a picked sheet into one card for an admin to add, or say why not. */
export async function readPickedSheet(ctx: TenantContext, input: SheetReadInput, deps: SheetDeps = {}): Promise<SheetReadResult> {
  const { source, list, board, investors } = input;
  if (!cleanSource(source)) return refused(400, "source_needed");
  const uid = ctx.userId ?? "";
  // Their own paused ones too, so one of theirs that is paused says so, not "not yours".
  const own = (await ownFilesConnections(ctx, uid, { db: deps.db }, { paused: true })).find((c) => c.id === input.connectionId);
  if (!own) return refused(403, "not_signer");
  if (own.paused) return refused(409, "drive_paused");
  const now = new Date(deps.nowMs ?? Date.now());
  const text = await exportPickedFile(ctx, own.id, input.fileId, "application/vnd.google-apps.spreadsheet", uid, { ...deps.drive, db: deps.db, now });
  if (!text.ok) return unread(text.why);
  // Rows with a lot in them can be too much for one card, and nobody picked how many: fewer are read then.
  for (let most: number = PASTE_LIMITS.rows; ; most = Math.floor(most / 2)) {
    const p = sheetPart(text.text, input.after, { wide: columnCheckOn(deps), most });
    if (!p.ok) return p.error === "empty" ? refused(409, input.after ? "sheet_end" : "sheet_empty") : refused(400, p.error);
    const read = await readPaste(ctx, { sheet: p.sheet, source, from: "box", list, board, investors }, deps);
    if (read.ok) return { ok: true, read, part: p.part };
    if (read.error === "too_large" && most > 1) continue;
    return refused(read.error === "list_not_found" || read.error === "board_stage_gone" ? 404 : 400, read.error);
  }
}
