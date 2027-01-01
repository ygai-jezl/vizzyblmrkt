import { readCampaignSignups } from "@/lib/analytics/analytics";
import { loadFunnel } from "@/lib/invites/funnel";
import { meaningsOf, numberKeys } from "@/lib/metrics/meanings";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import { addUpAnswers } from "./answers";
import { countsOfIdea } from "./counts";
import { isIdeaSignalsEnabled } from "./flags";
import { offerOf } from "./offer";
import { alsoCountsLine, ANSWERS_WORDS, countedFromLine, countLine, SIGNALS_WORDS as W, pickedPriceLine, yesSoFar } from "./signalWords";
import { ideaProgress } from "./steps";
import { countsLine, listLine, stepShare, whyLine } from "./stepShare";
import { ideaDay } from "./words";

/**
 * What happened after people joined one idea (IDEA_SIGNALS_ENABLED, Work task 87), as Vizzy and coding
 * agents read it: the same figures as its Overview, worked out by the same code, each with what it
 * means. How many and never who: no address, no name, and nobody's own words. It reads the idea's
 * whole list, so it is for one idea at a time.
 */

/** Undefined while the switch is off and for a plain list. What can't be read says so, and fails nothing around it. */
export async function ideaSignals(ctx: TenantContext, campaign: Campaign, db?: FirestoreLike): Promise<Record<string, unknown> | undefined> {
  if (!isIdeaSignalsEnabled() || campaign.idea?.justAList) return undefined;
  try {
    return await read(ctx, campaign, db);
  } catch (err) {
    console.warn("[ideas] an idea's numbers couldn't be read for an agent:", err instanceof Error ? err.message : err);
    return { unread: W.unread };
  }
}

async function read(ctx: TenantContext, campaign: Campaign, db?: FirestoreLike): Promise<Record<string, unknown>> {
  const offer = offerOf(campaign);
  const asks = !!campaign.questions?.length;
  const joined = asks || offer?.then?.length ? await readCampaignSignups(ctx, campaign.id, db) : undefined;
  const progress = await ideaProgress(ctx, campaign, { db, joined });
  const funnel = progress?.funnel ?? (await loadFunnel(ctx, { campaignId: campaign.id }, db));
  const answers = joined && asks ? addUpAnswers(campaign, joined.signups, offer?.price) : null;
  const typed = countsOfIdea(campaign.idea);
  const view = {
    waitlist: { ideaWaitlisted: funnel.waitlisted, ideaVerified: funnel.verified, ...(funnel.invited ? { ideaInvited: funnel.invited } : {}) },
    steps: progress?.steps.map((s) => ({
      step: s.label,
      stepPeople: s.people,
      stepFromWaitlist: s.fromList,
      counts: countsLine(s),
      ofThoseBefore: stepShare(s, progress),
      ...(s.why ? { notCounted: whyLine(s) } : s.listWhy ? { note: listLine(s) } : {}),
      ...(s.action && s.alsoIn.length ? { alsoCounted: alsoCountsLine(s.alsoIn, s.action.name) } : {}),
    })) ?? [],
    ...(progress?.yes
      ? { aYes: { yesWanted: progress.yes.wanted, step: progress.yes.step.label, soFar: progress.yes.step.people === null ? whyLine(progress.yes.step) : yesSoFar({ ...progress.yes, ...progress.yes.step, people: progress.yes.step.people }) } }
      : {}),
    ...(progress?.since ? { countedFrom: countedFromLine(ideaDay(progress.since)) } : {}),
    ...(progress?.notes.length ? { alsoSay: progress.notes } : {}),
    answers: answers
      ? {
          answeredPeople: answers.answered,
          questions: answers.questions.map((q) => ({
            question: q.question,
            answeredPeople: q.answered,
            ...(q.how === "words" ? { inTheirOwnWords: W.ownWords } : { choices: q.choices.map((c) => ({ choice: c.label, pickedPeople: c.picked, ...(c.earlier ? { noLongerOffered: true } : {}) })) }),
            ...(q.pay ? { pickedThePrice: pickedPriceLine(q.pay) } : {}),
          })),
          ...(joined!.truncated ? { capped: ANSWERS_WORDS.capped } : {}),
        }
      : null,
    // In words, so nobody adds one to a number above.
    typedByHand: typed.map((c) => countLine(c)),
  };
  return { ...view, ...(typed.length ? { typedByHandUse: W.typedUse } : {}), use: W.use, meanings: meaningsOf(numberKeys(view)) };
}
