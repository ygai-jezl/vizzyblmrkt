/**
 * delete-brand.ts: delete one brand for good, with everything it has (Work task 81,
 * src/lib/brands/delete.ts).
 *
 * The brand has to have been stopped for a day (scripts/stop-brand.ts), and it is never the copy's
 * main brand. It takes its records in every database, its files, its pages, its search index, its
 * people's chats with Vizzy, the accounts of the people who have no other brand, and its record. An
 * organisation it shares keeps its other brands and what is theirs. src/lib/brands/deletePlan.ts has
 * the whole list, and docs/self-host.md, "Stop or delete a brand", says it in words.
 *
 * DRY RUN by default: it shows what would go, by kind and count, what stays and why, and what is
 * outside YouGrow for you to remove by hand. Pass --apply --by <label> to delete. There is no way
 * back, and from the first thing deleted the brand can't be started again. If it stops half way it
 * says where: run it again and it carries on from there.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> ADMIN_BOOTSTRAP_TENANT_ID=<main brand> <settings> npx tsx scripts/delete-brand.ts --tenant <tenantId>
 *   GOOGLE_CLOUD_PROJECT=<your-project> ADMIN_BOOTSTRAP_TENANT_ID=<main brand> <settings> npx tsx scripts/delete-brand.ts --tenant <tenantId> --apply --by <label>
 * Settings:  the ones that say where the copy keeps things, as the copy has them. It names each one
 *            it needs and what is there, and refuses while one is missing.
 * Optional:  --without <SETTING_NAME> (this copy doesn't have that one; may be given again)
 *            --local (the emulators only: no settings, no audit log and no day's wait)
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`, then
 * `gcloud auth application-default set-quota-project <your-project>`, which Firebase Auth asks for),
 * for someone who may delete in every one of those places. --by takes a short label (lower case
 * letters, digits, _ and -), kept on the audit log and the change log, never an email.
 */

import { count, parseOperatorArgs, printHeader, refuse, settleEnvironment } from "./lib/operatorCli";

const TOOL = "delete-brand";
const say = (line: string) => console.log(`[${TOOL}] ${line}`);
const each = (lines: readonly string[]) => lines.forEach((line) => console.log(`  ${line}`));

async function main() {
  const args = parseOperatorArgs(TOOL, process.argv.slice(2), ["tenant", "by", "without"], ["apply", "local"]);
  const apply = args.has("apply");
  const local = args.has("local");
  const tenantId = args.get("tenant");
  if (!tenantId) refuse(TOOL, "Pass --tenant <tenantId>.");
  const where = settleEnvironment(TOOL, local);
  // Imported after the environment is settled, so the library reads it.
  const { scriptActor } = await import("@/lib/tenant");
  const { deleteBrand, DeletionStoppedError, lookAtBrand, placesSet, STORE_SETTINGS } = await import("@/lib/brands/delete");
  const { DELETE_PLAN, kindsIn } = await import("@/lib/brands/deletePlan");
  const { OUTSIDE } = await import("@/lib/brands/deleteSteps");
  const { mainBrandWords } = await import("@/lib/brands/stop");
  // The emulators keep files in .local, and must never reach a real copy's.
  if (local) for (const name of STORE_SETTINGS) delete process.env[name];

  // Every place it reaches, by name: a setting copied from another copy would have it delete there.
  printHeader(TOOL, where, [`mode=${apply ? "APPLY" : "dry run"}`, ...placesSet(), await mainBrandWords()].filter(Boolean));
  const by = args.get("by") ?? "";
  if (apply) {
    try {
      scriptActor("script", by);
    } catch (err) {
      refuse(TOOL, `${(err as Error).message}. --apply needs --by <label>.`);
    }
  }
  const opts = { local, without: args.all("without") };
  const look = await lookAtBrand(tenantId, opts);
  if (!look.ok) refuse(TOOL, look.why);
  const { brand, people } = look;
  /** How much there is of each kind, in the order they go. */
  const byKind = (found: ReadonlyArray<{ place: string; n: number }>) => {
    const kinds = new Map<string, number>();
    for (const { place, n } of found) {
      const kind = OUTSIDE[place] ?? kindsIn(place).join(", ");
      kinds.set(kind, (kinds.get(kind) ?? 0) + n);
    }
    each([...kinds].map(([kind, n]) => `${n.toLocaleString("en-US").padStart(9)}  ${kind}`));
  };

  if (!brand) say(`${tenantId} was deleted on ${look.deletedAt}. This looks for anything that arrived since.`);
  else if (brand.deletingAt) say(`The deletion of ${tenantId} "${brand.tenantName}" began on ${brand.deletingAt} and hasn't finished. This is what is left.`);
  else say(`Brand ${tenantId} "${brand.tenantName}", in ${brand.region}${brand.stoppedAt ? `, stopped since ${brand.stoppedAt}` : ""}.`);
  const notLookedIn = () => {
    if (!look.notLookedIn.length) return;
    const it = look.notLookedIn.length === 1 ? "it" : "them";
    say(`Not looked in, as --without says this copy doesn't have ${it}. If it has, run this again with ${it} set, and what is there goes too:`);
    each(look.notLookedIn);
  };
  if (!apply) {
    say(look.there.length ? "Deleting it takes:" : "There is nothing to delete.");
    byKind(look.there);
    if (look.there.length && look.empty) say(`Nothing of it is in the ${count(look.empty, "other place")} this looks in.`);
    notLookedIn();
  }
  if (brand) {
    say(`Its people: ${count(people.deleted, "account goes", "accounts go")} with it, ${people.moved.toLocaleString("en-US")} ${people.moved === 1 ? "moves" : "move"} to another brand they are in, and ${count(people.leaving, "person keeps", "people keep")} a brand of their own and only ${people.leaving === 1 ? "leaves" : "leave"} this one.`);
    if (people.moved) say(`Whoever moves can sign in to that brand only while they are on the admin list (ADMIN_ALLOWED_EMAILS or ADMIN_ALLOWED_DOMAINS).`);
    for (const id of people.ownerless) say(`Nobody will own ${id} any more: the accounts of all its owners go. Give it another first, with scripts/set-plan.ts --organisation ${id} --add-owner <user id>.`);
    if (look.shared) say(`It shares ${look.shared.organisationId} with other brands. It leaves that first and takes its ${count(look.shared.tasks, "task")} along. The rest stays with them, and their history still says by its id that it was there.`);
    for (const { organisationId, brand: other, to, n } of look.leftBehind) {
      const whose = other ? `of ${other.id} "${other.tenantName}" stayed in ${organisationId} when that brand moved out` : `about tasks that are in ${to} now stayed in ${organisationId}`;
      say(`${count(n, "record")} ${whose}. ${n === 1 ? "It is" : "They are"} counted above, and taken to where ${other ? "it is" : "those are"} now first.`);
    }
    say("What stays, and why:");
    each([...new Set(Object.values(DELETE_PLAN).flatMap((plan) => ("stays" in plan ? [plan.stays] : [])))]);
  }
  const byHand = () => {
    if (!look.byHand.length) return;
    say(`For you to remove by hand, outside YouGrow${brand?.deletingAt ? ". The first run's list may name more, since some of what this is made from has gone" : ""}:`);
    each(look.byHand);
  };
  byHand();

  if (look.inTheWay.length) refuse(TOOL, `It can't be deleted yet.\n${look.inTheWay.join("\n")}`);
  if (!apply) return say(`Dry run: nothing was changed.${look.there.length ? " Run again with --apply --by <label> to delete it. There is no way back." : ""}`);

  say("Deleting, one after another:");
  const done = await deleteBrand(tenantId, { ...opts, by, onStep: (what) => each([what]) }).catch((err: unknown) => {
    // An earlier run may have got further than this one, which stopped before it began.
    if (!(err instanceof DeletionStoppedError)) return refuse(TOOL, `Nothing ${brand?.deletingAt ? "more " : ""}was deleted: ${err instanceof Error ? err.message : String(err)}.`);
    return refuse(TOOL, `It stopped at ${err.what}: ${err.message}\nWhat is gone is gone, and it can't be started again. Run this again to carry on from there.`);
  });
  if (!done.ok) refuse(TOOL, done.why);
  const went = Object.entries(done.deleted).map(([place, n]) => ({ place, n }));
  say(brand ? "Deleted. Its id is never used again. What went:" : went.length ? "Deleted what was still there:" : "Nothing more of it was found.");
  byKind(went);
  notLookedIn();
  byHand();
  if (!done.audited) refuse(TOOL, "The audit log wouldn't take the last entry, the one that says it is done. It is printed above: keep it.");
}

export const ran = main().catch((err) => {
  console.error(`[${TOOL}] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
