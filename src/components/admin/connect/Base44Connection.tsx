"use client";

import { useEffect, useState } from "react";
import { BASE44_SECRET } from "@/lib/connect/base44Code";
import { base44ConnectStatus } from "@/lib/connect/base44Status";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { BetaTag } from "@/components/admin/connectors/ConnectorTile";
import { api, errorText, type PublicConnection } from "./api";
import { Base44AiKey, type Base44Ai } from "./Base44AiKey";
import { BASE44_AI_ANCHOR, SecretLine } from "./Base44Steps";
import { Button, CopyField, Section } from "./ui";

const W = BASE44_WORDS.panel;

/** A stored time as the person reads it, with the day: health times can be days old. */
export function whenText(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
}

/** The app secret's line of status, from the connection's health. */
export function appSecretStatus(health: PublicConnection["health"] | null | undefined): { tone: "ok" | "wrong" | "none"; text: string } {
  const status = base44ConnectStatus(health);
  if (status === "wrong_secret") return { tone: "wrong", text: W.secret.wrong(whenText(health?.lastWrongSecretAt)) };
  if (status === "connected") return { tone: "ok", text: W.secret.lastUsed(whenText(health?.lastEventAt)) };
  return { tone: "none", text: W.secret.waiting };
}

/**
 * A Base44 app's connection, at the top of its product's Integration guide (build plan v3): the two
 * credentials it uses, by plain names, each with where it goes in Base44. App secret: its status and
 * Make a new secret (what Rotate secret does elsewhere), the new one shown once here. Base44's AI key,
 * with BASE44_MCP_ENABLED on: a second key, for Base44's AI, made in the steps Set it up opens.
 */
export function Base44Connection({
  connection,
  canEdit,
  ai = null,
  onSaved,
}: {
  connection: PublicConnection;
  canEdit: boolean;
  ai?: Base44Ai | null;
  onSaved?: () => void;
}) {
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

  useEffect(() => {
    if (ai && window.location.hash === `#${BASE44_AI_ANCHOR}`) setAiOpen(true);
  }, [ai]);

  const makeNew = async () => {
    setBusy(true);
    setErr(null);
    const r = await api<{ secret: string }>(`/api/admin/connections/${encodeURIComponent(connection.id)}/rotate`, { method: "POST" });
    setBusy(false);
    if (!r.ok) return setErr(errorText(r.data));
    setSecret(r.data.secret);
    onSaved?.();
  };

  const status = appSecretStatus(connection.health);
  const live = canEdit && connection.status !== "revoked";

  return (
    <Section title={W.title} description={W.lead} actions={<BetaTag />}>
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
            {W.secret.where} <code className="font-mono text-neutral-900 dark:text-neutral-100">{BASE44_SECRET}</code>
          </p>
          {secret ? (
            <div className="space-y-2">
              <SecretLine label={BASE44_WORDS.connect.secret.value} value={secret} copyLabel={BASE44_WORDS.connect.secret.copySecret} primary />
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

        {ai ? (
          <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
            <p className="text-sm font-semibold">{W.ai.title}</p>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.ai.body}</p>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.ai.where}</p>
            <p className="text-xs text-neutral-500">{W.ai.note}</p>
            <div className="mt-auto">
              <Button tone={aiOpen ? "secondary" : "primary"} aria-expanded={aiOpen} aria-controls={BASE44_AI_ANCHOR} onClick={() => setAiOpen((v) => !v)}>
                {aiOpen ? W.ai.hide : W.ai.setUp}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {ai ? (
        <div id={BASE44_AI_ANCHOR} hidden={!aiOpen} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
          <Base44AiKey ai={ai} productName={connection.name} afterSignIn={`/admin/products/${encodeURIComponent(connection.id)}?tab=guide#${BASE44_AI_ANCHOR}`} />
        </div>
      ) : null}

      <details className="border-t border-neutral-200 pt-3 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
        <summary className="cursor-pointer">{BASE44_WORDS.connect.details}</summary>
        <div className="mt-2 space-y-2">
          <p>{BASE44_WORDS.connect.detailsWhy}</p>
          <CopyField label={BASE44_WORDS.connect.keyId} value={connection.keyId} />
        </div>
      </details>
    </Section>
  );
}
