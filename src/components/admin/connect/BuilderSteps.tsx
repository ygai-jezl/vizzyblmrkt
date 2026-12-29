"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { ArrowRight, Check, Copy, Eye, EyeOff } from "lucide-react";
import type { Builder } from "@/lib/connect/builders";
import { connectStatus } from "@/lib/connect/builders/status";
import { BetaTag, ConnectorTile } from "@/components/admin/connectors/ConnectorTile";
import { api, errorText, type PublicConnection } from "./api";
import { BuilderStatus } from "./BuilderStatus";
import { CopyAgentPrompt } from "./CopyAgentPrompt";
import { Button, CopyField } from "./ui";

/** The anchor on a product's Integration guide What's next links to, so its builder's AI steps open on arrival. */
export const aiAnchor = (builder: Pick<Builder, "id">) => `${builder.id}-ai`;

/** How often the last step asks whether a sign in has arrived. */
export const BUILDER_STATUS_POLL_MS = 4000;

type Health = PublicConnection["health"];

/**
 * Connect an app made with a builder (Work tasks 34 and 85), in Connect a product straight after the
 * name: one step in the order the builder asks for things. 1 copy the prompt (the key id is in it);
 * 2 the secret, opened once the prompt is copied and kept on screen until the first sign in arrives,
 * as the Name and Value the builder's own form asks for; 3 publish and sign in, with a live check that
 * says when the app is connected or a call used a different secret. The key id and address are under
 * Details for developers. With `aiOffered`, What's next offers the builder's AI, which needs a key of
 * its own, on the product's Integration guide.
 */
export function BuilderSteps({
  builder,
  connectionId,
  keyId,
  origin,
  secret: first,
  guideUrl,
  aiOffered = false,
  logo = false,
  onDone,
}: {
  builder: Builder;
  connectionId: string;
  keyId: string;
  origin: string;
  /** The secret the create call returned: the only time YouGrow has it in the clear. */
  secret: string;
  guideUrl: string | null;
  aiOffered?: boolean;
  /** The builder's own logo beside the title (newBuildersOn). */
  logo?: boolean;
  onDone: () => void;
}) {
  const W = builder.words.connect;
  const [secret, setSecret] = useState(first);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [made, setMade] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const status = connectStatus(health);
  const connected = status === "connected";

  useEffect(() => {
    if (connected) return;
    let stopped = false;
    const check = async () => {
      const r = await api<{ connection: PublicConnection }>(`/api/admin/connections/${encodeURIComponent(connectionId)}`);
      if (!stopped && r.ok) setHealth(r.data.connection.health);
    };
    void check();
    const t = setInterval(() => void check(), BUILDER_STATUS_POLL_MS);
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
          {logo ? <ConnectorTile id={builder.id} name={builder.label} icon={builder.icon} size="sm" /> : null}
          {builder.words.stepsTitle}
          <BetaTag />
        </p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{builder.words.beta}</p>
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
              {W.prompt.picture ? <StepPicture {...W.prompt.picture} /> : null}
              {W.prompt.note ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{W.prompt.note}</p> : null}
              <CopyAgentPrompt connectionId={connectionId} which={builder.id} onCopied={() => setOpen(true)} />
            </Row>
            <Row n={2} title={W.secret.title} body={open ? W.secret.body : null}>
              <BuilderSecretStep
                builder={builder}
                keyId={keyId}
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
          <BuilderStatus
            builder={builder}
            status={status}
            at={status === "wrong_secret" ? (health?.lastWrongSecretAt ?? null) : (health?.lastEventAt ?? null)}
            busy={busy}
            onCopyAgain={() => void copySecret()}
            onMakeNew={() => void makeNew()}
          />
        </Row>
      </ol>
      {err ? <p className="text-xs text-red-600">{err}</p> : null}

      {connected && aiOffered ? <BuilderWhatsNext builder={builder} connectionId={connectionId} /> : null}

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
            {builder.words.guideLink}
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
 * Once the app is connected: its builder's AI, which needs a key of its own, offered on the product's
 * Integration guide rather than as a second way to connect. Nothing for a builder with no such words.
 */
export function BuilderWhatsNext({ builder, connectionId }: { builder: Builder; connectionId: string }) {
  const next = builder.words.connect.next;
  if (!next) return null;
  return (
    <div className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">{next.title}</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-medium">
            {next.ai} <span className="text-xs font-normal text-neutral-500">{next.optional}</span>
          </p>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">{next.aiBody}</p>
        </div>
        <a
          className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
          href={`/admin/products/${encodeURIComponent(connectionId)}?tab=guide#${aiAnchor(builder)}`}
        >
          {next.setUp}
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

/** What goes after what, as boxes joined in a row: the person's own step first, then the ones they paste. */
function StepPicture({ label, boxes }: { label: string; boxes: readonly string[] }) {
  return (
    <div role="img" aria-label={label} className="flex flex-wrap items-center gap-2 text-xs font-medium">
      {boxes.map((box, i) => (
        <Fragment key={box}>
          {i ? <ArrowRight size={14} className="shrink-0 text-neutral-400" /> : null}
          <span
            className={
              i
                ? "rounded-md border border-violet-300 bg-violet-50 px-2.5 py-1.5 text-violet-900 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-200"
                : "rounded-md border border-dashed border-neutral-300 px-2.5 py-1.5 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400"
            }
          >
            {box}
          </span>
        </Fragment>
      ))}
    </div>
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
 * Step 2: the secret as the builder's own form asks for it, a Name and a Value, or where it is a login a
 * User and a Password, with the key id as the User. Closed until the prompt is copied (with a way to open
 * it by hand), masked until Show, Copy always copies it whole.
 */
export function BuilderSecretStep({
  builder,
  keyId,
  open,
  secret,
  shown,
  made,
  busy,
  onOpen,
  onToggle,
  onMakeNew,
}: {
  builder: Builder;
  keyId: string;
  open: boolean;
  secret: string;
  shown: boolean;
  made: boolean;
  busy: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onMakeNew: () => void;
}) {
  const W = builder.words.connect.secret;
  if (!open) {
    return (
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        {W.locked}{" "}
        <button type="button" className="underline hover:text-neutral-800 dark:hover:text-neutral-200" onClick={onOpen}>
          {W.openNow}
        </button>
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <div className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
        <SecretLine label={W.name} value={builder.secretName ?? keyId} copyLabel={W.copyName} copiedLabel={W.copied} wide={!builder.secretName} />
        <SecretLine
          label={W.value}
          value={secret}
          masked={!shown}
          copyLabel={W.copySecret}
          copiedLabel={W.copied}
          primary
          wide={!builder.secretName}
          extra={
            <Button aria-pressed={shown} aria-label={shown ? W.hide : W.show} onClick={onToggle}>
              {shown ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
            </Button>
          }
        />
      </div>
      {made ? <p className="text-xs text-amber-700 dark:text-amber-400">{W.madeNew}</p> : null}
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        {W.keep} {W.lost}{" "}
        <button type="button" disabled={busy} className="underline hover:text-neutral-900 disabled:opacity-50 dark:hover:text-white" onClick={onMakeNew}>
          {busy ? W.making : W.makeNew}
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
  copiedLabel,
  primary = false,
  wide = false,
  extra = null,
}: {
  label: string;
  value: string;
  masked?: boolean;
  copyLabel: string;
  copiedLabel: string;
  primary?: boolean;
  /** Room for a longer label, such as Password. */
  wide?: boolean;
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
      <span className={`${wide ? "w-16" : "w-12"} shrink-0 text-xs text-neutral-600 dark:text-neutral-400`}>{label}</span>
      <code
        aria-label={label}
        className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 font-mono text-xs dark:border-neutral-800 dark:bg-neutral-900"
      >
        {masked ? MASKED_SECRET : value}
      </code>
      {extra}
      <Button tone={primary ? "primary" : "secondary"} onClick={() => void copy()}>
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        {copied ? copiedLabel : copyLabel}
      </Button>
    </div>
  );
}
