"use client";

import { useState } from "react";
import { useHydrated } from "@/components/auth/parts";
import { HowToLink } from "@/components/help/HowToLink";
import type { BuiltCard } from "@/lib/sites/built/card";
import { BUILT_CARD_WORDS as W, builtLine, checksCount, filesWords, sizeWords } from "@/lib/sites/built/words";
import type { BuiltPageCheckResult } from "@/lib/types/builtPage";
import { Badge, Banner, CopyField, Section } from "../connect/ui";
import { whenText } from "../settings/historyWords";

const TONES: Record<BuiltPageCheckResult, "red" | "amber" | "green"> = { stops: "red", advice: "amber", unchecked: "amber", passed: "green" };

/**
 * Page from your editor, on an idea's Page & widget tab (SITES_HOSTING_ENABLED): the draft a
 * person's editor saved with save_page_draft, how big it is, and what the checks found. Members see
 * it too. With nothing saved yet, the line to ask the editor with.
 */
export function BuiltPageCard({ one, name, card, help }: { one: string; name: string; card: BuiltCard; help: string | null }) {
  const { draft, problem } = card;
  const stopped = draft?.checks.some((c) => c.result === "stops") ?? false;
  // Couldn't read it: not the same as nothing saved, so it doesn't ask for a first save.
  const ask = draft ? (stopped ? W.askFix : null) : problem ? null : W.askSave;
  return (
    <Section
      title={W.title}
      description={builtLine(W.intro, { one })}
      actions={draft ? <Badge tone="neutral">{W.draft}</Badge> : null}
    >
      <div className="space-y-3" data-yge-built-page="">
        {draft ? <SavedLine savedAt={draft.savedAt} editor={draft.editor} files={draft.files} bytes={draft.bytes} /> : null}
        {problem ? <Banner tone="err">{problem}</Banner> : null}
        {draft ? <Checks checks={draft.checks} stopped={stopped} /> : problem ? null : <p className="text-sm text-neutral-500">{W.none}</p>}
        {ask ? <CopyField label={W.askLabel} value={builtLine(ask, { one, name })} /> : null}
        {help ? (
          <p className="text-sm">
            <HowToLink path={help} className="underline">
              {W.help}
            </HowToLink>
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
function Checks({ checks, stopped }: { checks: NonNullable<BuiltCard["draft"]>["checks"]; stopped: boolean }) {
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
