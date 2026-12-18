"use client";

import { useState } from "react";
import { Bot, Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { BetaTag } from "@/components/admin/connectors/ConnectorTile";
import { api, errorText } from "./api";
import { Button } from "./ui";

/**
 * One click to hand the whole integration to a coding agent (Claude Code,
 * Cursor, …): copies a prompt built from this product's catalog and what we
 * found in its code — what to build, where, in priority order. No secrets.
 */
export function CopyAgentPrompt({
  connectionId,
  prompt: given,
  which = "agent",
  onCopied,
}: {
  connectionId: string;
  prompt?: string;
  /** base44: the prompt for Base44's AI chat, for a product built with Base44 (BASE44_CONNECT_ENABLED). */
  which?: "agent" | "base44";
  /** Called once the prompt is on the clipboard: Connect your Base44 app opens its secret step then. */
  onCopied?: () => void;
}) {
  const [prompt, setPrompt] = useState<string | null>(given ?? null);
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const load = async (): Promise<string | null> => {
    if (prompt) return prompt;
    const r = await api<{ guide: { agentPrompt: string; base44Prompt?: string | null } }>(`/api/admin/connections/${connectionId}/guide`);
    if (!r.ok) {
      setErr(errorText(r.data));
      return null;
    }
    const loaded = which === "base44" ? (r.data.guide.base44Prompt ?? null) : r.data.guide.agentPrompt;
    if (!loaded) {
      setErr("This product has no Base44 prompt.");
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
          <Bot size={16} className="mt-0.5 shrink-0 text-violet-600" />
          <div>
            <div className="flex items-center gap-2 font-medium">
              {which === "base44" ? BASE44_WORDS.copyTitle : "Hand this to your coding agent"}
              {which === "base44" ? <BetaTag /> : null}
            </div>
            <div className="text-xs text-neutral-600 dark:text-neutral-400">
              {which === "base44"
                ? BASE44_WORDS.copyBody
                : "A ready-made prompt for Claude Code, Cursor or similar: every task below, where it goes in your code, and how to check it works. It contains no secrets."}
            </div>
          </div>
        </div>
        <Button tone="primary" onClick={() => void copy()}>
          {state === "copied" ? <Check size={14} /> : <Copy size={14} />} {state === "copied" ? "Copied" : "Copy prompt"}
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
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Preview the prompt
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
