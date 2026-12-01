import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeTranscriptStore } from "./testing/fakeTranscriptStore";
import { localTranscriptStore, transcriptBucketFor, transcriptPartName, transcriptStoreOf } from "./workTranscripts";

// Coding session transcript parts (K's Work slice): the local folder store npm run local uses, and
// the names and settings every store shares. The Cloud Storage store is the same seam.

const SESSION = "ws_abcdefghijklmnopqrst";
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "work-transcripts-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const zipped = (text: string) => Readable.from([gzipSync(text)]);
const read = async (r: Readable) => {
  const out: Buffer[] = [];
  for await (const c of r) out.push(Buffer.from(c as Uint8Array));
  return gunzipSync(Buffer.concat(out)).toString("utf8");
};

describe("a part's name and its region's bucket", () => {
  it("names a part by its session and number only", () => {
    expect(transcriptPartName(SESSION, 3)).toBe(`s/${SESSION}/00003.jsonl.gz`);
    expect(() => transcriptPartName("ws_../../etc", 1)).toThrow();
    expect(() => transcriptPartName(SESSION, 0)).toThrow();
  });

  it("reads each region's bucket from its own setting, and none when it is empty", () => {
    vi.stubEnv("WORK_TRANSCRIPT_BUCKET_EU", "acme-yougrow-work-eu");
    vi.stubEnv("WORK_TRANSCRIPT_BUCKET_US", "");
    expect(transcriptBucketFor("eu")).toBe("acme-yougrow-work-eu");
    expect(transcriptBucketFor("us")).toBeNull();
  });

  it("uses the store it is given, as tests and the routes do", () => {
    const fake = new FakeTranscriptStore();
    expect(transcriptStoreOf({ transcripts: fake })).toBe(fake);
  });
});

describe("the local folder store", () => {
  it("writes a part create only, reads it back, and deletes a session's parts", async () => {
    const store = localTranscriptStore(root);
    expect(store.ready("asia")).toBe(true);
    expect(await store.writePart("eu", SESSION, 1, zipped("one\n"), { offset: 10, scan: 1 })).toMatchObject({ created: true });
    expect(await store.writePart("eu", SESSION, 1, zipped("other\n"), { offset: 20, scan: 1 })).toEqual({ created: false, bytes: 0 });
    const back = await store.readPart("eu", SESSION, 1);
    expect(back?.info).toMatchObject({ n: 1, offset: 10, scan: 1 });
    expect(await read(back!.body)).toBe("one\n");
    expect(await store.readPart("us", SESSION, 1)).toBeNull();
    await store.writePart("eu", SESSION, 2, zipped("two\n"), { offset: 30, scan: 1 });
    expect(await store.deleteSession("eu", SESSION)).toBe(2);
    expect(await store.readPart("eu", SESSION, 1)).toBeNull();
  });

  it("deletes one part, so a new one of that number can be written", async () => {
    const store = localTranscriptStore(root);
    await store.writePart("us", SESSION, 1, zipped("left\n"), { offset: 10, scan: 1 });
    await store.writePart("us", SESSION, 2, zipped("two\n"), { offset: 20, scan: 1 });
    expect(await store.deletePart("us", SESSION, 1)).toBe(true);
    expect(await store.deletePart("us", SESSION, 1)).toBe(false);
    expect(await store.partInfo("us", SESSION, 1)).toBeNull();
    expect(await store.partInfo("us", SESSION, 2)).toMatchObject({ n: 2 });
    expect(await store.writePart("us", SESSION, 1, zipped("new\n"), { offset: 30, scan: 1 })).toMatchObject({ created: true });
    expect(await read((await store.readPart("us", SESSION, 1))!.body)).toBe("new\n");
  });

  it("keeps nothing when the stream fails part way", async () => {
    const store = localTranscriptStore(root);
    const failing = new Readable({
      read() {
        this.push(Buffer.from("half a part"));
        this.destroy(new Error("refused part way"));
      },
    });
    await expect(store.writePart("us", SESSION, 1, failing, { offset: 1, scan: 1 })).rejects.toThrow("refused part way");
    expect(await store.readPart("us", SESSION, 1)).toBeNull();
    expect(readdirSync(join(root, "us", "s", SESSION))).toEqual([]);
  });
});
