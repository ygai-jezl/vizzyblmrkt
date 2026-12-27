import { getPageTakedown, getTenantById, previewName, type TenantContext } from "@/lib/tenant";
import type { BuiltPage, BuiltPageCheck, BuiltPageDraft, BuiltPageVersion } from "@/lib/types/builtPage";
import type { Campaign } from "@/lib/types/campaign";
import { siteAddressOf } from "@/lib/types/siteAddress";
import type { Tenant } from "@/lib/types/tenant";
import { workKeyAppLabel } from "@/lib/work/keys/types";
import { isSitesHostingEnabled, isSitesMoreEditorsEnabled } from "../flags";
import { tenantMayHost } from "./access";
import { suggestSiteAddress } from "./address";
import { draftNow, getBuiltPage } from "./drafts";
import { addressOrigin, builtPageUrl, pagesHost } from "./hosts";
import { canPublishHere, versionsOf, type PublishDeps } from "./publish";
import { BUILT_CARD_WORDS, CHECKS_OLD_WORDS } from "./words";

/** A published version as the card lists it. Who published it isn't on it. */
export interface BuiltVersionLine extends Pick<BuiltPageVersion, "number" | "files" | "bytes" | "publishedAt" | "restoredFrom"> {
  editor: string | null;
}

/** Where the page is live and what an admin can do about it. */
export interface BuiltHosting {
  /** The brand may publish: hosting is on for it, and this copy has somewhere to publish to. */
  open: boolean;
  /** What a brand's name goes in front of, such as pages.example.com. */
  host: string;
  /** The brand's own address, or null before it picks a name, with a name to offer. */
  address: { name: string; origin: string } | null;
  suggested: string;
  /** This page's address, live or not. */
  url: string | null;
  live: { number: number; since: string } | null;
  /** The draft is what's live: nothing to publish. */
  draftIsLive: boolean;
  /** The address hasn't caught up with the last change. */
  behind: boolean;
  /** Taken down after a report by the people who run this copy. */
  takenDown: boolean;
  preview: { url: string; expiresAt: string; ofDraft: boolean } | null;
  versions: BuiltVersionLine[];
  /** An exploring idea moves to Testing when its page is first published. */
  exploring: boolean;
}

/**
 * What Page from your editor shows: the draft, and what couldn't be read or checked again, and where
 * the page is live. Never the pass, the key or who saved it. `hosting` is null in a copy that has
 * nowhere to publish to.
 */
export interface BuiltCard {
  draft: { id: string; files: number; bytes: number; savedAt: string; editor: string | null; checks: Array<Pick<BuiltPageCheck, "code" | "result" | "message">> } | null;
  problem: string | null;
  hosting: BuiltHosting | null;
}

export type CardDeps = Omit<PublishDeps, "check">;

const editorOf = (app: BuiltPageDraft["savedWith"]) => (app ? workKeyAppLabel(app, isSitesMoreEditorsEnabled()) : null);

async function hostingOf(ctx: TenantContext, brand: Tenant, campaign: Pick<Campaign, "id" | "idea">, page: BuiltPage | null, deps: CardDeps): Promise<BuiltHosting | null> {
  const open = tenantMayHost(brand) && canPublishHere(deps);
  const isPublic = Boolean(page && (page.live || page.preview || page.behind));
  if (!open && !isPublic) return null;
  const address = siteAddressOf(brand);
  const versions = versionsOf(page);
  const live = page?.isLive && page.live ? page.live : null;
  const preview = page?.preview && Date.parse(page.preview.expiresAt) > (deps.now?.() ?? new Date()).getTime() ? page.preview : null;
  const previewOrigin = preview && addressOrigin(previewName(preview.id));
  return {
    open,
    host: pagesHost(),
    address: address && { name: address.name, origin: addressOrigin(address.name) ?? "" },
    suggested: address || !open ? "" : await suggestSiteAddress(ctx, brand, deps),
    url: address && builtPageUrl(address.name, campaign.id),
    live: live && { number: live.number, since: live.since },
    draftIsLive: Boolean(live && page?.draft && versions.find((v) => v.number === live.number)?.zip === page.draft.id),
    behind: Boolean(page?.behind),
    takenDown: (await getPageTakedown(ctx.tenantId, campaign.id, deps.controlDb)) !== null,
    preview: preview && previewOrigin ? { url: `${previewOrigin}/${encodeURIComponent(campaign.id)}/`, expiresAt: preview.expiresAt, ofDraft: preview.zip === page?.draft?.id } : null,
    versions: versions.map(({ number, files, bytes, publishedAt, restoredFrom, savedWith }) => ({ number, files, bytes, publishedAt, restoredFrom, editor: editorOf(savedWith) })),
    exploring: campaign.idea?.status === "exploring",
  };
}

/**
 * Page from your editor for an idea, or null where there is none: the switch is off, the brand may
 * not host, or it's a link only list, whose address stays private. A brand that may no longer host
 * still sees a page it has live, to take it offline. A read that fails is said on the card, never
 * shown as nothing saved. When it's the brand that can't be read, nobody knows whether it may host,
 * so the card only says so where a page is saved.
 */
export async function builtCardOf(ctx: TenantContext, campaign: Pick<Campaign, "id" | "linkOnly" | "idea">, origin: string, deps: CardDeps = {}): Promise<BuiltCard | null> {
  if (!isSitesHostingEnabled() || campaign.linkOnly) return null;
  const unreadable = (err: unknown): BuiltCard => {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[built_pages] the card couldn't read the draft", tenantId: ctx.tenantId, campaignId: campaign.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return { draft: null, problem: BUILT_CARD_WORDS.unreadable, hosting: null };
  };
  let brand: Tenant | null;
  try {
    brand = await (deps.loadTenant ?? ((id) => getTenantById(id, deps.controlDb)))(ctx.tenantId);
  } catch (err) {
    const card = unreadable(err);
    return (await getBuiltPage(ctx, campaign.id, deps).catch(() => null))?.draft ? card : null;
  }
  if (!brand) return null;
  const may = tenantMayHost(brand);
  try {
    const page = await getBuiltPage(ctx, campaign.id, deps);
    const { draft, old } = await draftNow(ctx, brand, page, origin, deps);
    const hosting = await hostingOf(ctx, brand, campaign, page, deps);
    if (!may && !hosting) return null;
    return {
      draft: draft && {
        id: draft.id,
        files: draft.files.length,
        bytes: draft.bytes,
        savedAt: draft.savedAt,
        editor: editorOf(draft.savedWith),
        checks: draft.checks.map(({ code, result, message }) => ({ code, result, message })),
      },
      problem: old ? CHECKS_OLD_WORDS[old] : null,
      hosting,
    };
  } catch (err) {
    return may ? unreadable(err) : null;
  }
}
