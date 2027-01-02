import { writingLanguageOf } from "@/lib/i18n/writingLanguage";
import { localDateKey, resolveTimezone } from "@/lib/lifecycle/sendWindow";
import type { Tenant } from "@/lib/types/tenant";
import { RELEASE_LIMITS, type Release } from "./types";

/** What a release takes from its brand: the name its headings say, and the language a new one is written in. */
export interface ReleaseBrand {
  company: string;
  language: string;
}

/**
 * The brand's own language, and American English for a brand whose time zone is there, so that its
 * first line gives the day the way the papers it is for do.
 */
export function releaseBrand(tenant: Pick<Tenant, "tenantName" | "defaultLocale" | "timeZone"> | null | undefined): ReleaseBrand {
  const language = writingLanguageOf(tenant);
  const american = /^(?:America|US)\/|^Pacific\/Honolulu$/.test(tenant?.timeZone ?? "");
  return { company: (tenant?.tenantName?.trim() || "Your brand").slice(0, RELEASE_LIMITS.company), language: language === "en" && american ? "en-US" : language };
}

/** The day it is for the brand, as 2027-02-03. */
export const brandToday = (tenant: Pick<Tenant, "timeZone"> | null | undefined, now = new Date()): string => localDateKey(now.getTime(), resolveTimezone(tenant?.timeZone));

/** A release nobody has saved yet: nothing in it but the About the brand's last one ended with. */
export const newRelease = ({ company, language }: ReleaseBrand, about = ""): Release => ({
  version: 0,
  language,
  company,
  headline: "",
  place: "",
  date: "",
  opening: "",
  blocks: [],
  about,
  unsure: [],
  approved: null,
});
