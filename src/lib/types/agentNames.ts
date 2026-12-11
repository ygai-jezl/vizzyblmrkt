/**
 * The agents that propose. "lifecycle" is for the AI lines follow-up. "research" is brand map
 * research and learning from a repo, whoever pressed it (the record's requestedBy says who; agent
 * record, ADR-0026). "raise_followups" is YouGrow's follow-up rule on the investor and funding board.
 * "paste" is the code that reads a list pasted on People into one card (RAISE_PASTE_ENABLED), as
 * "connector_signals" reads collected numbers.
 * "learning" is the learning loops' lane, which offers to go back to an earlier learned look
 * (learning loops step 4). Kept apart from ./agentAction.ts so a stamp
 * (./loopStamp.ts) can name its agent and an agent action can keep its stamp without the two files
 * importing each other.
 * "coding_agent" is a person's coding agent (Claude Code, Cursor, another MCP app) through their
 * Work key (K's Work slice): it suggests tasks and drafts decisions for Work, and requestedBy names
 * the key.
 * "retro" is the weekly retro (learning loops step 6, LOOPS_RETRO_ENABLED): once a week it suggests up
 * to 3 Work tasks in Review for the people who run the copy, and requestedBy names it.
 * "raise_three_alike" is YouGrow's Three alike rule (RAISE_REASONS_ENABLED): when three funds pass for
 * one reason on one deck version, it offers the fix in Review.
 * "raise_room_three" is YouGrow's Asked by three rule (ROOM_QUESTIONS_ENABLED): when three investors
 * ask Ask the room the same question in 30 days and the deck doesn't answer it, it says so in Review.
 */
export const AGENT_NAMES = ["vizzy", "autopilot", "connector_signals", "lifecycle", "research", "raise_followups", "paste", "learning", "coding_agent", "retro", "raise_three_alike", "raise_room_three"] as const;
export type AgentName = (typeof AGENT_NAMES)[number];
