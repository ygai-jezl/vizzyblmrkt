import { legalLinks } from "./pages";

/** The Terms and Privacy pages this copy publishes, for the line that says what somebody agrees to. */
export interface LegalHrefs {
  terms: string | null;
  privacy: string | null;
}

export function legalHrefs(): LegalHrefs {
  const hrefs = new Set(legalLinks().map((l) => l.href));
  return { terms: hrefs.has("/terms") ? "/terms" : null, privacy: hrefs.has("/privacy") ? "/privacy" : null };
}
