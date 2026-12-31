"use client";

import { useState } from "react";
import { EyeOff, Image as ImageIcon, Maximize2, Plus } from "lucide-react";
import { Banner, Button, Toggle } from "@/components/admin/connect/ui";
import { middleOf } from "@/lib/carousel/boxes";
import { firstCut } from "@/lib/carousel/edit";
import { CAROUSEL_LIMITS as L, type Cut, type SlideKind } from "@/lib/carousel/types";
import { CROP_WORDS, FIELD_WORDS as W, SCREENSHOT_WORDS } from "@/lib/carousel/words";
import { brandAssetFileUrl } from "@/lib/content/brandKit";
import { CaptureButton } from "./CaptureScreen";
import { CropTool } from "./CropTool";
import { Dialog } from "./Dialog";
import { Choice } from "./fields";
import { PictureChooser } from "./PictureChooser";
import type { Shelf } from "./pictures";

/** The pictures of a slide: which ones, and the part of each that shows. */
export function SlidePictures({ kind, cuts, onChange, shelf }: { kind: SlideKind; cuts: readonly Cut[]; onChange: (cuts: Cut[], typing?: string) => void; shelf: Shelf }) {
  /** The one somebody is choosing a picture for. One past the last is another. */
  const [choosing, setChoosing] = useState<{ at: number; screen?: MediaStream } | null>(null);
  const put = (at: number, cut: Cut, typing?: string) => onChange(cuts.length > at ? cuts.map((c, i) => (i === at ? cut : c)) : [...cuts, cut], typing);
  return (
    <div className="space-y-5">
      {cuts.map((cut, i) => (
        <OnePicture key={i} kind={kind} cut={cut} at={i} of={cuts.length} shelf={shelf} onChange={(next, typing) => put(i, next, typing)} onChoose={(screen) => setChoosing({ at: i, screen })} onTakeOff={() => onChange(cuts.filter((_, k) => k !== i))} />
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
          screen={choosing.screen}
          onAdded={shelf.onAdded}
          onClose={() => setChoosing(null)}
          onPick={(id, size) => {
            put(choosing.at, firstCut(id, size, kind));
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
  onChange: (cut: Cut, typing?: string) => void;
  onChoose: (screen?: MediaStream) => void;
  onTakeOff: () => void;
}) {
  const [covering, setCovering] = useState(false);
  const [large, setLarge] = useState(false);
  const picture = shelf.pictures?.find(({ id }) => id === cut.picture);
  const covers = shelf.covers(cut.picture);
  const tool = (big: boolean) => (
    <CropTool cut={cut} covers={covers} covering={covering && shelf.roomToCover} alt={picture?.shows ?? ""} large={big} onChange={onChange} onCovers={(next, typing) => shelf.onCovers(cut.picture, next, typing)} />
  );
  const controls = (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Toggle label={CROP_WORDS.ringOne} checked={!!cut.ring} onChange={(on) => onChange({ ...cut, ring: on ? middleOf(cut.area, { width: 0.4, height: 0.3 }) : undefined })} />
        <Button aria-pressed={covering} onClick={() => setCovering(!covering)}>
          <EyeOff size={14} />
          {covering ? CROP_WORDS.coversDone : CROP_WORDS.coverNames}
        </Button>
        {covering ? (
          <Button disabled={!shelf.roomToCover} onClick={() => shelf.onCovers(cut.picture, [...covers, middleOf(cut.area, { width: 0.2, height: 0.08 })])}>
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
      <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{W.picture(at + 1, of, picture?.title ?? "")}</p>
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
      <Toggle label={W.fade} checked={cut.fade ?? false} onChange={(fade) => onChange({ ...cut, fade: fade || undefined })} />
      {kind === "screens" ? (
        <Choice
          label={W.side}
          options={[{ id: "usual", name: W.usual }, { id: "left", name: W.left }, { id: "right", name: W.right }]}
          value={cut.side ?? "usual"}
          onChange={(side) => onChange({ ...cut, side: side === "usual" ? undefined : side })}
        />
      ) : null}
      {large ? (
        <Dialog onClose={() => setLarge(false)} title={CROP_WORDS.title} wide>
          <div className="space-y-4">
            <div className="text-center">{tool(true)}</div>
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
