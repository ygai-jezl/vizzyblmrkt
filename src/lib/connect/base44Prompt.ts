import { API_RULES, catalogLines, HOW_TO_FOLLOW, promptLines } from "./builders/promptParts";
import type { BuilderPromptInput } from "./builders/types";
import { BASE44_BACKFILL_FUNCTION, BASE44_FUNCTION, BASE44_SECRET, base44FunctionCode } from "./base44Code";
import { V2_PATHS } from "./v2/contract";

/**
 * Built with Base44 (BASE44_CONNECT_ENABLED): the prompt a person pastes into Base44's AI chat,
 * in place of the coding agent prompt. Base44's AI writes backend functions and workflows, not a
 * repo's code, so this one is shorter: the secret through a Set secrets request, one function
 * with its code in full, called from the app after sign up and at each sign in, consent, deletion,
 * the people the app already has, then the catalog's steps and facts. The function only ever sends
 * the signed in person, so no workflow or user id: see base44FunctionCode.
 *
 * Server side only, and no secrets: only the secret's name and the public key id. The checks are
 * ones the person can see in YouGrow (Events, Users → Look up), since Base44's AI can't call our API
 * from its chat.
 */

export type Base44PromptInput = BuilderPromptInput;

export function buildBase44Prompt(p: Base44PromptInput): string {
  const o = p.origin;
  const user = `${o}${V2_PATHS.user}`;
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
      "Only if the app asks people whether they want marketing email: keep their answer on the user, and send `consent: \"consent\"` when they said yes and `consent: \"none\"` when they didn't. When someone turns marketing email off later, send `subscribed: false`.",
      "If the app never asks, leave both out. Welcome and getting started emails need no consent.",
    ],
    "a test account that said yes shows consent in YouGrow → Users → Look up, by its user id.",
  );
  step(
    "Deleting an account",
    [`When the app deletes an account, call \`yg.users.delete(user.id)\` (\`DELETE ${user}\`) in the same backend function, after Base44 has deleted it.`],
    "a deleted test account is gone from Users → Look up.",
  );
  step(
    "People you already have",
    [
      `**Ask me** before this step. Write \`${BASE44_BACKFILL_FUNCTION}\` as the guide shows, for me to run once as an admin. It sends everyone with their real sign up date. Sign up journeys only enrol people inside their window, so no one gets a late welcome.`,
    ],
    'it answers `{"sent": …, "failed": 0}`.',
  );

  const catalog = catalogLines(p);
  if (catalog.length) {
    step(
      "Getting started steps and facts",
      [`Add these to what \`${BASE44_FUNCTION}\` sends, worked out from the app's data, and call it again where each one changes.`, ...catalog],
      "a test account's steps and facts change in Users → Look up as it uses the app.",
    );
  }

  step(
    "Hand off",
    [
      "Reply with what you built and where, then stop. Tell me to check a test account in YouGrow → Users → Look up, by its user id.",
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
