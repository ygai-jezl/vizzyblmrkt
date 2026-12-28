"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useHydrated } from "@/components/auth/parts";
import { HowToLink } from "@/components/help/HowToLink";
import type { BuiltCard } from "@/lib/sites/built/card";
import { addressError, builtError, canPreview, canRestore, isOut, publishStop } from "@/lib/sites/built/cardState";
import { ADDRESS_ERRORS, BUILT_CARD_WORDS as W, BUILT_ERRORS, builtLine, checksCount, filesWords, sizeWords } from "@/lib/sites/built/words";
import type { BuiltPageCheckResult } from "@/lib/types/builtPage";
import { Badge, Banner, Button, CopyField, Section } from "../connect/ui";
import { whenText } from "../settings/historyWords";
import { AddressRow, Ask, LocalTime, PreviewRow, VersionList } from "./BuiltPageParts";

const TONES: Record<BuiltPageCheckResult, "red" | "amber" | "green"> = { stops: "red", advice: "amber", unchecked: "amber", passed: "green" };

type Checks = NonNullable<BuiltCard["draft"]>["checks"];
/** What an action on the card answers: the card after it, or why not. */
type Answer = { card?: BuiltCard | null; error?: string; checks?: Checks; number?: number | null; behind?: boolean; movedToTesting?: boolean };
type Doing = "publish" | "restore" | "offline" | "finish" | "preview" | "close" | "address";
/** The question open under the buttons. */
type Asking = { what: "publish" } | { what: "offline" } | { what: "restore"; version: number } | null;

async function send(url: string, body?: unknown): Promise<{ ok: boolean; answer: Answer | null }> {
  const res = await fetch(url, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return { ok: res?.ok ?? false, answer: ((await res?.json().catch(() => null)) as Answer | null | undefined) ?? null };
}

/**
 * Page from your editor, on an idea's Page & widget tab (SITES_HOSTING_ENABLED): the draft a
 * person's editor saved with save_page_draft, how big it is and what the checks found, and once the
 * copy has somewhere to publish to, the brand's address, Publish, Preview, Take offline and the
 * versions. Members see it all and change nothing. With nothing saved yet, the line to ask the
 * editor with. The server decides every action again and answers with the card after it.
 */
export function BuiltPageCard({ campaignId, one, name, card: first, canEdit, help, publishHelp = null }: { campaignId: string; one: string; name: string; card: BuiltCard; canEdit: boolean; help: string | null; publishHelp?: string | null }) {
  const router = useRouter();
  const [card, setCard] = useState(first);
  const [doing, setDoing] = useState<Doing | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const { draft, problem, hosting } = card;
  const base = `/api/admin/campaigns/${encodeURIComponent(campaignId)}/built-page`;
  const seen = hosting?.live?.number ?? 0;
  const busy = doing !== null;
  const stopped = draft?.checks.some((c) => c.result === "stops") ?? false;
  const stop = publishStop(card);
  const out = isOut(card);
  // Couldn't read it: not the same as nothing saved, so it doesn't ask for a first save.
  const ask = draft ? (stopped ? W.askFix : null) : problem ? null : W.askSave;

  /** The card as it is now, or null when it can't be read. */
  async function read(): Promise<BuiltCard | null> {
    const { ok, answer } = await send(base);
    return ok && answer?.card ? answer.card : null;
  }

  /** What went wrong, in words, with the card read again so it shows how things are now. */
  async function refused(answer: Answer | null, say: (code: string) => string): Promise<string> {
    const fresh = await read();
    // The checks that stopped it ran just now, so they're newer than the ones kept with the draft.
    if (fresh) setCard(answer?.checks && fresh.draft && fresh.draft.id === draft?.id ? { ...fresh, draft: { ...fresh.draft, checks: answer.checks } } : fresh);
    const said = answer?.error ? say(answer.error) : BUILT_ERRORS.failed;
    // `failed` says the card shows how it is now, which it doesn't when it couldn't be read.
    return !fresh && said === BUILT_ERRORS.failed ? BUILT_ERRORS.unsure : said;
  }

  async function act(what: Doing, path: string, body: unknown, say: (a: Answer) => string | null, no: (a: Answer | null) => Promise<string>) {
    setDoing(what);
    setWrong(null);
    setDone(null);
    const { ok, answer } = await send(`${base}/${path}`, body);
    if (ok && answer) {
      // No card left to show: the brand may no longer host, and nothing of the page is public.
      setCard(answer.card ?? { ...card, hosting: null });
      setDone(answer.behind ? null : say(answer));
      if (answer.movedToTesting) router.refresh();
    } else setWrong(await no(answer));
    setAsking(null);
    setDoing(null);
  }

  const live = (a: Answer) => [builtLine(W.published, { n: String(a.number ?? "") }), a.movedToTesting ? builtLine(W.movedToTesting, { one }) : ""].filter(Boolean).join(" ");
  const why = (a: Answer | null) => refused(a, builtError);
  const publish = () => act("publish", "publish", { draft: draft?.id, expectVersion: seen }, live, why);
  const restore = (version: number) =>
    act("restore", "restore", { version, expectVersion: seen }, live, async (a) => {
      // These checks read the earlier version, so they aren't put under the draft's.
      const stops = a?.checks?.filter((c) => c.result === "stops").map((c) => c.message);
      return refused(a && { error: a.error }, (code) => (code === "checks_failed" && stops?.length ? builtLine(W.restoreStops, { n: String(version), why: stops.join(" ") }) : builtError(code)));
    });

  async function saveAddress(typed: string): Promise<string | null> {
    setDoing("address");
    setWrong(null);
    setDone(null);
    const { ok, answer } = await send("/api/admin/sites/address", { name: typed, expect: hosting?.address?.name ?? null });
    const said = ok ? null : await refused(answer, addressError);
    // The address field starts over with the one someone else picked, so this says it instead.
    if (answer?.error === "changed") setWrong(said);
    if (ok) {
      const fresh = await read();
      if (fresh) setCard(fresh);
      if (answer?.behind) setWrong(ADDRESS_ERRORS.behind);
      else if (!fresh) setWrong(BUILT_ERRORS.unsure);
    }
    setDoing(null);
    return said;
  }

  return (
    <Section
      title={W.title}
      description={builtLine(hosting?.open ? W.introOpen : W.intro, { one })}
      actions={
        <span className="flex flex-wrap gap-2">
          {out ? <Badge tone="green">{builtLine(W.live, { n: String(seen) })}</Badge> : null}
          {draft && !hosting?.draftIsLive ? <Badge tone={out ? "amber" : "neutral"}>{out ? W.draftWaits : W.draft}</Badge> : null}
        </span>
      }
    >
      <div className="space-y-3" data-yge-built-page="">
        {hosting?.takenDown ? <Banner tone="err">{BUILT_ERRORS.taken_down}</Banner> : null}
        {hosting && !hosting.open ? <Banner tone="info">{W.closed}</Banner> : null}
        {hosting?.behind ? (
          <div className="space-y-2">
            <Banner tone="err">{BUILT_ERRORS.behind}</Banner>
            {canEdit ? (
              <Button disabled={busy} onClick={() => act("finish", "finish", {}, () => null, why)}>
                {doing === "finish" ? W.tryingAgain : W.tryAgain}
              </Button>
            ) : null}
          </div>
        ) : null}
        {hosting?.open ? <AddressRow key={hosting.address?.name ?? ""} hosting={hosting} canEdit={canEdit} busy={busy} onSave={saveAddress} /> : null}
        {out && hosting?.live && hosting.url ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <a href={hosting.url} target="_blank" rel="noopener noreferrer" className="underline">
              {W.view}
            </a>
            <span className="text-neutral-500">
              <LocalTime say={W.liveSince} iso={hosting.live.since} />
            </span>
          </p>
        ) : null}
        {draft ? <SavedLine savedAt={draft.savedAt} editor={draft.editor} files={draft.files} bytes={draft.bytes} /> : null}
        {problem ? <Banner tone="err">{problem}</Banner> : null}
        {draft ? <Checks checks={draft.checks} stopped={stopped} /> : problem ? null : <p className="text-sm text-neutral-500">{W.none}</p>}
        {ask ? <CopyField label={W.askLabel} value={builtLine(ask, { one, name })} /> : null}
        {hosting && canEdit && (draft || hosting.live) ? (
          <div className="flex flex-wrap items-center gap-2">
            {hosting.open && draft ? (
              <>
                <Button tone="primary" disabled={busy || stop !== null} onClick={() => setAsking({ what: "publish" })}>
                  {W.publish}
                </Button>
                {hosting.preview?.ofDraft ? null : (
                  <Button disabled={busy || !canPreview(card)} onClick={() => act("preview", "preview", { draft: draft.id }, () => null, why)}>
                    {doing === "preview" ? W.previewing : W.preview}
                  </Button>
                )}
              </>
            ) : null}
            {hosting.live ? (
              <Button tone="danger" disabled={busy} onClick={() => setAsking({ what: "offline" })}>
                {W.offline}
              </Button>
            ) : null}
            {stop === "draft_is_live" ? <span className="text-sm text-neutral-500">{W.draftIsLive}</span> : null}
            {stop === "no_address" ? <span className="text-sm text-neutral-500">{BUILT_ERRORS.no_address}</span> : null}
          </div>
        ) : null}
        {hosting?.open && !canEdit ? <p className="text-sm text-neutral-500">{W.memberNote}</p> : null}
        {asking?.what === "publish" ? (
          <Ask
            title={W.publishTitle}
            lines={[builtLine(W.publishLine, { address: hosting?.url ?? "" }), ...(seen ? [builtLine(W.publishOver, { n: String(seen) })] : []), ...(hosting?.exploring ? [builtLine(W.publishTesting, { one })] : [])]}
            yes={W.publish}
            busyWords={W.publishing}
            busy={busy}
            onYes={publish}
            onNo={() => setAsking(null)}
          />
        ) : null}
        {asking?.what === "offline" ? <Ask title={W.offlineTitle} lines={[out ? W.offlineLine : W.offlineDownLine]} yes={W.offline} tone="danger" busy={busy} onYes={() => act("offline", "offline", {}, () => W.offlineDone, why)} onNo={() => setAsking(null)} /> : null}
        <div role="status" className="space-y-2 empty:hidden">
          {wrong ? <Banner tone="err">{wrong}</Banner> : null}
          {done ? <Banner tone="ok">{done}</Banner> : null}
        </div>
        {hosting?.preview ? <PreviewRow preview={hosting.preview} canEdit={canEdit} busy={busy} onClose={() => act("close", "preview/close", {}, () => W.previewClosed, why)} /> : null}
        {hosting?.versions.length ? (
          <div className="space-y-2">
            <button type="button" className="text-sm underline" aria-expanded={versionsOpen} onClick={() => setVersionsOpen(!versionsOpen)}>
              {builtLine(W.versions, { n: String(hosting.versions.length) })}
            </button>
            {versionsOpen ? <VersionList versions={hosting.versions} live={out ? seen : null} canRestore={canEdit && canRestore(card)} busy={busy} onRestore={(version) => setAsking({ what: "restore", version })} /> : null}
            {asking?.what === "restore" ? (
              <Ask title={builtLine(W.restoreTitle, { n: String(asking.version) })} lines={[W.restoreLine]} yes={W.restore} busyWords={W.publishing} busy={busy} onYes={() => restore(asking.version)} onNo={() => setAsking(null)} />
            ) : null}
          </div>
        ) : null}
        {help || publishHelp ? (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {help ? (
              <HowToLink path={help} className="underline">
                {W.help}
              </HowToLink>
            ) : null}
            {hosting?.open && publishHelp ? (
              <HowToLink path={publishHelp} className="underline">
                {W.publishHelp}
              </HowToLink>
            ) : null}
          </p>
        ) : null}
      </div>
    </Section>
  );
}

/** "Saved from Claude Code 4 minutes ago · 14 files · 1.1 MB". How long ago is the browser's to say, so the server leaves it out. */
function SavedLine({ savedAt, editor, files, bytes }: { savedAt: string; editor: string | null; files: number; bytes: number }) {
  const hydrated = useHydrated();
  const from = editor ? builtLine(W.savedFrom, { editor }) : W.saved;
  return <p className="text-sm text-neutral-500">{[hydrated ? `${from} ${whenText(savedAt)}` : from, filesWords(files), sizeWords(bytes)].join(" · ")}</p>;
}

/** What to fix and look at, with what passed behind See all. */
function Checks({ checks, stopped }: { checks: Checks; stopped: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? checks : checks.filter((c) => c.result !== "passed");
  const more = checks.some((c) => c.result === "passed");
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
        <div>
          <h4 className="font-medium">{W.checks}</h4>
          <p className="text-neutral-500">
            <span className={stopped ? "text-red-700 dark:text-red-400" : "text-green-700 dark:text-green-400"}>{stopped ? W.stops : W.clear}</span> {checksCount(checks)}
          </p>
        </div>
        {more ? (
          <button type="button" className="text-sm underline" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? W.seeFewer : W.seeAll}
          </button>
        ) : null}
      </div>
      <ul className="space-y-2">
        {shown.map((c, i) => (
          <li key={`${c.code}-${i}`} className="flex items-start gap-2 text-sm">
            <span className="shrink-0">
              <Badge tone={TONES[c.result]}>{W.results[c.result]}</Badge>
            </span>
            <span className="min-w-0 flex-1 break-words">{c.message}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
