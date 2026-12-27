import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { originFromHeaders } from "@/lib/http/origin";
import { appendTenantParam } from "@/lib/http/tenantParam";
import { localeInfo, resolveCampaignLocale } from "@/lib/i18n/locale";
import { getMessage } from "@/lib/i18n/messages";
import { livePageUrl } from "@/lib/sites/built/publish";
import { isSitesPublishEnabled } from "@/lib/sites/flags";
import { isTakenDown } from "@/lib/sites/reporting/takedowns";
import { forTenant, getTenantById, PAGE_REPORT_REASONS, resolveTenantForRequest } from "@/lib/tenant";
import { ReportForm } from "@/components/sites/report/ReportForm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Report this page", robots: { index: false, follow: false }, referrer: "no-referrer" };

const one = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : undefined);

/**
 * Report this page (SITES_PUBLISH_ENABLED), at `/report?idea=<idea>`, with `?t=` on the shared
 * address: a reason and what they saw, sent to the people who run this copy. No sign in, nothing
 * about the visitor kept. Kept out of search. An idea we don't host, or a link only list, says so.
 * With `&from=page`, which a brand's own address adds (workers/pages-server), Back goes to the page
 * there: its address is looked up, never taken from the link.
 */
export default async function ReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isSitesPublishEnabled()) notFound();
  const sp = await searchParams;
  const idea = one(sp.idea)?.slice(0, 200) ?? "";
  const tenantParam = one(sp.t);
  const ctx = idea ? await resolveTenantForRequest({ tenantId: tenantParam, origin: originFromHeaders(await headers()) }).catch(() => null) : null;
  const campaign = ctx ? await forTenant(ctx).campaigns.getById(idea).catch(() => null) : null;
  const tenant = ctx ? await getTenantById(ctx.tenantId).catch(() => null) : null;
  const locale = campaign && !campaign.linkOnly ? resolveCampaignLocale(campaign, tenant) : "en";
  const t = (key: string) => getMessage(locale, key);
  const found = Boolean(ctx && campaign && !campaign.linkOnly);
  const gone = found && (await isTakenDown(ctx!.tenantId, idea));
  const hosted = found && !gone && one(sp.from) === "page" ? await livePageUrl(ctx!, tenant, idea).catch(() => null) : null;
  const back = hosted ?? (found && !gone ? appendTenantParam(`/waitlist/${encodeURIComponent(idea)}`, ctx!.source === "tenant_param" ? ctx!.tenantId : undefined) : null);

  return (
    <main lang={locale} dir={localeInfo(locale).dir} className="mx-auto max-w-lg space-y-4 px-4 py-10 text-neutral-900">
      <h1 className="text-xl font-semibold">{gone ? t("page.gone.title") : t("page.report.title")}</h1>
      {!found ? (
        <p className="text-sm">{t("page.report.unknown")}</p>
      ) : gone ? (
        <p className="text-sm">{t("page.gone.line")}</p>
      ) : (
        <>
          <p className="text-sm">{t("page.report.intro")}</p>
          <ReportForm
            idea={idea}
            endpoint={appendTenantParam("/api/report", ctx!.source === "tenant_param" ? ctx!.tenantId : undefined)}
            words={{
              reason: t("page.report.reason"),
              reasons: PAGE_REPORT_REASONS.map((r) => ({ value: r, label: t(`page.report.reason.${r}`) })),
              details: t("page.report.details"),
              hint: t("page.report.hint"),
              send: t("page.report.send"),
              sent: t("page.report.sent"),
              failed: t("page.report.failed"),
              tooMany: t("page.report.tooMany"),
              unknown: t("page.report.unknown"),
              gone: t("page.gone.line"),
            }}
          />
        </>
      )}
      {back ? (
        <p className="text-sm">
          <a href={back} className="underline">
            {t("page.report.back")}
          </a>
        </p>
      ) : null}
    </main>
  );
}
