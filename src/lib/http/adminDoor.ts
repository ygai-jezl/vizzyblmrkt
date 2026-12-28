/**
 * The second lock on the admin (Work task 28): which requests for the signed-in app come from another
 * address, told by the browser's own Fetch Metadata headers (Sec-Fetch-Site and friends), which a
 * page can't set. Browsers send the sign-in cookie with a request from any address under the same
 * domain, and brands' own pages can live there, so "same site" isn't enough to trust.
 *
 * Every admin route already checks its caller (src/lib/http/sameOrigin.ts, the session, the role).
 * This sits in front of all of them, in the middleware, so a route that forgot a check is covered.
 *
 * It refuses what it names here and writes a note of each. It only took notes at first, as Google
 * advises before turning such a policy on (https://web.dev/articles/fetch-metadata). A copy where
 * something real is turned away sets ADMIN_DOOR_MODE to "notes" and is back to notes while that is
 * looked into.
 */

/** Where the sign-in cookie counts: the app, its APIs, sign in, app sign in's consent, and the team's previews. */
const DOOR_PATHS = [/^\/admin(?:\/|$)/, /^\/admin-preview(?:\/|$)/, /^\/api\/admin(?:\/|$)/, /^\/api\/auth(?:\/|$)/, /^\/oauth\/(?:authorize|consent)(?:\/|$)/, /^\/waitlist\/[^/]+\/preview(?:\/|$)/];

export interface DoorNote {
  /** The path's area and depth (doorPathShape): never whose page it was. */
  path: string;
  method: string;
  site: string;
  mode: string | null;
  dest: string | null;
}

/** Where connecting LinkedIn, X or a repo begins. Opening one is enough to connect, so only the app's own pages may. */
const STARTS = /^\/api\/admin\/integrations\/[^/]+\/start\/?$/;

/** The part of the app a path is in, up to the first part that can be an id. */
const AREA = /^\/(?:api\/)?(?:admin-preview|waitlist|(?:admin|auth|oauth)(?:\/[a-z][a-z-]{0,30}(?=\/|$))?)/;

/**
 * A path as its area and how deep it goes: `/admin/people/:id/:id`. An idea's id is made of its
 * name's own words, so no part after the area is kept, whatever it looks like.
 */
export function doorPathShape(pathname: string): string {
  const area = AREA.exec(pathname)?.[0] ?? "";
  const rest = pathname.slice(area.length).split("/").filter(Boolean).slice(0, 8);
  return `${area}${"/:id".repeat(rest.length)}`;
}

/**
 * What the lock refuses, as its note says it, or null when the request may pass:
 * - a path outside the signed-in app;
 * - no Sec-Fetch-Site header: a server, a script or an old browser, left to each route's own checks;
 * - the app's own pages (same-origin), and what a person did themselves (none: a typed address, a bookmark);
 * - a link followed in a tab from anywhere else, such as an email or the way back from signing in to
 *   another service: a plain GET that opens a page, never one inside a frame, and never one that
 *   starts connecting an account.
 */
export function adminDoorNote(req: { method: string; pathname: string; header: (name: string) => string | null }): DoorNote | null {
  if (!DOOR_PATHS.some((p) => p.test(req.pathname))) return null;
  const site = req.header("sec-fetch-site");
  if (!site || site === "same-origin" || site === "none") return null;
  const mode = req.header("sec-fetch-mode");
  const dest = req.header("sec-fetch-dest");
  const method = req.method.toUpperCase();
  if ((method === "GET" || method === "HEAD") && mode === "navigate" && (dest === "document" || dest === null) && !STARTS.test(req.pathname)) return null;
  // The browser sets these; a script can send anything, so only the words the standard has are kept.
  const word = (v: string | null) => (v !== null && /^[a-z-]{1,20}$/.test(v) ? v : v === null ? null : "other");
  return { path: doorPathShape(req.pathname), method: /^[A-Z]{1,10}$/.test(method) ? method : "other", site: word(site) ?? "other", mode: word(mode), dest: word(dest) };
}

/** Whether the lock only takes notes here. Refusing is the rule: any other word means it refuses. */
export function doorOnlyNotes(): boolean {
  return process.env.ADMIN_DOOR_MODE === "notes";
}

/** At most this many notes a minute from one server, so a flood of requests never floods the log. */
const NOTES_A_MINUTE = 30;
let minute = 0;
let noted = 0;

/** Whether this note may be written now. */
export function mayNote(nowMs: number): boolean {
  const m = Math.floor(nowMs / 60_000);
  if (m !== minute) {
    minute = m;
    noted = 0;
  }
  noted += 1;
  return noted <= NOTES_A_MINUTE;
}
