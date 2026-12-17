import type { SitePageView } from "@/lib/sites/pages/admin";
import { SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import { Badge, Button, Section } from "../connect/ui";

/** A version's day, as the list shows it. */
export function versionDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

/**
 * Versions: each one published, when, what it was restored from and whether Vizzy drafted it, with
 * the live one marked. Admins restore an older one, after a dialog that says what Restore does;
 * Restore waits while a change is still saving, a publish or restore is on its way, or the page is
 * taken down.
 */
export function VersionsTab({
  versions,
  liveVersion,
  canEdit,
  locked,
  busy,
  allSaved,
  restoring,
  onRestore,
  onConfirm,
  onCancel,
}: {
  versions: SitePageView["versions"];
  liveVersion: number | null;
  canEdit: boolean;
  /** A publish or restore is on its way, or the page is taken down. */
  locked: boolean;
  busy: boolean;
  allSaved: boolean;
  /** The version the restore dialog is open for, or null. */
  restoring: number | null;
  onRestore: (version: number) => void;
  onConfirm: (version: number) => void;
  onCancel: () => void;
}) {
  return (
    <Section title={SITE_PAGE_WORDS.versions}>
      {versions.length === 0 ? (
        <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.versionsNone}</p>
      ) : (
        <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
          {versions.map((v) => (
            <li key={v.number} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                {sitePageLine(SITE_PAGE_WORDS.versionLine, { n: v.number })} · {versionDay(v.publishedAt)}
                {v.restoredFrom ? ` · ${sitePageLine(SITE_PAGE_WORDS.restoredFrom, { n: v.restoredFrom })}` : ""}
                {v.draftedByVizzy ? ` · ${SITE_PAGE_WORDS.draftedByVizzy}` : ""}
              </span>
              {v.number === liveVersion ? (
                <Badge tone="green">{SITE_PAGE_WORDS.liveBadge}</Badge>
              ) : canEdit ? (
                <Button disabled={locked || !allSaved} onClick={() => onRestore(v.number)}>
                  {SITE_PAGE_WORDS.restore}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {restoring !== null ? (
        <div role="dialog" aria-labelledby="restore-title" className="mt-3 space-y-2 rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
          <h3 id="restore-title" className="text-sm font-semibold">
            {sitePageLine(SITE_PAGE_WORDS.restoreTitle, { n: restoring })}
          </h3>
          <p className="text-sm">{SITE_PAGE_WORDS.restoreLine}</p>
          <div className="flex gap-2 pt-1">
            <Button tone="primary" disabled={busy || !allSaved} onClick={() => onConfirm(restoring)}>
              {SITE_PAGE_WORDS.restore}
            </Button>
            <Button onClick={onCancel}>{SITE_PAGE_WORDS.cancel}</Button>
          </div>
        </div>
      ) : null}
    </Section>
  );
}
