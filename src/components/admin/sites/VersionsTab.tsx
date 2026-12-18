import type { SitePageView } from "@/lib/sites/pages/admin";
import { SITE_EDITOR_WORDS, SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import { Badge, Button, Section } from "../connect/ui";

/** A version's day, as the list shows it. */
export function versionDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

/** A version's day in a sentence: "10 Dec", with the year when it isn't this year. */
export function versionShortDay(iso: string, nowMs: number = Date.now()): string {
  const date = new Date(iso);
  const thisYear = date.getUTCFullYear() === new Date(nowMs).getUTCFullYear();
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(thisYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

/**
 * Restore version n?: what Restore does, and first, when it's known, that pictures in it were
 * deleted since. Drawn under Versions, or under the version being looked at.
 */
export function RestoreDialog({ version, gone = 0, busy, allSaved, onConfirm, onCancel }: { version: number; gone?: number; busy: boolean; allSaved: boolean; onConfirm: (version: number) => void; onCancel: () => void }) {
  const titleId = `restore-title-${version}`;
  return (
    <div role="dialog" aria-labelledby={titleId} data-yge-restore={version} className="mt-3 space-y-2 rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
      <h3 id={titleId} className="text-sm font-semibold">
        {sitePageLine(SITE_PAGE_WORDS.restoreTitle, { n: version })}
      </h3>
      {gone > 0 ? (
        <p className="text-sm font-medium" data-yge-restore-gone="">
          {SITE_EDITOR_WORDS.restoreGone(gone)}
        </p>
      ) : null}
      <p className="text-sm">{SITE_PAGE_WORDS.restoreLine}</p>
      <div className="flex gap-2 pt-1">
        <Button tone="primary" disabled={busy || !allSaved} onClick={() => onConfirm(version)}>
          {SITE_PAGE_WORDS.restore}
        </Button>
        <Button onClick={onCancel}>{SITE_PAGE_WORDS.cancel}</Button>
      </div>
    </div>
  );
}

/**
 * Versions: each one published, when, what it was restored from and whether Vizzy drafted it, with
 * the live one marked. Admins restore an older one, after a dialog that says what Restore does;
 * Restore waits while a change is still saving, a publish or restore is on its way, or the page is
 * taken down. In the full editor (SITES_FULL_EDITOR_ENABLED) View draws any version, read only.
 */
export function VersionsTab({
  versions,
  liveVersion,
  canEdit,
  locked,
  busy,
  allSaved,
  restoring,
  restoringGone,
  onRestore,
  onConfirm,
  onCancel,
  onView,
  opening = null,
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
  /** How many of its pictures were deleted since, when known, so the dialog says so. */
  restoringGone?: number;
  onRestore: (version: number) => void;
  onConfirm: (version: number) => void;
  onCancel: () => void;
  /** Look at a version (the full editor); none hides View. */
  onView?: (version: number) => void;
  /** The version View is fetching, or null. */
  opening?: number | null;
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
              <span className="flex items-center gap-2">
                {onView ? (
                  // Never turned off while a version opens, so the keyboard stays on it if opening fails.
                  <Button
                    aria-disabled={opening !== null || undefined}
                    className={opening !== null ? "opacity-50" : ""}
                    aria-label={SITE_EDITOR_WORDS.viewLabel(v.number)}
                    onClick={() => opening === null && onView(v.number)}
                    data-yge-view={v.number}
                  >
                    {SITE_EDITOR_WORDS.view}
                  </Button>
                ) : null}
                {v.number === liveVersion ? (
                  <Badge tone="green">{SITE_PAGE_WORDS.liveBadge}</Badge>
                ) : canEdit ? (
                  <Button disabled={locked || !allSaved} onClick={() => onRestore(v.number)}>
                    {SITE_PAGE_WORDS.restore}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {restoring !== null ? <RestoreDialog version={restoring} gone={restoringGone} busy={busy} allSaved={allSaved} onConfirm={onConfirm} onCancel={onCancel} /> : null}
    </Section>
  );
}
