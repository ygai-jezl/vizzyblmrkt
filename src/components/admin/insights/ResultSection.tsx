import { isLinkTagsEnabled, linkTagsOn } from "@/lib/linkTags/flags";
import { lastWeekInWords } from "@/lib/results/lastWeek";
import { resultOptions } from "@/lib/results/options";
import { readResultView } from "@/lib/results/view";
import { RESULT_WORDS as W } from "@/lib/results/words";
import type { TenantContext } from "@/lib/tenant/types";
import { numberKey } from "@/lib/types/brandResult";
import type { Tenant } from "@/lib/types/tenant";
import { LinkTagsTick } from "./LinkTagsTick";
import { Card } from "./parts";
import { PickNumber } from "./PickNumber";
import { ResultCard } from "./ResultCard";

/** What to pick from, with what sign-ups came to last week: those are our own records, so they are there from the start. */
async function toPickFrom(ctx: TenantContext, tenant: Tenant) {
  const options = await resultOptions(ctx);
  const signupsLastWeek = await lastWeekInWords(ctx, tenant, options.signups).catch((err: unknown) => {
    console.warn("[results] last week's sign-ups unavailable:", err instanceof Error ? err.message : err);
    return W.notCounted;
  });
  return { options, signupsLastWeek };
}

/**
 * The top of Insights with BRAND_RESULT_ENABLED: the question that picks a brand's one number until it
 * has one, or while an admin changes it, then its week. `tenant` is null when it couldn't be read.
 */
export async function ResultSection({ ctx, tenant, changing }: { ctx: TenantContext; tenant: Tenant | null; changing: boolean }) {
  const isAdmin = ctx.role === "admin";
  const view = tenant
    ? await readResultView(ctx, tenant).catch((err: unknown) => {
        console.warn("[results] the brand's weeks unavailable:", err instanceof Error ? err.message : err);
        return undefined;
      })
    : undefined;
  if (!tenant || view === undefined) {
    return (
      <Card title={W.cardTitle}>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.unread}</p>
      </Card>
    );
  }
  const tagged = linkTagsOn(tenant);
  const tick = isLinkTagsEnabled() ? <LinkTagsTick on={tagged} isAdmin={isAdmin} /> : null;
  if (view && !(changing && isAdmin)) {
    return (
      <ResultCard view={view} isAdmin={isAdmin}>
        {/* Only these are traced by the links in posts, so for any other number a tag adds nothing here. */}
        {!tagged && ["signups", "action"].includes(view.pick.number.kind) ? tick : null}
      </ResultCard>
    );
  }
  return (
    <PickNumber {...await toPickFrom(ctx, tenant)} picked={view ? numberKey(view.pick.number) : null} isAdmin={isAdmin}>
      {tick}
    </PickNumber>
  );
}
