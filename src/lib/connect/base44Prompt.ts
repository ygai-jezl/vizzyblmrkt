import type { AgentPromptInput } from "./agentPrompt";
import { BASE44_BACKFILL_FUNCTION, BASE44_FUNCTION, BASE44_SECRET, base44FunctionCode } from "./base44Code";
import { V2_LIMITS, V2_PATHS } from "./v2/contract";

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

export type Base44PromptInput = Pick<AgentPromptInput, "productName" | "keyId" | "origin" | "docs" | "steps" | "facts" | "proposed">;

const proposal = (kind: "step" | "fact", productName: string) =>
  `These ${kind} ids are **proposals** from YouGrow, not ${productName}'s accepted catalog. Before building against them, I accept or edit them in YouGrow → Products → ${productName} → Catalog and copy this prompt again, so the ids match.`;

export function buildBase44Prompt(p: Base44PromptInput): string {
  const o = p.origin;
  const user = `${o}${V2_PATHS.user}`;
  const lines: string[] = [];
  const push = (...l: string[]) => lines.push(...l);
  let n = 0;
  const step = (title: string, body: string[], done: string) => {
    n += 1;
    push("", `#### ${n}. ${title}`, ...body, `Done: ${done}`);
  };

  push(
    `# Connect ${p.productName} to YouGrow`,
    "",
    `This app is built on Base44. YouGrow sends ${p.productName}'s lifecycle emails, such as the welcome, getting started and nudges, and decides who gets which one and when from each user's state. Your job is to send that state from a backend function. Don't build email sending, queues or schedules for YouGrow, and don't change how people sign up or sign in.`,
    "",
    ...(p.docs
      ? [`Before you write code, read the guide for Base44 apps: ${o}/developers/base44.md. Every field YouGrow takes: ${o}/developers/users.md.`, ""]
      : []),
    "Follow these steps in order. A step is done only when its check passes. If a check fails, stop and show me what happened. A step that says **Ask me** needs me.",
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

  if (p.steps.length || p.facts.length) {
    const body = [
      `Add these to what \`${BASE44_FUNCTION}\` sends, worked out from the app's data, and call it again where each one changes.`,
    ];
    if (p.steps.length) {
      if (p.proposed?.steps) body.push(proposal("step", p.productName));
      body.push(
        "Steps, under `steps`, each the ISO 8601 time it was done (use these exact ids):",
        ...p.steps.map((s) => `- \`${s.id}\`: ${s.label}${s.completion ? `, done when ${s.completion}` : ""}${s.per ? `. Per ${s.per}: in each ${s.per}'s \`entities\` entry` : ""}`),
      );
    }
    if (p.facts.length) {
      if (p.proposed?.facts) body.push(proposal("fact", p.productName));
      body.push(
        "Facts, under `facts`, each the latest value (ids must match exactly):",
        ...p.facts.map(
          (f) =>
            `- \`${f.id}\`: ${f.label}${f.unit ? ` (${f.unit})` : ""}${f.date ? ". A date: send the date itself as text, never a count of days" : ""}${f.appliesWhen ? `. Only for ${f.appliesWhen}: leave it out for the rest, never 0` : ""}${f.per ? `. Per ${f.per}: in each ${f.per}'s \`entities\` entry` : ""}`,
        ),
      );
    }
    step("Getting started steps and facts", body, "a test account's steps and facts change in Users → Look up as it uses the app.");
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
    "- Fields YouGrow doesn't know are refused, so send only the ones above and in the guide.",
    `- Answers: \`200\` with \`applied\` true, or false for an older write (not an error); \`400\` means fix the body; \`401\` a wrong key id or secret; \`429\` wait and try again. At most ${V2_LIMITS.maxBatch} people in one batch call.`,
  );
  return lines.join("\n");
}
