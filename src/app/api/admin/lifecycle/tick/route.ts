import { NextResponse } from "next/server";
import { isPasswordSigninEnabled } from "@/lib/auth/flags";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { workerSecretMatches } from "@/lib/http/workerSecret";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { isWaitlistEngineEnabled } from "@/lib/lifecycle/waitlist/flags";
import { isPersonLinksEnabled } from "@/lib/audience/flags";
import { isCompetitorArticlesEnabled, isCompetitorsEnabled } from "@/lib/competitors/flags";
import { isPublisherSuggestEnabled, isPublishersEnabled } from "@/lib/publishers/flags";
import { isStrategyCheckEnabled, isStrategyResultsEnabled } from "@/lib/brandStrategy/flags";
import { isSearchIndexEnabled } from "@/lib/search/flags";
import { isSignalsDataForSeoEnabled } from "@/lib/signals/flags";
import { isAutopilotEnabled } from "@/lib/autopilot/flags";
import { isBlogFreshnessEnabled, isBlogLiveWatchEnabled, isBlogRefreshEnabled } from "@/lib/brandMap/flags";
import { isSitesHostingEnabled, isSitesPagesEnabled, isSitesTagVerifyEnabled } from "@/lib/sites/flags";
import { isConnectorsEnabled } from "@/lib/connectors/flags";
import { isSettingsEraseEnabled } from "@/lib/settings/flags";
import { isAgentRecordEnabled } from "@/lib/agentRecord/flags";
import { isRaiseFollowupsEnabled } from "@/lib/raise/pipeline/flags";
import { isAssetTranslationsEnabled } from "@/lib/i18n/flags";
import { logTickMemory, timedTickJob } from "@/lib/lifecycle/tickLog";
import { isImageStyleVersionsOn } from "@/lib/content/imageStyle/flags";
import { isLoopsEnabled, isLoopsRetroOn } from "@/lib/loops/flags";
import { isVoiceInsightsEnabled } from "@/lib/voiceInsights/flags";
import { isBqAnonymiseDeletedEnabled } from "@/lib/analytics/flags";
import { isWorkDeliveryEnabled, isWorkShipPathEnabled } from "@/lib/work/flags";
import { isPlansEnabled } from "@/lib/plans/flags";
import { isBrandResultEnabled } from "@/lib/results/flags";
import { isScreensTick } from "@/lib/productScreens/sweepTick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Run the lifecycle journeys (due enrolments + outbound webhooks). Two callers:
 *  - Cloud Scheduler, every 2 minutes, with `X-Worker-Secret:
 *    $LIFECYCLE_WORKER_SECRET` — fans out across every tenant and region;
 *  - a signed-in admin — runs their own tenant only.
 * Product journeys run while LIFECYCLE_ENABLED is on, and waitlist journeys
 * (engine move) while WAITLIST_ENGINE_ENABLED is on, and the person record sweep
 * while AUDIENCE_PERSON_LINKS_ENABLED is on. With all three off the scheduler gets
 * a no-op 200 (so it doesn't alarm on a dark deploy) and everyone else a 404.
 *
 * Competitors' weekly and monthly checks (COMPETITORS_ENABLED) ride the scheduler's call
 * too, after the journeys, with what is left of the request's time: never past 105s from
 * its start (the scheduler gives up at 120s). A signed-in admin's call never runs them.
 * Brand search's check (SEARCH_INDEX_ENABLED) rides it the same way, about every 10 minutes, and
 * so does collecting finished Google lookups (SIGNALS_DATAFORSEO_ENABLED). Connected data's lane
 * (CONNECTORS_ENABLED) runs about every 30 minutes, at a tick of its own: its housekeeping whatever
 * the collect switch says, and collecting with CONNECTORS_COLLECT_ENABLED (ADR-0012).
 *
 * Each job's code is loaded inside the branch that runs it, so a job whose switch is off never
 * loads (and never holds memory on the instance). Only the switches are read up front. A job's
 * deadline is set before its code loads, so loading counts against its own budget.
 *
 * Publishers (PUBLISHERS_ENABLED) ride beside the competitors' checks in a job of their own, the
 * `publishers` job, within 40 seconds: setups, the daily checks that are due, and each brand's
 * clean-up of old days, and with PUBLISHER_ARTICLES_ENABLED up to 2 publisher article reads beside
 * them, logging how much the heap grew as the loops lane does (src/lib/publishers/tick.ts).
 *
 * The weekly strategy check (STRATEGY_CHECK_ENABLED) rides beside the competitors' checks, about every
 * 30 minutes at a tick of its own, a few brands a run (src/lib/brandStrategy/check.ts).
 *
 * How it went's monthly look (STRATEGY_RESULTS_ENABLED) runs about every 30 minutes too, at a tick of
 * its own (every 15th, at offset 4), from the 2nd of each month, a few brands a run, whatever
 * Competitors says (src/lib/brandStrategy/month.ts).
 *
 * The clean-up of unconfirmed password accounts (PASSWORD_SIGNIN_ENABLED) rides it beside them, at
 * most once an hour across instances (src/lib/auth/cleanup.ts).
 *
 * The learning loops lane (src/lib/loops/tick.ts) rides it too while image style versions are on
 * (IMAGE_STYLE_VERSIONS_ENABLED) or the learning loops are (LOOPS_ENABLED), every 5th tick at
 * offset 1, within its own 20 second budget. The weekly retro
 * (LOOPS_RETRO_ENABLED, learning loops step 6) rides it first, on its own 30 seconds, never past the
 * tick's end: the route passes the tick's end and this copy's repo reader in, and the brand work
 * gets its 20 seconds from when the retro ends. With only the retro on, the lane runs the retro alone.
 * An owner's erase of an archived field's values (SETTINGS_ERASE_ENABLED, ADR-0023) moves on beside
 * them too, a page at a time from each running job's cursor; with the switch off a job waits.
 *
 * The agent record's catch-up (AGENT_RECORD_ENABLED, ADR-0026) rides it as well: each brand once a
 * day, in the 2 minute slot its id falls in, closing what Vizzy, research and the autopilot drafted
 * that moved on another way.
 *
 * Follow-ups from the investor and funding board (RAISE_FOLLOWUPS_ENABLED) run about hourly, at a
 * tick of their own (every 30th, at offset 13), within their own budget: open ones put in step with
 * their people at any hour, new ones raised 6 to 9 in each brand's morning.
 *
 * Journey emails in other languages (ASSET_TRANSLATIONS_ENABLED) are planned and translated on every
 * tick, a few calls a run, for the brands a publish marked; the rest cost nothing.
 *
 * Voice chat insights (VOICE_INSIGHTS_ENABLED, ADR-0032) run every 5th tick at offset 3, within their
 * own budget: a page of each granted brand's chats marked due, under its daily cap
 * (src/lib/voiceInsights/tick.ts).
 *
 * Work's delivery lane (WORK_DELIVERY_ENABLED, ADR-0038) runs every 5th tick at offset 4 (5@4), within
 * its own 15 second budget: the pull requests linked to Work tasks that are due, read through each
 * brand's read only GitHub App, a few installations at once (src/lib/work/delivery/lane.ts).
 *
 * How you ship's daily run (WORK_SHIP_PATH_ENABLED, Work task 63) looks every 5th tick at offset 0
 * (5@0), the one after the delivery lane's, within its own 30 second budget. Most runs read one
 * bookmark and stop. Once a day it reads the day's Log and the repos' promotions, and writes how
 * each repo ships (src/lib/work/shipPath/run.ts). It runs with the delivery lane off too, from the
 * steps the Log's entries say.
 *
 * One number, one week (BRAND_RESULT_ENABLED, Work task 82) runs about every 30 minutes, at a tick of
 * its own (every 15th, at offset 12): from the Wednesday after a week ends, it counts the number each
 * brand picked and keeps the week with what went out in it, up to 3 brands a run
 * (src/lib/results/tick.ts).
 *
 * What a brand's move to another organisation left behind (PLANS_ENABLED, ADR-0020) is looked for on
 * every tick, within its own 20 seconds: one query, which nearly always finds no brand
 * (src/lib/work/moves.ts).
 *
 * Pictures of public pages that nobody kept (PRODUCT_SCREENS_ENABLED, Work task 90) are deleted once
 * they are a day old, about hourly, at a tick of its own (every 30th, at offset 17). Whether the switch
 * is on or not, so turning it off leaves none behind: with none there, it is one look in the files bucket.
 *
 * Anonymising deleted rows in the BigQuery mirror (BQ_ANONYMISE_DELETED_ENABLED, ADR-0036) runs in
 * two windows a day, 03:00 to 05:00 and 15:00 to 17:00 UTC, judged by when the tick started. It
 * starts with the tick, beside the journeys, because it only submits BigQuery jobs and waits for
 * them (no brand read, no Firestore, little memory), so it gets most of the request's time. A job
 * still running when its wait ends finishes in BigQuery (src/lib/analytics/anonymise.ts).
 */
const SCHEDULER_LIMIT_MS = 105_000;
const COMPETITORS_BUDGET_MS = 25_000;
/** Competitor articles (COMPETITOR_ARTICLES_ENABLED) are read beside the checks: up to 3 reads of about 30s each. */
const ARTICLES_BUDGET_MS = 40_000;
/**
 * Publishers (PUBLISHERS_ENABLED) run beside the competitor jobs, within their own budget: setups,
 * the daily checks that are due, and each brand's clean-up of old days.
 */
const PUBLISHERS_BUDGET_MS = 40_000;
/** Brand search's check runs beside them, within its own budget. */
const SEARCH_BUDGET_MS = 30_000;
/** Google lookups (SIGNALS_DATAFORSEO_ENABLED) finished by DataForSEO are collected beside them too. */
const SIGNALS_BUDGET_MS = 25_000;
/** The article autopilot (CREATE_ARTICLE_AUTOPILOT_ENABLED): one step of a run can take over a minute. */
const AUTOPILOT_BUDGET_MS = 90_000;
/** Found live (BLOG_LIVE_WATCH_ENABLED): a few pages of the brands' own sites, every 10 minutes. */
const LIVE_WATCH_BUDGET_MS = 25_000;
// The daily check of connected pages (SITES_PAGES_ENABLED): a few page reads a tick.
const PAGE_CHECKS_BUDGET_MS = 20_000;
/** Connected data's lane (CONNECTORS_ENABLED): every 15th tick, at offset 7. */
const CONNECTORS_BUDGET_MS = 25_000;
/** Article freshness (BLOG_FRESHNESS_ENABLED): each brand's live articles once a day, a few brands a tick. */
const FRESHNESS_BUDGET_MS = 20_000;
/** Article refresh reviews (BLOG_REFRESH_ENABLED): a step or two of running reviews; research can take a minute. */
const REFRESH_BUDGET_MS = 90_000;
/** The weekly strategy check (STRATEGY_CHECK_ENABLED): a few reads for each of up to 3 brands. */
const STRATEGY_CHECK_BUDGET_MS = 10_000;
/**
 * How it went's monthly look (STRATEGY_RESULTS_ENABLED): up to 3 brands, each started only with time
 * left for the slowest connector's live read (up to 20 s), like connected data's lane.
 */
const STRATEGY_MONTH_BUDGET_MS = 25_000;
/** Unconfirmed password accounts (PASSWORD_SIGNIN_ENABLED): once an hour, a short run. */
const AUTH_CLEANUP_BUDGET_MS = 10_000;
/** The learning loops lane (IMAGE_STYLE_VERSIONS_ENABLED or LOOPS_ENABLED): a page of brands, about every 10 minutes. */
const LOOPS_BUDGET_MS = 20_000;
/** Erasing archived fields' values (SETTINGS_ERASE_ENABLED): running jobs move on a page at a time. */
const FIELD_ERASE_BUDGET_MS = 20_000;
/** The agent record's catch-up (AGENT_RECORD_ENABLED): the brands in this tick's slot, a few reads each. */
const AGENT_RECORD_BUDGET_MS = 15_000;
/** Follow-ups from the investor and funding board (RAISE_FOLLOWUPS_ENABLED): every 30th tick, at offset 13. */
const RAISE_FOLLOWUPS_BUDGET_MS = 15_000;
/** Translations (ASSET_TRANSLATIONS_ENABLED): a few calls of up to 45s each, for marked brands only. */
const TRANSLATIONS_BUDGET_MS = 95_000;
/** Voice chat insights (VOICE_INSIGHTS_ENABLED): a few reads of up to 30s each, every 5th tick. */
const VOICE_INSIGHTS_BUDGET_MS = 70_000;
/** The BigQuery mirror's deleted rows (BQ_ANONYMISE_DELETED_ENABLED): waits for its jobs up to 100 s from the tick's start. */
const BQ_ANONYMISE_BUDGET_MS = 100_000;
/** Work's delivery lane (WORK_DELIVERY_ENABLED): every 5th tick at offset 4, at most 60 pull requests a run. */
const DELIVERY_BUDGET_MS = 15_000;
/** How you ship's daily run (WORK_SHIP_PATH_ENABLED): every 5th tick at offset 0, and nothing to do but once a day. Up to 10 s for each busy repo. */
const SHIP_PATH_BUDGET_MS = 30_000;
/** What a brand's move left behind (PLANS_ENABLED): nearly always one query. */
const WORK_MOVES_BUDGET_MS = 20_000;
/** Pictures of public pages nobody kept: one look in the files bucket, and a delete for each. */
const WAITING_SCREENS_BUDGET_MS = 15_000;

export async function POST(req: Request) {
  const started = Date.now();
  const machine = workerSecretMatches(req.headers.get("x-worker-secret"), process.env.LIFECYCLE_WORKER_SECRET);
  const product = isLifecycleEnabled();
  const waitlist = isWaitlistEngineEnabled();
  const people = isPersonLinksEnabled();
  const competitors = isCompetitorsEnabled();
  const publishers = isPublishersEnabled();
  const search = isSearchIndexEnabled();
  const signals = isSignalsDataForSeoEnabled();
  const autopilot = isAutopilotEnabled();
  const liveWatch = isBlogLiveWatchEnabled();
  const pageChecks = isSitesPagesEnabled() || isSitesTagVerifyEnabled() || isSitesHostingEnabled();
  const connectors = isConnectorsEnabled();
  const freshness = isBlogFreshnessEnabled();
  const refresh = isBlogRefreshEnabled();
  const authCleanup = isPasswordSigninEnabled();
  const retro = isLoopsRetroOn();
  const loops = isImageStyleVersionsOn() || isLoopsEnabled() || retro;
  const fieldErase = isSettingsEraseEnabled();
  const agentRecord = isAgentRecordEnabled();
  const raiseFollowups = isRaiseFollowupsEnabled();
  const translations = isAssetTranslationsEnabled();
  const strategyMonth = isStrategyResultsEnabled();
  const voiceInsights = isVoiceInsightsEnabled();
  const bqAnonymise = isBqAnonymiseDeletedEnabled();
  const delivery = isWorkDeliveryEnabled();
  const shipPath = isWorkShipPathEnabled();
  const resultWeeks = isBrandResultEnabled();
  const workMoves = isPlansEnabled();
  const waitingScreens = Boolean(process.env.EMAIL_ASSET_BUCKET) && isScreensTick(started);
  const journeys = product || waitlist || people;
  if (!journeys && !(machine && (competitors || publishers || search || signals || autopilot || liveWatch || pageChecks || connectors || freshness || refresh || authCleanup || loops || fieldErase || agentRecord || raiseFollowups || translations || strategyMonth || voiceInsights || bqAnonymise || delivery || shipPath || resultWeeks || workMoves || waitingScreens))) {
    return machine
      ? NextResponse.json({ ok: true, skipped: "lifecycle_disabled" })
      : NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (machine) {
    // Each job logs "[tick] <job> <ms>ms" as it ends, and the instance's memory is logged once
    // the tick is done (tickLog.ts).
    try {
      // Started first, beside the journeys: it only waits on BigQuery jobs it submits.
      const bqAnonymiseRun = bqAnonymise
        ? timedTickJob("bq-anonymise", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + BQ_ANONYMISE_BUDGET_MS);
            const { runBqAnonymiseLane } = await import("@/lib/analytics/anonymise");
            return runBqAnonymiseLane({ startedMs: started, deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[bq-anonymise] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const result = journeys
        ? await timedTickJob("journeys", async () => {
            const { runLifecycleTick } = await import("@/lib/lifecycle/runner");
            return runLifecycleTick({}, { product, waitlist });
          })
        : {};
      let competitorChecks = null;
      let publisherChecks = null;
      let articleReads = null;
      let strategyChecks = null;
      const searchSweep = search
        ? timedTickJob("search", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + SEARCH_BUDGET_MS);
            const { runSearchSweeps } = await import("@/lib/search/sweep");
            // Whether this is a check, and whose family turn, judged when the tick began: the
            // journeys before it can take up to 80 s.
            return runSearchSweeps({ deadlineMs, startedMs: started });
          }).catch((err: unknown) => {
            console.warn(`[search] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const signalCollect = signals
        ? timedTickJob("signals", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + SIGNALS_BUDGET_MS);
            const { runSignals } = await import("@/lib/signals/tick");
            return runSignals({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[signals] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const autopilotRun = autopilot
        ? timedTickJob("autopilot", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + AUTOPILOT_BUDGET_MS);
            const { runAutopilot } = await import("@/lib/autopilot/tick");
            return runAutopilot({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[autopilot] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const liveWatchRun = liveWatch
        ? timedTickJob("live-watch", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + LIVE_WATCH_BUDGET_MS);
            const { runLiveWatch } = await import("@/lib/content/blog/liveWatch");
            return runLiveWatch({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[live-watch] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const pageChecksRun = pageChecks
        ? timedTickJob("page-checks", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + PAGE_CHECKS_BUDGET_MS);
            const { runPageLane } = await import("@/lib/sites/pageCheckLane");
            return runPageLane({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[page-checks] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const freshnessRun = freshness
        ? timedTickJob("freshness", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + FRESHNESS_BUDGET_MS);
            const { runFreshness } = await import("@/lib/content/blog/freshnessWatch");
            return runFreshness({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[freshness] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const refreshRun = refresh
        ? timedTickJob("refresh", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + REFRESH_BUDGET_MS);
            const { runRefreshReviews } = await import("@/lib/content/blog/refreshReview");
            return runRefreshReviews({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[refresh] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const authCleanupRun = authCleanup
        ? timedTickJob("auth-cleanup", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + AUTH_CLEANUP_BUDGET_MS);
            const { runAuthCleanup } = await import("@/lib/auth/cleanup");
            return runAuthCleanup({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[auth] clean-up failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const fieldEraseRun = fieldErase
        ? timedTickJob("field-erase", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + FIELD_ERASE_BUDGET_MS);
            const { runFieldErase } = await import("@/lib/settings/eraseArchived");
            return runFieldErase({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[erase] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const agentRecordRun = agentRecord
        ? timedTickJob("agent-record", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + AGENT_RECORD_BUDGET_MS);
            const { runAgentRecordCatchUp } = await import("@/lib/agentRecord/catchUp");
            return runAgentRecordCatchUp({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[agent-record] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const connectorsRun = connectors
        ? timedTickJob("connectors", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + CONNECTORS_BUDGET_MS);
            const { runConnectorsLane } = await import("@/lib/connectors/collect/tick");
            return runConnectorsLane({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[connectors] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const loopsRun = loops
        ? timedTickJob(
            "loops",
            async () => {
              const tickEndMs = started + SCHEDULER_LIMIT_MS;
              const deadlineMs = Math.min(tickEndMs, Date.now() + LOOPS_BUDGET_MS);
              const { runLoopsLane } = await import("@/lib/loops/tick");
              // The weekly retro reads this copy's repo through the delivery line's door; loaded only with its switch on.
              const readSourceRepo = retro ? (await import("@/lib/work/delivery/sourceRepo")).readSourceRepo : undefined;
              return runLoopsLane({ deadlineMs, tickEndMs, budgetMs: LOOPS_BUDGET_MS }, { readSourceRepo });
            },
            Date.now,
            (r) =>
              r.skipped === "tick"
                ? ""
                : `brands=${r.brands} rows=${r.rows} heapDeltaMiB=${r.heapDeltaMiB}${r.skipped ? ` skipped=${r.skipped}` : ""}${r.retro !== undefined ? ` retro=${r.retro ?? "none"}` : ""}`,
          ).catch((err: unknown) => {
            console.warn(`[loops] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const translationsRun = translations
        ? timedTickJob("translations", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + TRANSLATIONS_BUDGET_MS);
            const { runTranslations } = await import("@/lib/i18n/translationsTick");
            return runTranslations({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[translations] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const raiseFollowupsRun = raiseFollowups
        ? timedTickJob("raise-followups", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + RAISE_FOLLOWUPS_BUDGET_MS);
            const { runRaiseFollowups } = await import("@/lib/raise/pipeline/followupsTick");
            return runRaiseFollowups({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[raise] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const strategyMonthRun = strategyMonth
        ? timedTickJob("strategy-month", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + STRATEGY_MONTH_BUDGET_MS);
            const { runStrategyMonths } = await import("@/lib/brandStrategy/month");
            return runStrategyMonths({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[strategy-month] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const resultWeeksRun = resultWeeks
        ? timedTickJob("result-weeks", async () => {
            const { runResultWeeks, RESULT_WEEKS_BUDGET_MS } = await import("@/lib/results/tick");
            // Up to 3 brands, one whose number is a tool's only with time left for its slowest answer (15 s).
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + RESULT_WEEKS_BUDGET_MS);
            // Whose turn it is, judged when the tick began: the journeys before it can take up to 80 s.
            return runResultWeeks({ deadlineMs, startedMs: started });
          }).catch((err: unknown) => {
            console.warn(`[result-weeks] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const voiceInsightsRun = voiceInsights
        ? timedTickJob("voice-insights", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + VOICE_INSIGHTS_BUDGET_MS);
            const { runVoiceInsightsLane } = await import("@/lib/voiceInsights/lane");
            return runVoiceInsightsLane({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[voice-insights] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const deliveryRun = delivery
        ? timedTickJob(
            "delivery",
            async () => {
              const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + DELIVERY_BUDGET_MS);
              const { runDeliveryLane } = await import("@/lib/work/delivery/lane");
              return runDeliveryLane({ deadlineMs });
            },
            Date.now,
            (r) => (r.skipped === "tick" ? "" : `prs=${r.prs} calls=${r.calls} notModified=${r.notModified} failed=${r.failedReads} open=${r.open}${r.skipped ? ` skipped=${r.skipped}` : ""}`),
          ).catch((err: unknown) => {
            console.warn(`[delivery] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const shipPathRun = shipPath
        ? timedTickJob(
            "ship-path",
            async () => {
              const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + SHIP_PATH_BUDGET_MS);
              const { runShipPathLane } = await import("@/lib/work/shipPath/run");
              return runShipPathLane({ deadlineMs });
            },
            Date.now,
            (r) => (r.skipped === "tick" || r.skipped === "done" ? "" : `repos=${r.repos} tasks=${r.tasks} failed=${r.failedReads} left=${r.left}${r.skipped ? ` skipped=${r.skipped}` : ""}`),
          ).catch((err: unknown) => {
            console.warn(`[ship-path] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const workMovesRun = workMoves
        ? timedTickJob("work-moves", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + WORK_MOVES_BUDGET_MS);
            const { finishWorkMoves } = await import("@/lib/work/moves");
            return finishWorkMoves({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[work-moves] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          })
        : Promise.resolve(null);
      const waitingScreensRun = waitingScreens
        ? timedTickJob("waiting-screens", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + WAITING_SCREENS_BUDGET_MS);
            const { sweepWaitingScreens } = await import("@/lib/tenant/waitingScreens");
            return sweepWaitingScreens({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[waiting-screens] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return 0;
          })
        : Promise.resolve(0);
      if (competitors) {
        // The checks, the article reads, the strategy check and the publishers run side by side, each within its own budget.
        const [checks, reads, strategy, publisherRun] = await Promise.all([
          timedTickJob("competitors", async () => {
            const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + COMPETITORS_BUDGET_MS);
            const { runCompetitorChecks } = await import("@/lib/competitors/tick");
            return runCompetitorChecks({ deadlineMs });
          }).catch((err: unknown) => {
            console.warn(`[competitors] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return null;
          }),
          isCompetitorArticlesEnabled()
            ? timedTickJob("competitor-articles", async () => {
                const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + ARTICLES_BUDGET_MS);
                const { runArticleReads } = await import("@/lib/competitors/articleTick");
                return runArticleReads({ deadlineMs });
              }).catch((err: unknown) => {
                console.warn(`[competitors] article reads failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
                return null;
              })
            : Promise.resolve(null),
          isStrategyCheckEnabled()
            ? timedTickJob("strategy-check", async () => {
                const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + STRATEGY_CHECK_BUDGET_MS);
                const { runStrategyChecks } = await import("@/lib/brandStrategy/check");
                return runStrategyChecks({ deadlineMs });
              }).catch((err: unknown) => {
                console.warn(`[strategy-check] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
                return null;
              })
            : Promise.resolve(null),
          publishers
            ? timedTickJob(
                "publishers",
                async () => {
                  const deadlineMs = Math.min(started + SCHEDULER_LIMIT_MS, Date.now() + PUBLISHERS_BUDGET_MS);
                  const { runPublisherChecks } = await import("@/lib/publishers/tick");
                  return runPublisherChecks({ deadlineMs });
                },
                Date.now,
                // Reads' counts only with Publisher reads on, and Suggested publishers' only with their switch
                // on, so the line is as before with them off.
                (r) =>
                  `brands=${r.brands} read=${r.read} due=${r.due} setups=${r.setups} checks=${r.checks} drained=${r.drained} cleaned=${r.cleaned}${r.articles ? ` articles=${r.articles.started} articlesRead=${r.articles.read}` : ""}${isPublisherSuggestEnabled() ? ` suggested=${r.suggested} suggestFailed=${r.suggestFailed}` : ""} heapDeltaMiB=${r.heapDeltaMiB}`,
              ).catch((err: unknown) => {
                console.warn(`[publishers] tick failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
                return null;
              })
            : Promise.resolve(null),
        ]);
        competitorChecks = checks;
        articleReads = reads;
        strategyChecks = strategy;
        publisherChecks = publisherRun;
      }
      const searchResult = await searchSweep;
      const signalResult = await signalCollect;
      const autopilotResult = await autopilotRun;
      const liveWatchResult = await liveWatchRun;
      const pageChecksResult = await pageChecksRun;
      const connectorsResult = await connectorsRun;
      const freshnessResult = await freshnessRun;
      const refreshResult = await refreshRun;
      const authCleanupResult = await authCleanupRun;
      const loopsResult = await loopsRun;
      const fieldEraseResult = await fieldEraseRun;
      const agentRecordResult = await agentRecordRun;
      const raiseFollowupsResult = await raiseFollowupsRun;
      const translationsResult = await translationsRun;
      const strategyMonthResult = await strategyMonthRun;
      const voiceInsightsResult = await voiceInsightsRun;
      const bqAnonymiseResult = await bqAnonymiseRun;
      const deliveryResult = await deliveryRun;
      const shipPathResult = await shipPathRun;
      const resultWeeksResult = await resultWeeksRun;
      const workMovesResult = await workMovesRun;
      const waitingScreensResult = await waitingScreensRun;
      return NextResponse.json({
        ok: true,
        mode: "all_tenants",
        ...result,
        ...(competitors ? { competitors: competitorChecks } : {}),
        ...(articleReads ? { competitorArticles: articleReads } : {}),
        ...(publisherChecks?.brands ? { publishers: publisherChecks } : {}),
        ...(strategyChecks?.brands ? { strategyCheck: strategyChecks } : {}),
        ...(searchResult?.scanned ? { search: searchResult } : {}),
        ...(signalResult?.tenants ? { signals: signalResult } : {}),
        ...(autopilotResult?.tenants ? { autopilot: autopilotResult } : {}),
        ...(liveWatchResult?.brands ? { liveWatch: liveWatchResult } : {}),
        ...(pageChecksResult?.checked || pageChecksResult?.tags.checked || pageChecksResult?.addresses.brands ? { pageChecks: pageChecksResult } : {}),
        ...(connectorsResult?.brands ? { connectors: connectorsResult } : {}),
        ...(freshnessResult?.brands ? { freshness: freshnessResult } : {}),
        ...(refreshResult?.brands ? { refresh: refreshResult } : {}),
        ...(authCleanupResult ? { authCleanup: authCleanupResult } : {}),
        ...(loopsResult?.brands
          ? { loops: { brands: loopsResult.brands, idle: loopsResult.idle, learned: loopsResult.learned, verdicts: loopsResult.verdicts, ...(loopsResult.reported ? { reported: loopsResult.reported } : {}) } }
          : {}),
        ...(fieldEraseResult?.jobs ? { fieldErase: fieldEraseResult } : {}),
        ...(agentRecordResult?.brands ? { agentRecord: agentRecordResult } : {}),
        ...(raiseFollowupsResult?.brands ? { raiseFollowups: raiseFollowupsResult } : {}),
        ...(translationsResult?.brands ? { translations: translationsResult } : {}),
        ...(strategyMonthResult?.brands ? { strategyMonth: strategyMonthResult } : {}),
        ...(voiceInsightsResult?.brands ? { voiceInsights: voiceInsightsResult } : {}),
        ...(deliveryResult && !deliveryResult.skipped
          ? { delivery: { regions: deliveryResult.regions, tasks: deliveryResult.tasks, prs: deliveryResult.prs, calls: deliveryResult.calls, failed: deliveryResult.failedReads, open: deliveryResult.open } }
          : {}),
        ...(shipPathResult && !shipPathResult.skipped ? { shipPath: { regions: shipPathResult.regions, repos: shipPathResult.repos, tasks: shipPathResult.tasks, failed: shipPathResult.failedReads, left: shipPathResult.left } } : {}),
        ...(resultWeeksResult?.brands ? { resultWeeks: resultWeeksResult } : {}),
        ...(workMovesResult?.brands ? { workMoves: workMovesResult } : {}),
        ...(waitingScreensResult ? { waitingScreens: waitingScreensResult } : {}),
        ...(bqAnonymiseResult ? { bqAnonymise: { window: bqAnonymiseResult.window, docs: bqAnonymiseResult.docs, rows: bqAnonymiseResult.rows, left: bqAnonymiseResult.left } } : {}),
      });
    } finally {
      logTickMemory();
    }
  }

  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let result = {};
  if (product) {
    const { drainLifecycleTenant } = await import("@/lib/lifecycle/runner");
    result = await drainLifecycleTenant(admin);
  }
  let waitlistResult = null;
  if (waitlist) {
    const { runWaitlistTick } = await import("@/lib/lifecycle/waitlist/tick");
    waitlistResult = await runWaitlistTick(admin);
  }
  return NextResponse.json({ ok: true, mode: "tenant", ...result, ...(waitlistResult ? { waitlist: waitlistResult } : {}) });
}
