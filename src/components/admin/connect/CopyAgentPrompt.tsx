"use client";

import { useState } from "react";
import { Bot, Check, ChevronDown, ChevronRight, Copy, Workflow } from "lucide-react";
import { builderPromptOf, BUILDERS, type Builder, type BuilderExtra, type BuilderPrompt } from "@/lib/connect/builders";
import type { IntegrationGuide } from "@/lib/connect/integrationGuide";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import { BetaTag } from "@/components/admin/connectors/ConnectorTile";
import { api, errorText } from "./api";
import { Button } from "./ui";

/**
 * What a builder's product copies from its Integration guide: the prompt or the nodes, then a box for each
 * other thing its words name. A box whose text the server didn't give, as from one a version behind, isn't
 * shown: it would copy the first box's.
 */
export function BuilderCopies({ builder, prompt, connectionId }: { builder: Builder; prompt: BuilderPrompt; connectionId: string }) {
  const extras = Object.keys(builder.words.more ?? {}) as BuilderExtra[];
  return (
    <>
      <CopyAgentPrompt connectionId={connectionId} prompt={prompt.prompt} which={builder.id} />
      {extras.map((extra) => (prompt.more?.[extra] ? <CopyAgentPrompt key={extra} connectionId={connectionId} prompt={prompt.more[extra]} which={builder.id} extra={extra} /> : null))}
    </>
  );
}

/**
 * One click to hand the whole integration to a coding agent (Claude Code,
 * Cursor, …): copies a prompt built from this product's catalog and what we
 * found in its code — what to build, where, in priority order. No secrets.
 */
export function CopyAgentPrompt({
  connectionId,
  prompt: given,
  which = "agent",
  extra,
  onCopied,
}: {
  connectionId: string;
  prompt?: string;
  /** A builder's id: the prompt for that builder's AI chat, or its nodes, for a product built with it. */
  which?: "agent" | BuiltWithPlatform;
  /** What `prompt` holds is one of the builder's other things to copy (BuilderWords.more), not its first. */
  extra?: BuilderExtra;
  /** Called once the prompt is on the clipboard: a builder's steps open the secret then. */
  onCopied?: () => void;
}) {
  const [prompt, setPrompt] = useState<string | null>(given ?? null);
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const words = which === "agent" ? null : BUILDERS[which].words;
  const box = extra ? words?.more?.[extra] : words ? { title: words.copyTitle, body: words.copyBody } : null;
  /** With a button of its own it hands over nodes, not a prompt for an AI. */
  const Icon = words?.copyButton ? Workflow : Bot;

  const load = async (): Promise<string | null> => {
    if (prompt) return prompt;
    const r = await api<{ guide: Pick<IntegrationGuide, "agentPrompt" | "builderPrompt" | "base44Prompt"> }>(`/api/admin/connections/${connectionId}/guide`);
    if (!r.ok) {
      setErr(errorText(r.data));
      return null;
    }
    const builderPrompt = builderPromptOf(r.data.guide);
    const loaded = !words ? r.data.guide.agentPrompt : builderPrompt?.builder === which ? builderPrompt.prompt : null;
    if (!loaded) {
      setErr(words?.noPrompt ?? errorText({}));
      return null;
    }
    setPrompt(loaded);
    return loaded;
  };

  const copy = async () => {
    const p = await load();
    if (!p) return setState("error");
    try {
      await navigator.clipboard.writeText(p);
      setState("copied");
      onCopied?.();
      setTimeout(() => setState("idle"), 2500);
    } catch {
      setOpen(true); // clipboard blocked — show it so they can copy by hand
      setState("error");
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/60 p-3 dark:border-violet-900 dark:bg-violet-950/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-start gap-2 text-sm">
          <Icon size={16} className="mt-0.5 shrink-0 text-violet-600" />
          <div>
            <div className="flex items-center gap-2 font-medium">
              {box ? box.title : "Hand this to your coding agent"}
              {words && !extra ? <BetaTag /> : null}
            </div>
            <div className="text-xs text-neutral-600 dark:text-neutral-400">
              {box
                ? box.body
                : "A ready-made prompt for Claude Code, Cursor or similar: every task below, where it goes in your code, and how to check it works. It contains no secrets."}
            </div>
          </div>
        </div>
        <Button tone="primary" onClick={() => void copy()}>
          {state === "copied" ? <Check size={14} /> : <Copy size={14} />} {state === "copied" ? "Copied" : (words?.copyButton ?? "Copy prompt")}
        </Button>
      </div>
      <button
        type="button"
        className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200"
        onClick={() => {
          setOpen(!open);
          if (!prompt) void load();
        }}
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {words?.preview ?? "Preview the prompt"}
      </button>
      {err ? <p className="text-xs text-red-600">{err}</p> : null}
      {open && prompt ? (
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded border border-neutral-200 bg-white p-3 text-xs dark:border-neutral-800 dark:bg-neutral-950">
          {prompt}
        </pre>
      ) : null}
    </div>
  );
}
