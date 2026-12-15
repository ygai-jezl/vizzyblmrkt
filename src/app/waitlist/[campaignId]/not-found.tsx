import type { Metadata } from "next";
import { getMessage } from "@/lib/i18n/messages";
import { isSitesPublishEnabled } from "@/lib/sites/flags";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * An idea's address with nothing to show: no such idea, or (SITES_PUBLISH_ENABLED) a page taken
 * down after a report, which says it isn't available. Next.js pages answer 404 here; the sign-up and
 * report routes answer 410 for a page taken down. Off: the plain not found words, as before.
 */
export default function WaitlistNotFound() {
  const on = isSitesPublishEnabled();
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-3 px-6 py-16 text-center">
      <h1 className="text-xl font-semibold">{on ? getMessage("en", "page.gone.title") : "404"}</h1>
      <p className="text-sm text-neutral-600">{on ? getMessage("en", "page.gone.line") : "This page could not be found."}</p>
    </main>
  );
}
