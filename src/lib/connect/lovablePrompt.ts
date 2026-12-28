import { API_RULES, catalogLines, HOW_TO_FOLLOW, promptLines } from "./builders/promptParts";
import type { BuilderPromptInput } from "./builders/types";
import { lovableNewerCode, lovableOlderCode, lovableSharedCode, lovableSignInCode } from "./lovableCode";
import { LOVABLE_EVERYONE_EDGE_FUNCTION, LOVABLE_EVERYONE_FUNCTION, LOVABLE_FILES, LOVABLE_NEWER_PACKAGE, LOVABLE_SECRET } from "./lovableNames";
import { V2_PATHS } from "./v2/contract";

/**
 * Built with Lovable (LOVABLE_CONNECT_ENABLED, Work task 85): the prompt a person pastes into their
 * app's chat in Lovable. One prompt for both of Lovable's stacks: the first step finds out which this
 * app is on, and the code says what sends a person in one shared file with a short function per stack.
 * The function only ever sends the person signed in on the server, and the prompt tells Lovable's AI to
 * stop when the server can't say who that is, as an app with Lovable's new user accounts may not. The
 * product's own steps and facts come before the people the app already has, so those are sent with them.
 *
 * Server side only, and no secrets: only the secret's name and the public key id. The checks are ones
 * the person can see in YouGrow (Events, Users → Look up).
 */

const ts = (code: string) => ["", "```ts", code, "```"];

export function buildLovablePrompt(p: BuilderPromptInput): string {
  const o = p.origin;
  const user = `${o}${V2_PATHS.user}`;
  const { push, step, text } = promptLines();

  push(
    `# Connect ${p.productName} to YouGrow`,
    "",
    `This app is built with Lovable. YouGrow sends ${p.productName}'s lifecycle emails, such as the welcome, getting started and nudges, and decides who gets which one and when from each user's state. Your job is to send that state from this app's server code. Don't build email sending, queues or schedules for YouGrow, and don't change how people sign up or sign in.`,
    "",
    ...(p.docs
      ? [`Before you write code, read the guide for Lovable apps: ${o}/developers/lovable.md. Every field YouGrow takes: ${o}/developers/users.md.`, ""]
      : []),
    HOW_TO_FOLLOW,
  );

  step(
    "Which kind of app this is",
    [
      `Look in \`package.json\`. If it lists \`${LOVABLE_NEWER_PACKAGE}\`, this is a **newer app** and its server code runs inside the app. If it doesn't, this is an **older app** and its server code runs as edge functions.`,
      "If this app has no sign in, stop and tell me: there is no one to send yet.",
    ],
    "you've told me which it is.",
  );
  step(
    "The secret",
    [
      `**Ask me** for \`${LOVABLE_SECRET}\` with your secret form. YouGrow issued it, so don't generate one. I'll enter it there, never in a message. Never put it in page code, a log or a reply.`,
      `The key id \`${p.keyId}\` and the address \`${o}\` aren't secret: write them into the code as they are.`,
    ],
    `Secrets lists \`${LOVABLE_SECRET}\`.`,
  );
  step(
    "The function",
    [
      `First the shared file, the same on both kinds: \`${LOVABLE_FILES.shared.newer}\` in a newer app, \`${LOVABLE_FILES.shared.older}\` in an older one. It sends each person's state with \`PATCH ${user}\`, using this app's own user id.`,
      ...ts(lovableSharedCode({ origin: o, keyId: p.keyId })),
      "",
      `Then the function that sends the signed in person. In a **newer app**, \`${LOVABLE_FILES.send.newer}\`:`,
      ...ts(lovableNewerCode()),
      "",
      `In an **older app**, the edge function \`${LOVABLE_FILES.send.older}\`:`,
      ...ts(lovableOlderCode()),
      "",
      "The person must always come from the server's own check of who is signed in. Never take a user id, an email or a name from the call: anyone can call a function's address.",
      "If this app checks who is signed in another way, as apps with Lovable's new user accounts may, keep the shared file and use the check its other server code uses, with that person's id, email, name and sign up date. **If the server can't tell you who is signed in, or when they really signed up, stop and tell me.** Don't work around it, and never send today's date in its place.",
      "If this app's people were moved here from another tool, `created_at` is the day they moved, not the day they joined. Send the date from their old records in its place, and leave `signedUpAt` out for any of them who has none, so no one gets a late welcome. Someone who signs up after the move keeps `created_at`.",
      "If they were, **ask me** whether YouGrow knew this app before the move. If it did:",
      "- This prompt must come from that same product in YouGrow. If I connected the app again as a new one, stop: I'll choose Lovable on the old product's Settings tab and give you its prompt.",
      "- YouGrow knows each of those people by their old user id. Use that as their `id` in every call, whether you send one person, send everyone or remove someone, or each of them would be in YouGrow twice. If you can't tell whose old id is whose, stop and tell me.",
      "- Take out any YouGrow code that came with the app: this replaces it.",
    ],
    'called with a test account signed in, it answers `{"ok":true}`. Ask me for an email address of mine with no account here yet, and for another when a later step needs a new account: made up people at example.com, such as the ones a draft starts with, are never sent. Called with no one signed in, it is refused and sends nothing.',
  );
  step(
    "New sign ups",
    [
      "Call it from the app for whoever is signed in: right after they sign up or sign in, and when they open the app already signed in.",
      ...ts(lovableSignInCode()),
      "",
      "If this app has no such event, as with Lovable's new user accounts, call `send()` once from where the app first knows someone is signed in.",
      "If this project has a mobile app too, its screens never run this component. Give the website an API route that checks who is signed in on the server, as its other ones for the mobile app do, and calls `sendPerson`, and call it from the mobile app where it knows someone is signed in. If you can't, tell me, because people who only use the mobile app won't arrive.",
      "Sending the same person again is harmless, and a call that failed is caught up the next time they open the app.",
    ],
    `a new test account, signed in to the preview, shows in YouGrow → Products → ${p.productName} → **Events** within a minute. If YouGrow knew people before a move, one of them signed in too, such as me, and **Users** → Look up finds them by their old user id, and no one by the new one.`,
  );
  step(
    "Consent",
    [
      "Only if the app asks people whether they want marketing email: keep their answer with the user in the database, read it in the server code, and send `consent: \"consent\"` when they said yes and `consent: \"none\"` when they didn't. When someone turns marketing email off later, send `subscribed: false`, and `subscribed: true` when they turn it back on. Leave `consent` out for anyone who was never asked, such as people who joined before the app asked: YouGrow keeps the answer it has.",
      "If the app never asks, leave both out and tell me, because people then get the welcome and nothing after it: the other emails in the journey YouGrow starts me with are marketing, and need their yes. **Ask me** whether to add an unticked box for it where people sign up. If I say yes, add that and change nothing else there.",
    ],
    `a test account that said yes shows consent in YouGrow → Products → ${p.productName} → **Users** → Look up, by its user id, or I've said I don't want to ask people yet.`,
  );
  step(
    "Deleting an account",
    [
      `When the app deletes an account, call \`removePerson\` from the shared file (\`DELETE ${user}\`) in the same server code, just before the account is deleted. If it throws, don't delete the account: say it didn't work and to try again, so no one stays in YouGrow by mistake.`,
      "If nothing in this app deletes accounts, build nothing here.",
    ],
    "a deleted test account is gone from Users → Look up, or you've told me the app has no account deletion.",
  );

  const catalog = catalogLines(p);
  if (catalog.length) {
    step(
      "Getting started steps and facts",
      ["Add these to `stateOf` in the shared file, read on the server from the app's data, and call the function again where each one changes.", ...catalog],
      "a test account's steps and facts change in Users → Look up as it uses the app.",
    );
  }

  step(
    "People you already have",
    [
      `**Ask me** before this step, and ask me for my own user id in this app, from More → Users (I sign up in the app first if I'm not there). Do it in the main version of the project, never in a draft: a draft's people are made up. Write \`${LOVABLE_EVERYONE_FUNCTION}\` in a newer app, or the edge function \`${LOVABLE_EVERYONE_EDGE_FUNCTION}\` in an older one${p.docs ? ", as the guide shows" : ""}: on the server it refuses everyone but my user id, reads the app's users a page at a time and passes them to \`sendEveryone\` from the shared file, each with their real sign up date. Give me a button for it that only I see, and show me what it answers. When I've pressed it, remove the button and the function.`,
      "It leaves out anyone who hasn't confirmed their email, and counts them as `leftOut`: each arrives when they next sign in. After a move from another tool, that can be most people.",
      "If the server can't list the app's users, build nothing here and tell me: each person arrives the next time they open the app.",
      "Sign up journeys only enrol people inside their window, so no one gets a late welcome.",
    ],
    'it answered `"failed":0`, its `sent` and `leftOut` come to the number of people in More → Users, and the button and the function are gone.',
  );

  step(
    "Hand off",
    [
      "Reply with what you built and where, then stop. Tell me to publish, since the live app has the secret and the new code only after that, and then to sign in with a new test account at a real email address of mine. If there is a mobile app, tell me it sends people only once I've put out a new version of it and they've installed it.",
      "If YouGrow knew this app before a move, tell me to turn the old app off once this one is live, or take YouGrow out of it. Until then it can bring back someone this app erased.",
      "A new product's journeys start in **test** mode, where only people on a journey's test list get email. **Ask me** to add our test accounts there.",
    ],
    "all of that is in your reply.",
  );

  push(
    "",
    "## Ground rules",
    `- Server code only: never call YouGrow from a page, and never send \`${LOVABLE_SECRET}\` to the browser or name it with \`VITE_\`.`,
    "- Never let a YouGrow call break sign up or sign in: catch and log failures, without the person's details.",
    ...API_RULES,
  );
  return text();
}
