import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { brandAssetPublicUrl } from "@/lib/content/brandKit";
import { readImageSize, stripImageMetadata } from "@/lib/email/imageSize";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant } from "@/lib/tenant";
import { deleteBrandAssetBytes, removeBrandAssetBytes, storeBrandAsset } from "@/lib/tenant/brandAssetStore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { sniffImageMime } from "@/lib/workspace/assetStore";
import { PAGE_PICTURE_LIMITS, type PagePictureChoice } from "../blocks/pictures";
import { pictureIdsOf } from "../blocks/schema";
import { isSitesFullEditorEnabled } from "../flags";
import { PAGE_PICTURE_WORDS as W } from "../words";
import { sitePageVersionId } from "@/lib/types/sitePage";

/**
 * An idea page's pictures (SITES_FULL_EDITOR_ENABLED): the brand's own, kept as brand assets of the
 * kind `page` and served publicly, since a page shows them to everyone. Members may look; only
 * admins add or delete. A copy from the brand's Images is made in the browser and arrives as an
 * upload, so it is turned the right way up and made smaller like any other. Gate: origin, switch
 * (503 while off), sign-in, role,
 * then input. Every picture is a still PNG, JPEG or WebP by its bytes, stored without its
 * metadata (EXIF, GPS, XMP, text chunks), with its pixel size, and the brand keeps at most
 * PAGE_PICTURE_LIMITS.count. A picture a page draft or a live version uses can't be deleted.
 */

export interface PictureAdminDeps {
  db?: FirestoreLike;
}

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (status: number, error: string, message?: string) => json(status, message ? { error, message } : { error });

type Gate = { ok: true; ctx: TenantContext } | { ok: false; response: Response };

async function gate(req: Request, write: boolean): Promise<Gate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSitesFullEditorEnabled()) return { ok: false, response: refuse(503, "page_pictures_disabled") };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: refuse(401, "unauthorized") };
  if (write && ctx.role !== "admin") return { ok: false, response: refuse(403, "forbidden") };
  return { ok: true, ctx };
}

/** A page picture as the picker lists it, with its public address. */
export function pictureChoice(row: BrandAsset): PagePictureChoice {
  return {
    id: row.id,
    title: row.title,
    src: brandAssetPublicUrl(row.tenantId, "page", row.filename),
    width: row.width ?? 0,
    height: row.height ?? 0,
    byteSize: row.byteSize,
    createdAt: row.createdAt,
  };
}

/**
 * How many the list shows: past the cap, so any extras (two uploads at the same moment can pass
 * it) can still be seen and deleted.
 */
export const PAGE_PICTURES_LISTED = 100;

/** The brand's page pictures, newest first, on the (tenantId, category, createdAt) index brand_assets already has. */
async function listPictures(ctx: TenantContext, deps: PictureAdminDeps): Promise<BrandAsset[]> {
  return forTenant(ctx, deps.db).brandAssets.find({ where: [["category", "==", "page"]], orderBy: [["createdAt", "desc"]], limit: PAGE_PICTURES_LISTED });
}

/** GET: the brand's page pictures. Members may look. */
export async function handleListPagePictures(req: Request, deps: PictureAdminDeps = {}): Promise<Response> {
  const g = await gate(req, false);
  if (!g.ok) return g.response;
  try {
    const rows = await listPictures(g.ctx, deps);
    return json(200, { pictures: rows.map(pictureChoice) });
  } catch (err) {
    // Never an empty list: that would read as "no page pictures yet" to a brand that has some.
    console.error("[sites] page pictures list failed (index building?)", err);
    return json(502, { error: "list_failed" });
  }
}

/** The name a picture is listed by: the file's name without its path or extension. */
function pictureTitle(name: unknown, fallback: string): string {
  const base = (typeof name === "string" ? name : "").split(/[/\\]/).pop() ?? "";
  return base.replace(/\.[^.]*$/, "").trim().slice(0, 200) || fallback;
}

/**
 * A picture's bytes made ready and kept: a still PNG, JPEG or WebP by its bytes, within the size
 * and pixel limits, stripped of its metadata, under the brand's count, then stored and recorded.
 */
async function addPicture(ctx: TenantContext, bytes: Buffer, title: string, deps: PictureAdminDeps): Promise<Response> {
  if (bytes.length > PAGE_PICTURE_LIMITS.bytes) return refuse(413, "too_large", W.tooLarge);
  const sniffed = sniffImageMime(bytes);
  if (!sniffed) return refuse(400, "bad_type", W.badType);
  const stripped = stripImageMetadata(bytes);
  const clean = stripped ? Buffer.from(stripped) : null;
  const size = clean ? readImageSize(clean) : null;
  if (!clean || !size) return refuse(400, "bad_type", W.cantRead);
  if (size.width > PAGE_PICTURE_LIMITS.width || size.height > PAGE_PICTURE_LIMITS.height) return refuse(400, "bad_size", W.badSize);

  // The cap from one index-free read; a read that fails adds nothing, so the cap always holds.
  let count: number;
  try {
    count = (await forTenant(ctx, deps.db).brandAssets.find({ where: [["category", "==", "page"]], limit: PAGE_PICTURE_LIMITS.count + 1 })).length;
  } catch (err) {
    console.error("[sites] page picture count failed", err);
    return refuse(502, "count_failed", W.failed);
  }
  if (count >= PAGE_PICTURE_LIMITS.count) return refuse(409, "limit_reached", W.limit);

  const stored = await storeBrandAsset(ctx.tenantId, "page", clean, sniffed);
  if (!stored.ok) return refuse(stored.reason === "no_asset_bucket" ? 503 : 502, stored.reason, W.failed);
  const id = randomUUID();
  try {
    const row = await forTenant(ctx, deps.db).brandAssets.create(id, {
      category: "page",
      filename: stored.filename,
      mimeType: stored.mimeType,
      title,
      byteSize: clean.length,
      width: size.width,
      height: size.height,
      createdAt: new Date().toISOString(),
    });
    return json(201, { picture: pictureChoice(row) });
  } catch (err) {
    console.warn("[sites] page picture record failed:", err);
    await deleteBrandAssetBytes(ctx.tenantId, "page", stored.filename);
    return refuse(502, "record_failed", W.failed);
  }
}

/** POST: upload a picture (`file` in FormData). Admins only. */
export async function handleUploadPagePicture(req: Request, deps: PictureAdminDeps = {}): Promise<Response> {
  const g = await gate(req, true);
  if (!g.ok) return g.response;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || !(file instanceof File) || file.size === 0) return refuse(400, "invalid_input");
  if (file.size > PAGE_PICTURE_LIMITS.bytes) return refuse(413, "too_large", W.tooLarge);
  return addPicture(g.ctx, Buffer.from(await file.arrayBuffer()), pictureTitle(file.name, "Page picture"), deps);
}

/** The idea whose page draft or live version holds the picture, or null when none does. */
export async function pictureInUse(ctx: TenantContext, pictureId: string, deps: PictureAdminDeps = {}): Promise<string | null> {
  const repo = forTenant(ctx, deps.db);
  const pages = await repo.sitePages.find({ limit: 1000 });
  for (const page of pages) {
    if (pictureIdsOf(page.draft).includes(pictureId)) return page.campaignId;
    if (!page.liveVersion) continue;
    const live = await repo.sitePageVersions.getById(sitePageVersionId(page.campaignId, page.liveVersion));
    if (live && pictureIdsOf(live.draft).includes(pictureId)) return page.campaignId;
  }
  return null;
}

/**
 * DELETE: a page picture, bytes then row, so a delete that fails never leaves the picture public
 * with nothing to delete it by. Refused while a page draft or live version uses it, naming the
 * idea, since every idea's picker lists the brand's pictures. Admins only.
 */
export async function handleDeletePagePicture(req: Request, id: string, deps: PictureAdminDeps = {}): Promise<Response> {
  const g = await gate(req, true);
  if (!g.ok) return g.response;
  const repo = forTenant(g.ctx, deps.db);
  const read = await repo.brandAssets.getById(id).then(
    (row) => ({ row }),
    () => null,
  );
  // A read that failed is never answered as "not there": the picture may well be.
  if (!read) return refuse(502, "delete_failed", W.deleteFailed);
  const row = read.row;
  if (!row || row.category !== "page") return refuse(404, "not_found");
  const usedBy = await pictureInUse(g.ctx, id, deps).catch(() => undefined);
  // A check that couldn't run deletes nothing.
  if (usedBy === undefined) return refuse(502, "delete_failed", W.deleteFailed);
  if (usedBy !== null) {
    const idea = await repo.campaigns.getById(usedBy).catch(() => null);
    return refuse(409, "picture_in_use", idea?.waitlistName ? W.inUseOn(idea.waitlistName) : W.inUse);
  }
  if (!(await removeBrandAssetBytes(g.ctx.tenantId, "page", row.filename))) return refuse(502, "delete_failed", W.deleteFailed);
  try {
    await repo.brandAssets.delete(id);
  } catch (err) {
    console.error("[sites] page picture row delete failed", err);
    return refuse(502, "delete_failed", W.deleteFailed);
  }
  return json(200, { ok: true });
}
