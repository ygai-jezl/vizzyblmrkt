import type { BuilderWords } from "./builders/types";
import { SECRET_ROW_WORDS } from "./builders/words";
import { N8N_NAMES } from "./n8nNames";

/**
 * Built with n8n (N8N_CONNECT_ENABLED, Work task 85): the words people see in Connect a product, on a
 * product's guide and on Home. One place, so the help page quotes them exactly
 * (src/lib/help/help.test.ts) and they keep to src/lib/content/writingRules.ts.
 *
 * n8n has no AI to hand a prompt to: a person pastes nodes onto their workflow, and the secret goes in a
 * login they make in n8n, as its Password.
 */
export const N8N_WORDS = {
  /** Ends with the connectors' BETA_ASK (builders.test.ts keeps them the same). */
  beta: "n8n support is in beta, so its steps may still change. If something looks wrong, tell whoever runs your copy of YouGrow.",
  builtHint: "An n8n product gets nodes to paste into its workflow, in place of code to write.",

  stepsTitle: "Connect your n8n product",
  guideLink: "The nodes in full, and what they send",

  connect: {
    prompt: {
      title: "Copy the two nodes",
      body: "Paste them after the step where someone signs up, and join it to the first one. Then drag your own id, email, name and sign up date onto that one. If you ask people about marketing email, drag their answer on too: true, yes, on and 1 are a yes.",
      /** n8n asks this on the first pastes, whatever is pasted. Then where they sit: the app gets the answer of the branch that runs last. */
      note: "n8n may ask if this comes from an AI tool. Press Skip. Does your Webhook respond When Last Node Finishes? Then keep both nodes above your own steps, or your app gets YouGrow's answer in place of yours.",
      picture: { label: `Your sign up step leads to ${N8N_NAMES.person}, which leads to ${N8N_NAMES.send}`, boxes: ["Your sign up step", N8N_NAMES.person, N8N_NAMES.send] },
    },
    secret: {
      title: `Give ${N8N_NAMES.send} its key`,
      /** A new one: n8n picks a login the person already has by itself, and that is another service's. */
      body: "Open it in n8n and make a new Basic Auth credential. Paste both the User and the Password, then save.",
      locked: "Copy the nodes first, and this step opens.",
      ...SECRET_ROW_WORDS,
      /** As n8n's own form names them. */
      name: "User",
      value: "Password",
      copyName: "Copy user",
      keep: "It stays here until your first person arrives.",
      madeNew: "A new secret: open the credential in n8n, paste it as the Password and save. The old one keeps working for 24 hours.",
    },
    publish: {
      title: "Run it once with a test person, then publish",
      /** n8n says a run went well even when YouGrow refused it: the reason is on the node. */
      body: `After that, each new sign up arrives by itself. Nothing here after a run? Open ${N8N_NAMES.send} in n8n: its output says why.`,
      waiting: "Waiting for your first person. This checks every few seconds.",
      connectedTitle: "Your product is connected",
      connected: (time: string) =>
        `A person arrived at ${time}. Not published yet? Publish now: your workflow runs by itself only after that. The secret is hidden now: make a new one any time on the product's Integration guide.`,
      wrongTitle: "The secret didn't match",
      wrong: (time: string) =>
        `A call at ${time} used this product's key id with a different secret. If that was your workflow, copy the secret again, paste it as the Password of its credential in n8n, save, then run it again.`,
      copyAgain: "Copy secret again",
      stillWaiting: "Still waiting for a call that works. This checks every few seconds.",
    },
    doneRows: { prompt: "Copy the two nodes", secret: `Give ${N8N_NAMES.send} its key` },
    details: "Details for developers: key id and address",
    detailsWhy:
      "The nodes already have the address, and the key id is the User of their credential. You need these only to call YouGrow from a node of your own.",
    keyId: "Key id",
    address: "Address",
    done: "Done",
  },

  panel: {
    title: "Your n8n connection",
    lead: "One secret, kept in one credential in n8n.",
    secret: {
      title: "Product secret",
      body: "Your workflow sends each sign up with it.",
      where: "In n8n: a Basic Auth credential, as its Password. Its User is",
      waiting: "No call yet",
      lastUsed: (when: string) => `Last used ${when}`,
      wrong: (when: string) => `A call used a different secret at ${when}`,
      makeNew: SECRET_ROW_WORDS.makeNew,
      making: SECRET_ROW_WORDS.making,
      oldWorks: "The old one keeps working for 24 hours.",
      shownOnce: "Copy it now: YouGrow shows it once. Open the credential in n8n, paste it as the Password, then save.",
    },
    settings: "This product's secret is on its Integration guide.",
    revoke: "First take the YouGrow nodes out of your workflows in n8n. Without the key, each call they make fails.",
    openGuide: "Open the Integration guide",
  },

  copyTitle: "Paste these onto your workflow",
  copyBody: "Two nodes, for after the step where someone signs up. They hold no secret.",
  copyButton: "Copy nodes",
  preview: "See the nodes",
  noPrompt: "This product has no n8n nodes.",
  more: {
    everyone: {
      title: "Send the people you already have",
      body: "Three nodes, for after a step that reads all your people. Run them once: each person goes with their real sign up date, so no one gets a late welcome.",
    },
    changes: {
      title: "Say what someone does later",
      body: "Two nodes, for where someone finishes a getting started step or changes their answer about marketing email.",
    },
    remove: {
      title: "Remove someone who deletes their account",
      body: "Two nodes, for after the step that deletes an account. They take that person out of YouGrow too.",
    },
  },

  card: {
    title: "Grow your n8n product",
    lead: "Two steps to your first lifecycle emails.",
    signups: { title: "Send your product's sign ups", detail: "Two nodes to paste into n8n do the work." },
    welcome: { title: "Turn on the welcome journey", detail: "After step 1." },
  },
} as const satisfies BuilderWords;
