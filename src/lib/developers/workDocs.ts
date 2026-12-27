import { GATE_STATES, nextWords, type Gate, type GateState, type PlanLinkState } from "@/lib/work/buildGate";
import { isWorkRulesEnabled } from "@/lib/work/flags";
import type { KeyReadTool } from "@/lib/work/keyTools";
import { KEY_CALL_MESSAGES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import type { RemovedKind } from "@/lib/work/sessions/scan";
import type { WorkWho } from "@/lib/work/types";
import { WORK_MESSAGES } from "@/lib/work/words";

/**
 * What /developers/work and the OpenAPI spec say about Work keys (K's Work slice, plan section
 * 10): the REST reads and the tools they mirror, what `next` tells an agent in each state of the
 * build gate, and the errors a key's calls answer. Pure, and built from the code's own words, so
 * the docs can't drift: src/lib/developers/workDocs.test.ts checks each read against its route
 * and each error's status against the code that answers it.
 */

/** One REST read: the route, the read tool it runs, and the query it takes. */
export interface WorkRestRead {
  /** As OpenAPI writes it, with `{ref}`, `{step}` and `{id}`. */
  path: string;
  tool: KeyReadTool;
  /** The path's own parameters, which are the tool's too. */
  pathParams: readonly ("ref" | "step" | "id")[];
  /** The query parameters the route reads, each one of the tool's arguments. */
  query: readonly string[];
  summary: string;
  /** A made up call for the curl example, after the origin. */
  example: string;
  /** What its tool can refuse with, beyond the gate's answers (codes from WORK_TOOL_ERRORS). */
  refusals: readonly string[];
}

/** The work-a-task skill in this repo, which /developers/work offers as an example a team can copy. */
export const WORK_SKILL_PATH = ".claude/skills/work-a-task/SKILL.md";

export const WORK_REST_BASE = "/api/v2/work";

export const WORK_REST_READS: readonly WorkRestRead[] = [
  { path: `${WORK_REST_BASE}/me`, tool: "whoami", pathParams: [], query: [], summary: "Who this key is", example: `${WORK_REST_BASE}/me`, refusals: [] },
  {
    path: `${WORK_REST_BASE}/tasks`,
    tool: "list_tasks",
    pathParams: [],
    query: ["status", "stage", "brand", "must_have", "checks_due", "ready", "agent_can_build", "plan_waiting"],
    summary: "List the tasks the key's person sees",
    example: `${WORK_REST_BASE}/tasks?plan_waiting=1`,
    refusals: ["invalid_input", "filter_unknown", "list_limited", "list_organisation_limited"],
  },
  {
    path: `${WORK_REST_BASE}/tasks/{ref}`,
    tool: "get_task",
    pathParams: ["ref"],
    query: ["include"],
    summary: "Read one task",
    example: `${WORK_REST_BASE}/tasks/76`,
    refusals: ["invalid_input", "ref_bad", "not_found"],
  },
  {
    path: `${WORK_REST_BASE}/tasks/{ref}/plans/{step}`,
    tool: "get_plan",
    pathParams: ["ref", "step"],
    query: ["version", "part"],
    summary: "Read a task's plan or build plan",
    example: `${WORK_REST_BASE}/tasks/76/plans/build?version=2`,
    refusals: ["invalid_input", "ref_bad", "not_found", "plan_missing", "part_missing"],
  },
  {
    path: `${WORK_REST_BASE}/log`,
    tool: "get_log",
    pathParams: [],
    query: ["day"],
    summary: "Read a day of the Log",
    example: `${WORK_REST_BASE}/log?day=2026-11-26`,
    refusals: ["invalid_input", "list_limited", "list_organisation_limited"],
  },
  {
    path: `${WORK_REST_BASE}/decisions`,
    tool: "list_decisions",
    pathParams: [],
    query: ["ref"],
    summary: "List decisions",
    example: `${WORK_REST_BASE}/decisions?ref=76`,
    refusals: ["invalid_input", "ref_bad", "not_found", "list_limited", "list_organisation_limited"],
  },
  {
    path: `${WORK_REST_BASE}/sessions/{id}`,
    tool: "get_session",
    pathParams: ["id"],
    query: ["part"],
    summary: "Read a coding session",
    example: `${WORK_REST_BASE}/sessions/ws_abcdefghijklmnopqrst?part=2`,
    refusals: ["invalid_input", "session_missing", "part_missing"],
  },
  {
    path: `${WORK_REST_BASE}/sessions/{id}/transcript`,
    tool: "read_transcript",
    pathParams: ["id"],
    query: ["part", "page", "include", "find"],
    summary: "Read a page of a coding session's transcript",
    example: `${WORK_REST_BASE}/sessions/ws_abcdefghijklmnopqrst/transcript?part=1&include=tool_calls`,
    refusals: ["invalid_input", "session_missing", "transcript_forbidden", "transcript_none", "part_missing", "transcript_reads_limited"],
  },
];

// --- Next for the agent ----------------------------------------------------------------------------

const NINA = "u_nina";
const SAVED = "2026-11-26T09:58:00.000Z";
const ASKED = "2026-11-26T10:02:00.000Z";
const DECIDED = "2026-11-26T10:42:00.000Z";
const LATER = "2026-11-26T11:30:00.000Z";

function link(step: "plan" | "build", o: { version: string; at?: string; asked?: boolean; decided?: { option: "a" | "b" | "c"; why?: string; at?: string } }): PlanLinkState {
  const by: WorkWho = { kind: "coding_agent", id: "wk_example" };
  return {
    title: step === "plan" ? "Export notes as Markdown" : "Export notes: the build",
    url: null,
    planId: `wp_example_${step}_${o.version}`,
    version: o.version,
    step,
    by,
    at: o.at ?? SAVED,
    asked: o.asked || o.decided ? { at: ASKED, by } : null,
    state: o.decided ? (o.decided.option === "a" ? "approved" : o.decided.option === "b" ? "change_it" : "not_now") : "not_approved_yet",
    decisionId: o.decided ? `wl_example_${step}_${o.version}` : null,
    decided: o.decided ? { option: o.decided.option, by: NINA, at: o.decided.at ?? DECIDED, why: o.decided.why ?? null } : null,
  };
}

const APPROVED_PLAN = link("plan", { version: "2", decided: { option: "a" } });
const gate = (state: GateState, plan: PlanLinkState | null, buildPlan: PlanLinkState | null = null, pullRequest: number | null = null): Gate => ({
  state,
  open: state === "build" || state === "in_review",
  plan,
  buildPlan,
  stale: false,
  pullRequest,
});

/** One gate for each state, on a made up task (#76, Export notes as Markdown, at Lumen Notes). */
const EXAMPLES: Record<GateState, Gate> = {
  plan: gate("plan", null),
  ask_plan: gate("ask_plan", link("plan", { version: "1" })),
  wait_plan: gate("wait_plan", link("plan", { version: "2", asked: true })),
  change_plan: gate("change_plan", link("plan", { version: "1", decided: { option: "b", why: "Keep each export under 5 MB, and leave out images for now." } })),
  stop: gate("stop", link("plan", { version: "2", decided: { option: "c" } })),
  no_repo: gate("no_repo", APPROVED_PLAN),
  build_plan: gate("build_plan", APPROVED_PLAN),
  ask_build_plan: gate("ask_build_plan", APPROVED_PLAN, link("build", { version: "1", at: LATER })),
  wait_build_plan: gate("wait_build_plan", APPROVED_PLAN, link("build", { version: "1", at: LATER, asked: true })),
  change_build_plan: gate("change_build_plan", APPROVED_PLAN, link("build", { version: "1", at: LATER, decided: { option: "b", why: "Write the tests first.", at: LATER } })),
  needs_tick: gate("needs_tick", APPROVED_PLAN, link("build", { version: "1", at: LATER, decided: { option: "a", at: LATER } })),
  build: gate("build", APPROVED_PLAN, link("build", { version: "1", at: LATER, decided: { option: "a", at: LATER } })),
  in_review: gate("in_review", APPROVED_PLAN, link("build", { version: "1", at: LATER, decided: { option: "a", at: LATER } }), 251),
  closed: gate("closed", APPROVED_PLAN),
};

/** What `next` says in each state of the build gate, in the gate's own order and words. */
export function nextExamples(): Array<{ state: GateState; words: string }> {
  const name = (id: string) => (id === NINA ? "Nina" : "A person");
  return GATE_STATES.map((state) => ({ state, words: nextWords(EXAMPLES[state], { name, timeZone: "Europe/London", rules: isWorkRulesEnabled() }) }));
}

// --- Errors ------------------------------------------------------------------------------------

/** One error a key's call can answer: its code, its HTTP status, and its message. */
export interface WorkErrorRow {
  code: string;
  status: number;
  message: string;
  /** The door that answers it: both, or only the MCP server (a body only it reads). */
  where: "both" | "mcp";
}

const gateError = (code: keyof typeof KEY_CALL_MESSAGES, status: number, where: WorkErrorRow["where"] = "both"): WorkErrorRow => ({ code, status, message: KEY_CALL_MESSAGES[code], where });
const keyError = (code: keyof typeof WORK_KEY_MESSAGES, status: number): WorkErrorRow => ({ code, status, message: WORK_KEY_MESSAGES[code], where: "both" });
const workError = (code: keyof typeof WORK_MESSAGES, status: number): WorkErrorRow => ({ code, status, message: WORK_MESSAGES[code], where: "both" });

/** The gate's answers, in the order it checks: the switch, the origin, the body, the key, its person and brand, the limits. */
export const WORK_GATE_ERRORS: readonly WorkErrorRow[] = [
  gateError("work_off", 404),
  gateError("bad_origin", 403),
  gateError("too_big", 413, "mcp"),
  keyError("key_invalid", 401),
  keyError("key_expired", 401),
  keyError("key_revoked", 401),
  keyError("account_disabled", 401),
  keyError("not_on_team", 403),
  keyError("brand_unavailable", 403),
  gateError("no_organisation", 409),
  gateError("rate_limited", 429),
  gateError("organisation_limited", 429),
  gateError("unavailable", 503),
];

/** What a tool answers when it refuses: on the MCP server as an isError result, on REST with this status. */
export const WORK_TOOL_ERRORS: readonly WorkErrorRow[] = [
  workError("invalid_input", 400),
  gateError("ref_bad", 400),
  gateError("filter_unknown", 400),
  workError("not_found", 404),
  gateError("part_missing", 404),
  gateError("read_only", 403),
  gateError("plan_read_only", 403),
  gateError("list_limited", 429),
  gateError("list_organisation_limited", 429),
  gateError("writes_limited", 429),
  gateError("logs_full_key", 429),
  gateError("suggestions_full_key", 429),
  gateError("drafts_full_key", 429),
  gateError("plans_full_key", 429),
  gateError("suggestions_waiting", 409),
  gateError("drafts_waiting", 409),
  gateError("must_have_agent", 400),
  gateError("plan_drafted_agent", 400),
  workError("agent_entries_full", 409),
  workError("plan_missing", 404),
  workError("plan_build_first", 409),
  workError("plan_decided", 409),
  workError("plans_full", 409),
  workError("plan_too_long", 400),
  // Coding sessions.
  workError("session_missing", 404),
  gateError("no_session", 409, "mcp"),
  gateError("session_unknown", 404),
  gateError("notes_full_key", 429, "mcp"),
  workError("session_tasks_full", 409),
  workError("session_linked", 409),
  workError("session_notes_full", 409),
  // Transcripts.
  workError("transcript_forbidden", 403),
  workError("transcript_none", 404),
  gateError("transcript_reads_limited", 429),
];

/** What suggest_rule answers when it refuses, only while a brand can keep rules for its coding agents (WORK_RULES_ENABLED). */
export const WORK_RULE_ERRORS: readonly WorkErrorRow[] = [
  gateError("rules_full_key", 429, "mcp"),
  gateError("rules_waiting", 409, "mcp"),
  { ...workError("rule_shape", 400), where: "mcp" },
  { ...workError("rule_hidden", 400), where: "mcp" },
  { ...workError("rule_contact", 400), where: "mcp" },
  { ...workError("rule_secret", 400), where: "mcp" },
  { ...workError("rule_name", 400), where: "mcp" },
  { ...workError("rule_names_unread", 409), where: "mcp" },
];

/** What each HTTP status a key's call answers means, for the OpenAPI spec. */
export const WORK_STATUS_WORDS: Readonly<Record<number, string>> = {
  400: "Something in the call isn't one Work takes: `issues` or `allowed` says what it does take. Fix it rather than retry it.",
  401: "The key is missing, isn't one Work knows, has expired or was revoked, or its account is turned off. It carries `WWW-Authenticate: Bearer`.",
  403: "A call from a web page on another site, a key whose person is no longer on its brand's team or whose brand isn't available, or a write a key can't make.",
  404: "Work keys aren't switched on in this copy, or there's nothing with that number or step that the key's person can see.",
  409: "The brand's organisation doesn't list it back, or what the call asks for is full or decided already.",
  413: "The body is over 256 KB.",
  429: "Too many calls just now: wait `Retry-After` seconds, then try again.",
  503: "Work can't check keys just now. Try again after `Retry-After`.",
};

// --- Recording coding sessions (plan sections 6b and decisions S6 to S11) -------------------------

/** The hook's two routes: the only REST writes, and they take session events and transcript parts only. */
export const HOOK_ROUTES = {
  events: `${WORK_REST_BASE}/sessions/events`,
  part: `${WORK_REST_BASE}/sessions/{id}/transcript/{part}`,
} as const;

/** What the hook does at each Claude Code event, as /developers/work lists it: the event, how long Claude Code waits, what is sent and what Work does. */
export const HOOK_EVENT_ROWS: ReadonlyArray<readonly [string, string, string]> = [
  [
    "SessionStart",
    "up to 10 seconds",
    "Sends `start`: Claude Code's session id, how the chat started, the model, its title, where it runs, the repo as `owner/name`, the branch, the head commit and the folder's own name. Work finds or starts the session and links it by its branch; the hook prints the lines Work answers, which Claude Code adds to the chat before the first prompt.",
  ],
  [
    "Stop",
    "in the background",
    "Sends `stop`, at most once a minute a chat: the turns, the head and the new commits, each its id and first line, and from 0.6.1 the chat's name when it changed (Claude Code's, or the person's from `/rename`, read from the end of the transcript file and scanned, on every key) and `status: waiting`. Between those stops, a `status` event says the chat waits. Then the transcript's new lines, in parts.",
  ],
  ["PreCompact", "up to 5 seconds", "Sends nothing. It prints the session's facts, so Claude Code's summary keeps the session, the task, the branch and the pull request."],
  ["PostCompact", "in the background", "Sends `compact`: Claude Code's summary, after the scan. Work keeps it as a compaction note."],
  ["SessionEnd", "up to 5 seconds", "Sends `end` with its reason. Work marks the session paused. What is left to send goes in the background, or with the next start."],
  ["UserPromptSubmit", "in the background", "From 0.6.1: sends `status` `working` from a process of its own, and prints nothing, since what this hook prints goes into the model's context. Never the prompt's words."],
  ["Notification", "in the background", "From 0.6.1, for three types only: `status` `waiting` with `why: idle` (`idle_prompt`), or `needs_you` with `why: permission` (`permission_prompt`) or `question` (`elicitation_dialog`). Never the notification's words."],
  ["StopFailure", "in the background", "From 0.6.1: sends `status` `failed` when a turn stops on an error."],
  ["PreToolUse", "up to 5 seconds", "From 0.8.0, for the `yougrow-work` server's tools only: sends nothing. When a call names no `session`, it hands the call back with this chat's added and every other field as it came, once Work's answers say `addSession: true`. The same call sent again within 10 minutes goes as the agent made it, so Work tools on another copy that refuse the session still work. It decides no permission."],
];

/** What the scans replace, by the kind each part and note counts it as. */
export const SCAN_ROWS: Readonly<Record<RemovedKind, string>> = {
  private_key: "Private key blocks, whole.",
  api_key: "Work keys, and Google, AWS, Stripe, OpenAI and Anthropic keys.",
  token: "GitHub, Google access, Slack and npm tokens, and JSON web tokens.",
  password: "`Authorization` and `X-Api-Key` header values, and the password in an address such as `https://user:password@host`.",
  secret: "A random looking value given to a name ending in KEY, SECRET, TOKEN or PASSWORD, such as `STRIPE_SECRET=…` or `\"apiKey\": \"…\"`.",
  secret_file: "What a tool read from a secret file, whole: `.env` files other than `.env.example`, `.pem`, `.key` and `.p12` files, ssh keys, `credentials*.json`, service account files, `.npmrc` and `.netrc`.",
  email: "Email addresses, except at `example.com`, `example.org`, `example.net` and domains ending `.example`, `.test` or `.invalid`.",
  phone: "Phone numbers written with + or tel:.",
  card: "Card numbers that pass the Luhn check.",
  bank_account: "IBANs that pass their check.",
  image: "Images.",
};
