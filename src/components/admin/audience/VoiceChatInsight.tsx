"use client";

import { useState, type ReactNode } from "react";
import type { VoiceChatSummary } from "@/lib/audience/readOnlyFields";
import { SUM_UP_LABEL, SUM_UP_MESSAGES, SUMMED_UP_NOTE } from "@/lib/voiceInsights/words";
import { api } from "../connect/api";

/**
 * A voice chat's AI reading on a person's page (VOICE_INSIGHTS_ENABLED, ADR-0032): the summary in
 * the person's words, the launch's topics that came up, and for a chat the tick passed over or
 * gave up on, Sum up this chat. The server sends the summary to admins only; a member sees the row
 * as before.
 */

type Insight = { summary: string; topics: string[] };

const message = (error: unknown): string =>
  typeof error === "string" && error in SUM_UP_MESSAGES ? SUM_UP_MESSAGES[error as keyof typeof SUM_UP_MESSAGES] : SUM_UP_MESSAGES.failed;

export function VoiceChatInsight({ personId, chat, canEdit, readButton }: { personId: string; chat: VoiceChatSummary; canEdit: boolean; readButton: ReactNode }) {
  const [insight, setInsight] = useState<Insight | null>(chat.insight ?? null);
  const [offer, setOffer] = useState(Boolean(chat.canSumUp));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sumUp() {
    setBusy(true);
    setError(null);
    const r = await api<{ insight?: Insight; error?: string }>(`/api/admin/audience/everyone/${encodeURIComponent(personId)}/conversation/summary`, {
      method: "POST",
      body: JSON.stringify({ signupId: chat.signupId }),
    });
    setBusy(false);
    if (r.ok && r.data.insight) {
      setInsight(r.data.insight);
      setOffer(false);
    } else {
      setError(message(r.data.error));
      if (r.data.error === "not_waiting" || r.data.error === "not_under_notice") setOffer(false);
    }
  }

  return (
    <>
      {insight?.summary ? <span className="block italic text-neutral-700 dark:text-neutral-300">&ldquo;{insight.summary}&rdquo;</span> : null}
      {insight?.topics.length ? (
        <span className="flex flex-wrap gap-1.5 py-0.5">
          {insight.topics.map((t) => (
            <span key={t} className="rounded-full border border-neutral-200 px-2 py-0.5 text-xs text-neutral-600 dark:border-neutral-700 dark:text-neutral-300">
              {t}
            </span>
          ))}
        </span>
      ) : null}
      {insight || readButton || (canEdit && offer) ? (
        <span className="block text-xs text-neutral-500">
          {insight ? <>{SUMMED_UP_NOTE} </> : null}
          {readButton}
          {canEdit && offer && !insight ? (
            <>
              {readButton ? " · " : null}
              <button type="button" className="underline underline-offset-2 disabled:opacity-60" disabled={busy} onClick={() => void sumUp()}>
                {busy ? "Summing up…" : SUM_UP_LABEL}
              </button>
            </>
          ) : null}
        </span>
      ) : null}
      {error ? (
        <span role="alert" className="block text-xs text-red-600 dark:text-red-400">
          {error}
        </span>
      ) : null}
    </>
  );
}
