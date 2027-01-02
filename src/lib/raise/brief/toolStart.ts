import type { FindChoice, FindTool } from "@/lib/raise/find/find";
import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import { countryName } from "./countries";
import { ROUND_LABEL, SECTOR_LABEL } from "./labels";
import type { Said } from "./phrases";
import { readRounds } from "./rounds";
import { readSectors } from "./sectors";

/**
 * Where a connected tool's search starts, from what the brand is raising (RAISE_BRIEF_ENABLED): the
 * tool's own choice for each answer, or none where it has no such word, or several. A person sees
 * every one before they press Search, and can change it. Pure.
 */

export interface ToolStart {
  stage: FindChoice | null;
  sector: FindChoice | null;
  /** `value` as the screen's own list holds a place: "country:GB", or "region:UK" where a tool has only regions. */
  where: FindChoice | null;
  /** The brand's sectors, when the tool has a sector of none of their names. */
  noSector: string[];
}

/** The choice with this very name, else the only one whose words mean it and nothing else. */
function choiceFor<K extends string>(choices: readonly FindChoice[], label: string, key: K, read: (words: string) => Said<K>): FindChoice | null {
  const named = choices.find((c) => c.label.toLowerCase() === label.toLowerCase());
  if (named) return named;
  const means = choices.filter((c) => {
    const said = read(c.label);
    return said.yes.size === 1 && said.yes.has(key) && !said.unread.length;
  });
  return means.length === 1 ? means[0]! : null;
}

export function toolStart(tool: Pick<FindTool, "stages" | "sectors" | "regions" | "countries">, brief: RaiseBriefAnswers): ToolStart {
  const sectors = brief.sectors.map((s) => choiceFor(tool.sectors, SECTOR_LABEL[s], s, readSectors));
  const sector = sectors.find((s) => s !== null) ?? null;
  const country = tool.countries.find((c) => c.value === brief.country);
  const region = tool.regions.find((r) => r.label === countryName(brief.country));
  return {
    stage: choiceFor(tool.stages, ROUND_LABEL[brief.round], brief.round, readRounds),
    sector,
    where: country ? { value: `country:${country.value}`, label: country.label } : region ? { value: `region:${region.value}`, label: region.label } : null,
    noSector: tool.sectors.length && !sector ? brief.sectors.map((s) => SECTOR_LABEL[s]) : [],
  };
}
