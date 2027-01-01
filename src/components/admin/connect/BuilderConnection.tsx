"use client";

import { useEffect, useState } from "react";
import type { Builder } from "@/lib/connect/builders";
import type { BuilderAi } from "@/lib/connect/builders/ai";
import { connectStatus } from "@/lib/connect/builders/status";
import { BetaTag, ConnectorTile } from "@/components/admin/connectors/ConnectorTile";
import { isLocalOrigin } from "@/lib/sites/origins";
import { isBuilderKeyApp } from "@/lib/work/keys/types";
import { api, errorText, type PublicConnection } from "./api";
import { BuilderAiKey } from "./BuilderAiKey";
import { aiAnchor, SecretLine } from "./BuilderSteps";
import { Button, CopyField, Section } from "./ui";

/** A stored time as the person reads it, with the day: health times can be days old. */
export function whenText(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
}

/** The app secret's line of status, from the connection's health, in the builder's words. */
export function secretStatus(builder: Builder, health: PublicConnection["health"] | null | undefined): { tone: "ok" | "wrong" | "none"; text: string } {
  const W = builder.words.panel.secret;
  const status = connectStatus(health);
  if (status === "wrong_secret") return { tone: "wrong", text: W.wrong(whenText(health?.lastWrongSecretAt)) };
  if (status === "connected") return { tone: "ok", text: W.lastUsed(whenText(health?.lastEventAt)) };
  return { tone: "none", text: W.waiting };
}

/**
 * A builder app's connection (Work tasks 34 and 85), at the top of its product's Integration guide:
 * the app secret by a plain name, with where it goes in the builder, its status and Make a new secret
 * (what Rotate secret does elsewhere), the new one shown once here. With `ai`, a second credential
 * beside it: a key for the builder's AI, made in the steps Set it up opens (BASE44_MCP_ENABLED,
 * LOVABLE_MCP_ENABLED). Its tools read no revoked product, so a revoked one offers none.
 */
export function BuilderConnection({
  builder,
  connection,
  canEdit,
  ai: offered = null,
  logo = false,
  onSaved,
}: {
  builder: Builder;
  connection: PublicConnection;
  canEdit: boolean;
  /** What its AI's key steps need; null while no key can be made for it. */
  ai?: BuilderAi | null;
  /** The builder's own logo beside the title (newBuildersOn). */
  logo?: boolean;
  onSaved?: () => void;
}) {
  const W = builder.words.panel;
  const C = builder.words.connect;
  const anchor = aiAnchor(builder);
  const ai = connection.status === "revoked" ? null : offered;
  // A builder that says so calls over the internet only, so a copy this computer alone reaches makes it no key.
  const unreachable = ai && isLocalOrigin(ai.urls.mcp) ? W.ai?.local : undefined;
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

  useEffect(() => {
    if (ai && window.location.hash === `#${anchor}`) setAiOpen(true);
  }, [ai, anchor]);

  const makeNew = async () => {
    setBusy(true);
    setErr(null);
    const r = await api<{ secret: string }>(`/api/admin/connections/${encodeURIComponent(connection.id)}/rotate`, { method: "POST" });
    setBusy(false);
    if (!r.ok) return setErr(errorText(r.data));
    setSecret(r.data.secret);
    onSaved?.();
  };

  const status = secretStatus(builder, connection.health);
  const live = canEdit && connection.status !== "revoked";

  return (
    <Section title={W.title} icon={logo ? <ConnectorTile id={builder.id} name={builder.label} icon={builder.icon} size="sm" /> : null} description={(ai && !unreachable && W.ai?.lead) || W.lead} actions={<BetaTag />}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">{W.secret.title}</p>
            <span
              className={`text-xs ${
                status.tone === "ok" ? "text-green-700 dark:text-green-400" : status.tone === "wrong" ? "text-orange-800 dark:text-orange-300" : "text-neutral-500"
              }`}
            >
              {status.text}
            </span>
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.secret.body}</p>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            {W.secret.where} <code className="font-mono text-neutral-900 dark:text-neutral-100">{builder.secretName ?? connection.keyId}</code>
          </p>
          {secret ? (
            <div className="space-y-2">
              <SecretLine label={C.secret.value} value={secret} copyLabel={C.secret.copySecret} copiedLabel={C.secret.copied} primary wide={!builder.secretName} />
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {W.secret.shownOnce} {W.secret.oldWorks}
              </p>
            </div>
          ) : null}
          {live ? (
            <div className="mt-auto flex flex-wrap items-center gap-2">
              <Button disabled={busy} onClick={() => void makeNew()}>
                {busy ? W.secret.making : W.secret.makeNew}
              </Button>
              {secret ? null : <span className="text-xs text-neutral-500">{W.secret.oldWorks}</span>}
            </div>
          ) : null}
          {err ? <p className="text-xs text-red-600">{err}</p> : null}
        </div>

        {ai && W.ai ? (
          <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
            <p className="text-sm font-semibold">{W.ai.title}</p>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.ai.body}</p>
            {unreachable ? (
              <p className="text-xs text-neutral-600 dark:text-neutral-400">{unreachable}</p>
            ) : (
              <>
                <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.ai.where}</p>
                <p className="text-xs text-neutral-500">{W.ai.note}</p>
                <div className="mt-auto">
                  <Button tone={aiOpen ? "secondary" : "primary"} aria-expanded={aiOpen} aria-controls={anchor} onClick={() => setAiOpen((v) => !v)}>
                    {aiOpen ? W.ai.hide : W.ai.setUp}
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>

      {ai && !unreachable && builder.words.ai && isBuilderKeyApp(builder.id) ? (
        <div id={anchor} hidden={!aiOpen} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
          <BuilderAiKey app={builder.id} words={builder.words.ai} ai={ai} productName={connection.name} afterSignIn={`/admin/products/${encodeURIComponent(connection.id)}?tab=guide#${anchor}`} />
        </div>
      ) : null}

      <details className="border-t border-neutral-200 pt-3 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
        <summary className="cursor-pointer">{C.details}</summary>
        <div className="mt-2 space-y-2">
          <p>{C.detailsWhy}</p>
          <CopyField label={C.keyId} value={connection.keyId} />
        </div>
      </details>
    </Section>
  );
}
