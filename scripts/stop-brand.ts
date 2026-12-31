/**
 * stop-brand.ts: stop one brand, or start it again (Work task 81, src/lib/brands/stop.ts).
 *
 * Stopped, nobody can open the brand, and whoever tries is told it is stopped: people whose own brand
 * it is are signed out, and the rest of its team stay signed in to theirs. Its pages and forms are
 * closed, its app's keys are refused, and nothing is sent, posted or written for it.
 * Its work is kept. What it owes people goes on: unsubscribe links, bounces and erase requests.
 * Start again opens it, and its people sign in as before. Nothing goes out late: whatever came due
 * meanwhile is marked not sent, and its journeys come back paused for someone in it to turn on.
 *
 * It takes hold at once for anyone signing in. A page or an app that is open can go on for about 30
 * seconds, its pages at its own address here for a minute, a job that is running for about 2 minutes,
 * and a Vizzy chat, or a site or a repo that is being read, for up to 15.
 *
 * DRY RUN by default: it shows the brand and what would happen. Pass --apply --by <label> to do it.
 * If some people couldn't be signed out, or starting again failed part way, it says so, with what it
 * had held back by then: run it again, which is always safe. The copy's main brand is refused, so set
 * ADMIN_BOOTSTRAP_TENANT_ID as the copy has it.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> ADMIN_BOOTSTRAP_TENANT_ID=<main brand> npx tsx scripts/stop-brand.ts --tenant <tenantId>
 *   GOOGLE_CLOUD_PROJECT=<your-project> ADMIN_BOOTSTRAP_TENANT_ID=<main brand> npx tsx scripts/stop-brand.ts --tenant <tenantId> --apply --by <label>
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/stop-brand.ts --tenant <tenantId> --start --apply --by <label>
 * Optional:  --local (the emulators only)
 *            SITES_LIVE_BUCKET, as the copy has it, for a brand with pages at its own address: without
 *            it the app takes them off, or puts them back, within a day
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
  const { getTenantById, hasLivePages, isStoppedBrand, livePageStoreOf, scriptActor } = await import("@/lib/tenant");
  const { checkStart, checkStop, followPages, mainBrandWords, startBrand, stopBrand, STOP_REFUSAL_WORDS, whoIsIn } = await import("@/lib/brands/stop");
  const { heldBackWords, StartCutShort } = await import("@/lib/brands/startAgain");

  printHeader(TOOL, where, [`mode=${apply ? "APPLY" : "dry run"}${start ? ", start again" : ""}`, await mainBrandWords()].filter(Boolean));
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

  // The pages at its own address are kept in the copy's own bucket, which this needs to be told of.
  const reachable = livePageStoreOf().ready();
  const pagesNow = (change: string) => (reachable ? `The pages at its own address here ${change} too.` : `It has pages at its own address here, and SITES_LIVE_BUCKET isn't set, so this can't reach them. Set it as the copy has it, or it takes the app up to a day.`);
  const pagesLater = (still: string, change: string) => `The pages at its own address ${still}. Run this again${reachable ? "" : " with SITES_LIVE_BUCKET set as the copy has it"}. Otherwise the app ${change} within a day, as long as page hosting is on there.`;
  const pagesBack = "The pages at its own address are back.";
  const notBack = pagesLater("aren't back yet", "puts them back");

  const deleting = "Its deletion has begun, so it can't be started again: part of its work may be gone. Run scripts/delete-brand.ts to finish deleting it.";
  if (start) {
    if (brand.deletingAt) refuse(TOOL, deleting);
    if (!isStoppedBrand(brand)) {
      // Started already, and its pages may not have followed then.
      const pages = apply ? await followPages(brand) : "none";
      if (pages === "later") refuse(TOOL, notBack);
      return say(pages === "done" ? pagesBack : "There is nothing to start again.");
    }
    if (!apply) {
      const look = await checkStart(tenantId);
      if (look.ok) heldBackWords(look.held).forEach(say);
      say("Starting it again opens it to its people, its pages and its jobs.");
      if (await hasLivePages({ tenantId, region: brand.region })) say(pagesNow("come back"));
      return say("Dry run: nothing was changed. Run again with --apply --by <label> to start it.");
    }
    const started = await startBrand(tenantId, { actor }).catch((err: unknown) => {
      const done = err instanceof StartCutShort ? heldBackWords(err.held, { cutShort: true }) : [];
      if (done.length) ["This much was done before it failed. The next run leaves it out:", ...done].forEach(say);
      return refuse(TOOL, `It couldn't be started: ${err instanceof Error ? err.message : String(err)}. It is still stopped and nothing went out. Run this again to carry on.`);
    });
    if (!started.ok) return started.why === "deleting" ? refuse(TOOL, deleting) : say("Somebody else started it just now.");
    heldBackWords(started.held).forEach(say);
    say("Started again. Its people can sign in now.");
    if (started.pages === "later") refuse(TOOL, notBack);
    return started.pages === "done" ? say(pagesBack) : undefined;
  }

  const check = await checkStop(tenantId);
  if (!check.ok) refuse(TOOL, STOP_REFUSAL_WORDS[check.why]);
  /** Said before and after: they are signed out of nothing, so nobody should wonder at the number. */
  const visitors = (n: number) => {
    if (n) say(`${count(n, "more person works", "more people work")} in it from a brand of their own. They stay signed in there, and this one tells them it is stopped.`);
  };
  if (!apply) {
    const { own, visiting } = await whoIsIn(brand);
    say(`Stopping it signs out ${count(own, "person", "people")} whose own brand it is, closes its pages, forms and app keys, and stops its emails, posts, journeys and AI. Its work is kept.`);
    visitors(visiting);
    if (brand.allowedOrigins.length) say(`Its pages and forms on ${brand.allowedOrigins.join(", ")} close too.`);
    if (await hasLivePages({ tenantId, region: brand.region })) say(pagesNow("close"));
    say("When it is started again, nothing goes out late: whatever came due meanwhile is marked not sent, and its journeys come back paused.");
    return say("Dry run: nothing was changed. Run again with --apply --by <label> to stop it.");
  }
  const done = await stopBrand(tenantId, { actor });
  if (!done.ok) refuse(TOOL, STOP_REFUSAL_WORDS[done.why]);
  say(done.changed ? "Stopped. A job that is running can go on for about 2 minutes, and a site or a repo that is being read for up to 15." : "It was stopped already.");
  if (done.pages === "done") say("The pages at its own address are closed. One that is open can show for a minute.");
  if (done.left === 0) {
    say(`${count(done.signedOut, "person", "people")} signed out.`);
    visitors((await whoIsIn(brand)).visiting);
  }
  const undone: string[] = [];
  if (done.pages === "later") undone.push(pagesLater("can still be seen", "closes them"));
  if (done.left !== 0) {
    const left = done.left === null ? "Its people couldn't be listed, so nobody was signed out" : `${count(done.left, "person", "people")} couldn't be signed out`;
    undone.push(`${left} (${done.code}). A page they have open could go on for up to 5 days. The brand is stopped: run this again to sign them out.`);
  }
  if (undone.length) refuse(TOOL, undone.join(" "));
}

export const ran = main().catch((err) => {
  console.error(`[${TOOL}] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
