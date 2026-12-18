"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { Button, inputClass } from "@/components/admin/connect/ui";
import { allOpaque } from "@/components/admin/brand-kit/headerImage";
import type { PagePictureChoice } from "@/lib/sites/blocks/pictures";
import { BLOCK_LIMITS, type Picture } from "@/lib/sites/blocks/schema";
import { PAGE_PICTURE_WORDS, SITE_EDITOR_WORDS as W } from "@/lib/sites/words";
import { climbPictureLadder, isPictureType, pictureAttempts, pictureFileName, pictureSize, type PictureStep } from "./pictureShrink";

/** The page picture routes, and the brand's Images. */
export const PICTURES_API = "/api/admin/sites/page-pictures";
export const IMAGES_API = "/api/admin/brand-kit/images";

/** One of the brand's Images, as the From Images tab lists it (its address is the signed in proxy's, never public). */
interface ImageChoice {
  id: string;
  title: string;
  src: string;
}

type Tab = "page" | "images";

/** Load a picked file for drawing; null if it won't load or has no size. */
function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** The picture drawn at most `maxWidth` wide, smoothed; null when there's no canvas. */
function draw(img: HTMLImageElement, maxWidth: number): HTMLCanvasElement | null {
  const size = pictureSize(img.naturalWidth, img.naturalHeight, maxWidth);
  if (!size) return null;
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, size.width, size.height);
  return canvas;
}

function toBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(resolve, mime, quality);
    } catch {
      resolve(null);
    }
  });
}

/** A picked file made ready to upload (pictureShrink.ts has the steps), or why it can't be. */
async function preparePicture(file: File): Promise<{ file: File } | { message: string }> {
  const type = file.type;
  if (!isPictureType(type)) return { message: W.pickerCantRead };
  const src = URL.createObjectURL(file);
  try {
    const img = await loadImage(src);
    if (!img) return { message: W.pickerCantRead };
    const canvases = new Map<number, HTMLCanvasElement | null>();
    const at = (maxWidth: number) => {
      if (!canvases.has(maxWidth)) canvases.set(maxWidth, draw(img, maxWidth));
      return canvases.get(maxWidth) ?? null;
    };
    let opaque = true;
    if (type !== "image/jpeg") {
      const canvas = at(2000);
      const g = canvas?.getContext("2d");
      if (!canvas || !g) return { message: W.pickerCantRead };
      opaque = allOpaque(g.getImageData(0, 0, canvas.width, canvas.height).data);
    }
    const steps = pictureAttempts({ type, opaque, width: img.naturalWidth, height: img.naturalHeight });
    const encode = async (step: PictureStep): Promise<Blob | null> => {
      if (step === "original") return file;
      const canvas = at(step.maxWidth);
      return canvas ? toBlob(canvas, step.mime, step.quality) : null;
    };
    const picked = await climbPictureLadder(steps, encode);
    if (picked === "unreadable") return { message: W.pickerCantRead };
    if (picked === "too_big") return { message: W.pickerTooBig };
    const outType = picked.step === "original" ? type : isPictureType(picked.result.type) ? picked.result.type : picked.step.mime;
    return { file: new File([picked.result], pictureFileName(file.name, outType), { type: outType }) };
  } catch {
    return { message: W.pickerCantRead };
  } finally {
    URL.revokeObjectURL(src);
  }
}

/** What a refused call says: the route's own words when it sent some. */
async function refusal(res: Response | null): Promise<string> {
  const out = (await res?.json().catch(() => null)) as { message?: unknown } | null;
  return typeof out?.message === "string" ? out.message : W.pickerFailed;
}

/**
 * Choose a picture for the Hero or an Image band (SITES_FULL_EDITOR_ENABLED). Page pictures lists
 * the brand's own, to pick, upload (made smaller here first) or delete (refused while a page uses
 * one); From Images copies one of the brand's private Images into page pictures, saying first that
 * the copy is public: the image is read through the signed in proxy and sent as an upload, so it
 * is turned the right way up and made smaller like any other. The description says what the
 * chosen picture shows, and starts empty for another picture. Escape or Cancel closes it;
 * everything works by keyboard alone, and Ctrl or Cmd Z in it is the field's own.
 */
export function PicturePicker({
  blockName,
  current,
  held = [],
  onUse,
  onTakeOff,
  onClose,
  onDeleted,
  saveFirst,
}: {
  /** The block's name, as the editor shows it. */
  blockName: string;
  current: Picture | null;
  /** The pictures the draft holds now, which can't be deleted until they're taken off. */
  held?: readonly string[];
  onUse: (picture: Picture, choice: PagePictureChoice) => void;
  /** Take the picture off the block; none when it has no picture. */
  onTakeOff: (() => void) | null;
  onClose: () => void;
  /** A picture deleted, so the page stops drawing it. */
  onDeleted?: (id: string) => void;
  /**
   * Save the draft before a delete, so a picture just taken off is off on the server too. The
   * delete goes ahead however saving ends: the server refuses a picture its saved draft holds.
   */
  saveFirst?: () => Promise<unknown>;
}) {
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [tab, setTab] = useState<Tab>("page");
  const [pictures, setPictures] = useState<PagePictureChoice[] | null>(null);
  const [images, setImages] = useState<ImageChoice[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(current?.id ?? null);
  // The picture picked now, for a delete that comes back after another was picked meanwhile.
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;
  const [description, setDescription] = useState(current?.description ?? "");
  // The words typed now, for an upload or copy that comes back after more were typed meanwhile.
  const descriptionRef = useRef(description);
  descriptionRef.current = description;
  const [busy, setBusy] = useState(false);
  // What the status line says. Each line is its own, so the same line twice is said twice. A
  // failed list says which, so only a load of that list that works takes it away.
  const [say, setSay] = useState<{ n: number; text: string; failed?: Tab }>({ n: 0, text: "" });
  // Page pictures loads when the picker opens. Until a load works, the tab says some may be missing,
  // and tries again on Try again, when it's shown again, and after an upload or copy.
  const [listTry, setListTry] = useState(0);
  const [listFailed, setListFailed] = useState(false);
  // The same, now, for an upload or copy that comes back and a load that lands.
  const listFailedRef = useRef(listFailed);
  listFailedRef.current = listFailed;
  // Whether a load that fails again says so on the status line: not after an upload or copy, whose
  // own line stays, as the tab still says some may be missing.
  const listSay = useRef(true);
  const retryList = (sayIt = true) => {
    listSay.current = sayIt;
    setListTry((n) => n + 1);
  };
  const setMessage = (text: string) => setSay((was) => ({ n: was.n + 1, text }));
  const [loadingImages, setLoadingImages] = useState(false);
  const loadingRef = useRef(false);
  // A button that takes itself away (Delete, or Show more on the last page) would drop the
  // keyboard out of the picker, and with it Escape and the picker's own Ctrl Z. After it goes,
  // the keyboard lands here instead: the element this names, or the heading.
  const refocus = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useEffect(() => {
    const want = refocus.current;
    if (want === null) return;
    refocus.current = null;
    const at = document.activeElement;
    if (at && at !== document.body) return;
    (want() ?? headingRef.current)?.focus();
  });

  /** Pick a picture: its description is the block's own for its own picture, and starts empty for another. */
  function pick(next: string | null) {
    setChosen(next);
    setDescription(next !== null && next === current?.id ? current.description : "");
  }

  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    let live = true;
    void fetch(PICTURES_API)
      .then((res) => (res.ok ? (res.json() as Promise<{ pictures: PagePictureChoice[] }>) : Promise.reject(new Error("list"))))
      .then((out) => {
        if (!live) return;
        // A picture added while the list was on its way stays, first.
        setPictures((list) => {
          const listed = new Set(out.pictures.map((p) => p.id));
          return [...(list ?? []).filter((p) => !listed.has(p.id)), ...out.pictures];
        });
        // Try again goes with the failure: the keyboard lands on the heading, not the page.
        if (listFailedRef.current) refocus.current = () => null;
        setListFailed(false);
        setSay((was) => (was.failed === "page" ? { n: was.n + 1, text: "" } : was));
      })
      .catch(() => {
        // Left unloaded, so it never reads as "no page pictures yet".
        if (!live) return;
        setListFailed(true);
        if (listSay.current) setSay((was) => ({ n: was.n + 1, text: W.pickerFailed, failed: "page" }));
      });
    return () => {
      live = false;
    };
  }, [listTry]);

  /** One page of Images; never two at once, and an image already listed isn't listed again. */
  async function loadImages(after: string | null) {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoadingImages(true);
    const res = await fetch(after ? `${IMAGES_API}?cursor=${encodeURIComponent(after)}` : IMAGES_API).catch(() => null);
    const out = (res?.ok ? await res.json().catch(() => null) : null) as { images?: Array<{ id: string; title?: string | null; workspaceId: string; filename: string }>; nextCursor?: string | null } | null;
    loadingRef.current = false;
    setLoadingImages(false);
    if (!out?.images) {
      // A first page that fails stays unloaded, so opening the tab again tries again.
      setSay((was) => ({ n: was.n + 1, text: W.pickerFailed, failed: "images" }));
      return;
    }
    const more = out.images.map((img) => ({ id: img.id, title: img.title?.trim() || W.pickerUntitled, src: `/api/admin/workspace/${encodeURIComponent(img.workspaceId)}/asset/${encodeURIComponent(img.filename)}` }));
    const seen = new Set((images ?? []).map((i) => i.id));
    const fresh = more.filter((i) => !seen.has(i.id));
    setImages((list) => {
      const had = new Set((list ?? []).map((i) => i.id));
      return [...(list ?? []), ...more.filter((i) => !had.has(i.id))];
    });
    const nextCursor = out.nextCursor ?? null;
    // Show more on the last page goes away: the keyboard moves to the first image it brought.
    const first = fresh[0]?.id;
    if (after && !nextCursor) refocus.current = () => Array.from(document.querySelectorAll<HTMLElement>("[data-yge-copy]")).find((el) => el.dataset.ygeCopy === first);
    setCursor(nextCursor);
    // A load that worked after one of Images that didn't: that failure goes, and only that one.
    setSay((was) => (was.failed === "images" ? { n: was.n + 1, text: "" } : was));
  }

  function show(next: Tab) {
    setTab(next);
    if (next === "images" && images === null) void loadImages(null);
    if (next === "page" && listFailed) retryList();
  }

  /** Arrow keys move between the two tabs, as a tab list does. */
  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: Tab = tab === "page" ? "images" : "page";
    show(next);
    document.getElementById(`${id}-${next}-tab`)?.focus();
  }

  /**
   * A picture added (uploaded or copied): first in the list, and picked, unless another was picked
   * while it was on its way. Words typed meanwhile are kept for it; otherwise its description
   * starts empty. Whether it was picked.
   */
  function added(picture: PagePictureChoice, before: { chosen: string | null; description: string }): boolean {
    setPictures((list) => [picture, ...(list ?? []).filter((p) => p.id !== picture.id)]);
    // The list never loaded: load it now, so the rest of the brand's pictures show with this one.
    if (listFailedRef.current) retryList(false);
    if (chosenRef.current !== before.chosen) return false;
    setChosen(picture.id);
    setDescription(descriptionRef.current === before.description ? "" : descriptionRef.current);
    return true;
  }
  const now = () => ({ chosen: chosenRef.current, description: descriptionRef.current });

  /** Make a picture ready in the browser and upload it: the new page picture, or what to say instead. */
  async function send(file: File): Promise<PagePictureChoice | string> {
    const ready = await preparePicture(file);
    if ("message" in ready) return ready.message;
    const body = new FormData();
    body.append("file", ready.file);
    const res = await fetch(PICTURES_API, { method: "POST", body }).catch(() => null);
    const out = (res?.ok ? await res.json().catch(() => null) : null) as { picture?: PagePictureChoice } | null;
    return out?.picture ?? (await refusal(res));
  }

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (busy) {
      setMessage(W.pickerWait);
      return;
    }
    const before = now();
    setBusy(true);
    setMessage(W.pickerWorking);
    const out = await send(file);
    setBusy(false);
    if (typeof out === "string") {
      setMessage(out);
      return;
    }
    setMessage(added(out, before) ? W.pickerUploaded : W.pickerAdded);
  }

  /** Copy one of the brand's Images: read privately, then made ready and uploaded as any picture is. */
  async function copy(image: ImageChoice) {
    if (busy) return;
    const before = now();
    setBusy(true);
    setMessage(W.pickerWorking);
    const res = await fetch(image.src, { cache: "no-store" }).catch(() => null);
    const blob = res?.ok ? await res.blob().catch(() => null) : null;
    if (!blob) {
      // A 404 may be a deleted image or a read that failed, so the image stays listed to try again.
      setBusy(false);
      setMessage(res?.status === 404 ? PAGE_PICTURE_WORDS.imageGone : W.pickerFailed);
      return;
    }
    const out = await send(new File([blob], image.title, { type: blob.type }));
    setBusy(false);
    if (typeof out === "string") {
      setMessage(out);
      return;
    }
    const picked = added(out, before);
    setTab("page");
    setMessage(picked ? W.pickerCopied : W.pickerAdded);
    // Back on Page pictures. The keyboard follows only if it was on the Images tab's Copy, which
    // has gone; it stays in the description, or on the page, if it went there meanwhile.
    refocus.current = () => document.getElementById(`${id}-page-tab`);
  }

  async function remove(picture: PagePictureChoice) {
    // The draft may hold it before it has saved, which the server can't see yet.
    if (busy) return;
    if (held.includes(picture.id)) {
      setMessage(PAGE_PICTURE_WORDS.inUse);
      return;
    }
    setBusy(true);
    setMessage(W.pickerWorking);
    const saved = await saveFirst?.().catch(() => undefined);
    const res = await fetch(`${PICTURES_API}/${encodeURIComponent(picture.id)}`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (res?.status === 404) {
      // Not found isn't proof it's gone (another brand chosen in another tab finds none), so the
      // list stays as it is and nothing is called deleted.
      setMessage(W.pickerNotFound);
      return;
    }
    if (!res?.ok) {
      // A draft that couldn't save may still hold, on the server, a picture taken off: say so too.
      const why = await refusal(res);
      setMessage(res?.status === 409 && saveFirst && saved !== "saved" ? `${why} ${W.pickerSaveFirst}` : why);
      return;
    }
    refocus.current = () => null;
    setPictures((list) => (list ?? []).filter((p) => p.id !== picture.id));
    if (chosenRef.current === picture.id) pick(null);
    onDeleted?.(picture.id);
    setMessage(W.pickerDeleted);
  }

  const choice = pictures?.find((p) => p.id === chosen) ?? null;
  const tabClass = (on: boolean) => `rounded-md px-3 py-1.5 text-sm font-medium ${on ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "text-neutral-700 dark:text-neutral-300"}`;

  return (
    <section
      role="dialog"
      aria-labelledby={`${id}-title`}
      data-yge-picker=""
      data-yge-own-undo=""
      className="space-y-3 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <h3 id={`${id}-title`} ref={headingRef} tabIndex={-1} className="text-sm font-semibold outline-none">
        {W.pickerTitle(blockName)}
      </h3>
      <div role="tablist" aria-labelledby={`${id}-title`} className="flex gap-1">
        {(["page", "images"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`${id}-${t}-tab`}
            aria-selected={tab === t}
            aria-controls={`${id}-${t}-panel`}
            tabIndex={tab === t ? 0 : -1}
            className={tabClass(tab === t)}
            onClick={() => show(t)}
            onKeyDown={onTabKey}
          >
            {t === "page" ? W.pickerPageTab : W.pickerImagesTab}
          </button>
        ))}
      </div>

      {tab === "page" ? (
        <div role="tabpanel" id={`${id}-page-panel`} aria-labelledby={`${id}-page-tab`} className="space-y-2">
          <p className="text-xs text-neutral-500">{W.pickerDetails}</p>
          <label className={`inline-flex cursor-pointer items-center rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium focus-within:outline focus-within:outline-2 dark:border-neutral-700${busy ? " opacity-50" : ""}`}>
            {W.pickerUpload}
            {/* Never turned off while busy, so the keyboard stays here; a pick meanwhile is ignored. */}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-disabled={busy || undefined} onChange={(e) => void upload(e)} data-yge-upload="" />
          </label>
          {listFailed ? (
            <div className="flex flex-wrap items-center gap-2 text-sm" data-yge-list-failed="">
              <span>{W.pickerListFailed}</span>
              <Button onClick={() => retryList()}>{W.pickerRetry}</Button>
            </div>
          ) : null}
          {pictures !== null && pictures.length === 0 && !listFailed ? <p className="text-sm text-neutral-500">{W.pickerNone}</p> : null}
          {pictures && pictures.length > 0 ? (
            <fieldset className="space-y-1">
              <legend className="sr-only">{W.pickerPageTab}</legend>
              {pictures.map((p) => (
                <div key={p.id} className="flex items-center gap-2">
                  <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                    <input type="radio" name={`${id}-picture`} value={p.id} checked={chosen === p.id} onChange={() => pick(p.id)} />
                    {/* eslint-disable-next-line @next/next/no-img-element -- the brand's own page picture, as a small preview. */}
                    <img src={p.src} alt="" width={64} height={Math.max(1, Math.round((64 * p.height) / Math.max(1, p.width)))} className="h-12 w-16 rounded object-cover" />
                    <span className="truncate">{p.title}</span>
                  </label>
                  <Button tone="danger" aria-disabled={busy || undefined} className={busy ? "opacity-50" : ""} aria-label={W.pickerDelete(p.title)} onClick={() => void remove(p)} data-yge-delete={p.id}>
                    {W.pickerDeleteShort}
                  </Button>
                </div>
              ))}
            </fieldset>
          ) : null}
        </div>
      ) : (
        <div role="tabpanel" id={`${id}-images-panel`} aria-labelledby={`${id}-images-tab`} className="space-y-2">
          <p className="text-sm" data-yge-public="">
            {W.pickerPublic}
          </p>
          {images !== null && images.length === 0 ? <p className="text-sm text-neutral-500">{W.pickerImagesNone}</p> : null}
          {images?.map((img) => (
            <div key={img.id} className="flex items-center gap-2 text-sm">
              {/* eslint-disable-next-line @next/next/no-img-element -- one of the brand's private Images, through the signed in proxy. */}
              <img src={img.src} alt="" width={64} height={48} className="h-12 w-16 rounded object-cover" />
              <span className="min-w-0 flex-1 truncate">{img.title}</span>
              <Button aria-disabled={busy || undefined} className={busy ? "opacity-50" : ""} aria-label={W.pickerCopy(img.title)} onClick={() => void copy(img)} data-yge-copy={img.id}>
                {W.pickerCopyShort}
              </Button>
            </div>
          ))}
          {cursor ? (
            <Button aria-disabled={busy || loadingImages || undefined} className={busy || loadingImages ? "opacity-50" : ""} onClick={() => !busy && void loadImages(cursor)}>
              {W.pickerMore}
            </Button>
          ) : null}
        </div>
      )}

      <p className="min-h-[1.25rem] text-sm" role="status" aria-live="polite" data-yge-picker-say="">
        <span key={say.n}>{say.text}</span>
      </p>

      <div className="space-y-1">
        <label htmlFor={`${id}-description`} className="block text-sm font-medium">
          {W.fields.pictureDescription}
        </label>
        <input
          id={`${id}-description`}
          className={inputClass}
          value={description}
          maxLength={BLOCK_LIMITS.pictureDescription}
          aria-describedby={`${id}-description-note`}
          onChange={(e) => setDescription(e.target.value)}
        />
        <p id={`${id}-description-note`} className="text-xs text-neutral-500">
          {W.pictureDescriptionNote}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button tone="primary" disabled={busy || !choice} onClick={() => choice && onUse({ id: choice.id, description }, choice)} data-yge-use="">
          {W.pickerUse}
        </Button>
        {onTakeOff ? (
          <Button disabled={busy} onClick={onTakeOff}>
            {W.pickerTakeOff}
          </Button>
        ) : null}
        <Button onClick={onClose}>{W.pickerCancel}</Button>
      </div>
    </section>
  );
}
