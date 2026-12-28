/**
 * Brand skills (BRAND_SKILLS_ENABLED, Work task 59): a brand writes how it does a job, and an admin
 * turns it on. Off unless "true". Off: no page, card or Review row, and every route answers off.
 * The server reads it and passes what a screen needs, so there is no public copy.
 */
export function isBrandSkillsEnabled(): boolean {
  return process.env.BRAND_SKILLS_ENABLED === "true";
}

/**
 * The app's writers follow a brand's skills too, not only Vizzy (BRAND_SKILLS_WRITERS_ENABLED, Work
 * task 86). Needs brand skills on. Off: every prompt is as it was, and nothing new is read, kept or
 * shown.
 */
export function isBrandSkillsWritersEnabled(): boolean {
  return process.env.BRAND_SKILLS_WRITERS_ENABLED === "true" && isBrandSkillsEnabled();
}
