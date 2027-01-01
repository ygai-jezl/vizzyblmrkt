"use client";

import { useState } from "react";
import { Tick } from "@/components/admin/brand-kit/ScreenshotFacts";
import { Banner, Button, inputClass } from "@/components/admin/connect/ui";
import { KEEP_WORDS as W } from "@/lib/productScreens/words";
import { SCREENSHOT_SHOWS_MAX, type BrandAsset } from "@/lib/types/brandAsset";
import { keepPicture, type Taken } from "./taken";

/** What somebody says about the ones they haven't dealt with. */
type Said = Record<string, { bin?: boolean; shows?: string }>;

/** Everything that was taken, each to keep or bin. Only the ones somebody keeps are ever put in Brand. */
export function KeepScreens({ pictures, onKept, onGone }: { pictures: readonly Taken[]; onKept: (asset: BrandAsset) => void; /** One is kept or binned, and isn't waiting any more. */ onGone: (key: string) => void }) {
  const [said, setSaid] = useState<Said>({});
  const [madeUp, setMadeUp] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [kept, setKept] = useState(0);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const say = (key: string, change: Said[string]) => setSaid((now) => ({ ...now, [key]: { ...now[key], ...change } }));
  const keeping = pictures.filter(({ key }) => !said[key]?.bin);

  async function done() {
    setKept(0);
    setProblems({});
    let many = 0;
    setWorking(W.binning);
    for (const picture of pictures.filter(({ key }) => said[key]?.bin)) {
      const why = await picture.forget();
      if (why) setProblems((now) => ({ ...now, [picture.key]: why }));
      else onGone(picture.key);
    }
    for (const [i, picture] of keeping.entries()) {
      setWorking(W.keeping(i + 1, keeping.length));
      const out = await keepPicture(picture, { shows: said[picture.key]?.shows?.trim() ?? "", madeUp });
      if ("say" in out) {
        setProblems((now) => ({ ...now, [picture.key]: out.say }));
        continue;
      }
      many += 1;
      onKept(out.asset);
      onGone(picture.key);
      // It's in Brand now, so one that stays behind is only a copy, and goes by itself in a day.
      await picture.forget();
    }
    setKept(many);
    // Said of the ones just kept, and not of whatever comes next.
    if (many === keeping.length) setMadeUp(false);
    setWorking(null);
  }

  return (
    <>
      <div role="status">
        {kept ? (
          <div className="mt-5">
            <Banner tone="ok">{W.kept(kept)}</Banner>
          </div>
        ) : null}
      </div>
      {pictures.length ? (
        <section aria-label={W.title(pictures.length)} className="mt-5 space-y-3">
          <div>
            <h4 className="text-sm font-semibold">{W.title(pictures.length)}</h4>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{W.hint}</p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {pictures.map((picture) => {
              const { key, src, title, note } = picture;
              const bin = !!said[key]?.bin;
              return (
                <li key={key} className={`space-y-2 rounded-md border p-2 ${bin ? "border-neutral-200 opacity-60 dark:border-neutral-800" : "border-neutral-900 dark:border-white"}`}>
                  <label className="block cursor-pointer space-y-2">
                    {/* eslint-disable-next-line @next/next/no-img-element -- it is in this browser, or waits at the brand's own signed in address. */}
                    <img src={src} alt="" className="aspect-[4/3] w-full rounded bg-neutral-100 object-contain dark:bg-neutral-900" />
                    <span className="flex items-start gap-2 text-sm">
                      <input type="checkbox" aria-label={W.one(title)} checked={!bin} disabled={!!working} onChange={(e) => say(key, { bin: !e.target.checked })} className="mt-0.5 h-4 w-4 accent-purple-600" />
                      <span className="min-w-0 flex-1 truncate" title={title}>
                        {title}
                      </span>
                    </span>
                  </label>
                  {note ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{note}</p> : null}
                  {bin ? null : <input aria-label={`${W.shows}: ${title}`} placeholder={W.showsHint} value={said[key]?.shows ?? ""} maxLength={SCREENSHOT_SHOWS_MAX} disabled={!!working} onChange={(e) => say(key, { shows: e.target.value })} className={inputClass} />}
                  {problems[key] ? (
                    <div role="alert">
                      <Banner tone="err">{problems[key]}</Banner>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {keeping.length ? <Tick label={W.madeUp} hint={W.madeUpHint} checked={madeUp} onChange={setMadeUp} /> : null}
          <Button tone="primary" disabled={!!working} onClick={() => void done()}>
            {working ?? W.keep(keeping.length, pictures.length - keeping.length)}
          </Button>
        </section>
      ) : null}
    </>
  );
}
