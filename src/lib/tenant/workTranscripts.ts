import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, promises as fsp } from "node:fs";
import { join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { applicationDefault, getApps, initializeApp, type App } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import type { Region } from "@/lib/types/tenant";
import { isPreconditionFailed } from "./auditSink";

/**
 * Coding sessions' transcript parts (K's Work slice, decisions S10, S12 and S14): the only code that
 * reads, writes or deletes them. Each part is a gzipped run of a transcript's kept lines, after
 * both scans, named `s/{sessionId}/{n}.jsonl.gz` (n in five digits) in the bucket of the session's
 * region, with its offset and scan version as metadata: ids and numbers only, never a title or a
 * word. Created once and never changed; deleted by Remove, with its task, by an organisation's
 * erase, or by the bucket's own lifecycle rule at 180 days.
 *
 * Behind a seam, TranscriptStore, as the audit sink is (src/lib/tenant/auditSink.ts):
 * - in a deployment, Cloud Storage through firebase-admin/storage, as the brand file stores do: one
 *   private bucket a region (WORK_TRANSCRIPT_BUCKET_US, _EU, _ASIA), each in the same place as its
 *   region's database. A region with no bucket set keeps no transcripts;
 * - in npm run local, which runs no Storage emulator, a folder: .local/work-transcripts;
 * - in tests, the fake in src/lib/tenant/testing/fakeTranscriptStore.ts.
 *
 * A part streams in and out: nothing here holds a whole part in memory, and a write that fails or
 * is stopped part way keeps nothing.
 */

export const TRANSCRIPT_BUCKET_ENV: Record<Region, string> = {
  us: "WORK_TRANSCRIPT_BUCKET_US",
  eu: "WORK_TRANSCRIPT_BUCKET_EU",
  asia: "WORK_TRANSCRIPT_BUCKET_ASIA",
};

/** What a part carries beside its lines. */
export interface TranscriptPartMeta {
  /** How far into Claude Code's own file this part reaches, in bytes: where the next part starts. */
  offset: number;
  /** The scan version the hook ran. */
  scan: number;
}

export interface TranscriptPartInfo extends TranscriptPartMeta {
  n: number;
  /** Its size as stored, gzipped. */
  bytes: number;
  createdAt: string;
}

export interface TranscriptStore {
  /** Whether this copy keeps transcripts in the region: its bucket is set (always, for the local folder). */
  ready(region: Region): boolean;
  /**
   * Write one part from a stream of gzipped bytes, create only: `created: false` when the part was
   * there already, and nothing changes. A stream that errors keeps nothing.
   */
  writePart(region: Region, sessionId: string, n: number, body: Readable, meta: TranscriptPartMeta): Promise<{ created: boolean; bytes: number }>;
  /** One part as a stream of gzipped bytes, with what it carries; null when it isn't there. */
  readPart(region: Region, sessionId: string, n: number): Promise<{ body: Readable; info: TranscriptPartInfo } | null>;
  /** What one part carries, without its lines; null when it isn't there. */
  partInfo(region: Region, sessionId: string, n: number): Promise<TranscriptPartInfo | null>;
  /** Delete every part of a session; how many went. */
  deleteSession(region: Region, sessionId: string): Promise<number>;
  /** Delete one part, a removed session's left behind; whether it was there. */
  deletePart(region: Region, sessionId: string, n: number): Promise<boolean>;
}

export interface TranscriptStores {
  transcripts?: TranscriptStore;
}

const SESSION_ID = /^ws_[a-z2-7]{20}$/;

function checkPart(sessionId: string, n?: number): void {
  if (!SESSION_ID.test(sessionId)) throw new Error("bad_transcript_part:session");
  if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > 99_999)) throw new Error("bad_transcript_part:n");
}

/** A part's name: `s/{sessionId}/{n}.jsonl.gz`, ids only. */
export function transcriptPartName(sessionId: string, n: number): string {
  checkPart(sessionId, n);
  return `s/${sessionId}/${String(n).padStart(5, "0")}.jsonl.gz`;
}

/** The region's bucket, or null when this copy keeps no transcripts there. */
export function transcriptBucketFor(region: Region): string | null {
  const name = (process.env[TRANSCRIPT_BUCKET_ENV[region]] ?? "").trim();
  return name || null;
}

/** Counts the bytes that pass. */
function counter(): Transform & { bytes: number } {
  const t = new Transform({
    transform(chunk: Buffer, _enc, done) {
      t.bytes += chunk.length;
      done(null, chunk);
    },
  }) as Transform & { bytes: number };
  t.bytes = 0;
  return t;
}

// --- Cloud Storage ---------------------------------------------------------------------------------

function adminApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  if (process.env.FIRESTORE_EMULATOR_HOST) return initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT ?? "demo-yougrow" });
  return initializeApp({ credential: applicationDefault(), projectId: process.env.GOOGLE_CLOUD_PROJECT });
}

const NOT_FOUND = (err: unknown) => (err as { code?: unknown } | null)?.code === 404;

/** Parts in each region's own bucket, private, through the app's runtime service account (roles/storage.objectUser). */
export function gcsTranscriptStore(): TranscriptStore {
  const bucket = (region: Region) => {
    const name = transcriptBucketFor(region);
    return name ? getStorage(adminApp()).bucket(name) : null;
  };
  const infoOf = async (region: Region, sessionId: string, n: number): Promise<TranscriptPartInfo | null> => {
    const b = bucket(region);
    if (!b) return null;
    try {
      const [m] = await b.file(transcriptPartName(sessionId, n)).getMetadata();
      const own = (m.metadata ?? {}) as Record<string, unknown>;
      return { n, offset: Number(own.offset ?? 0), scan: Number(own.scan ?? 0), bytes: Number(m.size ?? 0), createdAt: String(m.timeCreated ?? "") };
    } catch (err) {
      if (NOT_FOUND(err)) return null;
      throw err;
    }
  };
  return {
    ready: (region) => transcriptBucketFor(region) !== null,
    async writePart(region, sessionId, n, body, meta) {
      const b = bucket(region);
      if (!b) throw new Error("transcript_bucket_unset");
      const file = b.file(transcriptPartName(sessionId, n));
      const count = counter();
      try {
        await pipeline(
          body,
          count,
          file.createWriteStream({
            resumable: false,
            contentType: "application/gzip",
            metadata: { metadata: { offset: String(meta.offset), scan: String(meta.scan) } },
            // Create only: a retried part that is there already changes nothing.
            preconditionOpts: { ifGenerationMatch: 0 },
          }),
        );
        return { created: true, bytes: count.bytes };
      } catch (err) {
        if (isPreconditionFailed(err)) {
          body.destroy();
          return { created: false, bytes: 0 };
        }
        throw err;
      }
    },
    async readPart(region, sessionId, n) {
      const info = await infoOf(region, sessionId, n);
      if (!info) return null;
      return { body: bucket(region)!.file(transcriptPartName(sessionId, n)).createReadStream(), info };
    },
    partInfo: infoOf,
    async deleteSession(region, sessionId) {
      checkPart(sessionId);
      const b = bucket(region);
      if (!b) return 0;
      const [files] = await b.getFiles({ prefix: `s/${sessionId}/` });
      await Promise.all(files.map((f) => f.delete({ ignoreNotFound: true })));
      return files.length;
    },
    async deletePart(region, sessionId, n) {
      const b = bucket(region);
      if (!b) return false;
      try {
        await b.file(transcriptPartName(sessionId, n)).delete();
        return true;
      } catch (err) {
        if (NOT_FOUND(err)) return false;
        throw err;
      }
    },
  };
}

// --- The local folder ----------------------------------------------------------------------------

/** Parts in a folder, for npm run local: `<root>/<region>/s/<sessionId>/<n>.jsonl.gz`, with a `.json` beside each. */
export function localTranscriptStore(root: string): TranscriptStore {
  const dirOf = (region: Region, sessionId: string) => join(root, region, "s", sessionId);
  const pathOf = (region: Region, sessionId: string, n: number) => join(root, region, transcriptPartName(sessionId, n));
  const infoOf = async (region: Region, sessionId: string, n: number): Promise<TranscriptPartInfo | null> => {
    try {
      return JSON.parse(await fsp.readFile(`${pathOf(region, sessionId, n)}.json`, "utf8")) as TranscriptPartInfo;
    } catch {
      return null;
    }
  };
  return {
    ready: () => true,
    async writePart(region, sessionId, n, body, meta) {
      const final = pathOf(region, sessionId, n);
      await fsp.mkdir(dirOf(region, sessionId), { recursive: true });
      const tmp = `${final}.${randomBytes(6).toString("hex")}.tmp`;
      const count = counter();
      try {
        await pipeline(body, count, createWriteStream(tmp, { flags: "wx" }));
        try {
          // A link fails when the part is there: create only, as the bucket's precondition is.
          await fsp.link(tmp, final);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "EEXIST") return { created: false, bytes: 0 };
          throw err;
        }
        const info: TranscriptPartInfo = { n, ...meta, bytes: count.bytes, createdAt: new Date().toISOString() };
        await fsp.writeFile(`${final}.json`, JSON.stringify(info));
        return { created: true, bytes: count.bytes };
      } finally {
        await fsp.rm(tmp, { force: true });
      }
    },
    async readPart(region, sessionId, n) {
      const info = await infoOf(region, sessionId, n);
      return info ? { body: createReadStream(pathOf(region, sessionId, n)), info } : null;
    },
    partInfo: infoOf,
    async deleteSession(region, sessionId) {
      checkPart(sessionId);
      const dir = dirOf(region, sessionId);
      const names = await fsp.readdir(dir).catch(() => [] as string[]);
      await fsp.rm(dir, { recursive: true, force: true });
      return names.filter((x) => x.endsWith(".jsonl.gz")).length;
    },
    async deletePart(region, sessionId, n) {
      const final = pathOf(region, sessionId, n);
      const was = await fsp.access(final).then(
        () => true,
        () => false,
      );
      await fsp.rm(`${final}.json`, { force: true });
      await fsp.rm(final, { force: true });
      return was;
    },
  };
}

// --- Which one ---------------------------------------------------------------------------------

let fallback: TranscriptStore | null = null;

/**
 * The store to use: the one passed (tests), else the local folder under npm run local (it runs the
 * Firestore emulator and no Storage emulator), else Cloud Storage.
 */
export function transcriptStoreOf(stores: TranscriptStores = {}): TranscriptStore {
  if (stores.transcripts) return stores.transcripts;
  fallback ??= process.env.FIRESTORE_EMULATOR_HOST ? localTranscriptStore(join(process.cwd(), ".local", "work-transcripts")) : gcsTranscriptStore();
  return fallback;
}

/** Delete a session's parts, logging (never throwing) a failure: Remove and a task's delete go ahead without them. */
export async function deleteSessionTranscript(region: Region, sessionId: string, stores: TranscriptStores = {}): Promise<boolean> {
  try {
    await transcriptStoreOf(stores).deleteSession(region, sessionId);
    return true;
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[work_transcripts] a session's parts weren't deleted", sessionId, region, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return false;
  }
}
