import { FEATURE_LABELS, MONTHLY_ALLOWANCES, allowanceText, planById, planSummary, type Allowance, type Plan } from "@/lib/plans/catalog";
import { LIST_PLAN } from "@/lib/lists/words";
import { CREDIT_ACTIONS, CREDITS_HEADING_NOTE, FREE_SUMMARY, PROVISIONAL_NOTE, type ActionCredits } from "@/lib/plans/credits";
import { isAiCreditsUiEnabled } from "@/lib/plans/flags";
import type { CapKey } from "@/lib/plans/limits";
import { purposeLabel } from "@/lib/plans/resources";
import type { AllowanceRow, CreditsSummary, FeatureRow, MonthlyRow, UsageBrandRow, UsageSummary, WatchedRow } from "@/lib/plans/usage";
import type { Region } from "@/lib/types/tenant";
import { ideaWord, peopleArea } from "@/lib/nav/terms";

/**
 * Settings › Plan and usage (PLANS_ENABLED and NEXT_PUBLIC_PLANS_ENABLED), from organisationUsage
 * in src/lib/plans/usage.ts. A server component with no hooks: it only lays out the summary.
 *
 * Who sees what is decided there, not here: the organisation's other brands and its totals are in
 * the summary only for its owners (read live) or a one-brand organisation ("organisation" view).
 * The screens never say a bare "Plan": content plans, person plans and the autopilot already use
 * the word. /help/plan-and-usage explains every line.
 */

/** Every fixed line on the page, so the copy test can check them against the writing rules. */
export const PLAN_AND_USAGE_COPY = {
  plansOff: "Plans are off in this copy of YouGrow, so every brand may use everything its switches turn on.",
  noPlan: "This brand isn't on a plan yet, so everything your copy of YouGrow turns on is open.",
  selfHosted: "Everything is open and nothing is limited.",
  over: "Over your plan. Nobody and nothing is removed, and new ones still come in for now.",
  brandView: "This brand shares a plan with other brands. Their names and totals are shown to the organisation's owners.",
  notIncluded: "Not in your plan. Nothing saved is deleted.",
  notInPlan: "Not in your plan",
  granted: "Granted to this brand",
  heldBack: "Not turned on for this brand yet",
  change: "To change your plan or put brands together on one plan, ask whoever runs your copy of YouGrow.",
  notCounted: "Not counted yet",
  couldNotCount: "Couldn't count",
  users: "Counted once, however many of your brands they are in.",
  month: "Counted from the 1st of each month (UTC).",
  failed: "Plan and usage didn't load. Try again in a moment.",
  notCharged: "Not charged yet.",
  setForOrganisation: "set for your organisation",
  creditsTitle: "What things cost",
  creditsHeading: CREDITS_HEADING_NOTE,
  creditsFree: FREE_SUMMARY,
  creditsProvisional: PROVISIONAL_NOTE,
  creditsEveryPrice: "Every price, and what each covers, is on the help page.",
  creditsThisBrand: "AI credits used by this brand",
  watchedOver: "Over the limit. They're all still watched, and you can add another once you're under it.",
  watchedOwn: "Set for this brand.",
} as const;

/** "They reset on 1 December. Not charged yet." from the 1st of next month (YYYY-MM-DD). */
export function creditsResetText(resetsOn: string): string {
  const d = new Date(`${resetsOn}T00:00:00.000Z`);
  const day = Number.isNaN(d.getTime()) ? "the 1st" : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return `They reset on ${day}. ${PLAN_AND_USAGE_COPY.notCharged}`;
}

/** "By action: Blog article, 3 for 105; Ask Vizzy, 21 for 84": how many times each ran, and its credits. */
export function creditsByActionText(byAction: readonly ActionCredits[]): string | null {
  const parts = byAction.filter((a) => a.credits > 0).map((a) => `${a.label}, ${fmt(a.count)} for ${fmt(a.credits)}`);
  return parts.length ? `By action: ${parts.join("; ")}` : null;
}

/** "2,600 a month, set for your organisation." */
export const setForOrganisationText = (limit: number) => `${fmt(limit)} a month, ${PLAN_AND_USAGE_COPY.setForOrganisation}.`;

/**
 * What every plan includes, shown before the plan's own features, so Free (which adds none) never
 * reads as a plan with nothing in it. The names the navigation uses: `people` is
 * isPeopleNameEnabled(), so the last one is People or Audience as the sidebar says, and `ideas`
 * is isIdeaWordsEnabled(), so the first is Ideas or Launches.
 */
export function everyPlanIncludes(people: boolean, ideas = false): string[] {
  return [`${ideaWord(ideas).Many} and waitlists`, "Journeys", "Posts", peopleArea(people)];
}

const CARD = "rounded-lg border border-neutral-200 p-4 dark:border-neutral-800";
const HINT = "text-xs text-neutral-500 dark:text-neutral-400";
const LABEL = "text-xs font-medium uppercase tracking-wide text-neutral-400";
const PILL = "inline-flex items-center gap-1 rounded-full border border-neutral-200 px-2 py-0.5 text-xs dark:border-neutral-800";

const REGION: Record<Region, string> = { us: "United States", eu: "Europe", asia: "Asia" };

/** What each monthly count measures, for "This month". */
const MONTHLY_LABELS: Partial<Record<CapKey, string>> = {
  next_up: "Google lookups for Next up",
  competitor_articles: "Competitor articles read",
  article_autopilot: "Autopilot drafts",
  publisher_articles: "Publisher articles read",
};

/** "12,345 tokens", "2,940 seconds": a resource's count, in its own unit where the label doesn't already say it. */
function withUnit(text: string, unit: string | undefined): string {
  return unit === "tokens" || unit === "seconds" ? text.replace(/^(\d{1,3}(?:,\d{3})*(?: or more)?)/, `$1 ${unit}`) : text;
}

/** AI model use by model: "gemini-3.8-flash 120,000 · gemini-3.1-flash-image 8,000". */
function byModelText(byModel: Record<string, number> | undefined): string | null {
  const parts = Object.entries(byModel ?? {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([m, n]) => `${m} ${fmt(n)}`);
  return parts.length ? parts.join(" · ") : null;
}

/** A resource's use this month by the feature that used it: "Blog research 120 · Brand map research 18". */
function byFeature(byPurpose: Record<string, number> | undefined): string | null {
  const parts = Object.entries(byPurpose ?? {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([p, n]) => `${purposeLabel(p)} ${fmt(n)}`);
  return parts.length ? parts.join(" · ") : null;
}

/** Under "This month" the allowances drop their "a month". */
const MONTH_ALLOWANCE_LABELS: Partial<Record<Allowance, string>> = {
  emailsPerMonth: "Emails",
  aiCreditsPerMonth: "AI credits",
};

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

/** A feature that works only with another this brand can't use: "Needs Next up". */
export const needsText = (feature: keyof typeof FEATURE_LABELS) => `Needs ${FEATURE_LABELS[feature]}`;

function sinceText(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `Since ${d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`;
}

/** "4,212 of 10,000", "2, no limit", "5,000 or more of 5,000". */
function usedText(used: number, limit: number | null, capped = false): string {
  const u = capped ? `${fmt(used)} or more` : fmt(used);
  return limit === null ? `${u}, no limit` : `${u} of ${fmt(limit)}`;
}

function Meter({ label, value, used, limit, note }: { label: string; value: string; used?: number | null; limit?: number | null; note?: string | null }) {
  const pct = typeof used === "number" && typeof limit === "number" && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : null;
  return (
    <div className="space-y-1">
      <div className="flex justify-between gap-3 text-sm tabular-nums">
        <span>{label}</span>
        <span className="shrink-0 text-right text-neutral-500 dark:text-neutral-400">{value}</span>
      </div>
      {pct !== null ? (
        <div aria-hidden className="h-1.5 overflow-hidden rounded-full border border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900">
          <div className={`h-full rounded-full ${pct >= 90 ? "bg-amber-500" : "bg-blue-600 dark:bg-blue-500"}`} style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      {note ? <p className={HINT}>{note}</p> : null}
    </div>
  );
}

/** A counted allowance: "N of M", or "Not counted yet" with what the plan gives. */
function AllowanceMeter({ row, plan, label }: { row: AllowanceRow; plan: Plan | null; label: string }) {
  if (!row.counted) {
    let note: string | null = null;
    if (row.limit !== null) note = row.perUser && plan ? `${fmt(row.limit)} a month, ${allowanceText(plan, row.key)}` : `${fmt(row.limit)} a month`;
    else if (plan) note = allowanceText(plan, row.key);
    return <Meter label={label} value={PLAN_AND_USAGE_COPY.notCounted} note={note} />;
  }
  if (row.used === null) return <Meter label={label} value={PLAN_AND_USAGE_COPY.couldNotCount} />;
  return (
    <Meter
      label={label}
      value={usedText(row.used, row.limit, row.capped)}
      used={row.used}
      limit={row.limit}
      note={row.key === "users" ? PLAN_AND_USAGE_COPY.users : null}
    />
  );
}

function MonthlyMeter({ row }: { row: MonthlyRow }) {
  const label = MONTHLY_LABELS[row.feature as CapKey] ?? row.label;
  if (!row.included) return <Meter label={label} value={row.needs ? needsText(row.needs) : PLAN_AND_USAGE_COPY.notInPlan} />;
  if (row.used === null) return <Meter label={label} value={PLAN_AND_USAGE_COPY.couldNotCount} />;
  const notes = [byFeature(row.byPurpose), byModelText(row.byModel)].filter((n): n is string => Boolean(n));
  return (
    <Meter
      label={label}
      value={withUnit(usedText(row.used, row.limit), row.unit)}
      used={row.used}
      limit={row.limit}
      note={notes.length ? notes.join(" | ") : null}
    />
  );
}

/** How many of a list this brand watches (WATCH_LIMITS_ENABLED): "3 of 3", over its plan said plainly. */
function WatchedMeter({ row }: { row: WatchedRow }) {
  if (!row.included) return <Meter label={row.label} value={PLAN_AND_USAGE_COPY.notInPlan} />;
  if (row.used === null) return <Meter label={row.label} value={PLAN_AND_USAGE_COPY.couldNotCount} />;
  const note = row.used > row.limit ? PLAN_AND_USAGE_COPY.watchedOver : row.from === "brand" ? PLAN_AND_USAGE_COPY.watchedOwn : null;
  return <Meter label={row.label} value={usedText(row.used, row.limit)} used={row.used} limit={row.limit} note={note} />;
}

/** "212 of 1,200 used", "212 used, no limit". */
function creditsUsedText(used: number, limit: number | null): string {
  return limit === null ? `${fmt(used)} used, no limit` : `${fmt(used)} of ${fmt(limit)} used`;
}

/** The organisation's AI credits this month (AI_CREDITS_ENABLED, with its UI switch): what each brand and action used. */
function CreditsMeter({ credits, label }: { credits: CreditsSummary; label: string }) {
  if (credits.used === null) return <Meter label={label} value={PLAN_AND_USAGE_COPY.couldNotCount} note={creditsResetText(credits.resetsOn)} />;
  const pct = credits.limit !== null && credits.limit > 0 ? Math.min(100, Math.round((credits.used / credits.limit) * 100)) : null;
  const byBrand = (credits.byBrand ?? []).filter((b) => b.credits !== null && (b.credits > 0 || !b.moved));
  return (
    <div className="space-y-1">
      <div className="flex justify-between gap-3 text-sm tabular-nums">
        <span>{label}</span>
        <span className="shrink-0 text-right text-neutral-500 dark:text-neutral-400">{creditsUsedText(credits.used, credits.limit)}</span>
      </div>
      {pct !== null ? (
        <div aria-hidden className="h-1.5 overflow-hidden rounded-full border border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900">
          <div className={`h-full rounded-full ${pct >= 90 ? "bg-amber-500" : "bg-blue-600 dark:bg-blue-500"}`} style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      <p className={HINT}>{creditsResetText(credits.resetsOn)}</p>
      {credits.setForOrganisation && credits.limit !== null ? <p className={HINT}>{setForOrganisationText(credits.limit)}</p> : null}
      {byBrand.length > 1 ? (
        <p className={HINT}>
          By brand:{" "}
          {byBrand.map((b, i) => (
            <span key={b.id}>
              {i ? " · " : ""}
              <span className="font-medium text-neutral-700 dark:text-neutral-200">{b.name}</span> {fmt(b.credits ?? 0)}
              {b.moved ? " (moved out)" : ""}
            </span>
          ))}
        </p>
      ) : null}
      {creditsByActionText(credits.byAction) ? <p className={HINT}>{creditsByActionText(credits.byAction)}</p> : null}
    </div>
  );
}

/** What each action costs, and what is free (AI_CREDITS_ENABLED, with its UI switch). Everyone in the brand sees it. */
function WhatThingsCost({ provisional }: { provisional: boolean }) {
  const shown = CREDIT_ACTIONS.filter((a) => a.headline);
  return (
    <section aria-labelledby="what-things-cost" className={`${CARD} space-y-3`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="what-things-cost" className="text-sm font-semibold">
          {PLAN_AND_USAGE_COPY.creditsTitle}
        </h2>
        <p className={HINT}>{PLAN_AND_USAGE_COPY.creditsHeading}</p>
      </div>
      <dl className="grid gap-x-8 sm:grid-cols-2">
        {shown.map((a) => (
          <div key={a.id} className="flex justify-between gap-3 border-b border-neutral-100 py-1.5 text-sm tabular-nums dark:border-neutral-800">
            <dt>{a.label}</dt>
            <dd className="shrink-0 text-right">{a.note ? `${fmt(a.credits)}, ${a.note}` : fmt(a.credits)}</dd>
          </div>
        ))}
      </dl>
      <p className={HINT}>{PLAN_AND_USAGE_COPY.creditsFree}</p>
      <p className={HINT}>
        {provisional ? `${PLAN_AND_USAGE_COPY.creditsProvisional} ` : ""}
        <a href="/help/plan-and-usage#credits" className="underline underline-offset-2">
          {PLAN_AND_USAGE_COPY.creditsEveryPrice}
        </a>
      </p>
    </section>
  );
}

function BrandPill({ brand }: { brand: UsageBrandRow }) {
  return (
    <li className={PILL}>
      <span className="font-medium">{brand.name}</span>
      <span className="text-neutral-500 dark:text-neutral-400">{REGION[brand.region] ?? brand.region}</span>
      {brand.isThis ? <span className="rounded bg-blue-50 px-1 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">This brand</span> : null}
      {brand.status === "suspended" ? (
        <span className="rounded bg-amber-50 px-1 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">Suspended</span>
      ) : null}
    </li>
  );
}

function FeaturePill({ row }: { row: FeatureRow }) {
  const note = row.usable ? (row.included ? null : PLAN_AND_USAGE_COPY.granted) : row.needs ? needsText(row.needs) : PLAN_AND_USAGE_COPY.heldBack;
  return (
    <li className={`${PILL} ${row.usable ? "" : "text-neutral-500 dark:text-neutral-400"}`}>
      {row.label}
      {note ? <span className="text-neutral-500 dark:text-neutral-400">· {note}</span> : null}
    </li>
  );
}

/** With NEXT_PUBLIC_PLANS_ENABLED on and PLANS_ENABLED off: a neutral line, never "coming soon". */
export function PlansOff() {
  return <p className="max-w-2xl text-sm text-neutral-600 dark:text-neutral-300">{PLAN_AND_USAGE_COPY.plansOff}</p>;
}

/** organisationUsage threw (the brand record didn't load). */
export function PlanAndUsageFailed() {
  return <p className="max-w-2xl text-sm text-neutral-600 dark:text-neutral-300">{PLAN_AND_USAGE_COPY.failed}</p>;
}

export function PlanAndUsage({
  summary,
  people = false,
  ideas = false,
  creditsUi = isAiCreditsUiEnabled(),
}: {
  summary: UsageSummary;
  people?: boolean;
  ideas?: boolean;
  /** NEXT_PUBLIC_AI_CREDITS_ENABLED: the AI credits row and What things cost, when the summary has credits. */
  creditsUi?: boolean;
}) {
  const plan = planById(summary.plan);
  const org = summary.organisation;
  const orgView = org?.view === "organisation";
  const since = plan && org && org.plan === plan.id ? sinceText(org.planSince) : null;

  // A feature the plan leaves out (and no grant adds) is listed apart; the rest are pills. One
  // granted without what it needs (the autopilot without Next up) is a pill that says so.
  const shown = summary.features.filter((f) => f.usable || f.included || f.granted);
  const left = summary.features.filter((f) => !f.usable && !f.included && !f.granted);

  const brand = summary.thisBrand;
  const liveOver = brand.liveLaunches !== null && brand.liveLaunchesLimit !== null && brand.liveLaunches > brand.liveLaunchesLimit;
  // AI credits show only with the server's counts and the page's own switch; otherwise as before.
  const credits = creditsUi ? (summary.credits ?? null) : null;
  const orgNow = orgView ? (summary.allowances ?? []).filter((a) => a.counted && a.scope === "organisation" && !MONTHLY_ALLOWANCES.includes(a.key)) : [];
  const orgMonth = orgView ? (summary.allowances ?? []).filter((a) => MONTHLY_ALLOWANCES.includes(a.key) || !a.counted) : [];
  const orgOver = orgView && (summary.allowances ?? []).some((a) => a.over && a.scope === "organisation");

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-[1.1fr_1fr]">
        <section aria-labelledby="your-plan" className={`${CARD} space-y-3 self-start`}>
          <div className="space-y-1">
            <h2 id="your-plan" className="text-sm font-semibold">
              Your plan
            </h2>
            {/* Only in organisation view: the name is often another brand's (decision 21). */}
            {orgView && org?.name ? <p className={HINT}>{org.name}</p> : null}
            {plan ? <p className="text-2xl font-semibold">{plan.name}</p> : null}
            <p className="text-sm text-neutral-600 dark:text-neutral-300">
              {!plan ? PLAN_AND_USAGE_COPY.noPlan : plan.id === "self_hosted" ? PLAN_AND_USAGE_COPY.selfHosted : planSummary(plan, ideas)}
            </p>
            {since ? <p className={HINT}>{since}</p> : null}
          </div>

          {orgView && summary.brands ? (
            <div className="space-y-1.5">
              <h3 className={LABEL}>Brands on this plan</h3>
              <ul className="flex flex-wrap gap-1.5">
                {summary.brands.map((b) => (
                  <BrandPill key={b.id} brand={b} />
                ))}
              </ul>
            </div>
          ) : org ? (
            <p className={HINT}>{PLAN_AND_USAGE_COPY.brandView}</p>
          ) : null}

          <div className="space-y-1.5">
            <h3 className={LABEL}>{plan ? "What your plan includes" : "What this brand can use"}</h3>
            <ul className="flex flex-wrap gap-1.5">
              {everyPlanIncludes(people, ideas).map((name) => (
                <li key={name} className={PILL}>
                  {name}
                </li>
              ))}
              {shown.map((f) => (
                <FeaturePill key={f.feature} row={f} />
              ))}
            </ul>
            {left.length ? (
              <div className="space-y-1.5 pt-1">
                <p className={HINT}>{PLAN_AND_USAGE_COPY.notIncluded}</p>
                <ul className="flex flex-wrap gap-1.5">
                  {left.map((f) => (
                    <li key={f.feature} className={`${PILL} border-dashed text-neutral-500 dark:text-neutral-400`}>
                      {f.label}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </section>

        <div className="space-y-4">
          {orgView ? (
            <section aria-labelledby="your-organisation" className={`${CARD} space-y-4`}>
              <h2 id="your-organisation" className="text-sm font-semibold">
                Your organisation
              </h2>
              <div className="space-y-3">
                <h3 className={LABEL}>Now</h3>
                {orgNow.map((row) => (
                  <AllowanceMeter key={row.key} row={row} plan={plan} label={row.label} />
                ))}
              </div>
              {orgMonth.length || summary.organisationResources?.length ? (
                <div className="space-y-3">
                  <h3 className={LABEL}>This month</h3>
                  {orgMonth.map((row) =>
                    row.key === "aiCreditsPerMonth" && credits ? (
                      <CreditsMeter key={row.key} credits={credits} label={MONTH_ALLOWANCE_LABELS[row.key] ?? row.label} />
                    ) : (
                      <AllowanceMeter
                        key={row.key}
                        row={row.key === "aiCreditsPerMonth" ? { ...row, counted: false, used: null } : row}
                        plan={plan}
                        label={MONTH_ALLOWANCE_LABELS[row.key] ?? row.label}
                      />
                    ),
                  )}
                  {(summary.organisationResources ?? []).map((row) => (
                    <Meter
                      key={row.resource}
                      label={row.label}
                      value={row.used === null ? PLAN_AND_USAGE_COPY.couldNotCount : withUnit(fmt(row.used), row.unit)}
                    />
                  ))}
                </div>
              ) : null}
              {orgOver ? <p className="text-sm text-amber-800 dark:text-amber-300">{PLAN_AND_USAGE_COPY.over}</p> : null}
            </section>
          ) : null}

          <section aria-labelledby="this-brand" className={`${CARD} space-y-4`}>
            <h2 id="this-brand" className="text-sm font-semibold">
              This brand · {brand.name}
            </h2>
            <div className="space-y-3">
              <h3 className={LABEL}>Now</h3>
              <Meter label="People" value={brand.people === null ? PLAN_AND_USAGE_COPY.couldNotCount : fmt(brand.people)} />
              <Meter
                label={ideas ? "Live ideas" : "Live launches"}
                value={
                  brand.liveLaunches === null
                    ? PLAN_AND_USAGE_COPY.couldNotCount
                    : brand.liveLaunchesLimit === null && !plan
                      ? brand.liveLaunchesCapped
                        ? `${fmt(brand.liveLaunches)} or more`
                        : fmt(brand.liveLaunches)
                      : usedText(brand.liveLaunches, brand.liveLaunchesLimit, brand.liveLaunchesCapped)
                }
                used={brand.liveLaunches}
                limit={brand.liveLaunchesLimit}
              />
              {liveOver ? <p className="text-sm text-amber-800 dark:text-amber-300">{PLAN_AND_USAGE_COPY.over}</p> : null}
              {summary.lists ? (
                <Meter
                  label={LIST_PLAN.label}
                  value={summary.lists.used === null ? PLAN_AND_USAGE_COPY.couldNotCount : usedText(summary.lists.used, summary.lists.limit)}
                  used={summary.lists.used}
                  limit={summary.lists.limit}
                  note={summary.lists.limit !== null ? LIST_PLAN.archivedDontCount : null}
                />
              ) : null}
              {(summary.watched ?? []).map((row) => (
                <WatchedMeter key={row.list} row={row} />
              ))}
            </div>
            {summary.monthly.length || (credits && !orgView) ? (
              <div className="space-y-3">
                <h3 className={LABEL}>This month</h3>
                {/* Outside organisation view: this brand's own credits (the organisation's totals are its owners'). */}
                {credits && !orgView ? (
                  <Meter
                    label={PLAN_AND_USAGE_COPY.creditsThisBrand}
                    value={credits.thisBrand === null ? PLAN_AND_USAGE_COPY.couldNotCount : fmt(credits.thisBrand)}
                    note={[creditsByActionText(credits.byAction), creditsResetText(credits.resetsOn)].filter(Boolean).join(". ")}
                  />
                ) : null}
                {summary.monthly.map((row) => (
                  <MonthlyMeter key={row.feature} row={row} />
                ))}
                <p className={HINT}>{PLAN_AND_USAGE_COPY.month}</p>
              </div>
            ) : null}
          </section>
        </div>
      </div>

      {credits ? <WhatThingsCost provisional={credits.provisional} /> : null}

      <section aria-labelledby="how-to-change" className="max-w-2xl space-y-1">
        <h2 id="how-to-change" className="text-sm font-semibold">
          How to change
        </h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-300">{PLAN_AND_USAGE_COPY.change}</p>
      </section>
    </div>
  );
}
