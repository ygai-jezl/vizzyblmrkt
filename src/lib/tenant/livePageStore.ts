import { createHash, randomBytes } from "node:crypto";
import { promises as fsp } from "node:fs";
import { dirname, join } from "node:path";
import { getStorage } from "firebase-admin/storage";
import { z } from "zod";
import { PREVIEW_NAME_PREFIX } from "@/lib/types/siteAddress";
import { adminStorageApp, emptyFolder } from "./builtPageStore";

/**
 * What the pages server reads (Work task 28, SITES_HOSTING_ENABLED, workers/pages-server): the files
 * of the pages that are live now, and what is live at each address. The only code that writes it. It
 * is a copy, made from the brands' records (./liveAddresses.ts), and is one place for every region,
 * beside the pages server, since all of it is public. A draft or an older version never gets here.
 *
 * - `f/<live id>/<path>`: a page's files, put once under a new random id and never changed;
 * - `m/<live id>.json`: the list of them, with the type each is served as, so a path that isn't on
 *   it is Not found without storage being asked;
 * - `h/<name>.json`: what is live at a name's address, written whole, and only over the one read
 *   first, so two writers never undo each other.
 *
 * In a deployment, one private bucket (SITES_LIVE_BUCKET) the pages server may only read. In npm run
 * local, .local/live-pages. In tests, src/lib/tenant/testing/fakeLivePageStore.ts.
 */

const LIVE_ID = /^lp_[a-z2-7]{36}$/;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** 20 random characters: 100 bits, so nobody can guess one. */
export const randomName = (): string => letters(randomBytes(20));
const letters = (bytes: Uint8Array) => Array.from(bytes, (b) => BASE32[b % 32]).join("");
/**
 * Sixteen characters made from a brand's id. Every id of the brand's starts with them, so the daily
 * pass finds what is the brand's and nothing else. It deletes by them, and a brand's id comes from
 * the name someone picked, so they are 80 bits: too many to find another brand's by trying names.
 */
const brandMark = (tenantId: string): string => letters(createHash("sha256").update(`live-pages:${tenantId}`).digest().subarray(0, 16));
/** What the ids of a brand's copies start with. */
export const liveIdsOf = (tenantId: string): string => `lp_${brandMark(tenantId)}`;
/** A new id for a copy of a page's files. */
export const newLiveId = (tenantId: string): string => `${liveIdsOf(tenantId)}${randomName()}`;
/** What the names of a brand's previews start with. */
export const previewNamesOf = (tenantId: string): string => `${PREVIEW_NAME_PREFIX}${brandMark(tenantId)}`;
/** The id of a new preview, which is its name without the start every preview has. */
export const newPreviewId = (tenantId: string): string => `${brandMark(tenantId)}${randomName()}`;

/** What is live at an address. The pages server reads this shape (workers/pages-server/src/live.mjs). */
export const LiveHostSchema = z.object({
  v: z.literal(1),
  tenant: z.string().min(1).max(128),
  /** The brand changed its name: visitors are sent on to this one. */
  movedTo: z.string().regex(NAME).optional(),
  /** Each idea's id to the copy of its page. */
  pages: z.record(z.string(), z.object({ live: z.string().regex(LIVE_ID) })),
  /** A preview: kept out of search, and closed at this time. */
  expiresAt: z.string().max(40).optional(),
});
export type LiveHost = z.infer<typeof LiveHostSchema>;

export interface LiveFile {
  data: Uint8Array;
  type: string;
}

/** A host file as it was read: what it holds, or null, and what a write over it must name. */
export interface ReadHost {
  host: LiveHost | null;
  generation: string;
}

export interface LivePageStore {
  /** Whether this copy has somewhere to publish to. */
  ready(): boolean;
  /** Keep a page's files under a new id: their list, then each file. */
  putFiles(liveId: string, files: ReadonlyMap<string, LiveFile>): Promise<void>;
  /** Delete a page's files. Ones that aren't there are no error. */
  removeFiles(liveId: string): Promise<void>;
  readHost(name: string): Promise<ReadHost>;
  /** Write a host file over the one read; false when someone wrote it since. */
  writeHost(name: string, host: LiveHost, generation: string): Promise<boolean>;
  removeHost(name: string): Promise<void>;
  /** Every copy of a page's files whose id starts so, with when it was put. */
  listFiles(start: string): Promise<Array<{ liveId: string; at: number }>>;
  /** Every name with a host file that starts so. */
  listHosts(start: string): Promise<string[]>;
}

export interface LivePageStores {
  livePages?: LivePageStore;
}

const checkId = (liveId: string) => {
  if (!LIVE_ID.test(liveId)) throw new Error("[livePageStore] bad live id");
  return liveId;
};
const listName = (liveId: string) => `m/${checkId(liveId)}.json`;
const filesFolder = (liveId: string) => `f/${checkId(liveId)}/`;
const hostName = (name: string) => {
  if (name.length > 64 || !NAME.test(name)) throw new Error("[livePageStore] bad name");
  return `h/${name}.json`;
};
/** A page's own path was checked as its zip was opened (built/unpack.ts); this holds it to the page's folder again. */
const filePath = (path: string) => {
  if (!path || path.startsWith("/") || path.includes("\\") || path.split("/").some((p) => p === "" || p === "." || p === "..")) throw new Error("[livePageStore] bad path");
  return path;
};

/** The list the pages server reads a page's files by. */
export function listOf(files: ReadonlyMap<string, LiveFile>): string {
  return JSON.stringify({ v: 1, files: Object.fromEntries([...files].map(([path, f]) => [filePath(path), { type: f.type, bytes: f.data.length }])) });
}

/** A host file's bytes. One that can't be read is null, and is written over whole. */
export function readLiveHost(bytes: string): LiveHost | null {
  try {
    const parsed = LiveHostSchema.safeParse(JSON.parse(bytes));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Do some work for each item, a few at a time. */
async function each<T>(items: readonly T[], atOnce: number, run: (item: T) => Promise<unknown>): Promise<void> {
  const left = [...items];
  await Promise.all(Array.from({ length: Math.min(atOnce, left.length) }, async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) await run(item);
  }));
}

const status = (err: unknown) => (err as { code?: unknown } | null)?.code;

export function liveBucket(): string | null {
  return (process.env.SITES_LIVE_BUCKET ?? "").trim() || null;
}

/** The live files in Cloud Storage, through the app's runtime service account. */
export function gcsLivePageStore(): LivePageStore {
  const bucket = () => {
    const name = liveBucket();
    if (!name) throw new Error("live_bucket_unset");
    return getStorage(adminStorageApp()).bucket(name);
  };
  const names = async (prefix: string) => (await bucket().getFiles({ prefix, autoPaginate: true, fields: "items(name,timeCreated),nextPageToken" }))[0];
  return {
    ready: () => liveBucket() !== null,
    async putFiles(liveId, files) {
      const save = (name: string, data: Buffer, contentType: string) => bucket().file(name).save(data, { resumable: false, contentType, metadata: { cacheControl: "private, no-store" }, preconditionOpts: { ifGenerationMatch: 0 } });
      // The list first: files put before a failure are then found by it, and cleared by the daily pass.
      await save(listName(liveId), Buffer.from(listOf(files)), "application/json");
      await each([...files], 10, ([path, f]) => save(`${filesFolder(liveId)}${filePath(path)}`, Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength), f.type));
    },
    async removeFiles(liveId) {
      await emptyFolder(bucket(), filesFolder(liveId));
      await bucket().file(listName(liveId)).delete({ ignoreNotFound: true });
    },
    async readHost(name) {
      try {
        // The generation is asked for first and the bytes of that very one are read.
        const [meta] = await bucket().file(hostName(name)).getMetadata();
        const generation = String(meta.generation);
        const [bytes] = await bucket().file(hostName(name), { generation: Number(generation) }).download();
        return { host: readLiveHost(bytes.toString("utf8")), generation };
      } catch (err) {
        if (status(err) === 404) return { host: null, generation: "0" };
        throw err;
      }
    },
    async writeHost(name, host, generation) {
      try {
        await bucket()
          .file(hostName(name))
          .save(JSON.stringify(host), { resumable: false, contentType: "application/json", metadata: { cacheControl: "private, no-store" }, preconditionOpts: { ifGenerationMatch: Number(generation) } });
        return true;
      } catch (err) {
        if (status(err) === 412) return false;
        throw err;
      }
    },
    async removeHost(name) {
      await bucket().file(hostName(name)).delete({ ignoreNotFound: true });
    },
    async listFiles(start) {
      return (await names(`m/${start}`)).flatMap((f) => {
        const liveId = /^m\/(lp_[a-z2-7]{36})\.json$/.exec(f.name)?.[1];
        return liveId ? [{ liveId, at: Date.parse(String(f.metadata.timeCreated ?? "")) || 0 }] : [];
      });
    },
    async listHosts(start) {
      return (await names(`h/${start}`)).flatMap((f) => /^h\/([a-z0-9-]{1,64})\.json$/.exec(f.name)?.[1] ?? []);
    },
  };
}

const gone = (err: unknown) => (err as NodeJS.ErrnoException).code === "ENOENT";

/** The live files in a folder, for npm run local, laid out as the bucket is. */
export function localLivePageStore(root: string): LivePageStore {
  const at = (name: string) => join(root, name);
  const put = async (name: string, data: Uint8Array | string) => {
    await fsp.mkdir(dirname(at(name)), { recursive: true });
    // Moved into place, so the pages server never reads half of one.
    const half = `${at(name)}.${randomName()}.part`;
    await fsp.writeFile(half, data);
    await fsp.rename(half, at(name));
  };
  const readHost = async (name: string): Promise<ReadHost> => {
    try {
      const text = await fsp.readFile(at(hostName(name)), "utf8");
      return { host: readLiveHost(text), generation: text };
    } catch (err) {
      if (gone(err)) return { host: null, generation: "0" };
      throw err;
    }
  };
  const list = async (folder: string) => fsp.readdir(at(folder)).catch((err: unknown) => (gone(err) ? [] : Promise.reject(err)));
  return {
    ready: () => true,
    async putFiles(liveId, files) {
      await put(listName(liveId), listOf(files));
      await each([...files], 10, ([path, f]) => put(`${filesFolder(liveId)}${filePath(path)}`, f.data));
    },
    async removeFiles(liveId) {
      await fsp.rm(at(filesFolder(liveId)), { recursive: true, force: true });
      await fsp.rm(at(listName(liveId)), { force: true });
    },
    readHost,
    async writeHost(name, host, generation) {
      if ((await readHost(name)).generation !== generation) return false;
      await put(hostName(name), JSON.stringify(host));
      return true;
    },
    async removeHost(name) {
      await fsp.rm(at(hostName(name)), { force: true });
    },
    async listFiles(start) {
      const lists = (await list("m")).filter((n) => n.startsWith(start) && /^lp_[a-z2-7]{36}\.json$/.test(n));
      return Promise.all(lists.map(async (n) => ({ liveId: n.slice(0, -5), at: (await fsp.stat(at(`m/${n}`))).mtimeMs })));
    },
    async listHosts(start) {
      return (await list("h")).filter((n) => n.startsWith(start)).flatMap((n) => /^([a-z0-9-]{1,64})\.json$/.exec(n)?.[1] ?? []);
    },
  };
}

let fallback: LivePageStore | null = null;

/** The store to use: the one passed (tests), else the local folder under npm run local, else Cloud Storage. */
export function livePageStoreOf(stores: LivePageStores = {}): LivePageStore {
  if (stores.livePages) return stores.livePages;
  fallback ??= process.env.FIRESTORE_EMULATOR_HOST ? localLivePageStore(join(process.cwd(), ".local", "live-pages")) : gcsLivePageStore();
  return fallback;
}
