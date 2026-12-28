import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant } from "@/lib/tenant";
import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { toCampaignSettings } from "@/lib/admin/campaignSettings";
import { WidgetBuilder } from "@/components/admin/WidgetBuilder";
import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { isSitesCanvasEnabled, isSitesEditorDoorEnabled, isSitesEditorEnabled, isSitesFormFollowsPageEnabled, isSitesMoreEditorsEnabled, isSitesPagesEnabled, isSitesPanelEnabled, isSitesTagVerifyEnabled } from "@/lib/sites/flags";
import { SitePageCard } from "@/components/admin/sites/SitePageCard";
import { BuiltPageCard } from "@/components/admin/sites/BuiltPageCard";
import { builtCardOf } from "@/lib/sites/built/card";
import { helpPage, isHelpPageShown } from "@/lib/help/pages";
import { Section } from "@/components/admin/connect/ui";
import { getSitePage } from "@/lib/sites/pages/service";
import { pageFormLook } from "@/lib/sites/pageFormLook";
import { canAskVizzyForPages } from "@/lib/sites/vizzy/access";
import { pageAddress } from "@/lib/sites/pages/admin";
import { EDITOR_DOOR_HOW_PARAM, EDITOR_DOOR_PARAM, editorDoorPath, FORM_CODE_WORDS, isEditorApp, SITE_PAGE_WORDS } from "@/lib/sites/words";
import { connectUrlsFor } from "@/lib/work/keys/screen";
import { isSignInServerOn } from "@/lib/oauth/resources";
import type { EditorDoor } from "@/components/admin/BuildInAntigravity";
import { place } from "@/lib/nav/places";
import { isPageLanguagesEnabled } from "@/lib/i18n/flags";
import { appHostsOn } from "@/lib/connect/builders/on";
import { launchBaseOf, launchLanguages } from "@/lib/i18n/launchTranslations";
import { localeInfo } from "@/lib/i18n/locale";
import { getPageTakedown, getTenantById } from "@/lib/tenant";
import type { Campaign } from "@/lib/types/campaign";

/** The launch's own language and its others with widget words, by their own names, for the snippet's picker. */
async function widgetLanguages(tenantId: string, campaign: Campaign): Promise<Array<{ code: string; name: string }>> {
  const tenant = await getTenantById(tenantId).catch(() => null);
  return [launchBaseOf(campaign, tenant), ...launchLanguages(campaign, tenant)].map((code) => ({ code, name: localeInfo(code).nativeName }));
}
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";

export const dynamic = "force-dynamic";

/** Where a fresh sign in comes back to with the Build in Antigravity sheet open. */

export default async function LaunchWidgetPage({
  params,
  searchParams,
}: {
  params: Promise<{ campaignId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireAdminContext();
  const { campaignId } = await params;
  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  if (!campaign) notFound();
  const origin = originFromHeaders(await headers());
  const embedOrigin = platformOrigin() || origin;
  const anyPageOn = isSitesPanelEnabled() && !campaign.linkOnly;
  // Build in Antigravity (SITES_EDITOR_DOOR_ENABLED, which needs the Sites tools and Work keys), and
  // Build in your editor while SITES_MORE_EDITORS_ENABLED is on too, with the editor the address names.
  const moreEditors = isSitesMoreEditorsEnabled();
  const asked = (await searchParams)?.[EDITOR_DOOR_PARAM];
  const withKey = (await searchParams)?.[EDITOR_DOOR_HOW_PARAM] === "key";
  const picked = moreEditors && isEditorApp(asked) ? asked : undefined;
  const editor: (EditorDoor & { open: boolean }) | undefined =
    anyPageOn && isSitesEditorDoorEnabled()
      ? {
          urls: connectUrlsFor(embedOrigin, true, moreEditors),
          brandName: (await getTenantById(ctx.tenantId).catch(() => null))?.tenantName ?? "this brand",
          launch: { id: campaign.id, name: campaign.waitlistName },
          afterSignIn: editorDoorPath(campaign.id, "antigravity"),
          open: asked === "antigravity" || picked !== undefined,
          ...(picked ? { editor: picked } : {}),
          // Sign in with YouGrow (MCP_SIGN_IN_ENABLED, website builder 9): How it connects, lines with no key.
          ...(isSignInServerOn("sites") ? { signIn: true, ...(withKey ? { how: "key" as const } : {}) } : {}),
        }
      : undefined;
  // Make a page from blocks (SITES_EDITOR_ENABLED). A link only list keeps its address private, so it has none.
  const sitePage =
    isSitesEditorEnabled() && !campaign.linkOnly
      ? {
          page: await getSitePage(ctx, campaign.id).catch(() => null),
          takenDown: Boolean(await getPageTakedown(ctx.tenantId, campaign.id).catch(() => null)),
          // Ask Vizzy to write it (VIZZY_SITES_ENABLED): admins of a brand granted site_build.
          askVizzy: await canAskVizzyForPages(ctx),
        }
      : null;
  // The page a person's editor saved here (SITES_HOSTING_ENABLED), for a brand this copy lets host.
  const built = await builtCardOf(ctx, campaign, embedOrigin);
  const builtHelp = built ? ["build-in-your-editor", "build-in-antigravity"].map((slug) => helpPage(slug)).find((p) => p && isHelpPageShown(p)) : null;
  const publishHelp = built?.hosting?.open ? helpPage("publish-a-built-page") : null;
  // The live page's look, which the embeds take unless own colours is on (SITES_FORM_FOLLOWS_PAGE_ENABLED).
  const formLook = isSitesFormFollowsPageEnabled() ? await pageFormLook(ctx, campaign, await getTenantById(ctx.tenantId).catch(() => null)) : null;
  // The tidier tab (same switch): Your page, then Your form on other sites with its code first.
  const tidy = isSitesFormFollowsPageEnabled() && sitePage !== null;
  const builder = (
    <WidgetBuilder
      origin={origin}
      embedOrigin={embedOrigin}
      tenantId={ctx.tenantId}
      campaigns={[
        {
          id: campaign.id,
          waitlistName: campaign.waitlistName,
          settings: toCampaignSettings(campaign),
          ...(formLook ? { formLook: { label: formLook.label, button: formLook.look.button } } : {}),
        },
      ]}
      initialCampaignId={campaign.id}
      siteForm={isSiteSignupsEnabled() ? { canEdit: ctx.role === "admin" } : undefined}
      anyPage={anyPageOn ? { canEdit: ctx.role === "admin", domains: place("sending"), pages: isSitesPagesEnabled(), tagAddresses: isSitesTagVerifyEnabled(), addressHosts: appHostsOn(), ...(editor ? { editor } : {}) } : undefined}
      languages={isPageLanguagesEnabled() ? await widgetLanguages(ctx.tenantId, campaign) : undefined}
      tidy={tidy}
    />
  );

  return (
    <div className="space-y-4">
      {tidy ? null : (
        <div>
          <h2 className="text-sm font-semibold">Embed &amp; Design</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Style this {ideaWord(isIdeaWordsEnabled()).own} waitlist and embed it on any site. Tweak the
            branding, preview each surface, then copy the snippet.
          </p>
        </div>
      )}
      {sitePage ? (
        <SitePageCard
          campaignId={campaign.id}
          one={ideaWord(isIdeaWordsEnabled()).one}
          canEdit={ctx.role === "admin"}
          page={sitePage.page ? { liveVersion: sitePage.page.liveVersion, draftChanged: sitePage.page.draftChanged, updatedAt: sitePage.page.updatedAt } : null}
          address={pageAddress(embedOrigin, ctx.tenantId, campaign.id)}
          notice={sitePage.takenDown ? SITE_PAGE_WORDS.takenDown : null}
          askVizzy={sitePage.askVizzy ? { idea: campaign.waitlistName } : null}
          canvas={isSitesCanvasEnabled()}
        />
      ) : null}
      {built ? (
        <BuiltPageCard
          campaignId={campaign.id}
          one={ideaWord(isIdeaWordsEnabled()).one}
          name={campaign.waitlistName}
          card={built}
          canEdit={ctx.role === "admin"}
          help={builtHelp ? `/help/${builtHelp.slug}#save` : null}
          publishHelp={publishHelp && isHelpPageShown(publishHelp) ? `/help/${publishHelp.slug}` : null}
        />
      ) : null}
      {tidy ? (
        <Section title={FORM_CODE_WORDS.title} description={FORM_CODE_WORDS.intro}>
          {builder}
        </Section>
      ) : (
        builder
      )}
    </div>
  );
}
