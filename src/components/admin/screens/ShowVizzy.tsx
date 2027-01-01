"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ImagePlus, Link2, MousePointerClick } from "lucide-react";
import { canCapture } from "@/components/admin/carousel/capture";
import { CaptureButton, CaptureScreen } from "@/components/admin/carousel/CaptureScreen";
import { Banner, Button, inputClass } from "@/components/admin/connect/ui";
import type { ShowOptions } from "@/lib/productScreens/access";
import { openLine } from "@/lib/productScreens/addon";
import { SHOW_WORDS as W } from "@/lib/productScreens/words";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { KeepScreens } from "./KeepScreens";
import { mayLeave } from "./leaving";
import type { Taken } from "./taken";
import { pageOf, useLinkScreens } from "./useLinkScreens";

/**
 * Show Vizzy your product (PRODUCT_SCREENS_ENABLED): take a picture of a page with the Chrome add-on,
 * paste the link of a public one, or upload one, then keep or bin each. In Brand › Screenshots, when a
 * product is connected, and where a slide's picture is chosen.
 */
export function ShowVizzy({ options, onKept, onWaiting }: { options: ShowOptions; onKept: (asset: BrandAsset) => void; /** How many are only in this tab, and go when it closes. */ onWaiting?: (many: number) => void }) {
  const [own, setOwn] = useState<Taken[]>([]);
  const [screen, setScreen] = useState<MediaStream>();
  const links = useLinkScreens(options.links, options.brandId);
  const made = useRef({ many: 0, addresses: new Set<string>() }).current;

  /** One that is only in this tab until it's kept. */
  const add = (file: Blob, more: Omit<Taken, "key" | "brandId" | "src" | "file" | "forget">) => {
    const src = URL.createObjectURL(file);
    made.addresses.add(src);
    const forget = async () => {
      URL.revokeObjectURL(src);
      made.addresses.delete(src);
      return null;
    };
    setOwn((all) => [...all, { ...more, key: `own-${++made.many}`, brandId: options.brandId, src, file, forget }]);
  };

  const many = own.length;
  const tell = useRef(onWaiting);
  tell.current = onWaiting;
  useEffect(() => {
    tell.current?.(many);
    if (!many) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    // A link to another page of YouGrow closes this one too, and the browser doesn't ask about those.
    const askOnLink = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!link || link.getAttribute("target") === "_blank" || link.getAttribute("href")!.startsWith("#") || e.metaKey || e.ctrlKey || e.shiftKey || mayLeave(many)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("beforeunload", ask);
    document.addEventListener("click", askOnLink, true);
    return () => {
      window.removeEventListener("beforeunload", ask);
      document.removeEventListener("click", askOnLink, true);
    };
  }, [many]);
  useEffect(() => () => made.addresses.forEach((src) => URL.revokeObjectURL(src)), [made]);

  return (
    <div>
      {screen ? (
        <CaptureScreen
          screen={screen}
          onTaken={(file, density) => {
            add(file, { title: file.name.replace(/\.\w+$/, ""), density, densityGuessed: true });
            setScreen(undefined);
          }}
          onAnother={setScreen}
          onCancel={() => setScreen(undefined)}
        />
      ) : null}
      {/* Still there behind a capture, with what was typed, what was unticked and what is on its way to Brand. */}
      <div hidden={!!screen}>
        <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
          <TakeYourself options={options} onPicture={({ file, ...more }) => add(file, more)} onScreen={setScreen} />
          {options.links ? <PasteLink links={links} /> : null}
          <Way icon={<ImagePlus size={16} />} title={W.upload} hint={W.uploadHint}>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium focus-within:outline focus-within:outline-2 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:hover:bg-neutral-900">
              {W.uploadButton}
              <input
                type="file"
                multiple
                accept="image/png,image/jpeg"
                className="sr-only"
                onChange={(e) => {
                  for (const file of e.target.files ?? []) add(file, { title: file.name.replace(/\.\w+$/, "") });
                  e.target.value = "";
                }}
              />
            </label>
          </Way>
        </ul>
        <KeepScreens
          pictures={[...own, ...links.pictures]}
          onKept={onKept}
          onGone={(key) => {
            setOwn((all) => all.filter((one) => one.key !== key));
            links.leave(key);
          }}
        />
      </div>
    </div>
  );
}

/** One of the ways, on a line of its own. */
function Way({ icon, title, hint, children, below }: { icon: ReactNode; title: string; hint: string; children?: ReactNode; below?: ReactNode }) {
  return (
    <li className="space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-neutral-100 text-neutral-600 dark:bg-neutral-900 dark:text-neutral-300">
          {icon}
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">{hint}</p>
        </div>
        {children}
      </div>
      {below}
    </li>
  );
}

/** Chrome, and the browsers made from it, on a computer. Others can't take the add-on. */
const takesAddons = () => "chrome" in window && !/Android|Mobile/.test(navigator.userAgent);

function TakeYourself({ options: { addon, brand }, onPicture, onScreen }: { options: ShowOptions; onPicture: (picture: Parameters<Parameters<typeof openLine>[0]["onPicture"]>[0]) => void; onScreen: (screen: MediaStream) => void }) {
  // Known only in the browser, so the page the server sends has neither.
  const [can, setCan] = useState<"addon" | "capture" | null>(null);
  const [ready, setReady] = useState(false);
  const take = useRef(onPicture);
  take.current = onPicture;
  useEffect(() => setCan(addon && takesAddons() ? "addon" : canCapture() ? "capture" : null), [addon]);
  useEffect(() => (addon && can === "addon" ? openLine({ id: addon, brand, onReady: setReady, onPicture: (picture) => take.current(picture) }) : undefined), [addon, brand, can]);

  const icon = <MousePointerClick size={16} />;
  if (can === "capture") {
    return (
      <Way icon={icon} title={W.take} hint={W.captureHint}>
        <CaptureButton onScreen={onScreen} />
      </Way>
    );
  }
  if (can !== "addon") return null;
  return (
    <Way icon={icon} title={W.take} hint={ready ? W.readyHint : W.takeHint}>
      <span role="status" className="text-xs font-medium text-green-700 dark:text-green-400">
        {ready ? W.ready : ""}
      </span>
      {ready ? null : (
        <a href={`https://chromewebstore.google.com/detail/${addon}`} target="_blank" rel="noreferrer" className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200">
          {W.add}
        </a>
      )}
    </Way>
  );
}

function PasteLink({ links }: { links: ReturnType<typeof useLinkScreens> }) {
  const [url, setUrl] = useState("");
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Way
      icon={<Link2 size={16} />}
      title={W.link}
      hint={W.linkHint}
      below={
        <>
          {problem ? (
            <div role="alert">
              <Banner tone="err">{problem}</Banner>
            </div>
          ) : null}
          {links.trouble ? (
            <div role="alert" className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-60">
                <Banner tone="err">{links.trouble}</Banner>
              </div>
              <Button onClick={links.lookAgain}>{W.lookAgain}</Button>
            </div>
          ) : null}
          <div role="status" className="space-y-2 empty:hidden">
            {links.taking.map(({ id, url }) => (
              <p key={id} className="text-xs text-neutral-500 dark:text-neutral-400">
                {W.linkTaking(pageOf(url))}
              </p>
            ))}
            {links.failed.map(({ id, url, problem }) => (
              <div key={id} className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1 basis-60">
                  <Banner tone="err">{(problem === "refused" ? W.refused : problem === "no_answer" ? W.noAnswer : W.cantOpen)(pageOf(url))}</Banner>
                </div>
                <Button onClick={() => links.clear(id)}>{W.clear}</Button>
              </div>
            ))}
          </div>
        </>
      }
    >
      <form
        className="flex w-full min-w-0 gap-2 sm:w-auto sm:flex-1 sm:basis-80"
        onSubmit={async (e) => {
          e.preventDefault();
          setAsking(true);
          setProblem(null);
          const why = await links.ask(url.trim());
          setAsking(false);
          setProblem(why);
          if (!why) setUrl("");
        }}
      >
        <input aria-label={W.linkLabel} placeholder={W.linkExample} value={url} onChange={(e) => setUrl(e.target.value)} maxLength={2048} inputMode="url" autoCapitalize="none" spellCheck={false} className={inputClass} />
        <Button type="submit" disabled={asking || !url.trim()} className="shrink-0">
          {asking ? W.linkStarting : W.linkTake}
        </Button>
      </form>
    </Way>
  );
}
