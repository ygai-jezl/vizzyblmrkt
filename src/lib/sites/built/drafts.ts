import { forTenant, newBuiltDraftId, builtPageStoreOf, type BuiltPageOwner, type BuiltPageStores, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { BuiltPage, BuiltPageDraft } from "@/lib/types/builtPage";
import type { Campaign } from "@/lib/types/campaign";
import type { WorkKeyApp } from "@/lib/work/types";
import { canMakeUploadPass, makeUploadPass, sameHash } from "./pass";
import { packPage, type PageFiles } from "./unpack";

/**
 * An idea's draft of a page built in an editor (Work task 28): the pass that lets one upload in,
 * and the draft it saves. The record (`built_pages`) says what the draft is; its files are one zip
 * in private storage. The zip is written first, under a new name, then the record is pointed at it
 * in one transaction that also uses up the pass, so a draft is there whole or not at all, and a
 * pass saves once however many times it is sent.
 */

export interface BuiltDeps extends BuiltPageStores {
  db?: FirestoreLike;
  now?: () => Date;
}

export function ownerOf(ctx: TenantContext, campaignId: string): BuiltPageOwner {
  return { region: ctx.region, tenantId: ctx.tenantId, campaignId };
}

/** The idea's built page, or null when none was ever asked for. */
export async function getBuiltPage(ctx: TenantContext, campaignId: string, deps: Pick<BuiltDeps, "db"> = {}): Promise<BuiltPage | null> {
  return forTenant(ctx, deps.db).builtPages.getById(campaignId);
}

/** Why no page can be saved for the brand here, whatever the page: nowhere to keep it, or nothing to sign a pass with. */
export function cannotSave(ctx: TenantContext, deps: BuiltPageStores = {}): "no_storage" | "no_pass" | null {
  if (!builtPageStoreOf(deps).ready(ctx.region)) return "no_storage";
  return canMakeUploadPass() ? null : "no_pass";
}

/**
 * A pass for the idea's next upload, for the key that asked. It replaces any pass given before, so
 * only the newest works. The caller has checked the idea is this brand's.
 */
export async function passForDraft(ctx: TenantContext, campaign: Pick<Campaign, "id">, keyId: string, deps: BuiltDeps = {}): Promise<{ pass: string; expiresAt: string; replaces: boolean } | null> {
  const now = deps.now?.() ?? new Date();
  const made = makeUploadPass({ tenantId: ctx.tenantId, campaignId: campaign.id, keyId }, now);
  if (!made) return null;
  const at = now.toISOString();
  const upload = { hash: made.hash, expiresAt: made.expiresAt, keyId };
  const { doc } = await forTenant(ctx, deps.db).builtPages.upsert(
    campaign.id,
    () => ({ campaignId: campaign.id, upload, draft: null, createdAt: at, updatedAt: at }),
    () => ({ upload, updatedAt: at }),
  );
  return { pass: made.pass, expiresAt: made.expiresAt, replaces: Boolean(doc.draft) };
}

/** Whether the pass with this fingerprint may still save the idea's draft. */
export function passStillWorks(page: BuiltPage | null, hash: string, now: Date): boolean {
  return Boolean(page?.upload && sameHash(page.upload.hash, hash) && Date.parse(page.upload.expiresAt) > now.getTime());
}

/** What the checks found in a page, and what they read from the brand to find it. */
export type Checked = Pick<BuiltPageDraft, "title" | "checks" | "checkedAgainst">;

/**
 * Keep the files as the idea's draft and use up the pass. Null when the pass stopped working in the
 * meantime (used by another send, replaced, or its idea deleted): the files just written are then
 * taken away again. The draft it replaces is deleted last; one that can't be is logged, and goes
 * with its idea.
 */
export async function saveDraft(ctx: TenantContext, campaignId: string, o: { hash: string; page: PageFiles; checked: Checked; by: string | null; app: WorkKeyApp | null }, deps: BuiltDeps = {}): Promise<BuiltPageDraft | null> {
  const store = builtPageStoreOf(deps);
  const owner = ownerOf(ctx, campaignId);
  const now = deps.now?.() ?? new Date();
  const draft: BuiltPageDraft = {
    id: newBuiltDraftId(),
    files: [...o.page.files].map(([path, data]) => ({ path, bytes: data.length })),
    bytes: o.page.bytes,
    ...o.checked,
    savedAt: now.toISOString(),
    savedBy: o.by,
    savedWith: o.app,
  };
  await store.put(owner, draft.id, packPage(o.page.files));
  let before: string | null = null;
  let kept: BuiltPage | null;
  try {
    kept = await forTenant(ctx, deps.db).builtPages.claim(campaignId, (current) => {
      // A retried transaction runs this again on the fresher record.
      if (!passStillWorks(current, o.hash, now)) return null;
      before = current.draft?.id ?? null;
      return { upload: null, draft, updatedAt: draft.savedAt };
    });
  } catch (err) {
    // The write may have gone in with its answer lost, so the record is asked. While it can't be
    // read the files stay: a draft with no files would be worse than files with no draft.
    const after = await getBuiltPage(ctx, campaignId, deps).catch(() => undefined);
    if (after?.draft?.id !== draft.id) {
      if (after !== undefined) await dropZip(deps, owner, draft.id);
      throw err;
    }
    kept = after;
  }
  if (!kept) {
    await dropZip(deps, owner, draft.id);
    return null;
  }
  if (before) await dropZip(deps, owner, before);
  return draft;
}

async function dropZip(deps: BuiltDeps, owner: BuiltPageOwner, draftId: string): Promise<void> {
  try {
    await builtPageStoreOf(deps).remove(owner, draftId);
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[built_pages] an old draft wasn't deleted", tenantId: owner.tenantId, campaignId: owner.campaignId, draftId, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
}
