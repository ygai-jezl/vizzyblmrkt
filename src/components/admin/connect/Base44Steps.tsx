"use client";

import { BASE44_WORDS as W } from "@/lib/connect/base44Words";
import { CopyAgentPrompt } from "./CopyAgentPrompt";
import { Button } from "./ui";

/**
 * Connect your Base44 app (BASE44_CONNECT_ENABLED), in Connect a product after the keys: copy the
 * prompt, paste it into Base44's AI chat and give the secret only through its Set secrets request,
 * then publish and sign in with a test account. The next step waits for that sign in.
 */
export function Base44Steps({ connectionId, guideUrl, onNext }: { connectionId: string; guideUrl: string | null; onNext: () => void }) {
  return (
    <div className="space-y-4">
      <p className="text-sm font-medium">{W.stepsTitle}</p>
      <ol className="space-y-3">
        {W.rows.map((r, i) => (
          <li key={r.title} className="flex gap-3 text-sm">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-semibold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
              {i + 1}
            </span>
            <span>
              <span className="block font-medium">{r.title}</span>
              <span className="block text-xs text-neutral-600 dark:text-neutral-400">{r.body}</span>
            </span>
          </li>
        ))}
      </ol>
      <CopyAgentPrompt connectionId={connectionId} which="base44" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {guideUrl ? (
          <a className="text-xs text-neutral-500 underline hover:text-neutral-800" href={guideUrl} target="_blank" rel="noreferrer">
            {W.guideLink}
          </a>
        ) : (
          <span />
        )}
        <Button tone="primary" onClick={onNext}>
          {W.next}
        </Button>
      </div>
    </div>
  );
}
