"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { Dialog } from "@/components/admin/carousel/Dialog";
import { Choice } from "@/components/admin/carousel/fields";
import { Banner, Button, inputClass } from "@/components/admin/connect/ui";
import { contactLine, COPY_KINDS, copyOf, directionOf, type CopyKind } from "@/lib/pressReleases/copy";
import type { Release } from "@/lib/pressReleases/types";
import { RELEASE_COPY_WORDS as W } from "@/lib/pressReleases/words";
import type { PressContact } from "@/lib/types/pressDetails";
import { toClipboard } from "./toClipboard";

/** Copy a release into any other service, and see exactly what goes first. */
export function CopyRelease({ release, contact, onClose }: { release: Release; contact: PressContact | null; onClose: () => void }) {
  const [kind, setKind] = useState<CopyKind>("text");
  const [said, setSaid] = useState<"copied" | "failed" | null>(null);
  const copy = copyOf(release, contact, kind);

  async function take(): Promise<void> {
    // Not every browser has a clipboard to ask, and asking is what throws then.
    setSaid(await (async () => toClipboard(copy, kind))().then(() => "copied" as const, () => "failed" as const));
  }

  return (
    <Dialog onClose={onClose} title={W.open}>
      <div className="space-y-3">
        <Choice label={W.as} options={COPY_KINDS.map((id) => ({ id, name: W.kinds[id].name }))} value={kind} onChange={(id) => (setKind(id), setSaid(null))} />
        <p className="text-xs text-neutral-500">{W.kinds[kind].hint}</p>
        <textarea readOnly rows={12} aria-label={W.preview} dir={kind === "html" ? "ltr" : directionOf(release.language)} value={copy} className={`${inputClass} ${kind === "text" ? "" : "font-mono text-xs"}`} />
        <p className="text-sm">{contact ? W.withContact(contactLine(contact)) : W.noContact}</p>
        {release.approved ? null : <Banner tone="info">{W.notApproved}</Banner>}
        <div className="flex flex-wrap items-center gap-3">
          <Button tone="primary" onClick={() => void take()}>
            <Copy size={14} />
            {W.copy}
          </Button>
          <span role="status" className={`text-sm ${said === "failed" ? "text-red-700 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}>
            {said ? W[said] : ""}
          </span>
        </div>
      </div>
    </Dialog>
  );
}
