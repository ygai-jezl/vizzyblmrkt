"use client";

import { useState } from "react";
import { BASE44_WORDS as W } from "@/lib/connect/base44Words";
import { BetaTag } from "@/components/admin/connectors/ConnectorTile";
import { Base44AiKey, type Base44Ai } from "./Base44AiKey";
import { CopyAgentPrompt } from "./CopyAgentPrompt";
import { Button, Tabs } from "./ui";

/**
 * Connect your Base44 app (BASE44_CONNECT_ENABLED), in Connect a product after the keys: copy the
 * prompt, paste it into Base44's AI chat and give the secret only through its Set secrets request,
 * then publish and sign in with a test account. The next step waits for that sign in.
 *
 * With BASE44_MCP_ENABLED on (`ai`), a second tab: route 2, a key for Base44's AI so it calls YouGrow
 * itself (Base44AiKey). Both end at the same wait for a sign in.
 */
export function Base44Steps({
  connectionId,
  productName,
  guideUrl,
  ai = null,
  onNext,
}: {
  connectionId: string;
  productName: string;
  guideUrl: string | null;
  ai?: Base44Ai | null;
  onNext: () => void;
}) {
  const [route, setRoute] = useState<"prompt" | "ai">("prompt");
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          {W.stepsTitle}
          <BetaTag />
        </p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{W.beta}</p>
      </div>
      {ai ? (
        <Tabs
          tabs={[
            { id: "prompt", label: W.ai.tabPrompt },
            { id: "ai", label: W.ai.tabAi },
          ]}
          value={route}
          onChange={setRoute}
        />
      ) : null}
      {/* Both stay mounted, so a key made on the second tab, shown once, survives a look at the first. */}
      <div hidden={route === "ai"}>
        <Base44Prompt connectionId={connectionId} />
      </div>
      {ai ? (
        <div hidden={route !== "ai"}>
          <Base44AiKey ai={ai} productName={productName} afterSignIn={`/admin/products/${encodeURIComponent(connectionId)}?tab=guide`} />
        </div>
      ) : null}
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

/** Route 1: copy the prompt, paste it into Base44's AI chat, publish and sign in. */
function Base44Prompt({ connectionId }: { connectionId: string }) {
  return (
    <div className="space-y-4">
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
    </div>
  );
}
