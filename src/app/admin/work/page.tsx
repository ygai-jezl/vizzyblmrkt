import Link from "next/link";
import { notFound } from "next/navigation";
import { Bot } from "lucide-react";
import { requireAdminContext } from "@/lib/auth/session";
import { isWorkAddToastEnabled, isWorkDecisionLearningOn, isWorkDraftLearningOn, isWorkEnabled, isWorkQuickEditEnabled } from "@/lib/work/flags";
import { editLearnedView } from "@/lib/loops/editLoops/view";
import { WORK_EDIT_LOOP } from "@/lib/loops/editLoops/work";
import { WORK_DECISION_LOOP } from "@/lib/loops/editLoops/workDecision";
import { refParam } from "@/lib/work/http";
import { listFiltersOf, listScreen, openRow, screenScope } from "@/lib/work/screens";
import { sharedReads } from "@/lib/work/scope";
import { listSubLine, memberBrandNote, regionsDownText, regionsFullText, unreadableText, WORK_COPY } from "@/lib/work/screenWords";
import { EmptyWork } from "@/components/admin/work/EmptyWork";
import { ImportButton } from "@/components/admin/work/ImportDialog";
import { QuickAdd } from "@/components/admin/work/QuickAdd";
import { QuickGuardProvider } from "@/components/admin/work/quickGuard";
import { WorkFilters } from "@/components/admin/work/WorkFilters";
import { WorkQuickTable } from "@/components/admin/work/WorkQuickTable";
import { WorkDecisionsLearnedCard, WorkLearnedCard } from "@/components/admin/work/WorkLearnedCard";
import { WorkTable } from "@/components/admin/work/WorkTable";
import { WorkHeader, WorkNote, WorkTabs, WorkUnavailable } from "@/components/admin/work/WorkTabs";
import { filtersHref, queryOf } from "@/lib/work/list";

export const dynamic = "force-dynamic";

/**
 * Work's Tasks tab (WORK_ENABLED): one list of every task the person sees across the organisation's
 * brands and regions, with its filters in the address. Checks due first, then Must have, then the
 * most recently changed. Off, the page isn't there.
 *
 * With quick edit on (WORK_QUICK_EDIT_ENABLED), a task opens in place under its row: `?open=<ref>`
 * is read beside the list, sharing one read of the team's tasks for this page load. Off, the list
 * is exactly as before, `?open` is ignored and nothing more is read.
 *
 * Where the organisation builds software (K's Work slice, WORK_KEYS_ENABLED, decision 23), the
 * header has Connect an AI app and the list ends with a line about Work keys, both to
 * /admin/work/keys. A business with no repo and no key sees neither.
 *
 * With WORK_ADD_TOAST_ENABLED, quick add says a task was added in a toast and keeps its box open
 * with focus in it; off, it shows its Added line under the box.
 *
 * With Work's delivery line on (WORK_DELIVERY_ENABLED), each pull request chip says where it is,
 * and owners and admins see one line when GitHub won't let Work read the list's pull requests.
 */
export default async function WorkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isWorkEnabled()) notFound();
  const ctx = await requireAdminContext();
  const gate = await screenScope(ctx);
  if (!gate.ok) return <WorkUnavailable message={gate.message} />;
  const params = queryOf(await searchParams);
  const quick = isWorkQuickEditEnabled();
  const openRef = quick ? refParam(params.get("open") ?? "") : null;
  const deps = quick ? { shared: sharedReads() } : {};
  const [s, open, learned, decisions] = await Promise.all([
    listScreen(gate.scope, params, deps),
    openRef !== null ? openRow(gate.scope, openRef, listFiltersOf(gate.scope, params), deps) : Promise.resolve(null),
    // What Vizzy learned from the team's changes to its Work drafts, the session brand's.
    isWorkDraftLearningOn() ? editLearnedView(ctx, WORK_EDIT_LOOP).catch(() => null) : Promise.resolve(null),
    // And from the decisions it drafted where the team chose another option than its pick.
    isWorkDecisionLearningOn() ? editLearnedView(ctx, WORK_DECISION_LOOP).catch(() => null) : Promise.resolve(null),
  ]);
  const name = s.view === "brand" ? s.sessionBrand.name : s.name;
  const note = s.view === "brand" ? memberBrandNote(s.sessionBrand.name) : s.member ? WORK_COPY.memberOneBrand : null;
  const quickBrand = s.filters.brand === "none" ? null : (s.filters.brand ?? undefined);
  const page = (
    <div className="mx-auto max-w-6xl space-y-5">
      <WorkHeader
        sub={listSubLine({ name, view: s.view, brandCount: s.brands.length, empty: s.empty, vizzy: s.workVizzy })}
        actions={
          <>
            {s.buildsSoftware ? (
              <Link
                href="/admin/work/keys"
                className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200 dark:hover:bg-neutral-900"
              >
                <Bot size={14} aria-hidden />
                {WORK_COPY.connectApp}
              </Link>
            ) : null}
            {s.canImport && !s.empty ? <ImportButton brands={s.brands} wholeBusiness={s.view === "organisation" && !s.oneBrand} /> : null}
            <QuickAdd brandId={quickBrand} addToast={isWorkAddToastEnabled()} />
          </>
        }
      />
      <WorkTabs active="tasks" openCount={s.empty ? null : s.counts.open} />
      {note ? <WorkNote>{note}</WorkNote> : null}
      {s.regionsDown.length ? <WorkNote tone="warn">{regionsDownText(s.regionsDown)}</WorkNote> : null}
      {s.regionsFull.length ? <WorkNote tone="warn">{regionsFullText(s.regionsFull)}</WorkNote> : null}
      {s.unreadable ? <WorkNote tone="warn">{unreadableText(s.unreadable)}</WorkNote> : null}
      {s.deliveryAccess ? <WorkNote tone="warn">{s.deliveryAccess}</WorkNote> : null}
      {s.empty ? (
        <EmptyWork name={name} multiBrand={s.multiBrand} canImport={s.canImport} workVizzy={s.workVizzy} brands={s.brands} wholeBusiness={s.view === "organisation" && !s.oneBrand} />
      ) : quick ? (
        <WorkQuickTable key={filtersHref(s.filters)} rows={s.rows} multiBrand={s.multiBrand} ideaWords={s.ideaWords} filters={s.filters} brands={s.brands} counts={s.counts} open={open} />
      ) : (
        <>
          <div className="space-y-1.5">
            <WorkFilters filters={s.filters} brands={s.brands} multiBrand={s.multiBrand} counts={s.counts} />
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{WORK_COPY.listOrder}</p>
          </div>
          {s.rows.length ? (
            <WorkTable rows={s.rows} multiBrand={s.multiBrand} ideaWords={s.ideaWords} />
          ) : (
            <p className="rounded-md border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">{WORK_COPY.noMatch}</p>
          )}
        </>
      )}
      <p className="text-xs text-neutral-500 dark:text-neutral-400">{WORK_COPY.foot}</p>
      {s.buildsSoftware ? (
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {WORK_COPY.keysFoot}{" "}
          <Link href="/admin/work/keys" className="underline underline-offset-4">
            {WORK_COPY.keysFootLink}
          </Link>
        </p>
      ) : null}
      {learned ? <WorkLearnedCard initial={learned} /> : null}
      {decisions ? <WorkDecisionsLearnedCard initial={decisions} /> : null}
    </div>
  );
  return quick ? <QuickGuardProvider>{page}</QuickGuardProvider> : page;
}

