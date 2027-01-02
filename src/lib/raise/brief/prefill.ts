import { decidedBrandMap } from "@/lib/brandMap/store";
import { isOnboardingEnabled } from "@/lib/onboarding/flags";
import { isRaiseKitEnabled } from "@/lib/raise/docs/flags";
import { listRaiseDocs } from "@/lib/raise/docs/store";
import type { DeckStage } from "@/lib/raise/docs/types";
import { currencyFor } from "@/lib/raise/pipeline/presets";
import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { BRIEF_LIMITS, type BriefRound, type BriefStage, type SectorKey } from "@/lib/types/raiseBrief";
import type { ProfileStage } from "@/lib/types/businessProfile";
import type { Tenant } from "@/lib/types/tenant";
import { countryOfZone } from "./countries";
import { sectorsOf } from "./sectors";

/**
 * What the answers to What you're raising start at (RAISE_BRIEF_ENABLED), from what the brand has
 * told YouGrow already: its investor deck, its brand map, its time zone and About your business. Each
 * fills only its own answer and nothing else, one that can't be read leaves it empty, and nothing is
 * kept until an admin presses Save. How much is never filled in. Reads only.
 */

export interface BriefStart {
  /** The round every investor deck of theirs is for. */
  round: BriefRound | null;
  /** From the brand map's category, at most BRIEF_LIMITS.sectors. */
  sectors: SectorKey[];
  /** The country its time zone is in. */
  country: string | null;
  stage: BriefStage | null;
  /** The money its time zone uses. */
  currency: string;
}

const DECK_ROUND: Readonly<Record<DeckStage, BriefRound | null>> = { pre_seed: "pre_seed", seed: "seed", loan: null };
const NOW: Readonly<Record<ProfileStage, BriefStage>> = { idea: "idea", launched: "running", established: "running" };

/** The round the brand's own investor decks are for (a fund's copy follows its main deck), or null when two differ. */
function roundOfDecks(decks: ReadonlyArray<{ audience: string; stage: DeckStage; fund?: string }>): BriefRound | null {
  const rounds = new Set(decks.filter((d) => d.audience === "investor" && !d.fund).map((d) => DECK_ROUND[d.stage]));
  return rounds.size === 1 ? [...rounds][0]! : null;
}

/** Where the answers start for a brand that has saved none. */
export async function briefStart(ctx: TenantContext, tenant: Pick<Tenant, "timeZone" | "businessProfile"> | null, db?: FirestoreLike): Promise<BriefStart> {
  const [decks, map] = await Promise.all([isRaiseKitEnabled() ? listRaiseDocs(ctx, { db }).catch(() => []) : [], decidedBrandMap(ctx, db).catch(() => null)]);
  const stage = isOnboardingEnabled() ? tenant?.businessProfile?.answers.stage : undefined;
  return {
    round: roundOfDecks(decks),
    sectors: sectorsOf(map?.identity.category ?? "", BRIEF_LIMITS.sectors),
    country: countryOfZone(tenant?.timeZone),
    stage: stage ? NOW[stage] : null,
    currency: currencyFor(tenant?.timeZone),
  };
}
