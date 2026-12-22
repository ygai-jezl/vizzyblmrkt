import { randomUUID } from "node:crypto";
import { forTenant } from "./repository";
import { getTenantById } from "./registry";
import { claimTenantNewsletter } from "./control";
import type { FirestoreLike, TenantContext } from "./types";
import type { NewsletterSettings, Workspace } from "@/lib/types/workspace";

/**
 * The brand's one newsletter (Work task 57, NEWSLETTER_ONE_PER_BRAND_ENABLED; the caller checks the
 * switch). The newsletter is a programme of the kind "newsletter", and the brand's `newsletterId`
 * names it. That pointer is the truth: it is set in a transaction only while unset or naming a
 * programme that is gone (deleted or archived), so a brand never has two, even with two clicks at
 * once. The tenant id always comes from ctx.
 */

/** Programme ids start with a slug of the name (src/lib/admin/workspaces.ts does the same). */
function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "newsletter"
  );
}

interface NewsletterRead {
  /** The live newsletter, or null. */
  newsletter: Workspace | null;
  /** What the brand's pointer says now, even when it names a programme that is gone. */
  pointer: string | null;
  /** False when ctx names no brand. */
  brand: boolean;
}

async function readNewsletter(ctx: TenantContext, db?: FirestoreLike): Promise<NewsletterRead> {
  const tenant = await getTenantById(ctx.tenantId, db);
  if (!tenant) return { newsletter: null, pointer: null, brand: false };
  const pointer = tenant.newsletterId ?? null;
  if (!pointer) return { newsletter: null, pointer, brand: true };
  const ws = await forTenant(ctx, db).workspaces.getById(pointer);
  return { newsletter: ws && !ws.archivedAt ? ws : null, pointer, brand: true };
}

/** The brand's newsletter, or null while it has none (or it was deleted or archived). */
export async function getBrandNewsletter(ctx: TenantContext, db?: FirestoreLike): Promise<Workspace | null> {
  return (await readNewsletter(ctx, db)).newsletter;
}

export type MakeNewsletterInput = { kind: "new"; name: string } | { kind: "pick"; workspaceId: string };

export type MakeNewsletterResult =
  | { ok: true; newsletter: Workspace }
  | { ok: false; error: "newsletter_exists"; newsletter: Workspace }
  | { ok: false; error: "programme_not_found" | "brand_not_found" | "newsletter_changed" };

/**
 * Make the brand's newsletter: a new programme of the newsletter kind, or an existing programme
 * turned into it. Refused with `newsletter_exists` (and the one there is) when the brand has one,
 * including when another call made it a moment ago. `newsletter_changed` is the rare case where the
 * other call's newsletter can't be read yet: reading again shows it.
 */
export async function makeBrandNewsletter(
  ctx: TenantContext,
  input: MakeNewsletterInput,
  opts: { db?: FirestoreLike; now?: string } = {},
): Promise<MakeNewsletterResult> {
  const db = opts.db;
  const repo = forTenant(ctx, db);
  const now = opts.now ?? new Date().toISOString();
  const before = await readNewsletter(ctx, db);
  if (!before.brand) return { ok: false, error: "brand_not_found" };
  if (before.newsletter) return { ok: false, error: "newsletter_exists", newsletter: before.newsletter };

  const lost = async (): Promise<MakeNewsletterResult> => {
    const winner = await getBrandNewsletter(ctx, db);
    return winner ? { ok: false, error: "newsletter_exists", newsletter: winner } : { ok: false, error: "newsletter_changed" };
  };

  if (input.kind === "pick") {
    const ws = await repo.workspaces.getById(input.workspaceId);
    if (!ws || ws.archivedAt) return { ok: false, error: "programme_not_found" };
    const claimed = await claimTenantNewsletter(ctx.tenantId, ws.id, before.pointer, db);
    if (!claimed) return { ok: false, error: "brand_not_found" };
    if (!claimed.set) return lost();
    await repo.workspaces.update(ws.id, { kind: "newsletter", newsletter: ws.newsletter ?? {}, updatedAt: now });
    await settleOld(ctx, before.pointer, ws.id, now, db);
    return { ok: true, newsletter: { ...ws, kind: "newsletter", newsletter: ws.newsletter ?? {}, updatedAt: now } };
  }

  const name = input.name.trim().slice(0, 120);
  if (!name) return { ok: false, error: "programme_not_found" };
  const id = `${slugify(name)}-${randomUUID().slice(0, 6)}`;
  // The pointer first, so a call that loses the race leaves no stray programme behind.
  const claimed = await claimTenantNewsletter(ctx.tenantId, id, before.pointer, db);
  if (!claimed) return { ok: false, error: "brand_not_found" };
  if (!claimed.set) return lost();
  const fields = {
    name,
    description: null,
    topics: [],
    defaultTags: [],
    templateGroups: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    kind: "newsletter" as const,
    newsletter: {},
  };
  try {
    await repo.workspaces.create(id, fields);
  } catch (err) {
    // Give the pointer back, so the next try isn't refused by a newsletter that was never made.
    await claimTenantNewsletter(ctx.tenantId, before.pointer, id, db).catch(() => null);
    throw err;
  }
  await settleOld(ctx, before.pointer, id, now, db);
  return { ok: true, newsletter: { id, tenantId: ctx.tenantId, ...fields } };
}

/** A programme the pointer named before, archived since, goes back to being a programme. */
async function settleOld(ctx: TenantContext, oldId: string | null, newId: string, now: string, db?: FirestoreLike): Promise<void> {
  if (!oldId || oldId === newId) return;
  const repo = forTenant(ctx, db);
  const old = await repo.workspaces.getById(oldId);
  if (old && old.kind === "newsletter") await repo.workspaces.update(oldId, { kind: "programme", updatedAt: now });
}

export type SaveNewsletterResult = { ok: true; newsletter: Workspace } | { ok: false; error: "not_newsletter" };

/**
 * Save the newsletter's name and Settings. The caller has checked every launch and product id is
 * the brand's own. Refused when `workspaceId` isn't the brand's live newsletter.
 */
export async function saveNewsletterSettings(
  ctx: TenantContext,
  workspaceId: string,
  change: { name?: string; settings: NewsletterSettings },
  by: { userId: string | null; now?: string },
  db?: FirestoreLike,
): Promise<SaveNewsletterResult> {
  const { newsletter } = await readNewsletter(ctx, db);
  if (!newsletter || newsletter.id !== workspaceId) return { ok: false, error: "not_newsletter" };
  const now = by.now ?? new Date().toISOString();
  const { updatedBy: _by, updatedAt: _at, ...chosen } = change.settings;
  const settings: NewsletterSettings = { ...chosen, updatedAt: now, ...(by.userId ? { updatedBy: by.userId } : {}) };
  const name = change.name?.trim().slice(0, 120);
  const saved = await forTenant(ctx, db).workspaces.claim(workspaceId, (current) =>
    current.archivedAt ? null : { newsletter: settings, kind: "newsletter", updatedAt: now, ...(name ? { name } : {}) },
  );
  return saved ? { ok: true, newsletter: saved } : { ok: false, error: "not_newsletter" };
}
