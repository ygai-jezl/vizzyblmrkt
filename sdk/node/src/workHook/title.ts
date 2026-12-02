import * as fs from "node:fs";

/**
 * A chat's name, read from the end of Claude Code's own transcript file. Claude Code writes the
 * name it gives a chat as an `ai-title` line before its first reply and again every few turns, and
 * a name the person gives it with `/rename` as a `custom-title` line. The hook reads the newest of
 * them from the end of the file, whether or not the chat's transcript is kept, and Work names the
 * session after it. Only the name leaves the computer, after the scan (events.ts); no other line
 * is read for its words.
 *
 * Kept apart from transcript.ts, whose line reader is the same as the app's and changes with it.
 */

/** A chat's name, and where it came from: the person's `/rename`, or Claude Code's own. */
export interface ChatTitle {
  text: string;
  from: "custom" | "ai";
}

/** How much of the file's end is read at a time. */
export const TITLE_STEP_BYTES = 256 * 1024;
/** How far back from the end the hook looks, at most. */
export const TITLE_WINDOW_BYTES = 8 * 1024 * 1024;
/** A name's line is short; a longer line that happens to hold the words is never parsed. */
export const TITLE_LINE_MAX = 64 * 1024;

const NL = 0x0a;
const MARKS = { custom: Buffer.from('"type":"custom-title"'), ai: Buffer.from('"type":"ai-title"') } as const;

/** The name on one whole line, when it is a name line of this chat. */
function titleOfLine(line: Buffer, agentSessionId: string): ChatTitle | null {
  const kind = line.includes(MARKS.custom) ? "custom" : line.includes(MARKS.ai) ? "ai" : null;
  if (!kind) return null;
  let o: unknown;
  try {
    o = JSON.parse(line.toString("utf8"));
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  if (r.sessionId !== agentSessionId) return null;
  const text = kind === "custom" ? (r.type === "custom-title" ? r.customTitle : undefined) : r.type === "ai-title" ? r.aiTitle : undefined;
  return typeof text === "string" && text.trim() ? { text, from: kind } : null;
}

/**
 * The chat's newest name: the newest custom title in the last 8 MB of the file, else the newest
 * ai-title there, else null. Only whole lines count, so a line Claude Code is still writing is
 * skipped until the next read. Never throws: a file that isn't there or can't be read has no name.
 */
export function chatTitle(file: string | null, agentSessionId: string, o: { step?: number; span?: number } = {}): ChatTitle | null {
  if (!file) return null;
  const step = Math.max(1, o.step ?? TITLE_STEP_BYTES);
  const span = Math.max(0, o.span ?? TITLE_WINDOW_BYTES);
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, "r");
    let pos = fs.fstatSync(fd).size;
    let read = 0;
    let ai: ChatTitle | null = null;
    // The line being put together, back to front: its pieces in file order, whether a newline ends
    // it (the file's last piece may be a line still being written), and whether it is too long.
    let pieces: Buffer[] = [];
    let size = 0;
    let whole = false;
    let tooLong = false;
    const finish = (): ChatTitle | null => {
      const t = whole && !tooLong && size > 0 ? titleOfLine(pieces.length === 1 ? pieces[0]! : Buffer.concat(pieces, size), agentSessionId) : null;
      pieces = [];
      size = 0;
      tooLong = false;
      whole = true;
      return t;
    };
    const add = (piece: Buffer) => {
      if (tooLong || !piece.length) return;
      if (size + piece.length > TITLE_LINE_MAX) {
        tooLong = true;
        pieces = [];
        size = 0;
        return;
      }
      pieces.unshift(piece);
      size += piece.length;
    };
    while (pos > 0 && read < span) {
      const len = Math.min(step, pos, span - read);
      pos -= len;
      read += len;
      const buf = Buffer.alloc(len);
      let got = 0;
      while (got < len) {
        const n = fs.readSync(fd, buf, got, len - got, pos + got);
        if (n <= 0) break;
        got += n;
      }
      if (got < len) return ai;
      let end = len;
      let nl = buf.lastIndexOf(NL, len - 1);
      while (nl >= 0) {
        add(buf.subarray(nl + 1, end));
        const t = finish();
        if (t?.from === "custom") return t;
        if (t && !ai) ai = t;
        end = nl;
        nl = nl > 0 ? buf.lastIndexOf(NL, nl - 1) : -1;
      }
      add(buf.subarray(0, end));
    }
    // The file's first line, when the read reached the start of the file.
    if (pos === 0) {
      const t = finish();
      if (t?.from === "custom") return t;
      if (t && !ai) ai = t;
    }
    return ai;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Closed already.
      }
    }
  }
}
