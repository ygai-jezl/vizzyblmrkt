import { CONNECTOR_ERRORS } from "@/lib/connectors/messages";
import { ROOM_DRIVE_WORDS, ROOM_MESSAGES } from "@/lib/raise/room/words";
import type { IngestionTicket } from "@/lib/types/ingestionTicket";

/**
 * Google Drive files in Knowledge (isKnowledgeDriveEnabled): what the Knowledge tab and a source's
 * card say, and the rules both the server and the page read. Pure and client safe; the reading
 * itself is src/lib/knowledge/drive.ts.
 */

/** A Drive read still running after this long counts as failed, so it can be tried again. */
export const DRIVE_READ_STALE_MS = 15 * 60_000;

const ACTIVE = new Set(["pending", "running", "embedding"]);

/**
 * Whether a Google Drive source's read is still running after 15 minutes: the app's own read runs
 * after the response, and an instance that stopped part way would otherwise leave it running for
 * good. Such a read counts as failed: Refresh, or adding the file again, starts a new one.
 */
export function isStaleDriveRead(t: Pick<IngestionTicket, "source" | "status" | "startedAt" | "createdAt">, nowMs: number): boolean {
  if (t.source !== "google_drive" || !ACTIVE.has(t.status)) return false;
  const since = Date.parse(t.startedAt ?? t.createdAt);
  return Number.isFinite(since) && nowMs - since > DRIVE_READ_STALE_MS;
}

/** Whether a source is being read now: a Drive read past 15 minutes isn't. */
export function isReadingNow(t: Pick<IngestionTicket, "source" | "status" | "startedAt" | "createdAt">, nowMs: number): boolean {
  return ACTIVE.has(t.status) && !isStaleDriveRead(t, nowMs);
}

/**
 * A Drive file's address in Knowledge: built from its id, so one file is one source whatever link
 * Drive gives, and it opens the file for anyone who may open it.
 */
export function driveSourceUri(fileId: string): string {
  return `https://drive.google.com/open?id=${encodeURIComponent(fileId)}`;
}

/** What the Knowledge tab and a Drive source's card say. */
export const KNOWLEDGE_DRIVE_WORDS = {
  /** The choice beside Website, GitHub and GitLab. */
  tab: "Google Drive",
  lead: "Pick Docs, Slides or Sheets. YouGrow reads their text into knowledge so Vizzy can use it.",
  kinds: "Docs come in with their headings, Slides as each slide's text, Sheets as the first sheet's rows.",
  pick: ROOM_DRIVE_WORDS.pick,
  pickFrom: ROOM_DRIVE_WORDS.pickFrom,
  /** For an admin with no Drive connection of their own: the lead, then the page it links to. */
  connectOwnLead: ROOM_DRIVE_WORDS.connectOwnLead,
  connectOwnPage: ROOM_DRIVE_WORDS.connectOwnPage,
  /** For a member: only admins add files from Drive. */
  adminsOnly: "Only admins add files from Google Drive.",
  adding: "Reading the file…",
  /** A source's card. */
  label: "Google Drive",
  read: (when: string) => `Read ${when}.`,
  refresh: "Refresh",
  stale: "Reading this file didn't finish. Press Refresh to try again.",
  disconnected: "The Google account this file came from is disconnected. Connect it again to refresh.",
} as const;

/**
 * What adding or refreshing a Drive file says when it is refused, and what a source's card says
 * when its read failed, by the code the route or the read gives.
 */
export const KNOWLEDGE_DRIVE_MESSAGES: Readonly<Record<string, string>> = {
  too_large: "This file has more text than YouGrow reads from one file. Split it, or add the parts you need.",
  not_google_file: "YouGrow reads Google Docs, Slides and Sheets. Other files aren't read yet.",
  empty: "This file has no text to read.",
  drive_disconnected: KNOWLEDGE_DRIVE_WORDS.disconnected,
  not_signer: ROOM_MESSAGES.not_signer!,
  file_gone: "Drive can't find this file for the Google account it came from. It may be deleted, or that account lost access.",
  file_no_access: "Drive won't let YouGrow read this file. Add it again from Google Drive.",
  file_trashed: "This file is in the Drive trash. Its owner, or a manager of its shared drive, can restore it in Drive. Then press Refresh, or add it again.",
  drive_paused: "This Google account's connection is paused. Resume it in Settings › Connections › Connected, then try again.",
  drive_signin_ended: ROOM_MESSAGES.drive_signin_ended!,
  // This copy's own settings, in the connectors' own words.
  drive_vault_unconfigured: CONNECTOR_ERRORS.vault_unconfigured,
  drive_signin_unconfigured: CONNECTOR_ERRORS.signin_unconfigured,
  drive_held: "Calls to Drive on this connection are paused for a while after some failed. They start again by themselves within an hour, so try again then.",
  drive_later: "Drive can't be read just now: too many requests, or Google is slow to answer. Try again in a minute.",
  embeddings_unconfigured: "This copy of YouGrow isn't set up to read text into knowledge. Ask whoever runs it to set up AI writing.",
  source_busy: "This file is being read now. Wait until it's done, then try again.",
  too_many_active_ingestions: "Too many sources are being read. Wait for some to finish, then try again.",
  owner_not_found: "This programme isn't there any more. Reload the page.",
  not_found: "That source isn't in knowledge any more. Reload the page.",
  // A read that failed after the response, as the source's card says it.
  drive_store_failed: "YouGrow couldn't store this file's text. Press Refresh to try again.",
  drive_timed_out: KNOWLEDGE_DRIVE_WORDS.stale,
};

export function knowledgeDriveMessage(code: string | null | undefined): string {
  return (code && KNOWLEDGE_DRIVE_MESSAGES[code]) || "Something went wrong. Try again.";
}

/** What the Knowledge tab needs for Google Drive (isKnowledgeDriveEnabled), from the server. */
export interface KnowledgeDriveView {
  /** The Drive connections this admin signed in to: the ones they may pick with. */
  mine: Array<{ id: string; label: string }>;
  /** The brand's Drive connections still connected, paused or not. */
  live: string[];
  /** Admins add and refresh; everyone else reads. */
  admin: boolean;
}
