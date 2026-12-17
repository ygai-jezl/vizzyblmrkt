"use client";

import { AlertCircle, CheckCircle2 } from "lucide-react";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import type { Base44ConnectStatus } from "@/lib/connect/base44Status";
import { Button } from "./ui";

const W = BASE44_WORDS.connect.publish;

/** A time from the connection's health, as the person reads it; blank when there's none. */
export function shortTime(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}

/**
 * The last of Connect your Base44 app's steps (build plan v3): waiting for the first sign in, the app
 * connected, or Base44 sent a different secret, from base44ConnectStatus. Live, so a screen reader
 * hears it change.
 */
export function Base44Status({
  status,
  at,
  busy = false,
  onCopyAgain,
  onMakeNew,
}: {
  status: Base44ConnectStatus;
  /** When: the first good call for connected, the wrong call for wrong_secret. */
  at: string | null;
  busy?: boolean;
  onCopyAgain: () => void;
  onMakeNew: () => void;
}) {
  return (
    <div role="status" aria-live="polite">
      {status === "connected" ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-green-200 bg-green-50 p-3 text-green-800 dark:border-green-900 dark:bg-green-950/40 dark:text-green-300">
          <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden />
          <div className="space-y-0.5">
            <p className="text-sm font-medium">{W.connectedTitle}</p>
            <p className="text-xs">{W.connected(shortTime(at))}</p>
          </div>
        </div>
      ) : status === "wrong_secret" ? (
        <div className="space-y-2">
          <div className="flex items-start gap-2.5 rounded-lg border border-orange-300 bg-orange-50 p-3 text-orange-900 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-200">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
            <div className="space-y-2">
              <div className="space-y-0.5">
                <p className="text-sm font-medium">{W.wrongTitle}</p>
                <p className="text-xs">{W.wrong(shortTime(at))}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button tone="primary" onClick={onCopyAgain}>
                  {W.copyAgain}
                </Button>
                <Button disabled={busy} onClick={onMakeNew}>
                  {busy ? BASE44_WORDS.connect.secret.making : BASE44_WORDS.connect.secret.makeNew}
                </Button>
              </div>
            </div>
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.stillWaiting}</p>
        </div>
      ) : (
        <p className="flex items-center gap-2.5 rounded-lg border border-dashed border-neutral-300 px-3 py-2.5 text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-400">
          <span aria-hidden className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-blue-600 motion-reduce:animate-none" />
          {W.waiting}
        </p>
      )}
    </div>
  );
}
