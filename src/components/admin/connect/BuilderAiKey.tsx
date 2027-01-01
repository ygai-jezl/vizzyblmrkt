"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useSignInAgain } from "@/components/admin/LogoutButton";
import { workCall, workErrorText } from "@/components/admin/work/api";
import { ConnectSteps } from "@/components/admin/work/keys/KeyShownOnce";
import type { BuilderAi } from "@/lib/connect/builders/ai";
import type { BuilderAiWords } from "@/lib/connect/builders/types";
import { AI_KEY_WORDS } from "@/lib/connect/builders/words";
import { KEYS_PAGE_COPY, maskedKey } from "@/lib/work/keys/screenWords";
import type { BuilderKeyApp } from "@/lib/work/keys/types";
import { WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import { Button } from "./ui";

/** The key's name on Work keys: who it is for, and the product it was made from. It opens the whole brand, not one product. */
export function builderKeyName(words: Pick<BuilderAiWords, "keyName">, productName: string): string {
  const name = `${words.keyName}, from ${productName.replace(/\s+/g, " ").trim()}`;
  return name.length <= 60 ? name : `${name.slice(0, 59).trimEnd()}…`;
}

/**
 * What the steps ask the keys API for: a key for this builder that opens Sites and Products and writes
 * back, never Work, never recording chats. The server decides what it really opens. Pure, so a test can
 * read it.
 */
export function builderKeyRequest<A extends BuilderKeyApp>(app: A, words: Pick<BuilderAiWords, "keyName">, productName: string) {
  return { name: builderKeyName(words, productName), app, access: "read_write", expiresInDays: 90, sessions: false, transcripts: false, permissions: ["sites", "products"] } as const;
}

/**
 * A line with Copy. With `secret`, it shows the masked key until the person presses Show, as Work
 * keys does, so a shared screen never shows it by chance; Copy always copies the whole line.
 */
export function CopyLine({ text, label, secret = false }: { text: string; label?: string; secret?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(!secret);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the line stays selectable */
    }
  };
  return (
    <div className="flex items-center gap-2">
      <code aria-label={label} className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap rounded-md bg-neutral-100 px-3 py-2 font-mono text-xs dark:bg-neutral-900">
        {shown ? text : maskedKey(text)}
      </code>
      {secret ? (
        <Button aria-pressed={shown} aria-label={shown ? KEYS_PAGE_COPY.hideKey : KEYS_PAGE_COPY.showKey} onClick={() => setShown((v) => !v)}>
          {shown ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
        </Button>
      ) : null}
      <Button onClick={() => void copy()}>{copied ? AI_KEY_WORDS.copied : AI_KEY_WORDS.copy}</Button>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 text-sm">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-semibold text-violet-700 dark:bg-violet-950 dark:text-violet-300">{n}</span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-medium">{title}</p>
        {children}
      </div>
    </li>
  );
}

/**
 * A key for a builder's own AI (Work tasks 34 and 85, BASE44_MCP_ENABLED and LOVABLE_MCP_ENABLED), the
 * settings to add YouGrow there as an MCP server, and what to ask its AI, in the builder's words. Making a
 * key needs a fresh sign in, as on Work keys and in Build in Antigravity; the sign in comes back to
 * `afterSignIn`, the product's Integration guide, since a wizard can't come back open.
 */
export function BuilderAiKey({ app, words: W, ai, productName, afterSignIn }: { app: BuilderKeyApp; words: BuilderAiWords; ai: BuilderAi; productName: string; afterSignIn: string }) {
  const signInAgain = useSignInAgain(afterSignIn);
  const [key, setKey] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const make = async () => {
    setBusy(true);
    setError(null);
    const r = await workCall<{ key: string }>("/keys", "POST", builderKeyRequest(app, W, productName));
    setBusy(false);
    if (r.ok && typeof r.data.key === "string") return setKey(r.data.key);
    if (r.data?.error === "sign_in_again") return setSignIn(true);
    setError(workErrorText(r.data));
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.intro}</p>
      <ol className="space-y-4">
        <Step n={1} title={W.keyTitle}>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.keyText}</p>
          {key ? (
            <div className="space-y-1">
              <CopyLine text={key} label={maskedKey(key)} secret />
              <p className="text-xs text-amber-700 dark:text-amber-400">{W.shownOnce}</p>
            </div>
          ) : signIn ? (
            <div className="space-y-2">
              <p className="text-xs text-neutral-700 dark:text-neutral-300">{WORK_KEY_MESSAGES.sign_in_again}</p>
              <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.signInNote}</p>
              <Button tone="primary" onClick={() => void signInAgain()}>
                {W.signIn}
              </Button>
            </div>
          ) : (
            <Button tone="primary" disabled={busy} onClick={() => void make()}>
              {busy ? W.making : W.makeKey}
            </Button>
          )}
          {error ? (
            <p role="alert" className="text-xs text-red-700 dark:text-red-400">
              {error}
            </p>
          ) : null}
        </Step>
        <Step n={2} title={W.addTitle}>
          {key ? <ConnectSteps app={app} urls={ai.urls} /> : <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.addWait}</p>}
        </Step>
        <Step n={3} title={W.askTitle}>
          <CopyLine text={W.prompt} label={W.askTitle} />
          <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.askText}</p>
        </Step>
      </ol>
    </div>
  );
}
