/**
 * Brand skills (BRAND_SKILLS_ENABLED, Work task 59): a brand writes how it does a job, and an admin
 * turns it on. Off unless "true". Off: no page, card or Review row, and every route answers off.
 * The server reads it and passes what a screen needs, so there is no public copy.
 */
export function isBrandSkillsEnabled(): boolean {
  return process.env.BRAND_SKILLS_ENABLED === "true";
}
