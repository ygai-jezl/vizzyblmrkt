"use client";

import { useEffect, useRef, useState } from "react";
import { MonitorUp } from "lucide-react";
import { Banner, Button } from "@/components/admin/connect/ui";
import { CAPTURE_WORDS as W, CHOOSE_WORDS } from "@/lib/carousel/words";
import { askForScreen, canCapture, pictureFrom, screenDensity, stopSharing, type NoScreen } from "./capture";

/** Starts a capture. Not there in a browser that can't. */
export function CaptureButton({ onScreen }: { onScreen: (screen: MediaStream) => void }) {
  // Known only in the browser, so the page the server sends never has it.
  const [can, setCan] = useState(false);
  const [why, setWhy] = useState<NoScreen | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    setCan(canCapture());
    return () => {
      here.current = false;
    };
  }, []);
  if (!can) return null;
  return (
    <>
      <Button
        onClick={async () => {
          const got = await askForScreen();
          if (typeof got === "string") return setWhy(got);
          // Closed before they chose: nobody would see that it is shared.
          if (!here.current) return stopSharing(got);
          setWhy(null);
          onScreen(got);
        }}
      >
        <MonitorUp size={14} />
        {W.open}
      </Button>
      {why && why !== "no" ? (
        <div role="alert" className="basis-full">
          <Banner tone="err">{why === "blocked" ? W.blocked : W.failed}</Banner>
        </div>
      ) : null}
    </>
  );
}

/** The screen somebody chose, live, until they take its picture. Sharing stops with it. */
export function CaptureScreen({ screen, onTaken, onAnother, onCancel }: { screen: MediaStream; onTaken: (picture: File, density: number) => void; onAnother: (screen: MediaStream) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  /** The one on show. */
  const live = useRef<MediaStream | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    live.current = screen;
    const [track] = screen.getVideoTracks();
    const ended = () => setProblem(W.stopped);
    track?.addEventListener("ended", ended);
    if (video.current) video.current.srcObject = screen;
    setProblem(null);
    return () => {
      track?.removeEventListener("ended", ended);
      live.current = null;
      // In a moment, because React in development takes this off the page and puts it straight back.
      setTimeout(() => live.current !== screen && stopSharing(screen));
    };
  }, [screen]);

  async function take() {
    const picture = video.current && (await pictureFrom(video.current));
    if (picture) onTaken(picture, screenDensity());
    else setProblem(W.failed);
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.hint}</p>
      <video ref={video} autoPlay muted playsInline aria-label={W.live} className="max-h-[calc(100dvh-20rem)] w-full rounded-md border border-neutral-200 bg-neutral-100 object-contain dark:border-neutral-800 dark:bg-neutral-900" />
      {problem ? (
        <div role="alert">
          <Banner tone="err">{problem}</Banner>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button tone="primary" disabled={problem === W.stopped} onClick={() => void take()}>
          {W.take}
        </Button>
        <Button
          onClick={async () => {
            const got = await askForScreen();
            if (typeof got === "string") return got === "no" ? undefined : setProblem(got === "blocked" ? W.blocked : W.failed);
            if (!live.current) return stopSharing(got);
            onAnother(got);
          }}
        >
          {W.another}
        </Button>
        <Button onClick={onCancel}>{CHOOSE_WORDS.cancel}</Button>
      </div>
    </div>
  );
}
