import { BRAND_SKILL_LIMITS } from "@/lib/types/brandSkill";

/** What the Skills screens share in the browser: one way to call the routes, and what each refusal means. */

export const SKILLS_API = "/api/admin/brand-kit/skills";

type Sent<T> = { ok: true; data: T } | { ok: false; message: string; error?: string };

export const sendSkill = <T>(path: string, method: string, body?: unknown): Promise<Sent<T>> =>
  call<T>(path, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

/** The same, for a form that carries a file. */
export const sendSkillForm = <T>(path: string, form: FormData): Promise<Sent<T>> => call<T>(path, { method: "POST", body: form });

async function call<T>(path: string, init: RequestInit): Promise<Sent<T>> {
  try {
    const res = await fetch(`${SKILLS_API}${path}`, init);
    const data = ((await res.json().catch(() => null)) ?? {}) as T & { error?: string };
    return res.ok ? { ok: true, data } : { ok: false, message: skillProblem(data.error), error: data.error };
  } catch {
    return { ok: false, message: skillProblem(undefined) };
  }
}

const PROBLEMS: Record<string, string> = {
  newer_version: "Someone saved a newer version while you had this open. Copy anything you want to keep, then reload the page.",
  too_many_skills: `A brand can keep ${BRAND_SKILL_LIMITS.MAX_SKILLS} skills. Remove one first.`,
  too_many_on: `${BRAND_SKILL_LIMITS.MAX_ON} skills can be on at once. Turn one off first.`,
  too_many_versions: "This skill has as many versions as it can keep. Export it, then write a new one.",
  too_long: `A skill can be turned on with up to ${BRAND_SKILL_LIMITS.MAX_WORDS_ON.toLocaleString("en")} words. Make it shorter and save it first.`,
  not_checked: "There is more to look at in this skill than the page can show, so it can't be turned on. Make it shorter and save it first.",
  being_removed: "This skill is being removed. Remove it again if it is still here.",
  not_removed: "Its files couldn't all be removed. It is off and can't be used. Remove it again.",
  files_unavailable: "One of its files couldn't be read, so there is no download. Try again.",
  empty: "There is nothing in it.",
  too_big: "That file is over 5 MB, the most a skill can be.",
  too_big_unpacked: "It is over 20 MB once unpacked, the most a skill can be.",
  too_many_files: "It has more than 200 files, the most a skill can have.",
  bad_zip: "That .zip couldn't be opened. Make it again and try once more.",
  locked_zip: "That .zip has a password. Make one without it.",
  unsafe_zip: "That .zip has links, or file names that point outside its folder or hold characters you can't see, so none of it was kept.",
  no_skill: "There is no SKILL.md in it, so it isn't a skill.",
  wrong_type: "Choose a SKILL.md, a .zip or a .skill file.",
  not_text: "Its SKILL.md isn't plain text.",
  bad_header: "The settings at the top of its SKILL.md, between the --- lines, couldn't be read. Fix them, or take them out and try again.",
  no_instructions: "Its SKILL.md has no instructions.",
  too_long_text: `Its instructions are over ${BRAND_SKILL_LIMITS.MAX_INSTRUCTIONS.toLocaleString("en")} characters, the most a skill can be.`,
  no_file_store: "This copy of YouGrow has nowhere to keep files, so a skill that comes with files can't be saved. Bring its SKILL.md on its own.",
  not_kept: "It couldn't be saved, and none of it was kept. Try again.",
  rate_limited: "That's a lot of imports in a short time. Try again in a while.",
  adapts_used: `Vizzy can adapt ${BRAND_SKILL_LIMITS.ADAPTS_A_DAY} skills a day for a brand, and today's are used. Try again tomorrow.`,
  not_adapted: "Vizzy couldn't write a draft this time. Try again.",
  forbidden: "Only an admin can do that.",
  not_included: "Skills aren't in your plan.",
  not_found: "This skill was removed.",
  invalid_input: "That couldn't be saved. A skill needs a name, when to use it and instructions.",
  unauthorized: "You're signed out. Copy your words, then sign in again.",
};

export function skillProblem(error: string | undefined): string {
  return (error && PROBLEMS[error]) || "That didn't work. Check your connection and try again.";
}
