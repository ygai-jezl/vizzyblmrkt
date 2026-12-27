import { NextResponse } from "next/server";
import { isWorkRulesEnabled } from "../flags";

/** While WORK_RULES_ENABLED (or WORK_KEYS_ENABLED) is off the rules routes aren't there: 404, before the session is read. */
export function rulesOff(): NextResponse | null {
  return isWorkRulesEnabled() ? null : NextResponse.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
}
