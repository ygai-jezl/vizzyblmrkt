import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLine, readPicture, type AddonPicture } from "./addon";

const ID = "abcdefghijklmnopabcdefghijklmnop";
const PNG = `data:image/png;base64,${btoa("a picture")}`;

/** The add-on's side: each line somebody opened, and what was said on it. */
class Line {
  said: unknown[] = [];
  hears: ((m: unknown) => void)[] = [];
  ends: (() => void)[] = [];
  closed = false;
  onMessage = { addListener: (hear: (m: unknown) => void) => void this.hears.push(hear) };
  onDisconnect = { addListener: (end: () => void) => void this.ends.push(end) };
  postMessage = (m: unknown) => void this.said.push(m);
  disconnect = () => void (this.closed = true);
  say = (m: unknown) => this.hears.forEach((hear) => hear(m));
  drop = () => this.ends.forEach((end) => end());
}
let lines: Line[];
const connect = vi.fn((_id: string) => {
  const line = new Line();
  lines.push(line);
  return line;
});
let ready: boolean[];
let pictures: AddonPicture[];
const open = () => openLine({ id: ID, brand: "Stillpoint", onReady: (r) => ready.push(r), onPicture: (p) => pictures.push(p) });

beforeEach(() => {
  [lines, ready, pictures] = [[], [], []];
  connect.mockClear();
  vi.useFakeTimers();
  vi.stubGlobal("chrome", { runtime: { connect } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the line to the add-on", () => {
  it("says which brand it's for, and answers each picture it has", async () => {
    open();
    expect(connect).toHaveBeenCalledWith(ID);
    expect(lines[0]!.said).toEqual([{ open: { brand: "Stillpoint", since: Date.now() } }]);
    lines[0]!.say({ ready: true });
    lines[0]!.say({ picture: { id: "p1", src: PNG, title: " Members ", density: 2, notes: ["One.", 7, "Two."] } });
    expect(ready).toEqual([true]);
    expect(pictures).toEqual([{ file: expect.any(Blob), title: "Members", density: 2, note: "One. Two." }]);
    expect([pictures[0]!.file.type, await pictures[0]!.file.text()]).toEqual(["image/png", "a picture"]);
    expect(lines[0]!.said[1]).toEqual({ got: "p1" });
    // Something else is neither shown nor answered.
    for (const sent of [null, "hello", { picture: { id: "p2", src: "https://stillpoint.example/x.png" } }, { picture: { id: "p3" } }]) lines[0]!.say(sent);
    expect([pictures.length, lines[0]!.said.length]).toEqual([1, 2]);
  });

  it("opens another at once when the add-on goes to sleep, as the same one", () => {
    open();
    lines[0]!.say({ ready: true });
    const first = lines[0]!.said[0];
    vi.advanceTimersByTime(30_000);
    lines[0]!.drop();
    expect(lines.length).toBe(2);
    expect(lines[1]!.said[0]).toEqual(first);
    expect(ready).toEqual([true]);
  });

  it("looks again every few seconds while there is no add-on, and never in a tight loop", () => {
    vi.stubGlobal("chrome", undefined);
    open();
    vi.advanceTimersByTime(9_000);
    expect([ready.every((r) => !r), ready.length]).toEqual([true, 4]);
    vi.stubGlobal("chrome", { runtime: { connect } });
    vi.advanceTimersByTime(3_000);
    // Another add-on is there, and not this copy's: Chrome drops the line before anyone answers.
    lines[0]!.drop();
    expect(lines.length).toBe(1);
    vi.advanceTimersByTime(3_000);
    expect(lines.length).toBe(2);
    connect.mockImplementationOnce(() => {
      throw new Error("Invalid extension id");
    });
    lines[1]!.drop();
    vi.advanceTimersByTime(3_000);
    expect(ready.at(-1)).toBe(false);
    vi.advanceTimersByTime(3_000);
    lines[2]!.say({ ready: true });
    expect(ready.at(-1)).toBe(true);
  });

  it("is closed for good when somebody leaves", () => {
    const close = open();
    lines[0]!.say({ ready: true });
    close();
    expect(lines[0]!.closed).toBe(true);
    lines[0]!.drop();
    vi.advanceTimersByTime(60_000);
    expect(lines.length).toBe(1);
  });
});

describe("what the add-on sent", () => {
  it("is a PNG, or nothing", () => {
    for (const src of [undefined, 7, "", "data:text/html;base64,PGI+", "data:image/png;base64,***", "javascript:alert(1)"]) expect(readPicture({ src, title: "Members" }), String(src)).toBeNull();
  });

  it("has a name, and is only as sharp as a screen can be", () => {
    expect(readPicture({ src: PNG, title: "  ", density: 40, notes: "x" })).toEqual({ file: expect.any(Blob), title: "Screen" });
    expect(readPicture({ src: PNG, title: "a".repeat(500), density: 1.5 })).toMatchObject({ title: "a".repeat(200), density: 1.5 });
  });
});
