import { createHash } from "node:crypto";
import { WORK_SESSION_ID, WORK_SESSION_NOTE_ID } from "./types";

/**
 * A coding session's ids (K's Work slice, decision S1): worked out, never random, so the same
 * chat always finds the same record and two writes at once can't take one note's number.
 *
 * - A session's id is `ws_` and 20 base32 characters of SHA-256 of its key's id and Claude Code's
 *   own session id. A resume (`claude --resume`, or a cloud session reopened) sends the same
 *   Claude Code id, so it finds its record; a clear or a fork has a new one, so it starts another.
 *   Two keys never share a record, even for the same chat.
 * - A note's id is `wn_` and 20 base32 characters of its session and its number in it.
 *
 * Server only (node:crypto); the screens read ids as they are.
 */

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function base32Of(text: string): string {
  const digest = createHash("sha256").update(text).digest();
  let out = "";
  for (let i = 0; i < 20; i++) out += BASE32[digest[i]! & 31];
  return out;
}

export function workSessionId(keyId: string, agentSessionId: string): string {
  return `ws_${base32Of(`session:${keyId}:${agentSessionId}`)}`;
}

export function workSessionNoteId(sessionId: string, n: number): string {
  return `wn_${base32Of(`note:${sessionId}:${n}`)}`;
}

export const isWorkSessionId = (v: unknown): v is string => typeof v === "string" && WORK_SESSION_ID.test(v);
export const isWorkSessionNoteId = (v: unknown): v is string => typeof v === "string" && WORK_SESSION_NOTE_ID.test(v);
