import type { BuilderWords } from "./builders/types";
import { SECRET_ROW_WORDS } from "./builders/words";
import { LOVABLE_SECRET } from "./lovableNames";

/** Lovable's Secrets has no edit button: its Add secret with the same name replaces the value (seen 31 Dec 2026). */
const SAVE_OVER = `In Lovable, open More → Secrets, press Add secret and save it as ${LOVABLE_SECRET}, which replaces the value there.`;

/**
 * Built with Lovable (LOVABLE_CONNECT_ENABLED, Work task 85): the words people see in Connect a product,
 * on a product's guide and on Home. One place, so the help page quotes them exactly
 * (src/lib/help/help.test.ts) and they keep to src/lib/content/writingRules.ts.
 */
export const LOVABLE_WORDS = {
  /** Ends with the connectors' BETA_ASK (builders.test.ts keeps them the same). */
  beta: "Lovable support is in beta, so its steps may still change. If something looks wrong, tell whoever runs your copy of YouGrow.",
  builtHint: "A Lovable app gets a prompt for Lovable's AI, in place of code to write.",

  stepsTitle: "Connect your Lovable app",
  guideLink: "The guide Lovable's AI reads",

  connect: {
    prompt: {
      title: "Copy the prompt",
      body: "Paste it into your app's chat in Lovable. It holds no secret.",
      /** Lovable's chat turns a long paste into a file (seen 31 Dec 2026). Its AI follows it with no message of your own. */
      note: "Lovable may turn it into an attached file. Send it as it is: Lovable's AI reads the file.",
    },
    secret: {
      title: "When Lovable asks for a secret, give it this one",
      body: "Lovable opens a form in the chat. Paste it there, never into a message.",
      locked: "Copy the prompt first, and this step opens.",
      ...SECRET_ROW_WORDS,
      madeNew: `A new secret. ${SAVE_OVER} Then publish. The old secret keeps working for 24 hours.`,
    },
    publish: {
      title: "Publish, then sign in with a test account",
      /** The code never sends the made up people a draft starts with, so a test account at example.com would wait here for ever. */
      body: "Publish so the live app has the secret. Each sign in sends that person here. Give the test account an email address of yours: one at example.com isn't sent.",
      waiting: "Waiting for your first sign in. This checks every few seconds.",
      connectedTitle: "Your app is connected",
      /** Lovable's AI tries the function before anything is published, so this can show while the live app still sends no one. */
      connected: (time: string) =>
        `A sign in arrived at ${time}. Not published yet? Publish now: your live app sends people only after that. The secret is hidden now: make a new one any time on the product's Integration guide.`,
      wrongTitle: "The secret didn't match",
      wrong: (time: string) =>
        `A call at ${time} used this product's key id with a different secret. If that was your app, copy the secret again. ${SAVE_OVER} Publish, then sign in again.`,
      copyAgain: "Copy secret again",
      stillWaiting: "Still waiting for a sign in that works. This checks every few seconds.",
    },
    doneRows: { prompt: "Copy the prompt", secret: "Give Lovable the secret" },
    details: "Details for developers: key id and address",
    detailsWhy:
      "Your app sends the key id with its secret on every call, so YouGrow knows which product the call is for. The prompt already has the key id and address: you need these only if you set up the app by hand.",
    keyId: "Key id",
    address: "Address",
    done: "Done",
  },

  panel: {
    title: "Your Lovable connection",
    lead: "One secret, kept in one place in Lovable.",
    secret: {
      title: "App secret",
      body: "Your app sends each sign up with it.",
      where: "In Lovable: Secrets, as",
      waiting: "No call yet",
      lastUsed: (when: string) => `Last used ${when}`,
      wrong: (when: string) => `A call used a different secret at ${when}`,
      makeNew: SECRET_ROW_WORDS.makeNew,
      making: SECRET_ROW_WORDS.making,
      oldWorks: "The old one keeps working for 24 hours.",
      shownOnce: `Copy it now: YouGrow shows it once. ${SAVE_OVER} Then publish.`,
    },
    /** Lovable's AI (LOVABLE_MCP_ENABLED), which signs in to YouGrow. */
    signIn: {
      title: "Lovable's AI",
      body: "It can check that your app's sign ups arrive. If you're an admin on a plan that lets apps make changes, it can also propose your app's getting started steps, for you to review.",
      address: "Address",
      where: "Add it in Lovable's Connectors. There's no key to copy: Lovable sends you here to sign in and press Allow.",
      local: "Lovable reaches YouGrow over the internet, so it can't use this copy, which runs only on your computer.",
      steps: "The steps, and what to ask it",
    },
    settings: "This product's app secret is on its Integration guide.",
    revoke: "First ask Lovable's AI to take out the code that sends your users to YouGrow and erases them there, then publish. Without the key, no one can delete their account in your app.",
    openGuide: "Open the Integration guide",
  },

  copyTitle: "Hand this to Lovable's AI",
  copyBody: "A prompt for your app's chat in Lovable: the function to write, when to call it, and how to check it works. It holds no secret.",
  noPrompt: "This product has no Lovable prompt.",

  card: {
    title: "Grow your Lovable app",
    lead: "Three steps to your first lifecycle emails.",
    waitlist: { title: "Put your waitlist in your app", detail: "For people who haven't signed up yet." },
    signups: { title: "Send your app's sign ups", detail: "A prompt for Lovable's AI does the work." },
    welcome: { title: "Turn on the welcome journey", detail: "After step 2." },
    domain: (where: string) => `A lovable.app address can't send email. Add a domain you own in ${where} so your emails come from you.`,
  },
} as const satisfies BuilderWords;
