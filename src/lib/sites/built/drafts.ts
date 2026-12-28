import { clearLivePage, forTenant, newBuiltDraftId, builtPageStoreOf, type BuiltPageOwner, type BuiltPageStores, type LiveDeps, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { BuiltPage, BuiltPageCheckResult, BuiltPageDraft } from "@/lib/types/builtPage";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import type { WorkKeyApp } from "@/lib/work/types";
import type { WorkKey } from "@/lib/work/keys/types";
import { signInEnding, workKeyAppLabel } from "@/lib/work/keys/types";
import { isSitesMoreEditorsEnabled } from "../flags";
import { checkFacts } from "./brand";
import { checkBuiltPage, factsFingerprint } from "./checks";
import { canMakeUploadPass, makeUploadPass, sameHash } from "./pass";
import { takeRoom } from "./room";
import { packPage, unpackPage, type PageFiles } from "./unpack";
import { sizeWords } from "./words";

/**
 * An idea's draft of a page built in an editor (Work task 28): the pass that lets one upload in,
 * and the draft it saves. The record (`built_pages`) says what the draft is; its files are one zip
 * in private storage. The zip is written first, under a new name, then the record is pointed at it
 * in one transaction that also uses up the pass, so a draft is there whole or not at all, and a
 * pass saves once however many times it is sent.
 */

export interface BuiltDeps extends BuiltPageStores, LiveDeps {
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
 * Whether the idea was deleted while something was being kept for it: asked after the write, as
 * deleting an idea clears its built page once more after the idea itself is gone (launchDeletion.ts).
 * So one of the two always sees the other, and nothing is left behind. While it can't be read, what
 * was written stays.
 */
export async function ideaGone(ctx: TenantContext, campaignId: string, deps: BuiltDeps): Promise<boolean> {
  const idea = await forTenant(ctx, deps.db).campaigns.getById(campaignId).catch(() => undefined);
  if (idea !== null) return false;
  try {
    await clearLivePage(ctx, campaignId, deps);
    const store = builtPageStoreOf(deps);
    if (store.ready(ctx.region)) await store.removeAll(ownerOf(ctx, campaignId));
    // The deletion may be clearing it at this moment too: one that is gone already is fine.
    await forTenant(ctx, deps.db).builtPages.deleteWhere([["campaignId", "==", campaignId]]);
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[built_pages] a deleted idea's page wasn't cleared", tenantId: ctx.tenantId, campaignId, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
  return true;
}

/**
 * A pass for the idea's next upload, for the key that asked. It replaces any pass given before, so
 * only the newest works. The caller has checked the idea is this brand's.
 */
export async function passForDraft(ctx: TenantContext, campaign: Pick<Campaign, "id">, key: Pick<WorkKey, "id" | "signIn">, deps: BuiltDeps = {}): Promise<{ pass: string; expiresAt: string; replaces: boolean } | "no_pass" | "idea_missing"> {
  const now = deps.now?.() ?? new Date();
  const made = makeUploadPass({ tenantId: ctx.tenantId, campaignId: campaign.id, keyId: key.id, ending: signInEnding(key, "sites") }, now);
  if (!made) return "no_pass";
  const at = now.toISOString();
  const upload = { hash: made.hash, expiresAt: made.expiresAt, keyId: key.id };
  const { doc } = await forTenant(ctx, deps.db)
    .builtPages.upsert(
      campaign.id,
      () => ({ campaignId: campaign.id, upload, draft: null, createdAt: at, updatedAt: at }),
      () => ({ upload, updatedAt: at }),
    )
    .catch(async (err: unknown) => {
      // It may be there all the same, with its answer lost, for an idea that has gone.
      await ideaGone(ctx, campaign.id, deps);
      throw err;
    });
  if (await ideaGone(ctx, campaign.id, deps)) return "idea_missing";
  return { pass: made.pass, expiresAt: made.expiresAt, replaces: Boolean(doc.draft) };
}

/** Whether the pass with this fingerprint may still save the idea's draft. */
export function passStillWorks(page: BuiltPage | null, hash: string, now: Date): boolean {
  return Boolean(page?.upload && sameHash(page.upload.hash, hash) && Date.parse(page.upload.expiresAt) > now.getTime());
}

/** What the checks found in a page, and what they read from the brand to find it. */
export type Checked = Pick<BuiltPageDraft, "title" | "checks" | "checkedAgainst">;

/** Run the checks on a page's files, with what they read from the brand now. */
export async function checkPage(ctx: TenantContext, brand: Tenant | null, campaignId: string, files: ReadonlyMap<string, Uint8Array>, origin: string, deps: Pick<BuiltDeps, "db"> = {}): Promise<Checked> {
  const facts = await checkFacts(ctx, brand, campaignId, origin, deps);
  return { ...(await checkBuiltPage(files, facts)), checkedAgainst: factsFingerprint(facts) };
}

/** Why a draft's checks may be out of date: its files aren't there any more, or they couldn't be run again now. */
export type ChecksOld = "files_gone" | "not_now";

/**
 * The idea's draft with its checks as they are now. They ran when it was saved; once the brand's
 * privacy link, the idea's page key or the checks themselves have changed since, they run again on
 * the stored files and are kept. When that can't be done, the draft comes back as it was with why,
 * so whoever reads it is told rather than shown an old pass.
 */
export async function draftNow(ctx: TenantContext, brand: Tenant | null, page: BuiltPage | null, origin: string, deps: BuiltDeps = {}): Promise<{ draft: BuiltPageDraft | null; old: ChecksOld | null }> {
  const draft = page?.draft ?? null;
  if (!page || !draft) return { draft: null, old: null };
  let giveBack: (() => void) | null = null;
  try {
    const against = factsFingerprint(await checkFacts(ctx, brand, page.campaignId, origin, deps));
    if (against === draft.checkedAgainst) return { draft, old: null };
    giveBack = takeRoom(ctx.tenantId);
    if (!giveBack) return { draft, old: "not_now" };
    const zip = await builtPageStoreOf(deps).read(ownerOf(ctx, page.campaignId), draft.id);
    const opened = zip ? await unpackPage(zip) : null;
    // A save in the meantime takes this draft's place, and its files away: then it's that one to show.
    const newer = async () => {
      const after = await getBuiltPage(ctx, page.campaignId, deps);
      if (!after?.draft || after.draft.id === draft.id) return null;
      giveBack!();
      return draftNow(ctx, brand, after, origin, deps);
    };
    if (!opened?.ok) return (await newer()) ?? { draft, old: "files_gone" };
    const checked = await checkPage(ctx, brand, page.campaignId, opened.page.files, origin, deps);
    // Kept only while this is still the draft: a newer one has checks of its own.
    const kept = await forTenant(ctx, deps.db).builtPages.claim(page.campaignId, (current) => (current.draft?.id === draft.id ? { draft: { ...current.draft, ...checked } } : null));
    return (kept ? null : await newer()) ?? { draft: { ...draft, ...checked }, old: null };
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[built_pages] checks not run again", tenantId: ctx.tenantId, campaignId: page.campaignId, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return { draft, old: "not_now" };
  } finally {
    giveBack?.();
  }
}

/**
 * The editor a page came from, as people read it: the name the app signed in with, else the editor
 * its key was made for. Null when neither says which, such as a key for another MCP app.
 */
export function editorOf(from: Pick<BuiltPageDraft, "savedWith" | "savedByApp">): string | null {
  if (from.savedByApp) return from.savedByApp;
  return from.savedWith && from.savedWith !== "mcp_other" ? workKeyAppLabel(from.savedWith, isSitesMoreEditorsEnabled()) : null;
}

/** A draft as an editor's agent reads it: how big it is, and what the checks found, by what it means for going live. */
export function draftAnswer(draft: BuiltPageDraft): Record<string, unknown> {
  const of = (result: BuiltPageCheckResult) => draft.checks.filter((c) => c.result === result).map((c) => c.message);
  return { title: draft.title, files: draft.files.length, size: sizeWords(draft.bytes), stops: of("stops"), advice: of("advice"), cantCheck: of("unchecked"), passed: of("passed") };
}

/**
 * Keep the files as the idea's draft and use up the pass. `pass_over` when the pass stopped working
 * in the meantime (used by another send, or replaced) and `idea_missing` when its idea was deleted:
 * the files just written are then taken away again. The draft it replaces is deleted last, unless a
 * published version is made of it; one that can't be is logged, and goes with its idea.
 */
export async function saveDraft(ctx: TenantContext, campaignId: string, o: { hash: string; page: PageFiles; checked: Checked; by: string | null; app: WorkKeyApp | null; appName?: string }, deps: BuiltDeps = {}): Promise<BuiltPageDraft | "pass_over" | "idea_missing"> {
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
    ...(o.appName ? { savedByApp: o.appName } : {}),
  };
  try {
    await store.put(owner, draft.id, packPage(o.page.files));
  } catch (err) {
    // It may be there all the same, with its answer lost, and nothing would point at it.
    await dropZip(deps, owner, draft.id);
    throw err;
  }
  let before: string | null = null;
  let kept: BuiltPage | null;
  try {
    kept = await forTenant(ctx, deps.db).builtPages.claim(campaignId, (current) => {
      // The database runs this again when someone wrote first, and when the answer to its own write was
      // lost. The draft is there then, with the pass used up.
      if (current.draft?.id === draft.id) return { updatedAt: draft.savedAt };
      if (!passStillWorks(current, o.hash, now)) return null;
      const old = current.draft?.id ?? null;
      before = current.versions?.some((v) => v.zip === old) ? null : old;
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
    return "pass_over";
  }
  if (await ideaGone(ctx, campaignId, deps)) return "idea_missing";
  if (before) await dropZip(deps, owner, before);
  return draft;
}

export async function dropZip(deps: BuiltDeps, owner: BuiltPageOwner, draftId: string): Promise<void> {
  try {
    await builtPageStoreOf(deps).remove(owner, draftId);
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[built_pages] an old draft wasn't deleted", tenantId: owner.tenantId, campaignId: owner.campaignId, draftId, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
}
