import { SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import { Button } from "../connect/ui";

/**
 * Publish with what it changes: the version it makes, the address it goes to, that a first publish
 * puts the page live, and that an exploring idea moves to Testing. Publish waits while a change is
 * still saving or a publish is on its way.
 */
export function PublishDialog({
  next,
  address,
  one,
  firstTime,
  exploring,
  busy,
  allSaved,
  onPublish,
  onCancel,
}: {
  /** The version this publish makes. */
  next: number;
  address: string;
  one: string;
  /** Nothing is live yet. */
  firstTime: boolean;
  exploring: boolean;
  busy: boolean;
  allSaved: boolean;
  onPublish: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="dialog" aria-labelledby="publish-title" className="space-y-2 rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
      <h3 id="publish-title" className="text-sm font-semibold">
        {sitePageLine(SITE_PAGE_WORDS.publishTitle, { n: next })}
      </h3>
      <p className="text-sm">{sitePageLine(SITE_PAGE_WORDS.publishLine, { address })}</p>
      {firstTime ? <p className="text-sm">{SITE_PAGE_WORDS.publishFirst}</p> : null}
      {exploring ? <p className="text-sm">{sitePageLine(SITE_PAGE_WORDS.publishTesting, { one })}</p> : null}
      <div className="flex gap-2 pt-1">
        <Button tone="primary" disabled={busy || !allSaved} onClick={onPublish}>
          {busy ? SITE_PAGE_WORDS.publishing : SITE_PAGE_WORDS.publish}
        </Button>
        <Button onClick={onCancel}>{SITE_PAGE_WORDS.cancel}</Button>
      </div>
    </div>
  );
}
