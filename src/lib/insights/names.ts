import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";

/** A launch's welcome journey, on either engine. */
export const launchJourneyName = (launch: string): string => `Welcome & nurture · ${launch}`;

/**
 * People-facing names for the email programmes behind a journey id (nav v2
 * phase 4): a launch's welcome journey (journey_{launch}, or lcjw_… once it
 * has moved to the lifecycle engine), its invites (invite_{launch}) and
 * lifecycle journeys (lcj_…). A launch that's gone is "a launch", or "an idea"
 * while the words are on (isIdeaWordsEnabled(); this runs on the server). One that
 * can't be read reads as gone too, unless `strict`, when the read throws: for a name
 * that is kept.
 */
export async function emailNames(ctx: TenantContext, journeyIds: string[], db?: FirestoreLike, opts: { strict?: boolean } = {}): Promise<Map<string, string>> {
  const repos = forTenant(ctx, db);
  const read = <T>(p: Promise<T | null>): Promise<T | null> => (opts.strict ? p : p.catch(() => null));
  const out = new Map<string, string>();
  const launchIds = new Set<string>();
  const lifecycleIds: string[] = [];
  for (const id of journeyIds) {
    if (id.startsWith("journey_")) launchIds.add(id.slice("journey_".length));
    else if (id.startsWith("invite_")) launchIds.add(id.slice("invite_".length));
    else if (id.startsWith("lcj")) lifecycleIds.push(id);
  }
  const journeys = await Promise.all(lifecycleIds.map((id) => read(repos.lifecycleJourneys.getById(id))));
  for (const j of journeys) if (j?.audience?.kind === "waitlist") launchIds.add(j.audience.campaignId);
  const launches = await Promise.all([...launchIds].map((id) => read(repos.campaigns.getById(id))));
  const launchName = new Map(launches.filter(Boolean).map((c) => [c!.id, c!.waitlistName]));
  const gone = ideaWord(isIdeaWordsEnabled()).a;
  for (const id of journeyIds) {
    if (id.startsWith("journey_")) out.set(id, launchJourneyName(launchName.get(id.slice(8)) ?? gone));
    else if (id.startsWith("invite_")) out.set(id, `Product invite · ${launchName.get(id.slice(7)) ?? gone}`);
  }
  for (const j of journeys) {
    if (!j) continue;
    out.set(j.id, j.audience?.kind === "waitlist" ? launchJourneyName(launchName.get(j.audience.campaignId) ?? gone) : j.name);
  }
  return out;
}

/** Where each programme is edited. */
export function emailHref(journeyId: string): string {
  if (journeyId.startsWith("journey_")) return `/admin/launches/${journeyId.slice(8)}/journey`;
  if (journeyId.startsWith("invite_")) return `/admin/launches/${journeyId.slice(7)}/invites`;
  return `/admin/lifecycle/${journeyId}`;
}
