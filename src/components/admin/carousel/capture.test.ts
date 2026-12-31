import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askForScreen, canCapture, nameAt, pictureFrom, screenDensity, stopSharing } from "./capture";

const devices = (getDisplayMedia?: unknown) => vi.stubGlobal("navigator", { mediaDevices: getDisplayMedia ? { getDisplayMedia } : undefined });
afterEach(() => vi.unstubAllGlobals());

describe("asking for a screen", () => {
  it("is only offered where the browser can", () => {
    devices();
    expect(canCapture()).toBe(false);
    devices(() => {});
    expect(canCapture()).toBe(true);
    vi.stubGlobal("navigator", undefined);
    expect(canCapture()).toBe(false);
  });

  it("knows how sharp the screen is, within what a picture may say", () => {
    const at = (devicePixelRatio?: number) => (vi.stubGlobal("window", { devicePixelRatio }), screenDensity());
    expect([at(2), at(1.25), at(0.9), at(6), at()]).toEqual([2, 1.25, 1, 4, 1]);
  });

  it("asks for a tab first, without sound, the pointer or this tab itself", async () => {
    const [ask, screen] = [vi.fn(), {} as MediaStream];
    ask.mockResolvedValue(screen);
    devices(ask);
    expect(await askForScreen()).toBe(screen);
    expect(ask.mock.calls).toEqual([[{ video: { displaySurface: "browser", cursor: "never" }, audio: false, selfBrowserSurface: "exclude", surfaceSwitching: "include" }]]);
  });

  it("tells a change of mind from a computer that won't allow it", async () => {
    const after = async (err: unknown) => (devices(() => Promise.reject(err)), askForScreen());
    expect(await after(new DOMException("Permission denied", "NotAllowedError"))).toBe("no");
    expect(await after(new DOMException("Permission denied by system", "NotAllowedError"))).toBe("blocked");
    expect([await after(new DOMException("Could not start", "NotReadableError")), await after(new Error("?"))]).toEqual(["failed", "failed"]);
  });

  it("stops every part of what's shared", () => {
    const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
    stopSharing({ getTracks: () => tracks } as unknown as MediaStream);
    for (const { stop } of tracks) expect(stop).toHaveBeenCalledOnce();
  });
});

describe("the picture of a screen", () => {
  let bytes: Record<string, number>;
  const drawn = vi.fn();
  beforeEach(() => {
    bytes = { "image/png": 1000, "image/jpeg": 500 };
    drawn.mockClear();
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({ drawImage: drawn }), toBlob(this: { width: number; height: number }, done: (blob: Blob | null) => void, type: string) { done(bytes[type] ? new Blob([new Uint8Array(bytes[type]!)], { type }) : null); } }),
    });
  });
  const video = (videoWidth = 2880, videoHeight = 1800) => ({ videoWidth, videoHeight }) as HTMLVideoElement;
  const now = new Date(2026, 11, 31, 9, 5);

  it("is all of it, as a PNG named after the moment", async () => {
    const file = (await pictureFrom(video(), now))!;
    expect([file.name, file.type, file.size]).toEqual(["Screen 31 Dec 09.05.png", "image/png", 1000]);
    expect(drawn).toHaveBeenCalledWith(expect.anything(), 0, 0);
    expect(nameAt(now)).toBe("Screen 31 Dec 09.05");
  });

  it("is a JPEG when the PNG is more than Brand takes, and nothing when both are", async () => {
    bytes["image/png"] = 8_000_001;
    expect((await pictureFrom(video(), now))!).toMatchObject({ name: "Screen 31 Dec 09.05.jpg", type: "image/jpeg" });
    bytes["image/jpeg"] = 8_000_001;
    expect(await pictureFrom(video(), now)).toBeNull();
  });

  it("isn't there before the screen shows anything", async () => {
    expect(await pictureFrom(video(0, 0))).toBeNull();
  });
});
