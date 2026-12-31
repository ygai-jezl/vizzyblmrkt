/** Taking a picture of another tab or window, with the browser's own way of sharing one. */

/** Phones can't, and some browsers. */
export const canCapture = (): boolean => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";

/** What stood in the way: the person changed their mind, their computer doesn't allow it, or something else. */
export type NoScreen = "no" | "blocked" | "failed";

/** Asks which tab or window to show. The browser only allows it straight after a press. */
export async function askForScreen(): Promise<MediaStream | NoScreen> {
  try {
    // A tab first in its list, never this one, and without the pointer. A browser that doesn't know one of these leaves it out.
    const wanted = { video: { displaySurface: "browser", cursor: "never" }, audio: false, selfBrowserSurface: "exclude", surfaceSwitching: "include" };
    return await navigator.mediaDevices.getDisplayMedia(wanted as DisplayMediaStreamOptions);
  } catch (err) {
    if (!(err instanceof DOMException) || err.name !== "NotAllowedError") return "failed";
    return /system/i.test(err.message) ? "blocked" : "no";
  }
}

export const stopSharing = (stream: MediaStream): void => stream.getTracks().forEach((track) => track.stop());

/** How many of a screen's pixels across make one of the page's, by the screen this page is on. */
export const screenDensity = (): number => Math.min(4, Math.max(1, window.devicePixelRatio || 1));

/** What Brand takes for one picture. */
const MOST = 8_000_000;

/** What the screen shows right now, as a file: a PNG, or a JPEG when that would be too large to add. Null when it can't be read. */
export async function pictureFrom(video: HTMLVideoElement, now = new Date()): Promise<File | null> {
  const { videoWidth: width, videoHeight: height } = video;
  if (!width || !height) return null;
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  canvas.getContext("2d")?.drawImage(video, 0, 0);
  for (const [type, ending] of [["image/png", "png"], ["image/jpeg", "jpg"]] as const) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92));
    if (blob && blob.size <= MOST) return new File([blob], `${nameAt(now)}.${ending}`, { type });
  }
  return null;
}

/** "Screen 31 Dec 21.40", which is what Brand calls it until somebody gives it a better name. */
export const nameAt = (now: Date): string => `Screen ${now.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${String(now.getHours()).padStart(2, "0")}.${String(now.getMinutes()).padStart(2, "0")}`;
