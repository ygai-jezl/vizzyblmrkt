import { API_RULES, catalogLines, HOW_TO_FOLLOW, promptLines } from "./builders/promptParts";
import type { BuilderPromptInput } from "./builders/types";
import { BASE44_BACKFILL_FUNCTION, BASE44_FUNCTION, BASE44_SECRET, base44DeleteCode, base44FunctionCode } from "./base44Code";
import { V2_PATHS } from "./v2/contract";

/**
 * Built with Base44 (BASE44_CONNECT_ENABLED): the prompt a person pastes into Base44's AI chat,
 * in place of the coding agent prompt. Base44's AI writes backend functions and workflows, not a
 * repo's code, so this one is shorter: the secret through a Set secrets request, one function
 * with its code in full, called from the app after sign up and at each sign in, consent, deletion,
 * the catalog's steps and facts, then the people the app already has, so those are sent with them.
 * The function only ever sends the signed in person, so no workflow or user id: see base44FunctionCode.
 * An app connected with an earlier prompt gets this one again, so it says to change what is there.
 *
 * Server side only, and no secrets: only the secret's name and the public key id. The checks are
 * ones the person can see in YouGrow (Events, Users → Look up), since Base44's AI can't call our API
 * from its chat.
 */

export type Base44PromptInput = BuilderPromptInput;

export function buildBase44Prompt(p: Base44PromptInput): string {
  const o = p.origin;
  const user = `${o}${V2_PATHS.user}`;
  const lookUp = `YouGrow → Products → ${p.productName} → **Users** → Look up`;
  const { push, step, text } = promptLines();

  push(
    `# Connect ${p.productName} to YouGrow`,
    "",
    `This app is built on Base44. YouGrow sends ${p.productName}'s lifecycle emails, such as the welcome, getting started and nudges, and decides who gets which one and when from each user's state. Your job is to send that state from a backend function. Don't build email sending, queues or schedules for YouGrow, and don't change how people sign up or sign in.`,
    "",
    ...(p.docs
      ? [`Before you write code, read the guide for Base44 apps: ${o}/developers/base44.md. Every field YouGrow takes: ${o}/developers/users.md.`, ""]
      : []),
    HOW_TO_FOLLOW,
    "",
    `If this app already sends people to YouGrow, change the code that's there until it matches these steps. Don't build a second copy. Don't ask for the secret again when the code already uses the key id \`${p.keyId}\` and the Secrets page lists \`${BASE44_SECRET}\`: with any other key id, I need to give you a new one.`,
  );

  step(
    "The secret",
    [
      `**Ask me** for \`${BASE44_SECRET}\` with a Set secrets request. I'll enter it in that form, never in this chat. Never put it in page code, a log or a reply.`,
      `The key id \`${p.keyId}\` and the address \`${o}\` aren't secret: write them into the function as they are.`,
    ],
    `the Secrets page lists \`${BASE44_SECRET}\`.`,
  );
  step(
    "The function",
    [
      `Write a backend function named \`${BASE44_FUNCTION}\` with this code. It sends the signed in person's state with \`PATCH ${user}\`, using the Base44 user's \`id\` as the user id. Keep it that way: never let it take a user id from the request, since anyone can call a backend function's address.`,
      "",
      "```ts",
      base44FunctionCode({ origin: o, keyId: p.keyId }),
      "```",
      "",
      "If the `npm:@yougrowai/node` import won't load, send the same body with `fetch`: HTTP Basic auth, the key id as the username and the secret as the password.",
    ],
    `called while I'm signed in, it answers \`{"ok":true}\`, and my account shows in YouGrow → Products → ${p.productName} → **Events** within a minute.`,
  );
  step(
    "New sign ups",
    [
      `Call \`base44.functions.invoke("${BASE44_FUNCTION}", {})\` in the app right after someone signs up, and each time they sign in. This works on every Base44 plan. Don't run it from a workflow: a workflow has no one signed in.`,
      "Sending the same state again is harmless, so don't add checks to avoid it. Each sign in also catches up a call that failed.",
    ],
    "a new test account shows in Events with `signedUpAt` and `email`.",
  );
  step(
    "Consent",
    [
      "Only if the app asks people whether they want marketing email: keep their answer on the user, in a field with no default, and send `consent: \"consent\"` when they said yes and `consent: \"none\"` when they didn't. When someone turns marketing email off later, keep that in a field of its own and send `subscribed: false`, and `subscribed: true` when they turn it back on: call the function as soon as they change it. Never send `subscribed: false` for a box left unticked at sign up, which would stop the welcome and the getting started emails too. Leave `consent` out for anyone who was never asked, such as people who joined before the app asked: YouGrow keeps the answer it has.",
      `If the app never asks, leave both out and tell me what that means: people still get the welcome and the getting started emails, which need no yes, and no marketing, such as offers, news and the journeys that follow getting started. If my journey is an older one, its getting started emails may still be marked as marketing: ${o}/help/troubleshooting#only-welcome says how to change that. **Ask me** whether to add an unticked box for it where people sign up. If this app uses Base44's own login page, which can't be changed, ask them once on the first screen after they sign in instead. If I say yes, add that and change nothing else there.`,
    ],
    `a test account that said yes shows consent in ${lookUp}, by its user id, or I've said I don't want to ask people yet.`,
  );
  step(
    "Deleting an account",
    [
      `When the app deletes an account, erase the person in YouGrow first (\`DELETE ${user}\`), in the backend function that deletes it, with the key id, address and secret as in \`${BASE44_FUNCTION}\`. The person is the one signed in, or one an admin of the app is deleting: check which in the function, never from the request alone.`,
      "",
      "```ts",
      base44DeleteCode(),
      "```",
      "",
      "If it fails, don't delete the account: say it didn't work and to try again, so no one stays in YouGrow by mistake. With `fetch`, an answer that isn't `ok` is a failure too.",
      "If nothing in this app deletes accounts, build nothing here.",
    ],
    `a deleted test account shows as erased in ${lookUp}, or you've told me the app has no account deletion.`,
  );

  const catalog = catalogLines(p);
  if (catalog.length) {
    step(
      "Getting started steps and facts",
      [`Add these to what \`${BASE44_FUNCTION}\` sends, worked out from the app's data, and call it again where each one changes.`, ...catalog],
      `a test account's steps and facts change in ${lookUp} as it uses the app.`,
    );
  }

  step(
    "People you already have",
    [
      `**Ask me** before this step. Write \`${BASE44_BACKFILL_FUNCTION}\`${p.docs ? " as the guide shows" : ""}, for me to run once as an admin. It sends everyone with their real sign up date, and with all that \`${BASE44_FUNCTION}\` sends by now${catalog.length ? ": without their steps, YouGrow would ask people to do what they've already done" : ""}. Sign up journeys only enrol people inside their window, so no one gets a late welcome.`,
      ...(catalog.length ? ["Here the one signed in is me, the admin: read each person's own records with `base44.asServiceRole`, filtered by their id, never mine."] : []),
    ],
    `it answers \`{"sent": …, "failed": 0}\`, and someone who joined before shows in ${lookUp} with their email${catalog.length ? " and the steps they've done" : ""}.`,
  );

  step(
    "Hand off",
    [
      `Reply with what you built and where, then stop. Tell me to publish, since the live app has the secret and the new code only after that, then to sign in to it with a test account and check it in ${lookUp}, by its user id.`,
      "Journeys start in **test** mode, where only people on a journey's test list get email. **Ask me** to add our test accounts there.",
    ],
    "all of that is in your reply.",
  );

  push(
    "",
    "## Ground rules",
    `- Backend functions only: never call YouGrow from a page, and never send \`${BASE44_SECRET}\` to the browser.`,
    "- Never let a YouGrow call break sign up or sign in: catch and log failures.",
    ...API_RULES,
  );
  return text();
}
