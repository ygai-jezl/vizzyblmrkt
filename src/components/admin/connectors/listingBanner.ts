import { LISTING_COPY, reconnectedWords, signInReasonWords } from "./words";

/**
 * What the Listing says after Sign in with Google sends people back (status and reason in the
 * address, never a code or token): the reason's own words when it didn't finish, or that it
 * connected. Null when nothing came back.
 */
export function listingBanner(q: {
  status: string | null;
  reason: string | null;
  reconnected: boolean;
  files?: boolean;
  paused?: boolean;
  noun?: string | null;
  /** What a sign in to an MCP server calls the account it reads (signInNounOf), for a refusal's words. */
  signInNoun?: string | null;
}): { tone: "ok" | "err"; text: string } | null {
  if (q.status === "error") return { tone: "err", text: signInReasonWords(q.reason, q.signInNoun) };
  if (q.status !== "connected") return null;
  // A files connector (Google Drive and Slides) has no property to keep and no readers to choose.
  // Signed in again while paused, it stays paused (an admin's choice): Pick waits for Resume.
  if (q.files && q.reconnected) return { tone: "ok", text: q.paused ? LISTING_COPY.filesReconnectedPausedBanner : LISTING_COPY.filesReconnectedBanner };
  if (q.files) return { tone: "ok", text: LISTING_COPY.filesConnectedBanner };
  // A sign in to an MCP server that picked an account says it in the vendor's word for one.
  return { tone: "ok", text: q.reconnected ? (q.noun ? reconnectedWords(q.noun) : LISTING_COPY.reconnectedBanner) : LISTING_COPY.connectedBanner };
}
