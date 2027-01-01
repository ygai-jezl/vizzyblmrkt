"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { ScreenshotFactsFields, type ScreenshotFacts } from "@/components/admin/brand-kit/ScreenshotFacts";
import { Banner, Button, Tabs } from "@/components/admin/connect/ui";
import { mayLeave } from "@/components/admin/screens/leaving";
import { ShowVizzy } from "@/components/admin/screens/ShowVizzy";
import { CAPTURE_WORDS, CHOOSE_WORDS as W, SCREENSHOT_WORDS } from "@/lib/carousel/words";
import { brandAssetFileUrl } from "@/lib/content/brandKit";
import type { ShowOptions } from "@/lib/productScreens/access";
import { SHOW_WORDS } from "@/lib/productScreens/words";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { CaptureButton, CaptureScreen } from "./CaptureScreen";
import { Dialog } from "./Dialog";
import { editorPicture, type EditorPicture } from "./pictures";
import { sizeOf, type Size } from "./pictureSize";

/** Choose one of the brand's screenshots or graphics for a slide, or add a screenshot and use it. */
export function PictureChooser({
  pictures,
  show = null,
  onPick,
  onAdded,
  onClose,
  screen: started,
}: {
  /** Null when they couldn't be read. */
  pictures: readonly EditorPicture[] | null;
  /** How this brand can show Vizzy its product, when it may. */
  show?: ShowOptions | null;
  onPick: (id: string, size: Size) => void;
  onAdded: (picture: EditorPicture) => void;
  onClose: () => void;
  /** A screen somebody has already chosen to capture. */
  screen?: MediaStream;
}) {
  const [screen, setScreen] = useState(started);
  const [kind, setKind] = useState<EditorPicture["kind"]>("screenshot");
  const [file, setFile] = useState<{ file: File; density?: number } | null>(null);
  const [cantOpen, setCantOpen] = useState(false);
  const [showing, setShowing] = useState(false);
  /** Pictures taken there and not kept yet. */
  const [waiting, setWaiting] = useState(0);
  /** The one they pressed last, while it opens. */
  const [opening, setOpening] = useState<string | null>(null);
  const wanted = useRef<string | null>(null);
  /** Once this is closed, whatever is still on its way isn't wanted any more. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const shown = pictures?.filter((picture) => picture.kind === kind);

  async function use(id: string) {
    wanted.current = id;
    setOpening(id);
    setCantOpen(false);
    const size = await sizeOf(brandAssetFileUrl(id));
    if (!here.current || wanted.current !== id) return;
    setOpening(null);
    if (size) onPick(id, size);
    else setCantOpen(true);
  }

  if (screen && !file) {
    return (
      <Dialog onClose={onClose} title={CAPTURE_WORDS.open} wide>
        <CaptureScreen screen={screen} onTaken={(taken, density) => setFile({ file: taken, density })} onAnother={setScreen} onCancel={() => setScreen(undefined)} />
      </Dialog>
    );
  }
  if (file) {
    return (
      <Dialog onClose={onClose} title={W.add}>
        <AddScreenshot
          {...file}
          onCancel={() => {
            setScreen(undefined);
            setFile(null);
          }}
          onAdded={(asset) => {
            onAdded(editorPicture(asset));
            if (!here.current) return;
            if (asset.width && asset.height) onPick(asset.id, { width: asset.width, height: asset.height });
            else void use(asset.id);
          }}
        />
      </Dialog>
    );
  }
  if (show && showing) {
    const back = () => mayLeave(waiting) && setShowing(false);
    return (
      <Dialog onClose={back} title={SHOW_WORDS.title} wide>
        <div className="space-y-4">
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{SHOW_WORDS.why}</p>
          <ShowVizzy options={show} onKept={(asset) => onAdded(editorPicture(asset))} onWaiting={setWaiting} />
          <div className="flex justify-end">
            <Button onClick={back}>{SHOW_WORDS.done}</Button>
          </div>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog onClose={onClose} title={W.title} wide bounded>
      <Tabs tabs={[{ id: "screenshot", label: W.screenshots }, { id: "graphic", label: W.graphics }]} value={kind} onChange={setKind} />
      {cantOpen ? (
        <div role="alert" className="pt-3">
          <Banner tone="err">{W.cantOpen}</Banner>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto py-3">
        {shown?.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {shown.map(({ id, title, shows, madeUp }) => (
              <li key={id}>
                <button type="button" aria-busy={opening === id} onClick={() => void use(id)} title={shows} className="w-full rounded-md border border-neutral-200 p-1.5 text-left hover:border-neutral-900 dark:border-neutral-800 dark:hover:border-white">
                  {/* eslint-disable-next-line @next/next/no-img-element -- one of the brand's own pictures, from its signed in address. */}
                  <img src={brandAssetFileUrl(id)} alt="" loading="lazy" className="aspect-[4/3] w-full rounded bg-neutral-100 object-contain dark:bg-neutral-900" />
                  <span className="mt-1.5 block truncate text-xs">{opening === id ? W.opening : title}</span>
                  {madeUp ? <span className="block text-[11px] text-neutral-500">{SCREENSHOT_WORDS.madeUpMark}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-500">{!shown ? W.cantList : kind === "screenshot" ? W.noScreenshots : W.noGraphics}</p>
        )}
      </div>
      {kind === "screenshot" ? (
        <div className="flex flex-wrap items-center gap-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium focus-within:outline focus-within:outline-2 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:hover:bg-neutral-900">
            <ImagePlus size={14} />
            {W.add}
            <input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ? { file: e.target.files[0] } : null)} />
          </label>
          <CaptureButton onScreen={setScreen} />
          {show ? <Button onClick={() => setShowing(true)}>{SHOW_WORDS.title}</Button> : null}
          <p className="min-w-0 flex-1 basis-60 text-xs text-neutral-500">{W.addHint}</p>
        </div>
      ) : null}
    </Dialog>
  );
}

/** What it shows is asked here, while the person has it in front of them, and once for every slide. */
function AddScreenshot({ file, density, onAdded, onCancel }: { file: File; /** How sharp the screen was, when it was captured here. */ density?: number; onAdded: (asset: BrandAsset) => void; onCancel: () => void }) {
  const [facts, setFacts] = useState<ScreenshotFacts>({ shows: "", madeUp: false });
  const [src, setSrc] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function add() {
    setAdding(true);
    setProblem(null);
    const form = new FormData();
    for (const [name, value] of [["file", file], ["category", "screenshot"], ["private", "true"], ["shows", facts.shows], ["madeUp", String(facts.madeUp)]] as const) form.append(name, value);
    if (density) form.append("density", String(density));
    const res = await fetch("/api/admin/brand-kit/assets/upload", { method: "POST", body: form }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { asset?: BrandAsset; message?: string } | null;
    setAdding(false);
    if (out?.asset) onAdded(out.asset);
    else setProblem(out?.message ?? W.notAdded);
  }

  return (
    <div className="space-y-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- the file on their own machine. */}
      {src ? <img src={src} alt="" className="max-h-56 max-w-full rounded-md border border-neutral-200 dark:border-neutral-800" /> : null}
      <ScreenshotFactsFields value={facts} onChange={setFacts} />
      {problem ? (
        <div role="alert">
          <Banner tone="err">{problem}</Banner>
        </div>
      ) : null}
      <div className="flex gap-2">
        <Button tone="primary" disabled={adding} onClick={() => void add()}>
          {adding ? W.adding : W.keep}
        </Button>
        <Button disabled={adding} onClick={onCancel}>
          {W.cancel}
        </Button>
      </div>
    </div>
  );
}
