import { getMessage, getWidgetMessages, pluralText } from "@/lib/i18n/messages";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import { getLeaderboard } from "@/lib/waitlist/leaderboard";
import type { LeaderboardRow } from "./types";

/**
 * The idea's leaderboard for its page's Leaderboard block (SITES_FULL_EDITOR_ENABLED), as today's
 * sign-up page shows it: the idea's own length, a first name and an initial (getLeaderboard masks
 * every row), and each person's referrals in the page's language. Null when the idea has no
 * leaderboard. Read each time the page is drawn: the rows never go in a draft, a version or search.
 */
export async function leaderboardRows(ctx: TenantContext, campaign: Campaign, locale: string, db?: FirestoreLike): Promise<LeaderboardRow[] | null> {
  if (!campaign.usesLeaderboard || campaign.leaderboardLength <= 0) return null;
  const entries = await getLeaderboard(ctx, campaign, db).catch(() => []);
  const messages = getWidgetMessages(locale);
  return entries.map((e) => ({
    rank: e.rank,
    name: `${e.first_name ?? getMessage(locale, "widget.leaderboard.someone")} ${e.last_name ?? ""}`.trim(),
    referrals: pluralText(messages, locale, e.amount_referred, "widget.leaderboard.referrals"),
  }));
}
