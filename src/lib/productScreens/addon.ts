/**
 * The line between an open YouGrow tab and the Chrome add-on (addons/chrome), by which its pictures
 * arrive. The tab opens it, as the add-on can't look for tabs. Chrome lets only this copy's own address
 * open one, and only the add-on with this copy's id is ever spoken to (CHROME_ADDON_ID). Client-safe.
 */
export interface AddonPicture {
  file: Blob;
  title: string;
  density?: number;
  note?: string;
}

interface Port {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(hear: (message: unknown) => void): void };
  onDisconnect: { addListener(hear: () => void): void };
}
/** Chrome puts this on the page only when an add-on that names this address is there. */
interface Runtime {
  connect(id: string): Port;
  lastError?: unknown;
}

const LOOKS_AGAIN_MS = 3_000;

export function openLine({ id, brand, onReady, onPicture }: { id: string; brand: string; /** Whether the add-on is there. */ onReady: (ready: boolean) => void; onPicture: (picture: AddonPicture) => void }): () => void {
  // The add-on sends to the tab where somebody opened this last, however often a line is opened again.
  const since = Date.now();
  let closed = false;
  let line: Port | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    onReady(false);
    timer = setTimeout(connect, LOOKS_AGAIN_MS);
  };

  function connect() {
    if (closed) return;
    const runtime = (globalThis as { chrome?: { runtime?: Runtime } }).chrome?.runtime;
    let port: Port;
    try {
      if (!runtime?.connect) return later();
      port = runtime.connect(id);
    } catch {
      return later();
    }
    line = port;
    let answered = false;
    port.onMessage.addListener((message) => {
      const { ready, picture } = (message ?? {}) as { ready?: unknown; picture?: { id?: unknown } };
      if (ready) {
        answered = true;
        onReady(true);
      }
      const read = picture && readPicture(picture);
      if (!read) return;
      onPicture(read);
      port.postMessage({ got: picture.id });
    });
    port.onDisconnect.addListener(() => {
      void runtime.lastError; // Chrome logs one nobody looked at.
      if (closed) return;
      // Chrome puts an add-on with nothing to do to sleep. Opening another line wakes it.
      if (answered) connect();
      else later();
    });
    port.postMessage({ open: { brand, since } });
  }

  connect();
  return () => {
    closed = true;
    clearTimeout(timer);
    line?.disconnect();
  };
}

const PNG = "data:image/png;base64,";

/** What the add-on sent, or null for anything that isn't a picture. */
export function readPicture(sent: unknown): AddonPicture | null {
  const { src, title, density, notes } = (sent ?? {}) as Record<string, unknown>;
  if (typeof src !== "string" || !src.startsWith(PNG)) return null;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(atob(src.slice(PNG.length)), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
  const note = Array.isArray(notes) ? notes.filter((n) => typeof n === "string").join(" ").slice(0, 400) : "";
  return {
    file: new Blob([bytes], { type: "image/png" }),
    title: (typeof title === "string" && title.trim().slice(0, 200)) || "Screen",
    ...(typeof density === "number" && density >= 0.5 && density <= 8 ? { density } : {}),
    ...(note ? { note } : {}),
  };
}
