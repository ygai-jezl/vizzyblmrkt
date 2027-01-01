"use client";

import { useState } from "react";
import { EyeOff, Image as ImageIcon, Maximize2, Plus, Sparkles } from "lucide-react";
import { Banner, Button, Toggle } from "@/components/admin/connect/ui";
import { middleOf } from "@/lib/carousel/boxes";
import { firstCut } from "@/lib/carousel/edit";
import { CAROUSEL_LIMITS as L, type Cut, type SlideKind } from "@/lib/carousel/types";
import { ASK_WORDS, CROP_WORDS, FIELD_WORDS as W, SCREENSHOT_WORDS } from "@/lib/carousel/words";
import { brandAssetFileUrl } from "@/lib/content/brandKit";
import { ASK_CREDITS } from "./AskVizzy";
import { CaptureButton } from "./CaptureScreen";
import { CropTool } from "./CropTool";
import { Dialog } from "./Dialog";
import { Choice } from "./fields";
import { PictureChooser } from "./PictureChooser";
import type { Shelf } from "./pictures";

/** Changes one cut from how it is by then. */
type ChangeCut = (make: (cut: Cut) => Cut, typing?: string) => void;

/** The pictures of a slide: which ones, and the part of each that shows. */
export function SlidePictures({
  kind,
  cuts,
  onChange,
  shelf,
  onSuggest,
  working,
}: {
  kind: SlideKind;
  cuts: readonly Cut[];
  onChange: (make: (cuts: readonly Cut[]) => readonly Cut[], typing?: string) => void;
  shelf: Shelf;
  /** Has Vizzy choose the part that shows, when it can. */
  onSuggest?: () => void;
  working?: boolean;
}) {
  /** The one somebody is choosing a picture for. One past the last is another. */
  const [choosing, setChoosing] = useState<{ at: number; screen?: MediaStream } | null>(null);
  /** Not when another picture has taken its place meanwhile. */
  const changeAt = (at: number, { picture }: Cut): ChangeCut => (make, typing) => onChange((now) => (now[at]?.picture === picture ? now.map((cut, i) => (i === at ? make(cut) : cut)) : now), typing);
  return (
    <div data-home tabIndex={-1} className="space-y-5 outline-none">
      {onSuggest ? (
        <div className="space-y-1">
          <Button disabled={working} onClick={onSuggest}>
            <Sparkles size={14} />
            {ASK_WORDS.suggest}
          </Button>
          <p className="text-xs text-neutral-500">{ASK_WORDS.suggestHint(ASK_CREDITS)}</p>
        </div>
      ) : null}
      {cuts.map((cut, i) => (
        <OnePicture key={i} kind={kind} cut={cut} at={i} of={cuts.length} shelf={shelf} onChange={changeAt(i, cut)} onChoose={(screen) => setChoosing({ at: i, screen })} onTakeOff={() => onChange((now) => now.filter((_, k) => k !== i))} />
      ))}
      {cuts.length < (kind === "screens" ? L.cuts : 1) ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setChoosing({ at: cuts.length })}>
            <Plus size={14} />
            {cuts.length ? W.addPicture : W.choose}
          </Button>
          {cuts.length ? null : <CaptureButton onScreen={(screen) => setChoosing({ at: 0, screen })} />}
        </div>
      ) : null}
      {choosing ? (
        <PictureChooser
          pictures={shelf.pictures}
          show={shelf.show}
          screen={choosing.screen}
          onAdded={shelf.onAdded}
          onClose={() => setChoosing(null)}
          onPick={(id, size) => {
            const chosen = firstCut(id, size, kind);
            onChange((now) => (now.length > choosing.at ? now.map((cut, i) => (i === choosing.at ? chosen : cut)) : [...now, chosen]));
            setChoosing(null);
          }}
        />
      ) : null}
    </div>
  );
}

function OnePicture({
  kind,
  cut,
  at,
  of,
  shelf,
  onChange,
  onChoose,
  onTakeOff,
}: {
  kind: SlideKind;
  cut: Cut;
  at: number;
  of: number;
  shelf: Shelf;
  onChange: ChangeCut;
  onChoose: (screen?: MediaStream) => void;
  onTakeOff: () => void;
}) {
  const [covering, setCovering] = useState(false);
  const [large, setLarge] = useState(false);
  const picture = shelf.pictures?.find(({ id }) => id === cut.picture);
  const covers = shelf.covers(cut.picture);
  const tool = (big: boolean) => (
    <CropTool cut={cut} covers={covers} covering={covering} roomToCover={shelf.roomToCover} alt={picture?.shows ?? ""} large={big} onChange={onChange} onCovers={(make, typing) => shelf.onCovers(cut.picture, make, typing)} />
  );
  const controls = (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Toggle label={CROP_WORDS.ringOne} checked={!!cut.ring} onChange={(on) => onChange((now) => ({ ...now, ring: on ? middleOf(now.area, { width: 0.4, height: 0.3 }) : undefined }))} />
        <Button aria-pressed={covering} onClick={() => setCovering(!covering)}>
          <EyeOff size={14} />
          {covering ? CROP_WORDS.coversDone : CROP_WORDS.coverNames}
        </Button>
        {covering ? (
          <Button disabled={!shelf.roomToCover} onClick={() => shelf.onCovers(cut.picture, (now) => [...now, middleOf(cut.area, { width: 0.2, height: 0.08 })])}>
            <Plus size={14} />
            {CROP_WORDS.addCover}
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-neutral-500">{!covering ? CROP_WORDS.hint : shelf.roomToCover ? CROP_WORDS.coverHint : CROP_WORDS.coversFull}</p>
    </>
  );
  return (
    <section aria-label={W.picture(at + 1, of, "")} className="space-y-2">
      <p className="break-words text-xs font-medium text-neutral-600 dark:text-neutral-400">{W.picture(at + 1, of, picture?.title ?? "")}</p>
      {tool(false)}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onChoose()}>
          <ImageIcon size={14} />
          {W.change}
        </Button>
        <CaptureButton onScreen={onChoose} />
        <Button onClick={() => setLarge(true)}>
          <Maximize2 size={14} />
          {CROP_WORDS.larger}
        </Button>
        <Button onClick={onTakeOff}>{W.takeOff}</Button>
      </div>
      {controls}
      {picture?.kind === "screenshot" ? <MadeUp id={picture.id} on={picture.madeUp ?? false} onChange={(on) => shelf.onMadeUp(picture.id, on)} /> : null}
      <Toggle label={W.fade} checked={cut.fade ?? false} onChange={(fade) => onChange((now) => ({ ...now, fade: fade || undefined }))} />
      {kind === "screens" ? (
        <Choice
          label={W.side}
          options={[{ id: "usual", name: W.usual }, { id: "left", name: W.left }, { id: "right", name: W.right }]}
          value={cut.side ?? "usual"}
          onChange={(side) => onChange((now) => ({ ...now, side: side === "usual" ? undefined : side }))}
        />
      ) : null}
      {large ? (
        <Dialog onClose={() => setLarge(false)} title={CROP_WORDS.title} wide>
          <div className="space-y-4">
            {tool(true)}
            {controls}
            <Button tone="primary" onClick={() => setLarge(false)}>
              {CROP_WORDS.done}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}

/** It belongs to the picture, not the slide: Brand keeps it, and every slide that shows the picture says it. */
function MadeUp({ id, on, onChange }: { id: string; on: boolean; onChange: (on: boolean) => void }) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save(madeUp: boolean) {
    setSaving(true);
    const res = await fetch(brandAssetFileUrl(id).replace(/\/file$/, ""), { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ madeUp }) }).catch(() => null);
    setSaving(false);
    setFailed(!res?.ok);
    if (res?.ok) onChange(madeUp);
  }
  return (
    <div className="space-y-1">
      <Toggle label={SCREENSHOT_WORDS.madeUpMark} checked={on} disabled={saving} onChange={(next) => void save(next)} />
      {failed ? (
        <div role="alert">
          <Banner tone="err">{CROP_WORDS.madeUpNotSaved}</Banner>
        </div>
      ) : null}
    </div>
  );
}
