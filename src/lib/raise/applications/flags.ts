import { isRaiseKitEnabled, isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";

/**
 * Application drafts (RAISE_APPLICATIONS_ENABLED): Content › Raise kit › Applications, where the team
 * pastes an accelerator's or grant's questions, writes or checks an answer to each, and copies them
 * into the form. YouGrow never submits anything. Needs the Raise kit; every call also needs the
 * brand's Raise kit grant. Server only: pages pass what is on to their client components.
 *
 * Off, the Applications tab, its pages, routes and help page are gone (404), and applications already
 * kept stay as they were.
 */
export function isRaiseApplicationsEnabled(): boolean {
  return isRaiseKitEnabled() && process.env.RAISE_APPLICATIONS_ENABLED === "true";
}

/**
 * Vizzy answering an application's questions from the chat (needs VIZZY_RAISE_ENABLED too): it reads
 * the questions and saves answers, admins only, never replacing one a person wrote unless asked.
 */
export function isVizzyRaiseApplicationsEnabled(): boolean {
  return isRaiseApplicationsEnabled() && isVizzyRaiseEnabled();
}
