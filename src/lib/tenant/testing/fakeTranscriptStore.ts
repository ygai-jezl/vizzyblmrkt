import { Readable } from "node:stream";
import { gunzipSync } from "node:zlib";
import type { Region } from "@/lib/types/tenant";
import { transcriptPartName, type TranscriptPartInfo, type TranscriptPartMeta, type TranscriptStore } from "../workTranscripts";

/**
 * An in-memory TranscriptStore for tests (K's Work slice): parts by region and name, create only,
 * read back in small chunks so a reader that needs a whole part at once shows. It counts the chunks
 * each write took, so a test can see a part was streamed, and a region can be made to fail.
 */
export class FakeTranscriptStore implements TranscriptStore {
  readonly parts = new Map<string, { bytes: Buffer; info: TranscriptPartInfo; chunks: number }>();
  /** Regions whose bucket is set. All three by default. */
  readyIn = new Set<Region>(["us", "eu", "asia"]);
  /** Regions whose calls fail, as a bucket that can't be reached does. */
  failIn = new Set<Region>();
  /** When a part is made (tests move it to make a part old). */
  now: () => Date = () => new Date();

  private key(region: Region, sessionId: string, n: number): string {
    return `${region}/${transcriptPartName(sessionId, n)}`;
  }

  private fail(region: Region): void {
    if (this.failIn.has(region)) throw new Error(`fake transcript store: ${region} is down`);
  }

  ready(region: Region): boolean {
    return this.readyIn.has(region);
  }

  async writePart(region: Region, sessionId: string, n: number, body: Readable, meta: TranscriptPartMeta): Promise<{ created: boolean; bytes: number }> {
    this.fail(region);
    if (!this.ready(region)) throw new Error("transcript_bucket_unset");
    const chunks: Buffer[] = [];
    for await (const c of body) chunks.push(Buffer.from(c as Uint8Array));
    const k = this.key(region, sessionId, n);
    if (this.parts.has(k)) return { created: false, bytes: 0 };
    const bytes = Buffer.concat(chunks);
    this.parts.set(k, { bytes, info: { n, ...meta, bytes: bytes.length, createdAt: this.now().toISOString() }, chunks: chunks.length });
    return { created: true, bytes: bytes.length };
  }

  async readPart(region: Region, sessionId: string, n: number): Promise<{ body: Readable; info: TranscriptPartInfo } | null> {
    this.fail(region);
    const p = this.parts.get(this.key(region, sessionId, n));
    if (!p) return null;
    const pieces: Buffer[] = [];
    for (let i = 0; i < p.bytes.length; i += 16 * 1024) pieces.push(p.bytes.subarray(i, i + 16 * 1024));
    return { body: Readable.from(pieces), info: p.info };
  }

  async partInfo(region: Region, sessionId: string, n: number): Promise<TranscriptPartInfo | null> {
    this.fail(region);
    return this.parts.get(this.key(region, sessionId, n))?.info ?? null;
  }

  async deleteSession(region: Region, sessionId: string): Promise<number> {
    this.fail(region);
    let n = 0;
    for (const k of [...this.parts.keys()]) {
      if (k.startsWith(`${region}/s/${sessionId}/`)) {
        this.parts.delete(k);
        n += 1;
      }
    }
    return n;
  }

  async deletePart(region: Region, sessionId: string, n: number): Promise<boolean> {
    this.fail(region);
    return this.parts.delete(this.key(region, sessionId, n));
  }

  /** A part's kept lines, unzipped, for a test to read. */
  linesOf(region: Region, sessionId: string, n: number): Array<Record<string, unknown>> {
    const p = this.parts.get(this.key(region, sessionId, n));
    if (!p) return [];
    return gunzipSync(p.bytes)
      .toString("utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  }

  /** How many parts a session has kept, in every region. */
  count(sessionId: string): number {
    return [...this.parts.keys()].filter((k) => k.includes(`/s/${sessionId}/`)).length;
  }
}
