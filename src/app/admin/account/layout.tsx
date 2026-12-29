import { requireAdminContext } from "@/lib/auth/session";
import { AccountTabs } from "@/components/admin/AccountTabs";
import { isNavV2Enabled } from "@/lib/nav/flags";
import { isFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";
import { loadOrganisationPageOwner } from "@/lib/connectors/organisationPage";
import { isSettingsHistoryEnabled } from "@/lib/settings/flags";
import { isLoopsEnabled, isLoopsRetroOn } from "@/lib/loops/flags";
import { isLoopsOperator } from "@/lib/loops/operators";
import { seesPageReports } from "@/lib/sites/reporting/admin";
import { seesSignupLinks } from "@/lib/signupLinks/admin";

export const dynamic = "force-dynamic";

/**
 * Account Settings shell. These are global, tenant-wide settings reused across
 * every launch (unlike per-launch settings under /admin/launches/[id]/settings).
 * Auth is enforced here so the tab pages can assume an admin context. The Organisation tab shows
 * only to an owner of the brand's organisation who is an admin of the brand they are in, read live
 * on the server while sharing or the join is on (Connectors 3), so flipping either needs no new build.
 * History shows to the whole team while SETTINGS_HISTORY_ENABLED is on, after the other tabs.
 * Loops shows last, while LOOPS_ENABLED or the weekly retro's LOOPS_RETRO_ENABLED is on, only to the
 * people LOOPS_OPERATOR_EMAILS names; Page reports after it, for the same people, while
 * SITES_PUBLISH_ENABLED is on, and Sign-up links while SIGNUP_LINKS_ENABLED is on.
 */
export default async function AccountLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await requireAdminContext();
  const loops = (isLoopsEnabled() || isLoopsRetroOn()) && isLoopsOperator(ctx);
  const organisation = Boolean(await loadOrganisationPageOwner());

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <p className="text-xs uppercase tracking-wide text-neutral-400">Account</p>
        <h1 className="text-xl font-semibold">{isNavV2Enabled() ? "Settings" : "Account settings"}</h1>
        <p className="text-sm text-neutral-500">
          Global settings for your account, reused across all of your {ideaWord(isIdeaWordsEnabled()).many}.
        </p>
      </div>
      <AccountTabs dataModel={isFieldsEnabled()} organisation={organisation} history={isSettingsHistoryEnabled()} loops={loops} pageReports={seesPageReports(ctx)} signupLinks={seesSignupLinks(ctx)} />
      <div>{children}</div>
    </div>
  );
}
