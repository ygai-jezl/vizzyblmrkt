import { NextResponse } from "next/server";
import { isWorkRulesEnabled, isWorkSessionLearningEnabled } from "../flags";

const gone = () => NextResponse.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });

/** While WORK_RULES_ENABLED (or WORK_KEYS_ENABLED) is off the rules routes aren't there: 404, before the session is read. */
export function rulesOff(): NextResponse | null {
  return isWorkRulesEnabled() ? null : gone();
}

/** The same while WORK_SESSION_LEARNING_ENABLED is off, for what only learned rules have: Pause, and In the repo. */
export function learningOff(): NextResponse | null {
  return isWorkSessionLearningEnabled() ? null : gone();
}
