import type { JourneySkills, PieceSkills } from "@/lib/types/brandSkill";

/**
 * What a draft followed, in a sentence Vizzy passes on (BRAND_SKILLS_WRITERS_ENABLED): it comes from
 * our record of what went into the prompt, so Vizzy never has to guess. Starts with a space, and is
 * "" when there is nothing to say. Pure.
 */

const NOT_CHECKED = "The brand's skills couldn't be checked this time";
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(""));
const quoted = (name: string) => `"${name.replace(/"/g, "'")}"`;

/** One draft: an email, an invite. */
export function skillsSaid(skills: Pick<PieceSkills, "used" | "unread"> | null | undefined): string {
  if (skills?.used.length) return ` It follows the brand's ${skills.used.length > 1 ? "skills" : "skill"} ${list(skills.used.map((s) => quoted(s.name)))}.`;
  return skills?.unread ? ` ${NOT_CHECKED}, so it was written without them.` : "";
}

/** Several drafts at once, `of` of them: which skill, and in how many. */
function inSeveral(used: Array<{ name: string; n: number }>, unread: number, of: number, noun: string): string {
  const followed = used.length ? ` Skills followed: ${list(used.map((s) => `${quoted(s.name)} in ${s.n} of ${of} ${noun}`))}.` : "";
  const not = !unread ? "" : unread >= of ? ` ${NOT_CHECKED}, so they were written without them.` : ` ${NOT_CHECKED} for ${unread} of ${of} ${noun}.`;
  return followed + not;
}

export function journeySkillsSaid(skills: JourneySkills | null | undefined): string {
  if (!skills) return "";
  return inSeveral(skills.used.map((s) => ({ name: s.name, n: s.emails.length })), skills.unread ? skills.of : skills.unreadIn, skills.of, "emails");
}

/** The pieces of a content workflow just written. */
export function pieceSkillsSaid(pieces: ReadonlyArray<Pick<PieceSkills, "used" | "unread"> | null | undefined>): string {
  if (pieces.length === 1) return skillsSaid(pieces[0]);
  const used = new Map<string, { name: string; n: number }>();
  for (const s of pieces.flatMap((p) => p?.used ?? [])) used.set(s.skillId, { name: s.name, n: (used.get(s.skillId)?.n ?? 0) + 1 });
  return inSeveral([...used.values()], pieces.filter((p) => p?.unread).length, pieces.length, "pieces");
}
