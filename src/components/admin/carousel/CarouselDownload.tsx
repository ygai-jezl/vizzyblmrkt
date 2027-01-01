"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { Banner, Button } from "@/components/admin/connect/ui";
import { FILE_WORDS as W } from "@/lib/carousel/words";
import { Dialog } from "./Dialog";
import { fileName, pdfOf, picturesOf, saveAs, type Files } from "./takeFiles";

const KINDS = [
  { id: "pdf", of: pdfOf, name: W.pdf, hint: W.pdfHint, ending: ".pdf" },
  { id: "pictures", of: picturesOf, name: W.pictures, hint: W.picturesHint, ending: ".zip" },
] as const;

/** Take a carousel away: the PDF for LinkedIn, or a picture of every slide. */
export function CarouselDownload({
  title,
  workspaceId,
  make,
  onClose,
}: {
  title: string;
  workspaceId: string;
  /** Saves what isn't saved yet and makes the files, or says in words why it can't. */
  make: () => Promise<Files | string>;
  onClose: () => void;
}) {
  const [making, setMaking] = useState(false);
  const [said, setSaid] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  async function take({ of, ending }: (typeof KINDS)[number]) {
    setMaking(true);
    setSaid(null);
    const made = await make().catch(() => W.failed);
    const file = typeof made === "string" ? made : await of(workspaceId, made).catch(() => W.failed);
    if (typeof file !== "string") saveAs(file, fileName(title) + ending);
    setMaking(false);
    setSaid(typeof file === "string" ? { tone: "err", text: file } : { tone: "ok", text: W.done });
  }

  return (
    <Dialog onClose={onClose} title={W.download}>
      <div className="space-y-4">
        {KINDS.map((kind, i) => (
          <div key={kind.id} className="space-y-1.5">
            <Button tone={i ? "secondary" : "primary"} disabled={making} onClick={() => void take(kind)}>
              <Download size={14} />
              {kind.name}
            </Button>
            <p className="text-xs text-neutral-500">{kind.hint}</p>
          </div>
        ))}
        <div role="status">{making ? <Banner tone="info">{W.making}</Banner> : said ? <Banner tone={said.tone}>{said.text}</Banner> : null}</div>
      </div>
    </Dialog>
  );
}
