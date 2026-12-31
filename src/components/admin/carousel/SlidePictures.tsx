"use client";

import { useState } from "react";
import { Image as ImageIcon, Plus } from "lucide-react";
import { Button, Toggle } from "@/components/admin/connect/ui";
import { firstCut } from "@/lib/carousel/edit";
import { CAROUSEL_LIMITS as L, type Area, type Cut, type SlideKind } from "@/lib/carousel/types";
import { EDITOR_WORDS, FIELD_WORDS as W } from "@/lib/carousel/words";
import { brandAssetFileUrl } from "@/lib/content/brandKit";
import { Choice } from "./fields";
import { PictureChooser } from "./PictureChooser";
import type { EditorPicture } from "./pictures";
import { usePictureSize } from "./pictureSize";

/** The pictures of a slide: which ones, and the part of each that shows. */
export function SlidePictures({
  kind,
  cuts,
  onChange,
  pictures,
  onAdded,
}: {
  kind: SlideKind;
  cuts: readonly Cut[];
  onChange: (cuts: Cut[]) => void;
  pictures: readonly EditorPicture[] | null;
  onAdded: (picture: EditorPicture) => void;
}) {
  /** The one somebody is choosing a picture for. One past the last is another. */
  const [choosing, setChoosing] = useState<number | null>(null);
  const put = (at: number, cut: Cut) => onChange(cuts.length > at ? cuts.map((c, i) => (i === at ? cut : c)) : [...cuts, cut]);
  const named = (id: string) => pictures?.find((picture) => picture.id === id);
  return (
    <div className="space-y-4">
      {cuts.map((cut, i) => (
        <section key={i} aria-label={W.picture(i + 1, cuts.length, "")} className="space-y-2">
          <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{W.picture(i + 1, cuts.length, named(cut.picture)?.title ?? "")}</p>
          <CutMap cut={cut} alt={named(cut.picture)?.shows ?? ""} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setChoosing(i)}>
              <ImageIcon size={14} />
              {W.change}
            </Button>
            <Button onClick={() => onChange(cuts.filter((_, k) => k !== i))}>{W.takeOff}</Button>
          </div>
          <Toggle label={W.fade} checked={cut.fade ?? false} onChange={(fade) => put(i, { ...cut, fade: fade || undefined })} />
          {kind === "screens" ? (
            <Choice
              label={W.side}
              options={[{ id: "usual", name: W.usual }, { id: "left", name: W.left }, { id: "right", name: W.right }]}
              value={cut.side ?? "usual"}
              onChange={(side) => put(i, { ...cut, side: side === "usual" ? undefined : side })}
            />
          ) : null}
        </section>
      ))}
      {cuts.length < (kind === "screens" ? L.cuts : 1) ? (
        <Button onClick={() => setChoosing(cuts.length)}>
          <Plus size={14} />
          {cuts.length ? W.addPicture : W.choose}
        </Button>
      ) : null}
      {choosing === null ? null : (
        <PictureChooser
          pictures={pictures}
          onAdded={onAdded}
          onClose={() => setChoosing(null)}
          onPick={(id, size) => {
            put(choosing, firstCut(id, size, kind));
            setChoosing(null);
          }}
        />
      )}
    </div>
  );
}

/** The whole picture, with the part the slide shows marked in blue and its ring in amber. */
function CutMap({ cut, alt }: { cut: Cut; alt: string }) {
  const size = usePictureSize(cut.picture);
  if (size === null) return <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">{EDITOR_WORDS.pictureGone}</p>;
  const at = ({ x, y, width, height }: Area, { width: w, height: h }: { width: number; height: number }) => ({ left: `${(x / w) * 100}%`, top: `${(y / h) * 100}%`, width: `${(width / w) * 100}%`, height: `${(height / h) * 100}%` });
  return (
    <div className="relative inline-block overflow-hidden rounded-md border border-neutral-200 align-top dark:border-neutral-800">
      {/* eslint-disable-next-line @next/next/no-img-element -- one of the brand's own pictures, from its signed in address. */}
      <img src={brandAssetFileUrl(cut.picture)} alt={alt} className="block max-h-80 max-w-full" />
      {size ? (
        <>
          <span aria-hidden className="absolute border-2 border-blue-600 bg-blue-600/10" style={at(cut.area, size)} />
          {cut.ring ? <span aria-hidden className="absolute rounded-sm border-2 border-amber-500" style={at(cut.ring, size)} /> : null}
        </>
      ) : null}
    </div>
  );
}
