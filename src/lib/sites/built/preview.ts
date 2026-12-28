import { clearPreview, forTenant, getPageTakedown, livePageStoreOf, newPreviewId, previewName, type TenantContext } from "@/lib/tenant";
import { BUILT_PAGE_LIMITS, NEVER_SHOWN_CHECKS, type BuiltPagePreview } from "@/lib/types/builtPage";
import type { ServiceResult } from "../pages/service";
import { getBuiltPage, ideaGone } from "./drafts";
import { builtPageUrl } from "./hosts";
import { dropLive, openForLive, putLive, readyToOpen, type PublishDeps } from "./publish";
import { takeRoom } from "./room";

/**
 * Preview: a draft at an address of its own for a day (Work task 28, SITES_HOSTING_ENABLED), so a
 * person can try it on a phone or send it to a colleague before it goes live. The address holds a
 * random name nobody can guess, is kept out of search, and sign ups there are tests (../cors.ts).
 * Anyone with the address can open it, so only an admin opens one, and a page that asks for people's
 * details itself, loads code from elsewhere or sends visitors away gets none.
 */

/** An open preview of the same draft is given again while it has this long left. */
const WORTH_GIVING_MS = 60 * 60_000;

export interface OpenPreview {
  url: string;
  expiresAt: string;
}

const fail = (status: number, error: string, detail?: unknown): ServiceResult<never> => ({ ok: false, status, error, ...(detail === undefined ? {} : { detail }) });
const words = (err: unknown) => (err instanceof Error ? err.message.slice(0, 200) : "error");

/** Put a preview's own host file there. Its name is new, so nothing is written over. */
async function writeHost(ctx: TenantContext, campaignId: string, p: BuiltPagePreview, deps: PublishDeps): Promise<void> {
  await livePageStoreOf(deps).writeHost(previewName(p.id), { v: 1, tenant: ctx.tenantId, pages: { [campaignId]: { live: p.liveId } }, expiresAt: p.expiresAt }, "0");
}

/** Open a preview of the draft the person saw. One already open for it is given again, with the time it had. */
export async function openPreview(ctx: TenantContext, campaignId: string, o: { draft: string; origin: string }, deps: PublishDeps = {}): Promise<ServiceResult<OpenPreview>> {
  const ready = await readyToOpen(ctx, campaignId, deps);
  if (!ready.ok) return ready;
  const { brand, page } = ready.value;
  if (!page.draft) return fail(404, "no_draft");
  if (page.draft.id !== o.draft) return fail(409, "draft_changed");
  const nowMs = (deps.now?.() ?? new Date()).getTime();
  const open = (p: BuiltPagePreview): ServiceResult<OpenPreview> => ({ ok: true, value: { url: builtPageUrl(previewName(p.id), campaignId)!, expiresAt: p.expiresAt } });
  const had = page.preview;
  // Only while its address is there: one that never opened, or is being closed now, isn't brought back.
  if (had && had.zip === o.draft && Date.parse(had.expiresAt) - nowMs > WORTH_GIVING_MS && (await livePageStoreOf(deps).readHost(previewName(had.id))).host) return open(had);

  const giveBack = takeRoom(ctx.tenantId);
  if (!giveBack) return fail(503, "busy");
  let liveId: string;
  try {
    const opened = await openForLive(ctx, brand, campaignId, o.draft, o.origin, deps);
    if (!opened.ok) return opened;
    const { checks } = opened.value.checked;
    if (checks.some((c) => c.result === "stops" && NEVER_SHOWN_CHECKS.has(c.code))) return fail(422, "checks_failed", checks);
    liveId = await putLive(ctx, opened.value.files, deps);
  } finally {
    giveBack();
  }

  const preview: BuiltPagePreview = { id: newPreviewId(ctx.tenantId), liveId, zip: o.draft, expiresAt: new Date(nowMs + BUILT_PAGE_LIMITS.previewMs).toISOString() };
  let before: BuiltPagePreview | null = null;
  // The record first, so whatever happens next the preview is found by it and closed.
  const kept = await forTenant(ctx, deps.db)
    .builtPages.claim(campaignId, (current) => {
      // It went in with its answer lost, and the database runs this again.
      if (current.preview?.id === preview.id) return { preview };
      if (current.draft?.id !== o.draft) return null;
      before = current.preview ?? null;
      return { preview };
    })
    .catch(async (err: unknown) => {
      // Gone in after all: then nothing names the one before it either.
      if (await undo()) await forget(before, deps);
      throw err;
    });
  /** Take away what was put for it. What can't be is closed by its time, and cleared by the daily pass. True when the record had it. */
  async function undo(): Promise<boolean> {
    const named = await clearPreview(ctx, campaignId, preview.id, deps).catch(() => false);
    await dropLive(liveId, deps);
    return named;
  }
  if (!kept) {
    await undo();
    return fail(409, "draft_changed");
  }
  try {
    await writeHost(ctx, campaignId, preview, deps);
  } catch (err) {
    await undo();
    // The one it was to take the place of isn't on the record any more, so nothing else would close it.
    await forget(before, deps);
    throw err;
  }
  await forget(before, deps);
  // Its idea deleted, or its page taken down, while this ran: then it closes again.
  if (await ideaGone(ctx, campaignId, deps)) {
    // Its record may have gone before this was written, so it is closed by its own name.
    await forget(preview, deps);
    return fail(404, "not_found");
  }
  if (await getPageTakedown(ctx.tenantId, campaignId, deps.controlDb)) {
    await clearPreview(ctx, campaignId, preview.id, deps);
    await forget(preview, deps);
    return fail(409, "taken_down");
  }
  // Closed, or another one opened, before its address was there: then the record doesn't name it.
  if ((await getBuiltPage(ctx, campaignId, deps))?.preview?.id !== preview.id) {
    await forget(preview, deps);
    return fail(409, "preview_conflict");
  }
  return open(preview);
}

/** Close a preview its record doesn't name: one a newer took the place of, or whose idea is gone. */
async function forget(p: BuiltPagePreview | null, deps: PublishDeps): Promise<void> {
  if (!p) return;
  try {
    await livePageStoreOf(deps).removeHost(previewName(p.id));
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[live_pages] a preview wasn't closed", error: words(err) }));
    return;
  }
  await dropLive(p.liveId, deps);
}

/** Close the page's preview now, before its day is over. Throws when it couldn't be, and it can be tried again. */
export async function closePreview(ctx: TenantContext, campaignId: string, deps: PublishDeps = {}): Promise<ServiceResult<null>> {
  const page = await getBuiltPage(ctx, campaignId, deps);
  if (!page?.preview) return fail(409, "no_preview");
  await clearPreview(ctx, campaignId, page.preview.id, deps);
  return { ok: true, value: null };
}
