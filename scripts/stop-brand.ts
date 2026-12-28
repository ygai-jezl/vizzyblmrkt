/**
 * stop-brand.ts: stop one brand, or start it again (Work task 81, src/lib/brands/stop.ts).
 *
 * Stopped, nobody can open the brand: its people are signed out and told it is stopped, its pages
 * and forms are closed, its app's keys are refused, and nothing is sent, posted or written for it.
 * Its work is kept. What it owes people goes on: unsubscribe links, bounces and erase requests.
 * Start again opens it, and its people sign in as before. Nothing goes out late: whatever came due
 * meanwhile is marked not sent, and its journeys come back paused for someone in it to turn on.
 *
 * It takes hold at once for anyone signing in. A page or an app that is open can go on for about 30
 * seconds, a job that is running for about 2 minutes, and a Vizzy chat for about 15.
 *
 * DRY RUN by default: it shows the brand and what would happen. Pass --apply --by <label> to do it.
 * If some people couldn't be signed out, or starting again failed part way, it says so: run it again,
 * which is always safe. The copy's main brand is refused, so set ADMIN_BOOTSTRAP_TENANT_ID as the
 * copy has it.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> ADMIN_BOOTSTRAP_TENANT_ID=<main brand> npx tsx scripts/stop-brand.ts --tenant <tenantId>
 *   GOOGLE_CLOUD_PROJECT=<your-project> ADMIN_BOOTSTRAP_TENANT_ID=<main brand> npx tsx scripts/stop-brand.ts --tenant <tenantId> --apply --by <label>
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/stop-brand.ts --tenant <tenantId> --start --apply --by <label>
 * Optional:  --local (the emulators only)
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`, then
 * `gcloud auth application-default set-quota-project <your-project>`, which Firebase Auth asks for).
 * --by takes a short label (lower case letters, digits, _ and -), kept as script:<label> on the
 * organisation's change log, never an email.
 */

import { count, parseOperatorArgs, printHeader, refuse, settleEnvironment } from "./lib/operatorCli";

const TOOL = "stop-brand";
const say = (line: string) => console.log(`[${TOOL}] ${line}`);

async function main() {
  const args = parseOperatorArgs(TOOL, process.argv.slice(2), ["tenant", "by"], ["apply", "start", "local"]);
  const apply = args.has("apply");
  const start = args.has("start");
  const tenantId = args.get("tenant");
  if (!tenantId) refuse(TOOL, "Pass --tenant <tenantId>.");
  const where = settleEnvironment(TOOL, args.has("local"));
  // Imported after the environment is settled, so the library reads it.
  const { getTenantById, isStoppedBrand, scriptActor } = await import("@/lib/tenant");
  const { checkStart, checkStop, startBrand, stopBrand, STOP_REFUSAL_WORDS } = await import("@/lib/brands/stop");
  const { heldBackWords } = await import("@/lib/brands/startAgain");
  const { accountsOfBrand } = await import("@/lib/auth/brandAccounts");

  printHeader(TOOL, where, [`mode=${apply ? "APPLY" : "dry run"}${start ? ", start again" : ""}`]);
  let actor = "";
  if (apply) {
    try {
      actor = scriptActor("script", args.get("by"));
    } catch (err) {
      refuse(TOOL, `${(err as Error).message}. --apply needs --by <label>.`);
    }
  }
  const brand = await getTenantById(tenantId);
  if (!brand) refuse(TOOL, `No brand "${tenantId}" in ${where.project}.`);
  say(`Brand ${tenantId} "${brand.tenantName}" is ${isStoppedBrand(brand) ? `stopped${brand.stoppedAt ? `, since ${brand.stoppedAt}` : ""}` : "open"}.`);

  if (start) {
    if (!isStoppedBrand(brand)) return say("There is nothing to start again.");
    if (!apply) {
      const look = await checkStart(tenantId);
      if (look.ok) heldBackWords(look.held).forEach(say);
      say("Starting it again opens it to its people, its pages and its jobs.");
      return say("Dry run: nothing was changed. Run again with --apply --by <label> to start it.");
    }
    const started = await startBrand(tenantId, { actor }).catch((err: unknown) =>
      refuse(TOOL, `It couldn't be started: ${err instanceof Error ? err.message : String(err)}. It is still stopped and nothing went out. Run this again to carry on.`),
    );
    if (!started.ok) return say("Somebody else started it just now.");
    heldBackWords(started.held).forEach(say);
    return say("Started again. Its people can sign in now.");
  }

  const check = await checkStop(tenantId);
  if (!check.ok) refuse(TOOL, STOP_REFUSAL_WORDS[check.why]);
  if (!apply) {
    const people = (await accountsOfBrand(tenantId)).length;
    say(`Stopping it signs out ${count(people, "person", "people")} whose own brand it is, closes its pages, forms and app keys, and stops its emails, posts, journeys and AI. Its work is kept.`);
    if (brand.allowedOrigins.length) say(`Its pages and forms on ${brand.allowedOrigins.join(", ")} close too.`);
    say("When it is started again, nothing goes out late: whatever came due meanwhile is marked not sent, and its journeys come back paused.");
    return say("Dry run: nothing was changed. Run again with --apply --by <label> to stop it.");
  }
  const done = await stopBrand(tenantId, { actor });
  if (!done.ok) refuse(TOOL, STOP_REFUSAL_WORDS[done.why]);
  say(done.changed ? "Stopped. A job that is running can go on for about 2 minutes." : "It was stopped already.");
  if (done.left === 0) return say(`${count(done.signedOut, "person", "people")} signed out.`);
  const left = done.left === null ? "Its people couldn't be listed, so nobody was signed out" : `${count(done.left, "person", "people")} couldn't be signed out`;
  refuse(TOOL, `${left} (${done.code}). A page they have open could go on for up to 5 days. The brand is stopped: run this again to sign them out.`);
}

export const ran = main().catch((err) => {
  console.error(`[${TOOL}] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
