import type { JourneySkills, PieceSkills } from "@/lib/types/brandSkill";

/**
 * The words of the line under a draft that names its skills. Apart from the component, so a help page
 * can quote them. `press` is the button that writes the draft again on that screen.
 */

export const DRAFT_SKILLS_COPY = {
  tried: "Tried:",
  noted: (press = "Regenerate") => `Noted. Press ${press} to write it without this skill.`,
  unread: (press = "Regenerate") => `YouGrow couldn't check your skills this time, so it wrote this without them. Press ${press} to try again.`,
  inEmails: (n: number, of: number) => `, in ${n} of ${of} ${of === 1 ? "email" : "emails"}`,
  unreadIn: (n: number, of: number) => `YouGrow couldn't check your skills for ${n} of the ${of} emails, so it wrote ${n === 1 ? "that one" : "those"} without them.`,
  leftOut: (name: string) => `${name} also fits, but both together were too long.`,
  tooLong: (files: string[]) => `${and(files)}, which ${files.length === 1 ? "was" : "were"} too long to include`,
  cantRead: (files: string[]) => `${and(files)}, which couldn't be read`,
} as const;

const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(""));

/** What follows a skill's name in a journey: how many of its emails it shaped, and any files it went without. */
export const inJourney = (skills: JourneySkills, s: JourneySkills["used"][number]): string =>
  `${DRAFT_SKILLS_COPY.inEmails(s.emails.length, skills.of)}${withoutFiles(skills.files, s.skillId) || "."}`;

/** What follows a skill's name when it was followed without some of its files. */
export function withoutFiles(files: PieceSkills["files"], skillId: string): string {
  const named = (why: string) => files.filter((f) => f.skillId === skillId && f.why === why).map((f) => f.path.slice(f.path.lastIndexOf("/") + 1));
  const [long, unread] = [named("too_long"), named("unread")];
  const parts = [...(long.length ? [DRAFT_SKILLS_COPY.tooLong(long)] : []), ...(unread.length ? [DRAFT_SKILLS_COPY.cantRead(unread)] : [])];
  return parts.length ? `, without ${parts.join(", and without ")}.` : "";
}
