import type { Region } from "@/lib/types/tenant";

/**
 * Where a new brand's data is suggested to live (Work task 81): the region nearest the founder's time
 * zone, of those this copy keeps data in. Only a suggestion, since a time zone can't say which law or
 * which customers matter to them: they can change it until they press Make my brand. It learns nothing
 * (`data_region` in src/lib/loops/registry.ts). Safe in the browser.
 */

/** Zones named for an ocean or another continent that belong to Europe's countries. */
const EUROPES = new Set(["Atlantic/Azores", "Atlantic/Canary", "Atlantic/Faroe", "Atlantic/Faeroe", "Atlantic/Madeira", "Atlantic/Reykjavik", "Arctic/Longyearbyen", "Asia/Famagusta", "Asia/Nicosia"]);
/** And nearest the United States. */
const AMERICAS = new Set(["Pacific/Honolulu", "Atlantic/Bermuda"]);

/** The part of the world a zone's name starts with. "UTC" and the like name no place at all. */
const NEAREST: Record<string, Region> = { America: "us", Europe: "eu", Africa: "eu", Asia: "asia", Australia: "asia", Indian: "asia", Pacific: "asia" };

/** Null when the zone says nothing, or nothing near is kept here: then the page never says it picked for them. */
export function regionForTimeZone(timeZone: string | null | undefined, here: readonly Region[]): Region | null {
  const zone = timeZone ?? "";
  const near = EUROPES.has(zone) ? "eu" : AMERICAS.has(zone) ? "us" : NEAREST[zone.split("/")[0]!];
  return near && here.includes(near) ? near : null;
}
