"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { BASE44_SECRET } from "@/lib/connect/base44Code";
import { base44ConnectStatus } from "@/lib/connect/base44Status";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { BetaTag } from "@/components/admin/connectors/ConnectorTile";
import { api, errorText, type PublicConnection } from "./api";
import { Base44Status } from "./Base44Status";
import { CopyAgentPrompt } from "./CopyAgentPrompt";
import { Button, CopyField } from "./ui";

const W = BASE44_WORDS.connect;

/** The anchor on a product's Integration guide What's next links to, so Base44's AI steps open on arrival. */
export const BASE44_AI_ANCHOR = "base44-ai";

/** How often the last step asks whether a sign in has arrived. */
export const BASE44_STATUS_POLL_MS = 4000;

type Health = PublicConnection["health"];

/**
 * Connect your Base44 app (BASE44_CONNECT_ENABLED, build plan v3), in Connect a product straight after
 * the name: one step in the order Base44 asks for things. 1 copy the prompt (the key id is in it);
 * 2 the secret, opened once the prompt is copied and kept on screen until the first sign in arrives,
 * as the Name and Value Base44's Set secrets form asks for; 3 publish and sign in, with a live check
 * that says when the app is connected or Base44 sent a different secret. The key id and address are
 * under Details for developers. With BASE44_MCP_ENABLED on, What's next offers Base44's AI, which
 * needs a second key, on the product's Integration guide.
 */
export function Base44Steps({
  connectionId,
  keyId,
  origin,
  secret: first,
  guideUrl,
  aiOffered = false,
  onDone,
}: {
  connectionId: string;
  keyId: string;
  origin: string;
  /** The secret the create call returned: the only time YouGrow has it in the clear. */
  secret: string;
  guideUrl: string | null;
  aiOffered?: boolean;
  onDone: () => void;
}) {
  const [secret, setSecret] = useState(first);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [made, setMade] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const status = base44ConnectStatus(health);
  const connected = status === "connected";

  useEffect(() => {
    if (connected) return;
    let stopped = false;
    const check = async () => {
      const r = await api<{ connection: PublicConnection }>(`/api/admin/connections/${encodeURIComponent(connectionId)}`);
      if (!stopped && r.ok) setHealth(r.data.connection.health);
    };
    void check();
    const t = setInterval(() => void check(), BASE44_STATUS_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [connectionId, connected]);

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(secret);
    } catch {
      // No clipboard: show the secret so it can be copied by hand.
      setOpen(true);
      setShown(true);
    }
  };
  const makeNew = async () => {
    setBusy(true);
    setErr(null);
    const r = await api<{ secret: string }>(`/api/admin/connections/${encodeURIComponent(connectionId)}/rotate`, { method: "POST" });
    setBusy(false);
    if (!r.ok) return setErr(errorText(r.data));
    setSecret(r.data.secret);
    setShown(false);
    setMade(true);
    setOpen(true);
    // The new secret cleared the old wrong secret note: ask again now, not in a few seconds.
    setHealth((h) => (h ? { ...h, lastWrongSecretAt: null } : h));
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          {BASE44_WORDS.stepsTitle}
          <BetaTag />
        </p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{BASE44_WORDS.beta}</p>
      </div>

      <ol className="space-y-4">
        {connected ? (
          <>
            <DoneRow>{W.doneRows.prompt}</DoneRow>
            <DoneRow>{W.doneRows.secret}</DoneRow>
          </>
        ) : (
          <>
            <Row n={1} done={open} title={W.prompt.title} body={W.prompt.body}>
              <CopyAgentPrompt connectionId={connectionId} which="base44" onCopied={() => setOpen(true)} />
            </Row>
            <Row n={2} title={W.secret.title} body={open ? W.secret.body : null}>
              <Base44SecretStep
                open={open}
                secret={secret}
                shown={shown}
                made={made}
                busy={busy}
                onOpen={() => setOpen(true)}
                onToggle={() => setShown((v) => !v)}
                onMakeNew={() => void makeNew()}
              />
            </Row>
          </>
        )}
        <Row n={3} done={connected} title={W.publish.title} body={connected ? null : W.publish.body}>
          <Base44Status
            status={status}
            at={status === "wrong_secret" ? (health?.lastWrongSecretAt ?? null) : (health?.lastEventAt ?? null)}
            busy={busy}
            onCopyAgain={() => void copySecret()}
            onMakeNew={() => void makeNew()}
          />
        </Row>
      </ol>
      {err ? <p className="text-xs text-red-600">{err}</p> : null}

      {connected && aiOffered ? <Base44WhatsNext connectionId={connectionId} /> : null}

      {connected ? null : (
        <details className="border-t border-neutral-200 pt-3 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
          <summary className="cursor-pointer">{W.details}</summary>
          <div className="mt-2 space-y-2">
            <p>{W.detailsWhy}</p>
            <CopyField label={W.keyId} value={keyId} />
            <CopyField label={W.address} value={origin} />
          </div>
        </details>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {guideUrl ? (
          <a className="text-xs text-neutral-500 underline hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200" href={guideUrl} target="_blank" rel="noreferrer">
            {BASE44_WORDS.guideLink}
          </a>
        ) : (
          <span />
        )}
        <Button tone={connected ? "primary" : "secondary"} onClick={onDone}>
          {W.done}
        </Button>
      </div>
    </div>
  );
}

/**
 * Once the app is connected, with BASE44_MCP_ENABLED on: Base44's AI, which needs a key of its own,
 * offered on the product's Integration guide rather than as a second way to connect.
 */
export function Base44WhatsNext({ connectionId }: { connectionId: string }) {
  return (
    <div className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">{W.next.title}</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-medium">
            {W.next.ai} <span className="text-xs font-normal text-neutral-500">{W.next.optional}</span>
          </p>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.next.aiBody}</p>
        </div>
        <a
          className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
          href={`/admin/products/${encodeURIComponent(connectionId)}?tab=guide#${BASE44_AI_ANCHOR}`}
        >
          {W.next.setUp}
        </a>
      </div>
    </div>
  );
}

function Row({ n, done = false, title, body, children }: { n: number; done?: boolean; title: string; body: string | null; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <Bubble done={done}>{n}</Bubble>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="text-sm font-medium">{title}</p>
          {body ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{body}</p> : null}
        </div>
        {children}
      </div>
    </li>
  );
}

function DoneRow({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 text-sm text-neutral-600 dark:text-neutral-400">
      <Bubble done>{null}</Bubble>
      {children}
    </li>
  );
}

function Bubble({ done, children }: { done: boolean; children: ReactNode }) {
  return done ? (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300">
      <Check size={13} aria-label="Done" />
    </span>
  ) : (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-semibold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
      {children}
    </span>
  );
}

/** The dots shown in place of the secret until the person presses Show. */
export const MASKED_SECRET = "•".repeat(30);

/**
 * Step 2: the secret as Base44's Set secrets form asks for it, a Name and a Value. Closed until the
 * prompt is copied (with a way to open it by hand), masked until Show, Copy always copies it whole.
 */
export function Base44SecretStep({
  open,
  secret,
  shown,
  made,
  busy,
  onOpen,
  onToggle,
  onMakeNew,
}: {
  open: boolean;
  secret: string;
  shown: boolean;
  made: boolean;
  busy: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onMakeNew: () => void;
}) {
  if (!open) {
    return (
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        {W.secret.locked}{" "}
        <button type="button" className="underline hover:text-neutral-800 dark:hover:text-neutral-200" onClick={onOpen}>
          {W.secret.openNow}
        </button>
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <div className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
        <SecretLine label={W.secret.name} value={BASE44_SECRET} copyLabel={W.secret.copyName} />
        <SecretLine
          label={W.secret.value}
          value={secret}
          masked={!shown}
          copyLabel={W.secret.copySecret}
          primary
          extra={
            <Button aria-pressed={shown} aria-label={shown ? W.secret.hide : W.secret.show} onClick={onToggle}>
              {shown ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
            </Button>
          }
        />
      </div>
      {made ? <p className="text-xs text-amber-700 dark:text-amber-400">{W.secret.madeNew}</p> : null}
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        {W.secret.keep} {W.secret.lost}{" "}
        <button type="button" disabled={busy} className="underline hover:text-neutral-900 disabled:opacity-50 dark:hover:text-white" onClick={onMakeNew}>
          {busy ? W.secret.making : W.secret.makeNew}
        </button>
      </p>
    </div>
  );
}

export function SecretLine({
  label,
  value,
  masked = false,
  copyLabel,
  primary = false,
  extra = null,
}: {
  label: string;
  value: string;
  masked?: boolean;
  copyLabel: string;
  primary?: boolean;
  extra?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the line stays selectable once shown */
    }
  };
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-xs text-neutral-600 dark:text-neutral-400">{label}</span>
      <code
        aria-label={label}
        className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 font-mono text-xs dark:border-neutral-800 dark:bg-neutral-900"
      >
        {masked ? MASKED_SECRET : value}
      </code>
      {extra}
      <Button tone={primary ? "primary" : "secondary"} onClick={() => void copy()}>
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        {copied ? W.secret.copied : copyLabel}
      </Button>
    </div>
  );
}
