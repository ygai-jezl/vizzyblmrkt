import type { BriefRound, SectorKey } from "@/lib/types/raiseBrief";

/**
 * The words for the rounds and sectors a founder picks from (RAISE_BRIEF_ENABLED). Apart from the
 * words lists use for them (rounds.ts and sectors.ts), so a screen never loads those. Pure and
 * client safe.
 */

export const ROUND_LABEL: Readonly<Record<BriefRound, string>> = { pre_seed: "Pre-seed", seed: "Seed", series_a: "Series A", later: "Later" };

export const SECTOR_LABEL: Readonly<Record<SectorKey, string>> = {
  software: "Software",
  ai: "AI",
  money: "Money and finance",
  health: "Health",
  food_drink: "Food and drink",
  home: "Home",
  clothes: "Clothes",
  beauty: "Beauty",
  shops: "Shops and online selling",
  travel: "Travel",
  property: "Property",
  education: "Education",
  work: "Work and jobs",
  climate: "Climate and energy",
  transport: "Transport",
  farming: "Farming",
  making: "Manufacturing and hardware",
  games_media: "Games and media",
  sport: "Sport and fitness",
  family: "Family and children",
  pets: "Pets",
  science: "Science",
  security: "Security",
  good_causes: "Charity and social good",
};

/** Places an English sentence puts "the" before: "based in the Netherlands", "a fund in the UK". */
const WITH_THE = /^(United |Netherlands|Philippines|Bahamas|Gambia|Maldives|Isle of Man|Central African|Dominican Republic|Democratic Republic|Republic of)|Islands$|^(UK|USA?|UAE|EU|U\.K\.|U\.S\.(A\.)?)$/;
export const withThe = (place: string): string => (WITH_THE.test(place) ? `the ${place}` : place);
