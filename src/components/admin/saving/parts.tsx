import type { MouseEvent, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Banner } from "@/components/admin/connect/ui";

/** Small parts of an editor that saves itself (versionSaver.ts). */

export const IconButton = ({ of: Drawn, label, ...rest }: { of: LucideIcon; label: string; id?: string; disabled?: boolean; onClick: (e: MouseEvent) => void }) => (
  <button type="button" aria-label={label} title={label} className="rounded p-2 text-neutral-600 hover:bg-neutral-200 disabled:opacity-30 disabled:hover:bg-transparent dark:text-neutral-300 dark:hover:bg-neutral-800" {...rest}>
    <Drawn size={16} />
  </button>
);

export const Notice = ({ tone, text, children }: { tone: "err" | "info"; text: string; children?: ReactNode }) => (
  <div role={tone === "err" ? "alert" : "status"} className="flex flex-wrap items-center gap-2">
    <Banner tone={tone}>{text}</Banner>
    {children}
  </div>
);
