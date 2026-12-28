/**
 * Where an intro goes (RAISE_REASONS_ENABLED, decisions 2 and 3): YouGrow never sends it. The admin
 * opens it in Gmail or their own mail app, or copies it; a LinkedIn note is copied and their profile
 * opened. Pure and client safe.
 */

/** LinkedIn's limit for a note with a connection request. */
export const LINKEDIN_NOTE_MAX = 300;

const enc = (s: string) => encodeURIComponent(s);

/** Gmail's compose window, filled in: the admin presses Send there, from their own mailbox. */
export function gmailComposeUrl(m: { to?: string | null; subject: string; body: string }): string {
  const parts = ["view=cm", "fs=1", ...(m.to ? [`to=${enc(m.to)}`] : []), `su=${enc(m.subject)}`, `body=${enc(m.body)}`];
  return `https://mail.google.com/mail/?${parts.join("&")}`;
}

/** A search of the admin's own Gmail for what they sent an address, so a follow-up can go as a reply. */
export function gmailSearchUrl(to: string): string {
  return `https://mail.google.com/mail/#search/${enc(`to:${to}`)}`;
}

/** The admin's own mail app, filled in. */
export function mailtoUrl(m: { to?: string | null; subject: string; body: string }): string {
  return `mailto:${m.to ? enc(m.to) : ""}?subject=${enc(m.subject)}&body=${enc(m.body)}`;
}

/** A LinkedIn profile to open, only an https linkedin.com /in/ address; anything else is none. */
export function linkedInProfileUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return null;
    if (!/^(?:[a-z]{2,3}\.|www\.)?linkedin\.com$/i.test(u.hostname)) return null;
    if (!/^\/in\/[^/]+\/?$/.test(u.pathname)) return null;
    return `https://www.linkedin.com${u.pathname.replace(/\/$/, "")}`;
  } catch {
    return null;
  }
}

/** The message and the privacy line as one, as it is copied or sent. */
export function withPrivacy(body: string, privacy: string | null): string {
  return privacy ? `${body.trim()}\n\n${privacy}` : body.trim();
}
