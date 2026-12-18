import { isConsentWordingEnabled } from "@/lib/consent/flags";
import { shownWords } from "@/lib/consent/wordingStore";
import { defaultPrivacyUrl } from "@/lib/email/footer";
import { pageTokens } from "@/lib/looks/tokens";
import { place } from "@/lib/nav/places";
import { loadThemeInput } from "@/lib/raise/docs/theme";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { PageCheck } from "@/lib/types/sitePage";
import type { Tenant } from "@/lib/types/tenant";
import { blockPageCss } from "../blocks/layouts";
import type { PageDraft } from "../blocks/schema";
import { pageChecks } from "./checks";
import { lookUpPagePictures } from "./pictures";

/** About what today's form parts, the footer's fixed links and the page's frame add, in bytes. */
export const FIXED_PARTS_BYTES = 14_000;

/** About how much a page weighs: its styles, its words and the fixed parts around them. */
export function estimateWeight(draft: PageDraft, css: string): number {
  return Buffer.byteLength(css, "utf8") + Buffer.byteLength(JSON.stringify(draft.blocks), "utf8") + FIXED_PARTS_BYTES;
}

/**
 * The checks for a draft, with what they read from the brand and this copy: the look's tokens, the
 * brand's own privacy policy link and the copy's default, and whether the copy shows consent words
 * and the page's form would carry them (the same words today's sign-up page shows), and the brand's
 * own page pictures the draft holds (read from `deps.db`, the app's database when none is given).
 */
export async function runPageChecks(ctx: TenantContext, draft: PageDraft, campaign: Campaign, tenant: Tenant | null, deps: { db?: FirestoreLike } = {}): Promise<PageCheck[]> {
  const theme = await loadThemeInput(ctx, { loadTenant: async () => tenant, logos: async () => [], fonts: async () => [] });
  const tokens = pageTokens(theme, draft.look);
  const copyShows = isConsentWordingEnabled();
  const [formHas, looked] = await Promise.all([
    copyShows ? shownWords(ctx, campaign, tenant).then((w) => w !== null, () => false) : Promise.resolve(false),
    lookUpPagePictures(ctx, [draft], deps).catch(() => ({ pictures: {}, gone: [] as string[] })),
  ]);
  return pageChecks({
    draft,
    tokens,
    privacy: { own: !!tenant?.emailSenderConfig?.privacyPolicyUrl?.trim(), fallback: !!defaultPrivacyUrl() },
    consent: { copyShows, formHas },
    weightBytes: tokens ? estimateWeight(draft, blockPageCss(tokens, draft.blocks.map((b) => b.kind))) : 0,
    privacyPlace: place("sending").label,
    leaderboard: campaign.usesLeaderboard && campaign.leaderboardLength > 0,
    pictures: looked.pictures,
    gonePictures: looked.gone,
  });
}
