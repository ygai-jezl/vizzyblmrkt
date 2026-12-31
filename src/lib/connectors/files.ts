import { changeDataConnection, forTenant, type TenantContext } from "@/lib/tenant";
import type { DataConnection } from "@/lib/types/dataConnection";
import { googleFailure, googleReasons } from "./handlers/searchConsole";
import { givesFiles, type ConnectorManifest } from "./manifest";
import { getConnector, knownConnector } from "./registry";
import { connectorFetch, type ConnectorResponse } from "./safeFetch";
import { connectionToken, outcomePlan, SYSTEM, type ServiceDeps } from "./service";

/**
 * Reading one picked file from Google Drive, for the features that use a file picked in Google's
 * Picker: its details (the data room) and its text (Knowledge). With drive.file, YouGrow reaches
 * only the files a person picked with it, so every call here is about one such file, on the brand's
 * own Google Drive and Slides connection, through the one connector fetch (its hosts, limits,
 * timeout and byte cap).
 *
 * One file's trouble is that file's, never the connection's: Drive's 404 (the file is gone, or this
 * account lost access) and its 403s (no access to this file, or a rate limit) come back as the
 * file's state and are never recorded on the connection's health. Only a sign in Google ended (a
 * 401, or a token the keeper can't renew) marks the connection, as a check would.
 *
 * Asks Drive for the fields it needs and no more: never who a file is shared with by name or
 * address, only whether anyone, anyone with the link, or anyone at an organisation can open it
 * (developers.google.com/workspace/drive/api/reference/rest/v3/files: `permissions` is only
 * filled in when the account can share the file, and not for files in shared drives).
 */

/** A Drive file id, as the Picker gives it. */
export const DRIVE_FILE_ID = /^[A-Za-z0-9_-]{10,200}$/;

/** files.get's fields: the file's own details, and each permission's kind only (no names, no addresses). */
const FIELDS = "id,name,mimeType,webViewLink,modifiedTime,trashed,permissions(type,allowFileDiscovery)";

/**
 * A 403's reasons that mean try again later, not this file refused: Drive's usage limits
 * (dailyLimitExceeded, rateLimitExceeded, userRateLimitExceeded, sharingRateLimitExceeded in
 * developers.google.com/workspace/drive/api/guides/handle-errors), any quota, and the Drive API off
 * on this copy's project.
 */
const LATER_REASONS = /ratelimit|dailyLimit|quota|RESOURCE_EXHAUSTED|SERVICE_DISABLED|accessNotConfigured/i;

const fileUrl = (fileId: string) => `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=${encodeURIComponent(FIELDS)}`;

/** files.export: a Google file's text in one format (developers.google.com/workspace/drive/api/reference/rest/v3/files/export). */
const exportUrl = (fileId: string, as: string) => `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(as)}`;

/**
 * Who can open a file, from its permissions: anyone on the internet can find it (public), anyone
 * with the link (link), anyone at an organisation (domain), or only people added (people). Unknown
 * when Drive doesn't say, as for a file this account can't share.
 */
export const DRIVE_SHARING = ["public", "link", "domain", "people", "unknown"] as const;
export type DriveSharing = (typeof DRIVE_SHARING)[number];

export interface DriveFileMeta {
  fileId: string;
  name: string;
  mimeType: string;
  /** Drive's own address for the file, or null when it gave none. */
  webViewLink: string | null;
  modifiedTime: string | null;
  trashed: boolean;
  sharing: DriveSharing;
}

/**
 * Why a file couldn't be read: gone (Drive can't find it for this account), no_access (Drive
 * refused this file), paused or disconnected (the connection), held (the connection is paused for a
 * while after failed calls or Google asking to slow down, up to an hour, and starts again by
 * itself), off (Google Drive and Slides is off on this copy), later (a rate limit or Google being
 * slow: try again later), busy (our own limits for this connection), signin_ended (Google ended the
 * sign in; the connection says so), vault_unconfigured or signin_unconfigured (this copy is missing
 * its key to seal tokens, or its Google client settings: signing in again won't help), bad_file (an
 * id that isn't one).
 */
export type DriveFileWhy = "gone" | "no_access" | "paused" | "disconnected" | "held" | "off" | "later" | "busy" | "signin_ended" | "vault_unconfigured" | "signin_unconfigured" | "bad_file";
export type DriveFileRead = { ok: true; file: DriveFileMeta } | { ok: false; why: DriveFileWhy };

/** A Google Drive and Slides connection: a files connector, signed in with Google, the brand's own. */
function isFilesConnection(conn: DataConnection): boolean {
  const known = knownConnector(conn.connectorId);
  return !!known && givesFiles(known) && conn.method === "oauth_pkce" && !conn.source;
}

/** Who can open a file, from files.get's `permissions` (kinds only). */
export function sharingOf(permissions: unknown): DriveSharing {
  if (!Array.isArray(permissions)) return "unknown";
  const kinds = permissions.filter((p): p is { type?: unknown; allowFileDiscovery?: unknown } => !!p && typeof p === "object");
  if (kinds.some((p) => p.type === "anyone" && p.allowFileDiscovery === true)) return "public";
  if (kinds.some((p) => p.type === "anyone")) return "link";
  if (kinds.some((p) => p.type === "domain")) return "domain";
  return "people";
}

const ISO = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;

/** A files.get answer as the file's details, or null when it isn't one for this id. */
export function driveFileOf(body: unknown, fileId: string): DriveFileMeta | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.id !== fileId || typeof b.name !== "string" || typeof b.mimeType !== "string") return null;
  const link = typeof b.webViewLink === "string" && b.webViewLink.startsWith("https://") ? b.webViewLink : null;
  const modified = typeof b.modifiedTime === "string" && ISO.test(b.modifiedTime) && b.modifiedTime.length <= 40 ? b.modifiedTime : null;
  return { fileId, name: b.name.slice(0, 500), mimeType: b.mimeType.slice(0, 200), webViewLink: link, modifiedTime: modified, trashed: b.trashed === true, sharing: sharingOf(b.permissions) };
}

/** The brand's Google Drive and Slides connections this person signed in to, connected and not paused: the ones they may pick with. */
export interface OwnFilesConnection {
  id: string;
  /** The signer's own Google address (they are the person asking), or the connector's name. */
  label: string;
  /** Only when paused ones were asked for ({ paused: true }): whether this one is paused. */
  paused?: boolean;
}

/**
 * The brand's files connections a person signed in to, connected, not paused, and on now. With
 * `{ paused: true }` their paused ones are listed too, each saying whether it is paused, so a caller
 * can tell "yours, but paused" from "not yours". Left out, the list is exactly as before.
 */
export async function ownFilesConnections(ctx: TenantContext, uid: string, deps: Pick<ServiceDeps, "db"> = {}, opts: { paused?: boolean } = {}): Promise<OwnFilesConnection[]> {
  if (!uid) return [];
  const rows = await forTenant(ctx, deps.db).dataConnections.find({ limit: 200 });
  return rows
    .filter((c) => isFilesConnection(c) && c.status === "connected" && (opts.paused || !c.pausedAt) && c.ownerUid === uid && getConnector(c.connectorId) !== null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((c) => (opts.paused ? { id: c.id, label: c.label, paused: !!c.pausedAt } : { id: c.id, label: c.label }));
}

/**
 * The ids of the brand's files connections that are connected, paused or not: a file read through
 * any other came from a Google account that is disconnected now.
 */
export async function connectedFilesConnectionIds(ctx: TenantContext, deps: Pick<ServiceDeps, "db"> = {}): Promise<string[]> {
  const rows = await forTenant(ctx, deps.db).dataConnections.find({ limit: 200 });
  return rows.filter((c) => isFilesConnection(c) && c.status === "connected").map((c) => c.id);
}

type Opened = { ok: true; conn: DataConnection; manifest: ConnectorManifest; token: string } | { ok: false; why: DriveFileWhy };

/** The connection and a fresh token for a call on one of its files, or why not. A token the keeper can't renew is recorded on the connection, as a check records it. */
async function opened(ctx: TenantContext, connectionId: string, by: string, deps: ServiceDeps): Promise<Opened> {
  const conn = await forTenant(ctx, deps.db).dataConnections.getById(connectionId);
  if (!conn || !isFilesConnection(conn) || conn.status !== "connected") return { ok: false, why: "disconnected" };
  const manifest = getConnector(conn.connectorId);
  if (!manifest) return { ok: false, why: "off" };
  if (conn.pausedAt) return { ok: false, why: "paused" };
  const now = deps.now ?? new Date();
  // Paused for a while after failures (not by an admin): it starts again by itself.
  if (conn.health.pausedUntil && Date.parse(conn.health.pausedUntil) > now.getTime()) return { ok: false, why: "held" };
  const kept = await connectionToken(ctx, conn, manifest, by, deps);
  if (kept.ok) return { ok: true, conn, manifest, token: kept.token };
  if (!kept.recorded) {
    await changeDataConnection(ctx, conn.id, (cur) => outcomePlan(cur, { ok: false, code: kept.code, retryAfterSec: kept.retryAfterSec }, SYSTEM, now, null), deps.db);
  }
  if (kept.code === "busy") return { ok: false, why: "busy" };
  if (kept.code === "disconnected") return { ok: false, why: "disconnected" };
  if (kept.code === "paused") return { ok: false, why: "paused" };
  // This copy's own settings are incomplete: the connectors' own reasons, never "sign in again".
  if (kept.code === "vault_unconfigured" || kept.code === "signin_unconfigured") return { ok: false, why: kept.code };
  if (kept.code === "signin_refused" || kept.code === "secret_unopenable") return { ok: false, why: "signin_ended" };
  return { ok: false, why: "later" };
}

/**
 * Why a call on one file failed, from Drive's answer: the file's own trouble, or the connection's
 * sign in, which only a sign in Google ended marks (recorded on the connection, as a check would).
 */
async function fileFailure(ctx: TenantContext, conn: DataConnection, res: Extract<ConnectorResponse, { ok: false }>, deps: ServiceDeps): Promise<DriveFileWhy> {
  if (res.code === "busy") return "busy";
  if (res.code === "paused") return "paused";
  // Drive's 404: the file is gone, or this account can no longer open it. The file's, not the connection's.
  if (res.status === 404) return "gone";
  const failed = googleFailure(res);
  if (failed.code === "signin_refused") {
    // Google ended the sign in: the connection says so, as a check would.
    const now = deps.now ?? new Date();
    await changeDataConnection(ctx, conn.id, (cur) => outcomePlan(cur, failed, SYSTEM, now, null), deps.db);
    return "signin_ended";
  }
  // A 403 that isn't a usage limit (a rate limit, the project's daily limit or a quota) or the
  // Drive API being off on this copy: this file is refused.
  if (res.status === 403 && !googleReasons(res.body).some((r) => LATER_REASONS.test(r))) return "no_access";
  return "later";
}

/**
 * One picked file's details from Drive (files.get), on the brand's own Google Drive and Slides
 * connection: its name, kind, link, edit date, whether it is in the trash, and who can open it.
 * `by` is who asked, for the connection's activity if Google ended its sign in. Never throws.
 */
export async function pickedFileMeta(ctx: TenantContext, connectionId: string, fileId: string, by: string, deps: ServiceDeps = {}): Promise<DriveFileRead> {
  if (!DRIVE_FILE_ID.test(fileId)) return { ok: false, why: "bad_file" };
  const o = await opened(ctx, connectionId, by, deps);
  if (!o.ok) return o;
  const res = await connectorFetch({ manifest: o.manifest, connection: o.conn, url: fileUrl(fileId), method: "GET", token: o.token }, deps);
  if (res.ok) {
    const file = driveFileOf(res.body, fileId);
    return file ? { ok: true, file } : { ok: false, why: "later" };
  }
  return { ok: false, why: await fileFailure(ctx, o.conn, res, deps) };
}

/**
 * How each Google file is read as text with files.export: a Doc as Markdown, so its headings come
 * too; a Slides deck as plain text, each slide's text; a Sheet as CSV, which Google gives for the
 * first sheet only (developers.google.com/workspace/drive/api/guides/ref-export-formats). Other
 * files aren't read yet.
 */
export const DRIVE_TEXT_EXPORTS: Readonly<Record<string, string>> = {
  "application/vnd.google-apps.document": "text/markdown",
  "application/vnd.google-apps.presentation": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
};

/** A Google Doc's plain text: what a Doc falls back to when its Markdown is over the cap. */
const DOC_PLAIN = "text/plain";

/**
 * Why a file's text couldn't be read: the file reasons above, or not_google_file (not a Doc, Slides
 * deck or Sheet), too_large (more text than one call reads: the connector's byte cap, 512 KB, or
 * Google's own export limit), empty (no text in it).
 */
export type DriveExportWhy = DriveFileWhy | "not_google_file" | "too_large" | "empty";
export type DriveExportRead = { ok: true; text: string; as: string } | { ok: false; why: DriveExportWhy };

/** A body read as text, as JSON when it is some, else null. */
function jsonOf(body: unknown): unknown {
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

/** Google's 403 for a file too large to export (developers.google.com/workspace/drive/api/guides/handle-errors). */
const TOO_LARGE_REASON = /exportSizeLimitExceeded/i;

/**
 * A Doc's Markdown without its pictures: Google writes each one into the Markdown as a data address
 * (a reference line `[image1]: <data:image/png;base64,...>`, used as `![][image1]`), which is no
 * text to read and can be most of a file's size.
 */
export function withoutInlineImages(md: string): string {
  return md
    .replace(/^[ \t]*\[[^\]\n]{1,200}\]:[ \t]*<?data:[^\s>]*>?[ \t]*$/gim, "")
    .replace(/!\[[^\]\n]{0,500}\]\[[^\]\n]{1,200}\]/g, "")
    // An address can hold a pair of brackets (a drawing's "rotate(45)"), never an open one.
    .replace(/!\[[^\]\n]{0,500}\]\(<?data:[^()\s>]*(?:\([^()\s>]*\)[^()\s>]*)*>?\)/g, "")
    .replace(/\n{3,}/g, "\n\n");
}

/**
 * One picked file's text from Drive (files.export), on the brand's own Google Drive and Slides
 * connection, for a Google Doc, Slides deck or Sheet (`mimeType`, as Drive described the file). The
 * connector's byte cap (512 KB) is the most read from one file: a Doc whose Markdown is over it is
 * read again as plain text, without its headings' marks, before it counts as too large. `by` is who
 * asked, for the connection's activity if Google ended its sign in. Never throws.
 */
export async function exportPickedFile(ctx: TenantContext, connectionId: string, fileId: string, mimeType: string, by: string, deps: ServiceDeps = {}): Promise<DriveExportRead> {
  if (!DRIVE_FILE_ID.test(fileId)) return { ok: false, why: "bad_file" };
  const first = DRIVE_TEXT_EXPORTS[mimeType];
  if (!first) return { ok: false, why: "not_google_file" };
  const o = await opened(ctx, connectionId, by, deps);
  if (!o.ok) return o;
  const tries = first === "text/markdown" ? [first, DOC_PLAIN] : [first];
  for (const as of tries) {
    const res = await connectorFetch({ manifest: o.manifest, connection: o.conn, url: exportUrl(fileId, as), method: "GET", token: o.token, accept: as, text: {} }, deps);
    if (res.ok) {
      const raw = (typeof res.body === "string" ? res.body : "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
      const text = (as === "text/markdown" ? withoutInlineImages(raw) : raw).trim();
      return text ? { ok: true, text, as } : { ok: false, why: "empty" };
    }
    // Read as text, a failure's body is Google's JSON error as text.
    const failed = { ...res, body: jsonOf(res.body) };
    const tooLarge = res.code === "body_too_large" || (res.status === 403 && googleReasons(failed.body).some((r) => TOO_LARGE_REASON.test(r)));
    if (!tooLarge) return { ok: false, why: await fileFailure(ctx, o.conn, failed, deps) };
  }
  return { ok: false, why: "too_large" };
}
