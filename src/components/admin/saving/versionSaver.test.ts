import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { versionSaver, type Saved, type Saving } from "./versionSaver";

/** What every editor with versions saves by. How it waits, goes on after a lost answer and stops for somebody else is in carousel/saver.test.ts, which runs on it too. */
interface Note { version: number; text: string }
const NOTE: Saved<string, Note> = { name: "note", isKept: (text, kept) => text.trim() === kept.text, leave: "Leave?" };

let last: Saving<Note>;
let kept: Note[];
let sent: { base: number; note: string }[];
let answers: (() => Promise<Response>)[];
const saver = (version = 3) => versionSaver(NOTE, "/api/note", version, (saving) => (last = saving), (note) => kept.push(note));
const typed = () => vi.advanceTimersByTimeAsync(1_000);

beforeEach(() => {
  vi.useFakeTimers();
  [kept, sent, answers] = [[], [], []];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as { base: number; note: string };
    sent.push(body);
    return (answers.shift() ?? (async () => Response.json({ note: { version: body.base + 1, text: body.note.trim() } })))();
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("saving something with a version", () => {
  it("sends it by its name, and hands back what the server keeps of it", async () => {
    saver().edited(" Hello ");
    await typed();
    expect([sent, kept, last.version]).toEqual([[{ base: 3, note: " Hello " }], [{ version: 4, text: "Hello" }], 4]);
  });

  it("sends what else there is to say with each save, as it is at that moment", async () => {
    let approved: string | null = null;
    const s = versionSaver({ ...NOTE, also: () => ({ approved }) }, "/api/note", 3, (saving) => (last = saving));
    s.edited("Hello");
    await typed();
    approved = "2027-02-02";
    s.edited("Hello you");
    await typed();
    expect(sent).toEqual([{ base: 3, approved: null, note: "Hello" }, { base: 4, approved: "2027-02-02", note: "Hello you" }]);
  });

  it("knows its own words in a save whose answer was lost, however the server tidied them", async () => {
    const s = saver();
    answers = [() => Promise.reject(new TypeError("offline")), async () => Response.json({ error: "changed", note: { version: 4, text: "Hello" } }, { status: 409 })];
    s.edited(" Hello ");
    await typed();
    s.edited(" Hello you");
    await typed();
    await typed();
    expect([sent.map(({ base }) => base), last.status, last.version]).toEqual([[3, 3, 4], "saved", 5]);
  });

  it("goes on from what the server changed, and shows nobody else's work as new", async () => {
    const s = saver();
    s.somebodyElse({ version: 7, text: "Theirs" });
    expect([last.status, last.theirs]).toEqual(["conflict", { version: 7, text: "Theirs" }]);
    s.took(8);
    expect(last).toEqual({ status: "saved", version: 8, atRisk: false });
    s.edited("Next");
    await typed();
    expect(sent).toEqual([{ base: 8, note: "Next" }]);
  });

  it("gives back what was sent and never answered once the person has chosen, as any of it may have been kept", async () => {
    const s = saver();
    const offline = () => Promise.reject(new TypeError("offline"));
    answers = [offline, offline, async () => Response.json({ error: "changed", note: { version: 6, text: "Theirs" } }, { status: 409 })];
    for (const text of ["One", "Two", "Three"]) {
      s.edited(text);
      await typed();
    }
    expect(last.status).toBe("conflict");
    expect([s.chosen(), last.version, s.chosen()]).toEqual([["One", "Two"], 6, []]);
  });

  it("goes on from a newer version only while everything here is saved", async () => {
    const s = saver();
    expect([s.adopt(3), s.adopt(2), s.adopt(5), last.version]).toEqual([false, false, true, 5]);
    s.edited("Mine");
    expect(s.adopt(6)).toBe(false);
    await typed();
    expect(sent).toEqual([{ base: 5, note: "Mine" }]);
  });
});
