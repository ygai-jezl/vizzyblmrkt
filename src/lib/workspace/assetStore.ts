import { randomUUID } from "node:crypto";
import {
  getApps,
  initializeApp,
  applicationDefault,
  type App,
} from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";

/**
 * Private storage for Idea Board SCREENSHOTS, reusing the org's only private
 * bucket (EMAIL_ASSET_BUCKET — the SA already holds objectCreator/objectViewer).
 *
 * Unlike email hero images (served by the PUBLIC /api/email-asset proxy), these
 * are private: served only through the AUTHENTICATED workspace asset proxy. The
 * object key has FOUR segments (`workspace/{tenantId}/{workspaceId}/{file}`) so it
 * can never be matched by the public email-asset route's 3-segment regex.
 *
 * The stored reference is just the FILENAME; the full key is always reconstructed
 * server-side from the SESSION's tenantId — so a request can only ever reach its
 * own tenant's objects.
 */
function adminApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    return initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT ?? "demo-yougrow" });
  }
  return initializeApp({
    credential: applicationDefault(),
    projectId: process.env.GOOGLE_CLOUD_PROJECT,
  });
}

/** The app the other stores in this bucket open it with. */
export const filesApp = adminApp;

/** Sniffed-mime → file extension. Exported so the brand-logo store shares one mapping. */
export const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
/** File extension → content-type (for serving). Exported alongside EXT. */
export const CONTENT_TYPE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

export const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024; // 8 MB
/** A stored screenshot filename: `<uuid>.<ext>` — no path separators / traversal. */
export const SCREENSHOT_FILENAME = /^[A-Za-z0-9-]+\.(png|jpe?g|webp)$/;

/** A carousel's document. The longest, 20 slides full of photos, comes to 40 million bytes. */
export const MAX_PDF_BYTES = 40 * 1024 * 1024;
/** Its filename. Kept out of the pattern above, which logos and uploads share: they must never take a PDF. */
const PDF_FILENAME = /^[A-Za-z0-9-]+\.pdf$/;
const isStoredName = (filename: string) => SCREENSHOT_FILENAME.test(filename) || PDF_FILENAME.test(filename);

export function isAllowedScreenshotType(mime: string): boolean {
  return ALLOWED_MIME.has(mime);
}

/** Sniff the real image type from magic bytes — never trust the client-declared
 *  content-type. Returns the verified mime, or null if not a PNG/JPEG/WebP. */
export function sniffImageMime(bytes: Buffer): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function keyFor(tenantId: string, workspaceId: string, filename: string): string {
  return `workspace/${tenantId}/${workspaceId}/${filename}`;
}

export type StoreResult =
  | { ok: true; filename: string }
  | { ok: false; reason: "no_asset_bucket" | "store_failed" | "bad_type" | "too_large" };

export async function storeWorkspaceImage(
  tenantId: string,
  workspaceId: string,
  bytes: Buffer,
  mimeType: string,
): Promise<StoreResult> {
  if (bytes.length > MAX_SCREENSHOT_BYTES) return { ok: false, reason: "too_large" };
  // Trust the SNIFFED type, not the client-declared content-type.
  const sniffed = sniffImageMime(bytes);
  if (!sniffed || !isAllowedScreenshotType(mimeType)) return { ok: false, reason: "bad_type" };
  return store(tenantId, workspaceId, `${randomUUID()}.${EXT[sniffed] ?? "png"}`, bytes, sniffed);
}

/** A PDF YouGrow made itself, such as a carousel's. No route takes one from outside. */
export async function storeWorkspacePdf(tenantId: string, workspaceId: string, bytes: Buffer): Promise<StoreResult> {
  if (bytes.length > MAX_PDF_BYTES) return { ok: false, reason: "too_large" };
  if (bytes.toString("latin1", 0, 5) !== "%PDF-") return { ok: false, reason: "bad_type" };
  return store(tenantId, workspaceId, `${randomUUID()}.pdf`, bytes, "application/pdf");
}

async function store(tenantId: string, workspaceId: string, filename: string, bytes: Buffer, contentType: string): Promise<StoreResult> {
  const bucketName = process.env.EMAIL_ASSET_BUCKET;
  if (!bucketName) return { ok: false, reason: "no_asset_bucket" };
  try {
    const file = getStorage(adminApp()).bucket(bucketName).file(keyFor(tenantId, workspaceId, filename));
    await file.save(bytes, {
      contentType,
      resumable: false,
      metadata: { cacheControl: "private, max-age=86400" },
    });
    return { ok: true, filename };
  } catch (err) {
    console.warn("[workspaceAsset] upload failed:", err);
    return { ok: false, reason: "store_failed" };
  }
}

/** One brand's folders in this bucket: its pictures by idea, its programmes' pictures, its brand kit, or its pictures of public pages. */
const BRAND_FOLDER = /^(?:workspace\/|brand\/|waiting-screens\/)?ten_[\w-]+\/$/;

/**
 * Everything one brand has in a folder of this bucket, whatever made it, for Delete a brand
 * (src/lib/brands/delete.ts).
 */
export interface BrandFolderStore {
  /** Whether this copy has somewhere to keep files. */
  ready(): boolean;
  count(folder: string): Promise<number>;
  /** Throws when a file couldn't be deleted. */
  deleteAll(folder: string): Promise<void>;
}

export const brandFolderStore: BrandFolderStore = {
  ready: () => Boolean(process.env.EMAIL_ASSET_BUCKET),
  async count(folder) {
    const [files] = await brandFolder(folder).getFiles({ prefix: folder });
    return files.length;
  },
  async deleteAll(folder) {
    await brandFolder(folder).deleteFiles({ prefix: folder });
  },
};

/** The bucket, once the folder is one brand's and nobody else's. */
function brandFolder(folder: string) {
  if (!BRAND_FOLDER.test(folder)) throw new Error("[assetStore] not one brand's folder");
  const bucketName = process.env.EMAIL_ASSET_BUCKET;
  if (!bucketName) throw new Error("[assetStore] no bucket");
  return getStorage(adminApp()).bucket(bucketName);
}

export interface WorkspaceAsset {
  bytes: Buffer;
  contentType: string;
}

export async function readWorkspaceAsset(
  tenantId: string,
  workspaceId: string,
  filename: string,
): Promise<WorkspaceAsset | null> {
  if (!isStoredName(filename)) return null;
  const bucketName = process.env.EMAIL_ASSET_BUCKET;
  if (!bucketName) return null;
  try {
    const file = getStorage(adminApp()).bucket(bucketName).file(keyFor(tenantId, workspaceId, filename));
    const [bytes] = await file.download();
    const ext = filename.split(".").pop()?.toLowerCase() ?? "";
    return { bytes, contentType: ext === "pdf" ? "application/pdf" : (CONTENT_TYPE[ext] ?? "application/octet-stream") };
  } catch (err) {
    console.warn("[workspaceAsset] read failed:", err);
    return null;
  }
}

export async function deleteWorkspaceAsset(
  tenantId: string,
  workspaceId: string,
  filename: string,
): Promise<void> {
  if (!isStoredName(filename)) return;
  const bucketName = process.env.EMAIL_ASSET_BUCKET;
  if (!bucketName) return;
  try {
    await getStorage(adminApp()).bucket(bucketName).file(keyFor(tenantId, workspaceId, filename)).delete({ ignoreNotFound: true });
  } catch (err) {
    // Best effort, but said: nothing points at the file any more, and it can show a customer's name.
    console.error(`[workspaceAsset] couldn't delete ${filename}, which nothing uses any more:`, err);
  }
}
