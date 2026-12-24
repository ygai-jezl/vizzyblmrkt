import { BRAND_SKILL_LIMITS } from "@/lib/types/brandSkill";

/** What the Skills screens share in the browser: one way to call the routes, and what each refusal means. */

export const SKILLS_API = "/api/admin/brand-kit/skills";

export async function sendSkill<T>(path: string, method: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const res = await fetch(`${SKILLS_API}${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = ((await res.json().catch(() => null)) ?? {}) as T & { error?: string };
    return res.ok ? { ok: true, data } : { ok: false, message: skillProblem(data.error) };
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
  forbidden: "Only an admin can do that.",
  not_included: "Skills aren't in your plan.",
  not_found: "This skill was removed.",
  invalid_input: "That couldn't be saved. A skill needs a name, when to use it and instructions.",
  unauthorized: "You're signed out. Copy your words, then sign in again.",
};

export function skillProblem(error: string | undefined): string {
  return (error && PROBLEMS[error]) || "That didn't work. Check your connection and try again.";
}
