import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { brandAssetPublicUrl } from "@/lib/content/brandKit";
import { readImageSize, stripImageMetadata } from "@/lib/email/imageSize";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant } from "@/lib/tenant";
import { deleteBrandAssetBytes, storeBrandAsset } from "@/lib/tenant/brandAssetStore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { readWorkspaceAsset, sniffImageMime } from "@/lib/workspace/assetStore";
import { PAGE_PICTURE_LIMITS, type PagePictureChoice } from "../blocks/pictures";
import { pictureIdsOf } from "../blocks/schema";
import { isSitesFullEditorEnabled } from "../flags";
import { PAGE_PICTURE_WORDS as W } from "../words";
import { sitePageVersionId } from "@/lib/types/sitePage";

/**
 * An idea page's pictures (SITES_FULL_EDITOR_ENABLED): the brand's own, kept as brand assets of the
 * kind `page` and served publicly, since a page shows them to everyone. Members may look; only
 * admins add, copy from Images or delete. Gate: origin, switch (503 while off), sign-in, role,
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

/** The brand's page pictures, newest first, on the (tenantId, category, createdAt) index brand_assets already has. */
async function listPictures(ctx: TenantContext, deps: PictureAdminDeps): Promise<BrandAsset[]> {
  return forTenant(ctx, deps.db).brandAssets.find({ where: [["category", "==", "page"]], orderBy: [["createdAt", "desc"]], limit: PAGE_PICTURE_LIMITS.count });
}

/** GET: the brand's page pictures. Members may look. */
export async function handleListPagePictures(req: Request, deps: PictureAdminDeps = {}): Promise<Response> {
  const g = await gate(req, false);
  if (!g.ok) return g.response;
  let rows: BrandAsset[] = [];
  try {
    rows = await listPictures(g.ctx, deps);
  } catch (err) {
    console.error("[sites] page pictures list failed (index building?)", err);
  }
  return json(200, { pictures: rows.map(pictureChoice) });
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

  // The cap from one index-free read; a read that fails skips it rather than blocking.
  let count: number | null = null;
  try {
    count = (await forTenant(ctx, deps.db).brandAssets.find({ where: [["category", "==", "page"]], limit: PAGE_PICTURE_LIMITS.count + 1 })).length;
  } catch {
    count = null;
  }
  if (count !== null && count >= PAGE_PICTURE_LIMITS.count) return refuse(409, "limit_reached", W.limit);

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

const FromImageSchema = z.object({ imageId: z.string().min(1).max(128) }).strict();

/**
 * POST: copy one of the brand's own Images (by id) into its page pictures, stripped, so it can be
 * shown in public. The image in Images stays as it was, private. Admins only.
 */
export async function handleCopyImageToPagePictures(req: Request, deps: PictureAdminDeps = {}): Promise<Response> {
  const g = await gate(req, true);
  if (!g.ok) return g.response;
  const parsed = FromImageSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return refuse(400, "invalid_input");
  const image = await forTenant(g.ctx, deps.db).imageAssets.getById(parsed.data.imageId).catch(() => null);
  if (!image) return refuse(404, "not_found");
  const asset = await readWorkspaceAsset(g.ctx.tenantId, image.workspaceId, image.filename);
  if (!asset) return refuse(404, "image_gone", W.imageGone);
  return addPicture(g.ctx, asset.bytes, pictureTitle(image.title, "Image"), deps);
}

/** Whether any of the brand's page drafts or live versions holds the picture. */
export async function pictureInUse(ctx: TenantContext, pictureId: string, deps: PictureAdminDeps = {}): Promise<boolean> {
  const repo = forTenant(ctx, deps.db);
  const pages = await repo.sitePages.find({ limit: 1000 });
  for (const page of pages) {
    if (pictureIdsOf(page.draft).includes(pictureId)) return true;
    if (!page.liveVersion) continue;
    const live = await repo.sitePageVersions.getById(sitePageVersionId(page.campaignId, page.liveVersion));
    if (live && pictureIdsOf(live.draft).includes(pictureId)) return true;
  }
  return false;
}

/** DELETE: a page picture, row then bytes. Refused while a page draft or live version uses it. Admins only. */
export async function handleDeletePagePicture(req: Request, id: string, deps: PictureAdminDeps = {}): Promise<Response> {
  const g = await gate(req, true);
  if (!g.ok) return g.response;
  const repo = forTenant(g.ctx, deps.db);
  const row = await repo.brandAssets.getById(id).catch(() => null);
  if (!row || row.category !== "page") return refuse(404, "not_found");
  if (await pictureInUse(g.ctx, id, deps)) return refuse(409, "picture_in_use", W.inUse);
  await repo.brandAssets.delete(id);
  await deleteBrandAssetBytes(g.ctx.tenantId, "page", row.filename);
  return json(200, { ok: true });
}
