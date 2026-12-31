"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { BlockPage } from "@/components/sites/blocks/BlockPage";
import { PHONE_EDGE_TO_EDGE, usePhoneShell } from "@/components/admin/nav/PhoneShell";
import { INERT } from "@/components/sites/blocks/inert";
import type { DraftPageParts } from "@/components/sites/blocks/types";
import { canvasFrame, type CanvasZoom } from "@/components/sites/editor/canvasFrame";
import { DeviceToggle, type Device } from "@/components/sites/editor/DeviceToggle";
import { FORM_BUTTON_CSS } from "@/components/sites/editor/EditableText";
import type { PageLookKey } from "@/lib/looks/keys";
import { PAGE_LOOK_WORDS } from "@/lib/looks/words";
import type { PagePictures } from "@/lib/sites/blocks/pictures";
import type { PageDraft } from "@/lib/sites/blocks/schema";
import { canvasHref } from "@/lib/sites/canvas";
import { canvasLine, SITE_CANVAS_WORDS as W } from "@/lib/sites/words";
import { editorHears } from "../chat/cardData";
import { useShell } from "../nav/ShellProvider";
import { QUIET_BUTTON, usePaneWidth, ZoomGroup } from "./canvasParts";
import { planPick, setPickedLook, shownLook, usePickedLook } from "./pickedLook";

/**
 * The canvas comparing the looks Vizzy's page plan dealt (SITES_CANVAS_ENABLED with
 * VIZZY_SITES_ENABLED), before Vizzy writes: one look at a time at full size, with the page's words
 * as they are now (its first draft's words before Make a page). Sizes and zoom as on the page
 * canvas. Picking a look here picks it on Vizzy's card too, and Write the draft stays on the card,
 * in the chat; while Vizzy's turn runs the looks wait, as the card's do. Nothing here saves. Once Vizzy has saved the draft, the page canvas takes over,
 * keeping the way back. ✕ or Escape goes back to where it was opened.
 */
export function LooksCanvas({
  campaignId,
  idea,
  looks,
  draft,
  parts,
  pictures = {},
  back,
  from,
}: {
  campaignId: string;
  /** The idea's name, for the canvas's title. */
  idea: string;
  /** The plan's looks, checked on the server: one at least. */
  looks: readonly PageLookKey[];
  /** The page's draft, or the first draft Make a page would make. */
  draft: PageDraft;
  parts: DraftPageParts;
  /** The page's pictures, for a page that has some. */
  pictures?: PagePictures;
  /** Where ✕ and Escape go: an admin page, checked on the server. */
  back: string;
  /** Where the page canvas goes back to once Vizzy has written: the way back as given, or null. */
  from: string | null;
}) {
  const router = useRouter();
  const shell = useShell();
  const plan = planPick(campaignId, looks);
  const picked = usePickedLook(plan);
  const look = shownLook(looks, picked) ?? looks[0]!;
  // Vizzy's turn running (a Write on its way): a pick now would change the card after it sent.
  const busy = (shell?.chat.isLoading ?? false) || (shell?.chat.isStreaming ?? false);
  const [device, setDevice] = useState<Device>("desktop");
  const [zoom, setZoom] = useState<CanvasZoom>("fit");
  const { ref: stageRef, width: pane } = usePaneWidth<HTMLDivElement>();
  const frame = canvasFrame(device, pane, zoom);

  // Vizzy saved this idea's page from the chat: show it on the page canvas.
  const subscribe = shell?.onCanvasSaved ?? null;
  useEffect(() => {
    if (!subscribe) return;
    return subscribe((card) => {
      if (editorHears(card, campaignId)) router.replace(canvasHref(campaignId, from));
    });
  }, [subscribe, campaignId, from, router]);

  // Escape goes back, only from the canvas itself, so the Vizzy panel and ⌘K keep their own. The
  // canvas takes the keyboard when it opens with nothing else holding it.
  const rootRef = useRef<HTMLDivElement>(null);
  const phone = usePhoneShell();
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target instanceof Node ? e.target : null;
      if (!target || !rootRef.current?.contains(target)) return;
      router.push(back);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [back, router]);
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body) rootRef.current?.focus({ preventScroll: true });
  }, []);

  // A preview: a link on the page goes nowhere from here.
  const stayHere = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target instanceof Element && e.target.closest("a[href]")) e.preventDefault();
  };
  const title = canvasLine(W.looksTitle, { idea });
  const outOfReach = (node: ReactNode) => <div {...INERT}>{node}</div>;

  return (
    <div ref={rootRef} tabIndex={-1} data-yge-canvas="" data-yge-canvas-looks="" className={`-mx-6 -my-6 flex h-[calc(100dvh-3rem)] min-h-[480px] flex-col outline-none${phone ? ` ${PHONE_EDGE_TO_EDGE}` : ""}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 bg-white px-4 py-2 dark:border-neutral-800 dark:bg-neutral-950">
        <Link href={back} aria-label={W.close} title={W.closeHint} className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-900 dark:hover:text-white" data-yge-canvas-close="">
          <X size={18} aria-hidden="true" />
        </Link>
        <h1 className="min-w-0 truncate text-sm font-semibold">{title}</h1>
        <DeviceToggle value={device} onChange={setDevice} tablet />
        <div role="radiogroup" aria-label={W.looks} className="inline-flex overflow-hidden rounded-md border border-neutral-300 dark:border-neutral-700">
          {looks.map((key) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={key === look}
              disabled={busy}
              onClick={() => setPickedLook(plan, key)}
              className={`border-r border-neutral-300 px-3 py-1.5 text-sm last:border-r-0 disabled:opacity-60 dark:border-neutral-700 ${key === look ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "hover:bg-neutral-50 dark:hover:bg-neutral-900"}`}
              data-yge-canvas-look-pick={key}
            >
              {PAGE_LOOK_WORDS[key].label}
            </button>
          ))}
        </div>
        {shell && !shell.vizzyOpen ? (
          <span className="ml-auto">
            <button type="button" className={QUIET_BUTTON} onClick={() => shell.setVizzyOpen(true)}>
              {W.askVizzy}
            </button>
          </span>
        ) : null}
      </div>

      <div
        ref={stageRef}
        tabIndex={0}
        role="region"
        aria-label={title}
        onClickCapture={stayHere}
        className="min-h-0 flex-1 overflow-auto bg-neutral-100 pt-6 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 dark:bg-neutral-900"
        data-yge-canvas-stage=""
      >
        <style>{FORM_BUTTON_CSS}</style>
        <div className="mx-auto mb-6 mt-2 bg-white shadow-sm" style={{ width: frame.width, zoom: frame.zoom }} data-yge-canvas-page="">
          <div {...INERT}>
            <BlockPage
              draft={{ ...draft, look }}
              tokens={parts.tokens[look]}
              locale={parts.locale}
              dir={parts.dir}
              brandName={parts.brandName}
              t={(key) => parts.words[key] ?? key}
              count={parts.count}
              notes={parts.notes}
              form={outOfReach(parts.form)}
              status={parts.status ? { link: outOfReach(parts.status.link), open: outOfReach(parts.status.open) } : null}
              leaderboard={parts.leaderboard}
              pictures={pictures}
              footer={parts.footer}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-neutral-200 bg-white px-4 py-2 text-sm dark:border-neutral-800 dark:bg-neutral-950">
        <span className="min-w-0 flex-1 truncate text-neutral-500" data-yge-canvas-line="">
          {W.looksNote}
        </span>
        <ZoomGroup zoom={zoom} at={frame.zoom} onZoom={setZoom} />
      </div>
    </div>
  );
}
