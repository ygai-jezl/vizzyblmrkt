import type { ReactElement } from "react";
import type { IdeaProgress, IdeaStepCount, StepWhy } from "@/lib/ideas/steps";
import { ideaProgress } from "@/lib/ideas/steps";
import { alsoCountsLine, countedFromLine, countedLine, PROGRESS_WORDS as W, shareLine, STEP_WORDS, WHY_LINES, yesSoFar } from "@/lib/ideas/signalWords";
import { stepShare } from "@/lib/ideas/stepShare";
import { OFFER_LINES, yesLine } from "@/lib/ideas/offerWords";
import { ideaDay } from "@/lib/ideas/words";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";

/**
 * How far people have got with an idea that has steps of its own (IDEA_SIGNALS_ENABLED, Work task 87),
 * in place of the Overview's four tiles. It looks through the brand's customers, so it streams in on
 * its own. When it can't be worked out at all, the tiles (`otherwise`) are there instead.
 */
export async function IdeaSteps({ ctx, campaign, joined, below, otherwise }: { ctx: TenantContext; campaign: Campaign; joined: { signups: ReadonlyArray<Pick<Signup, "email">>; truncated: boolean }; below: string; otherwise: ReactElement }) {
  const progress = await ideaProgress(ctx, campaign, { joined }).catch((err) => {
    console.warn("[ideas] an idea's steps couldn't be counted:", err instanceof Error ? err.message : err);
    return null;
  });
  return progress ? <IdeaStepsCard progress={progress} below={below} /> : otherwise;
}

/** The same card while it counts. */
export function IdeaStepsLoading() {
  return (
    <section aria-busy className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <h2 className="text-sm font-semibold">{W.title}</h2>
      <p className="mt-2 text-sm text-neutral-500">{W.counting}</p>
    </section>
  );
}

const num = (n: number) => n.toLocaleString("en-GB");

/** Why a step has no number, in a sentence. */
function whyLine(why: StepWhy, action: IdeaStepCount["action"]): string {
  if (why === "not_picked") return W.notPicked;
  if (why === "unread") return W.unread;
  return action ? WHY_LINES[why](action) : W.shopGone;
}

/** What a step counts, in words. Null when nobody has said, or the shop is gone without a trace. */
export function countsLine(s: Pick<IdeaStepCount, "counts" | "action">): string | null {
  if (s.counts?.kind === "app") return s.counts.stage === "signedUp" ? STEP_WORDS.signedUp : STEP_WORDS.activated;
  return s.counts && s.action ? countedLine(s.action, s.counts.times) : null;
}

/** A step's number as its row shows it: the people from the list, or everyone when nobody can tell them apart. */
export const shownPeople = (s: Pick<IdeaStepCount, "people" | "fromList">) => s.fromList ?? s.people;

export function IdeaStepsCard({ progress: p, below }: { progress: IdeaProgress; below: string }) {
  const top = Math.max(1, p.funnel.waitlisted);
  const invites = p.steps.some((s) => s.counts?.kind === "app");
  const also = [...new Map(p.steps.flatMap((s) => (s.action && s.alsoIn.length ? [[`${s.action.name}|${s.action.source}`, alsoCountsLine(s.alsoIn, s.action.name)] as const] : []))).values()];
  const ofList = (n: number) => (p.funnel.waitlisted ? shareLine(Math.round((n / p.funnel.waitlisted) * 100), W.waitlisted.toLowerCase()) : null);
  return (
    <section aria-labelledby="idea-steps-title" className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="idea-steps-title" className="text-sm font-semibold">
          {W.title}
        </h2>
        <span className="text-xs text-neutral-500">{W.once}</span>
      </div>
      <ol className="mt-3 space-y-3">
        <Row label={W.waitlisted} n={p.funnel.waitlisted} top={top} />
        <Row label={W.verified} n={p.funnel.verified} top={top} share={ofList(p.funnel.verified)} />
        {invites ? <Row label={W.invited} n={p.funnel.invited} top={top} share={ofList(p.funnel.invited)} /> : null}
        {p.steps.map((s) => {
          const share = stepShare(s, p);
          return (
            <Row
              key={s.id}
              label={s.label}
              n={shownPeople(s)}
              top={top}
              share={share ? shareLine(share.percent, share.of) : null}
              note={s.why ? whyLine(s.why, s.action) : [countsLine(s), s.fromList === null ? W.listUnknown : null].filter(Boolean).join(". ")}
            />
          );
        })}
      </ol>
      {p.yes ? (
        <div className="mt-4 rounded-md bg-neutral-50 px-3 py-2 text-sm dark:bg-neutral-900">
          <p className="font-medium">
            {OFFER_LINES.yes} {yesLine({ count: p.yes.wanted, words: p.yes.words })}
          </p>
          <p className="text-neutral-600 dark:text-neutral-300">
            {p.yes.step.label}: {p.yes.step.people === null ? W.notCounted.toLowerCase() : yesSoFar({ wanted: p.yes.wanted, people: p.yes.step.people, fromList: p.yes.step.fromList, listOnly: p.yes.step.listOnly })}
          </p>
        </div>
      ) : null}
      {also.map((line) => (
        <p key={line} className="mt-3 text-xs text-amber-700 dark:text-amber-400">
          {line}
        </p>
      ))}
      <p className="mt-3 text-xs text-neutral-500">
        {p.since ? `${countedFromLine(ideaDay(p.since))} ` : ""}
        {below}
      </p>
    </section>
  );
}

function Row({ label, n, top, share = null, note = null }: { label: string; n: number | null; top: number; share?: string | null; note?: string | null }) {
  return (
    <li>
      <div className="flex items-center gap-3 text-sm">
        <span className="w-32 shrink-0 break-words sm:w-44">{label}</span>
        <span aria-hidden className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
          {n ? <span className="block h-full rounded-full bg-blue-600 dark:bg-blue-400" style={{ width: `${Math.min(100, (n / top) * 100)}%` }} /> : null}
        </span>
        <span className={`w-24 shrink-0 text-right tabular-nums sm:w-28 ${n === null ? "text-xs text-neutral-500" : "font-semibold"}`}>{n === null ? W.notCounted : num(n)}</span>
        <span className="hidden w-32 shrink-0 text-xs text-neutral-500 sm:block">{share}</span>
      </div>
      {share ? <p className="text-xs text-neutral-500 sm:hidden">{share}</p> : null}
      {note ? <p className="mt-0.5 text-xs text-neutral-500">{note}</p> : null}
    </li>
  );
}
