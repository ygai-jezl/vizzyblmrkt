import { randomBytes } from "node:crypto";
import { promises as fsp } from "node:fs";
import { dirname, join } from "node:path";
import { applicationDefault, getApps, initializeApp, type App } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import type { Region } from "@/lib/types/tenant";

/**
 * Private storage for pages people built in their own editor (Work task 28, SITES_HOSTING_ENABLED):
 * the only code that reads, writes or deletes their drafts. A draft is one zip of the files YouGrow
 * kept, `p/{tenantId}/{campaignId}/{draftId}.zip`: ids only, never a title. Written once under a new
 * random id and never changed, so a draft is there whole or not at all.
 *
 * No route serves one and nothing public can read them. Behind a seam, as coding sessions'
 * transcripts are (workTranscripts.ts):
 * - in a deployment, one private Cloud Storage bucket a region (SITES_DRAFT_BUCKET_US, _EU, _ASIA),
 *   beside the region's database. A region with no bucket set takes no drafts;
 * - in npm run local, which runs no Storage emulator, a folder: .local/built-pages;
 * - in tests, the fake in src/lib/tenant/testing/fakeBuiltPageStore.ts.
 */

export const DRAFT_BUCKET_ENV: Record<Region, string> = {
  us: "SITES_DRAFT_BUCKET_US",
  eu: "SITES_DRAFT_BUCKET_EU",
  asia: "SITES_DRAFT_BUCKET_ASIA",
};

/** Whose draft it is: the brand, always from the signed-in context or a verified pass, and its idea. */
export interface BuiltPageOwner {
  region: Region;
  tenantId: string;
  campaignId: string;
}

export interface BuiltPageStore {
  /** Whether this copy keeps drafts in the region: its bucket is set (always, for the local folder). */
  ready(region: Region): boolean;
  /** Keep a draft's zip under a new id. Throws when the id is taken. */
  put(owner: BuiltPageOwner, draftId: string, zip: Uint8Array): Promise<void>;
  /** A draft's zip, or null when it isn't there. */
  read(owner: BuiltPageOwner, draftId: string): Promise<Uint8Array | null>;
  /** Delete one draft. One that isn't there is no error. */
  remove(owner: BuiltPageOwner, draftId: string): Promise<void>;
  /** Delete everything kept for an idea. Throws when something couldn't be. */
  removeAll(owner: BuiltPageOwner): Promise<void>;
  /** How many drafts are kept for a brand, in all its ideas. */
  countForBrand(brand: BuiltPageBrand): Promise<number>;
  /** Delete everything kept for a brand. Throws when something couldn't be. */
  removeForBrand(brand: BuiltPageBrand): Promise<void>;
}

export type BuiltPageBrand = Pick<BuiltPageOwner, "region" | "tenantId">;

export interface BuiltPageStores {
  builtPages?: BuiltPageStore;
}

/** The ids are path parts, so each is held to the characters an id has: no dot, no slash. */
const PART = /^[A-Za-z0-9_-]{1,128}$/;
const DRAFT_ID = /^bp_[a-z2-7]{20}$/;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** A new draft's id: bp_ and 20 random characters. */
export function newBuiltDraftId(): string {
  return `bp_${Array.from(randomBytes(20), (b) => BASE32[b % 32]).join("")}`;
}

/**
 * Delete everything in a folder of a bucket. One that is gone already is no error, as when two people
 * delete at once, which the library's own deleteFiles stops at.
 */
export async function emptyFolder(bucket: ReturnType<ReturnType<typeof getStorage>["bucket"]>, prefix: string): Promise<void> {
  const [files] = await bucket.getFiles({ prefix, autoPaginate: true, fields: "items(name),nextPageToken" });
  const left = files.map((f) => f.name);
  await Promise.all(Array.from({ length: Math.min(20, left.length) }, async () => {
    for (let name = left.shift(); name !== undefined; name = left.shift()) await bucket.file(name).delete({ ignoreNotFound: true });
  }));
}

/** The folder everything kept for an idea sits in. */
export function builtPageFolder(owner: Pick<BuiltPageOwner, "tenantId" | "campaignId">): string {
  if (!PART.test(owner.tenantId) || !PART.test(owner.campaignId)) throw new Error("[builtPageStore] bad folder");
  return `p/${owner.tenantId}/${owner.campaignId}/`;
}

/** The folder everything kept for a brand sits in. */
export function builtPageBrandFolder({ tenantId }: Pick<BuiltPageOwner, "tenantId">): string {
  if (!PART.test(tenantId)) throw new Error("[builtPageStore] bad folder");
  return `p/${tenantId}/`;
}

/** A draft's name in storage. */
export function builtPageName(owner: Pick<BuiltPageOwner, "tenantId" | "campaignId">, draftId: string): string {
  if (!DRAFT_ID.test(draftId)) throw new Error("[builtPageStore] bad draft id");
  return `${builtPageFolder(owner)}${draftId}.zip`;
}

/**
 * Which of these buckets aren't in this copy's own project (GOOGLE_CLOUD_PROJECT). A bucket's name is
 * the same whichever project asks for it, and two copies can hold a brand with the same id. So a name
 * copied from another copy's settings would have Delete a brand empty that one's folders and leave this
 * one's. Throws when the project's buckets can't be listed.
 */
export async function bucketsElsewhere(names: readonly string[]): Promise<string[]> {
  const elsewhere: string[] = [];
  for (const name of new Set(names)) {
    const [its] = await getStorage(adminStorageApp()).bucket(name).storage.getBuckets({ prefix: name, project: process.env.GOOGLE_CLOUD_PROJECT });
    if (!its.some((bucket) => bucket.name === name)) elsewhere.push(name);
  }
  return elsewhere;
}

/** The region's bucket, or null when this copy takes no drafts there. */
export function draftBucketFor(region: Region): string | null {
  return (process.env[DRAFT_BUCKET_ENV[region]] ?? "").trim() || null;
}

/** The app Cloud Storage is reached through: the runtime service account, or the emulators' own project. */
export function adminStorageApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  if (process.env.FIRESTORE_EMULATOR_HOST) return initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT ?? "demo-yougrow" });
  return initializeApp({ credential: applicationDefault(), projectId: process.env.GOOGLE_CLOUD_PROJECT });
}

const NOT_FOUND = (err: unknown) => (err as { code?: unknown } | null)?.code === 404;

/** Drafts in each region's own private bucket, through the app's runtime service account. */
export function gcsBuiltPageStore(): BuiltPageStore {
  const bucket = (region: Region) => {
    const name = draftBucketFor(region);
    if (!name) throw new Error("draft_bucket_unset");
    return getStorage(adminStorageApp()).bucket(name);
  };
  return {
    ready: (region) => draftBucketFor(region) !== null,
    async put(owner, draftId, zip) {
      await bucket(owner.region)
        .file(builtPageName(owner, draftId))
        // Create only: a draft never changes once it is there.
        .save(Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength), { resumable: false, contentType: "application/zip", metadata: { cacheControl: "private, no-store" }, preconditionOpts: { ifGenerationMatch: 0 } });
    },
    async read(owner, draftId) {
      try {
        const [bytes] = await bucket(owner.region).file(builtPageName(owner, draftId)).download();
        return bytes;
      } catch (err) {
        if (NOT_FOUND(err)) return null;
        throw err;
      }
    },
    async remove(owner, draftId) {
      await bucket(owner.region).file(builtPageName(owner, draftId)).delete({ ignoreNotFound: true });
    },
    async removeAll(owner) {
      await emptyFolder(bucket(owner.region), builtPageFolder(owner));
    },
    async countForBrand(brand) {
      const [files] = await bucket(brand.region).getFiles({ prefix: builtPageBrandFolder(brand) });
      return files.length;
    },
    async removeForBrand(brand) {
      await emptyFolder(bucket(brand.region), builtPageBrandFolder(brand));
    },
  };
}

/** Drafts in a folder, for npm run local: `<root>/<region>/p/<tenantId>/<campaignId>/<draftId>.zip`. */
export function localBuiltPageStore(root: string): BuiltPageStore {
  const pathOf = (owner: BuiltPageOwner, draftId: string) => join(root, owner.region, builtPageName(owner, draftId));
  return {
    ready: () => true,
    async put(owner, draftId, zip) {
      const path = pathOf(owner, draftId);
      await fsp.mkdir(dirname(path), { recursive: true });
      await fsp.writeFile(path, zip, { flag: "wx" });
    },
    async read(owner, draftId) {
      try {
        return await fsp.readFile(pathOf(owner, draftId));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
    async remove(owner, draftId) {
      await fsp.rm(pathOf(owner, draftId), { force: true });
    },
    async removeAll(owner) {
      await fsp.rm(join(root, owner.region, builtPageFolder(owner)), { recursive: true, force: true });
    },
    async countForBrand(brand) {
      const kept = await fsp.readdir(join(root, brand.region, builtPageBrandFolder(brand)), { recursive: true, withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return [];
        throw err;
      });
      return kept.filter((entry) => entry.isFile()).length;
    },
    async removeForBrand(brand) {
      await fsp.rm(join(root, brand.region, builtPageBrandFolder(brand)), { recursive: true, force: true });
    },
  };
}

let fallback: BuiltPageStore | null = null;

/**
 * The store to use: the one passed (tests), else the local folder under npm run local (it runs the
 * Firestore emulator and no Storage emulator), else Cloud Storage.
 */
export function builtPageStoreOf(stores: BuiltPageStores = {}): BuiltPageStore {
  if (stores.builtPages) return stores.builtPages;
  fallback ??= process.env.FIRESTORE_EMULATOR_HOST ? localBuiltPageStore(join(process.cwd(), ".local", "built-pages")) : gcsBuiltPageStore();
  return fallback;
}
