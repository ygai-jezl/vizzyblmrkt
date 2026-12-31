"use client";

import { useEffect, useRef } from "react";
import { ChatPill } from "./ChatPill";
import { MessageThread } from "./MessageThread";
import { useDashboardChat } from "./useDashboardChat";
import { useShell } from "../nav/ShellProvider";

/**
 * The dashboard's centerpiece: a Gemini-style chat that is the root/orchestrator
 * agent's front-end. Shows a centered greeting until the first message, then a
 * transcript, with the input pill floating (sticky) at the bottom of the column.
 * Owns all chat state via useDashboardChat.
 */
export function DashboardChat({ userName, intro = "full" }: { userName?: string; intro?: "full" | "compact" }) {
  // Inside the nav v2 phase 2 shell, Home and the Ask Vizzy panel share one
  // conversation, so a chat started here carries on beside any other page.
  const shell = useShell();
  const local = useDashboardChat();
  const chat = shell?.chat ?? local;
  const bottomRef = useRef<HTMLDivElement>(null);
  const hasMessages = chat.exchange.length > 0;

  useEffect(() => {
    if (hasMessages) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [chat.exchange, chat.isStreaming, chat.toolStatus, hasMessages]);

  return (
    <div className="flex flex-1 flex-col">
      {hasMessages ? (
        // What the keyboard reaches in the chat stops above the box, which stays over it.
        <div className="[&_*]:scroll-mb-40">
          <MessageThread
            exchange={chat.exchange}
            isThinking={chat.isThinking}
            currentThought={chat.currentThought}
            toolStatus={chat.toolStatus}
          />
        </div>
      ) : intro === "compact" ? (
        <div className="flex flex-1 flex-col justify-end pb-2 text-center">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            Ask Vizzy anything, or tell it what to do next. It drafts; you publish.
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <h1 className="text-3xl font-medium text-neutral-700 dark:text-neutral-200 sm:text-4xl">
            What&apos;s the vibe{userName ? `, ${userName}` : ""}?
          </h1>
          <p className="mt-3 text-sm text-neutral-500">
            Ask anything, or tell me what to launch next.
          </p>
        </div>
      )}

      {/* It stays over a long chat, so from the middle of the box down to the window's foot the chat is out of
          sight: the words under the box can be read. The last 24px are a shadow, which never makes a page longer. */}
      <div className="sticky bottom-6 z-10 mx-auto w-full max-w-3xl pt-2 before:absolute before:inset-x-0 before:bottom-0 before:top-8 before:-z-10 before:bg-shell-page before:shadow-[0_1.5rem_0_0_var(--yg-page)]">
        <ChatPill
          onSubmit={chat.sendMessage}
          isLoading={chat.isLoading}
          mode={chat.mode}
          onModeChange={chat.setMode}
        />
        <p className="mt-2 text-center text-xs text-neutral-400">
          Vizzy can make mistakes. Verify important actions before approving.
        </p>
      </div>
      {/* Below the box, which stays at the foot of the window: an answer then ends above it, not behind it. */}
      <div ref={bottomRef} className="scroll-mb-6" />
    </div>
  );
}
