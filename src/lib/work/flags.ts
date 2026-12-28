import { isLoopsEnabled } from "@/lib/loops/flags";
import { isCountedOn } from "@/lib/loops/picks/flags";
import { LOOP_SWITCHES } from "@/lib/loops/switches";

/**
 * Work (ADR-0020): one list of tasks across the organisation's brands and regions, and a daily
 * log. Off = nothing changes: no Work in the sidebar or ⌘K, no Work sections in Review, and the
 * Work pages and routes answer 404. Server only: the admin layout reads it and passes the answer
 * down, so changing it needs no new build.
 *
 * What Work keeps on its own (a take up of an empty organisation id erasing its leftover Work, and
 * a brand move taking its tasks along) runs whatever this says, as connectors' housekeeping does.
 */
export function isWorkEnabled(): boolean {
  return process.env.WORK_ENABLED === "true";
}

/**
 * Vizzy's Work tools (get_work, suggest_work_task, draft_work_log, draft_work_decision) and the Ask
 * Vizzy starters on Work. Needs WORK_ENABLED, and a Vizzy deploy with the tools. Off, the agent
 * route answers that Work isn't switched on.
 */
export function isWorkVizzyEnabled(): boolean {
  return isWorkEnabled() && process.env.WORK_VIZZY_ENABLED === "true";
}

/**
 * Work draft learning (WORK_DRAFT_LEARNING_ENABLED, Work task 55): learnings from how the team
 * changed the tasks Vizzy suggested and the Log notes it drafted, which Vizzy reads with get_work
 * and follows when it writes the next ones. It needs Vizzy's Work tools and LOOPS_ENABLED, which
 * counts what Vizzy makes. Off: Vizzy writes as before.
 */
export function isWorkDraftLearningOn(): boolean {
  return isWorkVizzyEnabled() && isLoopsEnabled() && LOOP_SWITCHES.WORK_DRAFT_LEARNING_ENABLED();
}

/**
 * Decision learning (WORK_DECISION_LEARNING_ENABLED, Work task 54): learnings from the decisions
 * Vizzy drafted where the team overruled its pick, which Vizzy reads with get_work and follows when
 * it picks again. It needs Vizzy's Work tools and LOOPS_ENABLED, as Work draft learning does, and
 * not that switch. Off: Vizzy picks as before.
 */
export function isWorkDecisionLearningOn(): boolean {
  return isWorkVizzyEnabled() && isLoopsEnabled() && LOOP_SWITCHES.WORK_DECISION_LEARNING_ENABLED();
}

/**
 * Kind of win learning (WORK_KIND_LEARNING_ENABLED, Work task 54): where Work's rule suggests a kind
 * of win and the team keeps setting another for tasks like it, that one is suggested, with the count
 * beside it. Counted from the choices picks keep, with no model. Off: the rule suggests as before.
 */
export function isWorkKindLearningOn(): boolean {
  return isWorkEnabled() && isCountedOn("WORK_KIND_LEARNING_ENABLED");
}

/**
 * Quick edit on Work's list: click a task's row and it opens in place, under itself, with
 * everything its page has (`?open=<ref>`), and changes save one after another. Needs WORK_ENABLED.
 * Off, the list is today's: the title links to the task's page and `?open` is ignored. Server only.
 */
export function isWorkQuickEditEnabled(): boolean {
  return isWorkEnabled() && process.env.WORK_QUICK_EDIT_ENABLED === "true";
}

/**
 * A short note at the bottom of the screen once a task is added: the add page goes straight back to
 * where the person came from (the list, or Review for Edit then add), and quick add on the list
 * keeps its box open with focus in it, so the next task can be typed at once. Needs WORK_ENABLED.
 * Server only: the pages pass the answer to the forms. Off, the add page shows its Added panel with
 * Add another, and quick add its Added line under the box, as before.
 */
export function isWorkAddToastEnabled(): boolean {
  return isWorkEnabled() && process.env.WORK_ADD_TOAST_ENABLED === "true";
}

/**
 * Work keys (K's Work slice): a person's key for their coding agent or a script, the keys page, and
 * later the Work MCP server and REST reads that take one. Needs WORK_ENABLED. Server only. Off, the
 * keys routes answer 404 and no key is accepted; keys already made are kept and work again when it
 * is turned back on, unless revoked or expired.
 */
export function isWorkKeysEnabled(): boolean {
  return isWorkEnabled() && process.env.WORK_KEYS_ENABLED === "true";
}

/**
 * Sign in with YouGrow (website builder 9): AI apps connect to Work's and the Sites MCP servers by
 * signing in through the browser instead of a key. The public sign in documents, the /oauth pages
 * and routes, sign in tokens on both servers and Connected apps on Work keys. Needs WORK_KEYS_ENABLED
 * (the Sites server also needs SITES_MCP_ENABLED, src/lib/oauth/resources.ts). Server only. Off, the
 * documents and /oauth answer 404 and both servers answer exactly as before; connections already
 * made are kept but take no calls.
 */
export function isMcpSignInEnabled(): boolean {
  return isWorkKeysEnabled() && process.env.MCP_SIGN_IN_ENABLED === "true";
}

/**
 * Transcripts of coding sessions (K's Work slice, decisions S10 to S15): the hook's parts, kept in
 * the region's own bucket after two scans, read_transcript, and the session page's transcript.
 * Needs WORK_KEYS_ENABLED, and a region keeps transcripts only once its bucket is set
 * (WORK_TRANSCRIPT_BUCKET_US, _EU, _ASIA). Server only. Off, no part is taken and no transcript is
 * read; sessions keep their summaries and notes. Parts already kept are still removed with their
 * session, its task or its organisation, whatever this says.
 */
export function isWorkTranscriptsEnabled(): boolean {
  return isWorkKeysEnabled() && process.env.WORK_TRANSCRIPTS_ENABLED === "true";
}

/**
 * Coding sessions named after their chat: the hook reads the chat's name from the end of its
 * transcript (the one Claude Code gives it, or the person's own from /rename) and sends it with
 * stop, on every key whether or not it keeps transcripts. Work keeps the scanned name on the
 * session and shows it as the session's name on Today, the task's Sessions and the session page.
 * Needs WORK_KEYS_ENABLED. Server only. Off, a stop's name is dropped and the screens show the
 * who words as before; a start's name is kept for agents, as before.
 */
export function isWorkSessionTitlesEnabled(): boolean {
  return isWorkKeysEnabled() && process.env.WORK_SESSION_TITLES_ENABLED === "true";
}

/**
 * What a coding session's chat is doing now: the hook (from 0.6.1) sends working on a prompt,
 * waiting when a turn ends or Claude Code idles, needs you for a permission or a question, and
 * failed when a turn stops on an error, as its kind and why only. Work keeps the newest on the
 * session and shows it in place of "last active" on Today, the task's Sessions and the session
 * page while it is under 30 minutes old, and agents read it with its time. Needs
 * WORK_KEYS_ENABLED. Server only. Off, status events are taken and dropped, so the hook never
 * errors, and the screens show "last active" as before.
 */
export function isWorkSessionStatusEnabled(): boolean {
  return isWorkKeysEnabled() && process.env.WORK_SESSION_STATUS_ENABLED === "true";
}

/**
 * Work's delivery line (ADR-0038): a task that links a GitHub pull request shows where its code
 * is, from Planned through Building, In review, Merged, In this copy and On for users to Measured,
 * each read from evidence. It reads through the brand's read only GitHub App with a token narrowed
 * to one repository, which asks for pull requests, checks and commit statuses (read) and never for
 * code. Needs WORK_ENABLED. Server only. Off: no lane, no Check now (404), no delivery in any Work
 * response or screen, and measures look from Done as before. Stored fields and rows stay.
 */
export function isWorkDeliveryEnabled(): boolean {
  return isWorkEnabled() && process.env.WORK_DELIVERY_ENABLED === "true";
}

/**
 * Work keeps the signals coding sessions leave (Work task 63, piece 1 of learning from coding
 * sessions): an optional reason when a person approves a plan, a choice made in chat recorded in
 * one tap, and what a session found but didn't do in its closing note. Every ask can be skipped,
 * and a skip says what Work can't learn from it; nothing is ever held up by one. Needs
 * WORK_ENABLED. Server only. Off: nothing asks, the tools and agent steps read as before, and new
 * fields are refused. What was kept while it was on stays with its decision or note.
 */
export function isWorkSignalsEnabled(): boolean {
  return isWorkEnabled() && process.env.WORK_SIGNALS_ENABLED === "true";
}

/**
 * How you ship (Work task 63, piece 1 of learning from coding sessions): Work learns each repo's
 * path from a merge to the people who use it, from the tasks' own delivery, the steps coding agents
 * log and, once a day, what the repo's promotions carried and its check names. The path shows on the Log's Today,
 * whoami and get_task tell coding agents the next step and who usually takes it, and the weekly
 * retro says how long a merge takes to reach people. It informs and never does or blocks a step.
 * Its GitHub reads also need WORK_DELIVERY_ENABLED; with that off, the path comes from logged steps
 * alone and the card says so. Needs WORK_ENABLED. Server only. No model call. Off: nothing is
 * worked out, shown or told, and a Log entry's step is refused. What was kept while it was on stays
 * until its organisation is erased.
 */
export function isWorkShipPathEnabled(): boolean {
  return isWorkEnabled() && process.env.WORK_SHIP_PATH_ENABLED === "true";
}

/**
 * Rules for your coding agents (Work task 68, piece 2 of learning from coding sessions): one list
 * per brand on Work's Log. A coding agent offers a rule with suggest_rule, an admin or owner keeps,
 * edits or drops it, and only the kept ones reach agents, in a recorded chat's first lines, whoami
 * and get_task. Needs WORK_KEYS_ENABLED, since only agents on a Work key read them. Server only. No
 * model call. Off: no card, no Review line, no tool, and every line an agent reads is word for word
 * as before; rules already kept stay stored and are read again when it is turned back on.
 */
export function isWorkRulesEnabled(): boolean {
  return isWorkKeysEnabled() && process.env.WORK_RULES_ENABLED === "true";
}

/**
 * Rules learned from coding sessions (Work task 68, pull request 2): once a week, in the learning
 * loops' run, one model call reads what the brand's people typed in their newest recorded chats and
 * suggests the rules they repeat in 2 or more of them, on the same list as the ones agents offer.
 * Needs the list (WORK_RULES_ENABLED) and LOOPS_ENABLED, whose run it is part of. Server only. Off:
 * no chat is read, no model is called, and the card is as before; what it suggested stays.
 */
export function isWorkSessionLearningEnabled(): boolean {
  return isWorkRulesEnabled() && isLoopsEnabled() && process.env.WORK_SESSION_LEARNING_ENABLED === "true";
}
