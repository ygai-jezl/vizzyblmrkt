/**
 * vizzy-chat-expiry.ts: give the Vizzy chats made before VIZZY_CHAT_EXPIRY_ENABLED the expiry a new
 * chat gets (ADR-0035). DRY RUN by default: it lists every session on the agent engine and counts
 * the chats that would be deleted later than 180 days after they started (VIZZY_CHAT_DAYS changes
 * the days). Nothing changes.
 *
 * --apply sets each of those chats' expireTime to the later of its start plus those days and 24
 * hours from now, so a chat already older goes the next day and every time set is in the future.
 * A chat due sooner is left alone, so running it again is safe. A 429 or 503 answer is asked again
 * after 1, 2 and 4 seconds, and it stops after 10,000 pages of 100. It prints counts only, never a
 * chat, a user or a word.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> ROOT_AGENT_RESOURCE_ID=<engine id> npx tsx scripts/vizzy-chat-expiry.ts
 *   GOOGLE_CLOUD_PROJECT=<your-project> ROOT_AGENT_RESOURCE_ID=<engine id> npx tsx scripts/vizzy-chat-expiry.ts --apply
 * Settings: ROOT_AGENT_LOCATION (default us-central1), VIZZY_CHAT_DAYS (default 180; use the
 * deployment's own value).
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`) that can list
 * and update the engine's sessions: aiplatform.sessions.list and aiplatform.sessions.update, as in
 * roles/aiplatform.sessionUser. The app's runtime account can't list them.
 */

import { count, parseOperatorArgs, printHeader, refuse, settleEnvironment } from "./lib/operatorCli";

const TOOL = "vizzy-chat-expiry";
const args = parseOperatorArgs(TOOL, process.argv.slice(2), [], ["apply"]);
const APPLY = args.has("apply");

async function main() {
  // The emulators have no agent engine, so there is no --local.
  const named = process.env.GOOGLE_CLOUD_PROJECT?.trim() ?? "";
  if (!named) refuse(TOOL, "Set GOOGLE_CLOUD_PROJECT=<your-project>.");
  if (named.startsWith("demo-")) refuse(TOOL, `${named} exists only in the emulators, which have no agent engine.`);
  const { project } = settleEnvironment(TOOL, false);
  const engineId = process.env.ROOT_AGENT_RESOURCE_ID?.trim() ?? "";
  if (!engineId) refuse(TOOL, "Set ROOT_AGENT_RESOURCE_ID=<engine id>, the agent engine apphosting.<env>.yaml names.");
  // Imported after the environment is settled, so the library reads it.
  const { agentEngineName, agentLocation, getAccessToken, listAgentSessionTimes, setAgentSessionExpiry, SESSIONS_RETRY_DELAYS_MS } = await import("@/lib/agents/agentRuntime");
  const { backfillChatExpiry } = await import("@/lib/agents/chatExpiry");
  const { vizzyChatDays } = await import("@/lib/agents/flags");
  const days = vizzyChatDays();
  printHeader(TOOL, { project, target: "Agent Engine sessions, with Application Default Credentials" }, [
    `mode=${APPLY ? "APPLY: sets each chat's expiry" : "dry run (nothing changes)"}`,
    `the engine in ROOT_AGENT_RESOURCE_ID, in ${agentLocation()}; chats kept ${count(days, "day")} (VIZZY_CHAT_DAYS)`,
  ]);

  // A rate limit or a moment of unavailability is asked again after 1, 2 and 4 seconds.
  const io = { fetch: globalThis.fetch, token: getAccessToken, retryDelaysMs: SESSIONS_RETRY_DELAYS_MS };
  const engine = agentEngineName();
  const counts = await backfillChatExpiry({
    list: () => listAgentSessionTimes(engine, io),
    set: (name, expireTime) => setAgentSessionExpiry(name, expireTime, io),
    days,
    nowMs: Date.now(),
    apply: APPLY,
  });

  const kept = count(days, "day");
  console.log(`[${TOOL}] Chats read: ${counts.read.toLocaleString("en-US")}.`);
  console.log(`  Due within ${kept} of their start, left alone: ${count(counts.inTime, "chat")}`);
  console.log(`  To set to ${kept} after their start: ${count(counts.toSet, "chat")}`);
  console.log(`  Older than that, to set to 24 hours from now: ${count(counts.nextDay, "chat")}`);
  if (counts.unreadable) console.log(`  With no start or end to read, left alone: ${count(counts.unreadable, "chat")}`);
  if (!APPLY) {
    console.log(`[${TOOL}] Dry run: nothing changed. Run it again with --apply to set them.`);
    return;
  }
  const failed = Object.values(counts.failed).reduce((a, b) => a + b, 0);
  console.log(`[${TOOL}] Expiry set on ${count(counts.set, "chat")}.`);
  if (failed) {
    const why = Object.entries(counts.failed).map(([status, n]) => `${status}: ${n}`).join(", ");
    console.log(`[${TOOL}] Refused: ${count(failed, "chat")} (${why}). Run it again to retry them; chats already set are left alone.`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  // A code only: never a chat, a user or a word.
  const code = (err instanceof Error ? err.message : "").split(":")[0]?.trim() ?? "";
  console.error(`[${TOOL}] failed:`, /^[A-Za-z0-9_]{1,80}$/.test(code) ? code : "error");
  process.exit(1);
});
