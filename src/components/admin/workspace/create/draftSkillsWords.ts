import type { PieceSkills } from "@/lib/types/brandSkill";

/** The words of the line under a draft that names its skills. Apart from the component, so a help page can quote them. */

export const DRAFT_SKILLS_COPY = {
  noted: "Noted. Press Regenerate to write it without this skill.",
  unread: "YouGrow couldn't check your skills this time, so it wrote this without them. Press Regenerate to try again.",
  leftOut: (name: string) => `${name} also fits, but both together were too long.`,
  tooLong: (files: string[]) => `${and(files)}, which ${files.length === 1 ? "was" : "were"} too long to include`,
  cantRead: (files: string[]) => `${and(files)}, which couldn't be read`,
} as const;

const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(""));

/** What follows a skill's name when it was followed without some of its files. */
export function withoutFiles(files: PieceSkills["files"], skillId: string): string {
  const named = (why: string) => files.filter((f) => f.skillId === skillId && f.why === why).map((f) => f.path.slice(f.path.lastIndexOf("/") + 1));
  const [long, unread] = [named("too_long"), named("unread")];
  const parts = [...(long.length ? [DRAFT_SKILLS_COPY.tooLong(long)] : []), ...(unread.length ? [DRAFT_SKILLS_COPY.cantRead(unread)] : [])];
  return parts.length ? `, without ${parts.join(", and without ")}.` : "";
}
