import { BASE44_SECRET } from "./base44Code";

/**
 * Built with Base44 (BASE44_CONNECT_ENABLED): the words people see in Connect a product, on a
 * product's guide and on Home. One place, so the help page quotes them exactly
 * (src/lib/help/help.test.ts) and they keep to src/lib/content/writingRules.ts.
 */
export const BASE44_WORDS = {
  /**
   * Base44 support is in beta, open to every brand: a Beta tag beside Base44 wherever it shows, and
   * this line where its steps start and on its help and developer pages. Ends with the connectors'
   * BETA_ASK (base44Words.test.ts keeps them the same).
   */
  beta: "Base44 support is in beta, so its steps may still change. If something looks wrong, tell whoever runs your copy of YouGrow.",

  /** Connect a product, the name step. */
  builtLabel: "How is your app built?",
  builtBase44: "Base44",
  builtOther: "Something else",
  builtHint: "A Base44 app gets a prompt for Base44's AI, in place of code to write.",

  /**
   * Connect your Base44 app in one step (build plan v3): the prompt, then the secret when Base44 asks
   * for it, then a live check. No separate keys step: the key id is in the prompt and under Details.
   */
  connect: {
    prompt: { title: "Copy the prompt", body: "Paste it into your app's AI chat in Base44. It holds no secret." },
    secret: {
      title: "When Base44 asks for a secret, give it this one",
      body: "Base44's AI asks with a Set secrets request. Paste each line into that form, never into the chat.",
      locked: "Copy the prompt first, and this step opens.",
      openNow: "Open it now",
      name: "Name",
      value: "Value",
      show: "Show the secret",
      hide: "Hide the secret",
      copyName: "Copy name",
      copySecret: "Copy secret",
      copied: "Copied",
      keep: "It stays here until your first sign in arrives.",
      lost: "Closed this window?",
      makeNew: "Make a new secret",
      making: "Making a new secret",
      madeNew: `A new secret: replace ${BASE44_SECRET} in Base44's Secrets with it. The old one keeps working for 24 hours.`,
    },
    publish: {
      title: "Publish, then sign in with a test account",
      body: "Publish so the live app has the secret. Each sign in sends that person here.",
      waiting: "Waiting for your first sign in. This checks every few seconds.",
      connectedTitle: "Your app is connected",
      connected: (time: string) => `A sign in arrived at ${time}. The secret is hidden now: make a new one any time on the product's Integration guide.`,
      wrongTitle: "Base44 sent a different secret",
      wrong: (time: string) =>
        `Your app called YouGrow at ${time} with this product's key, but the secret didn't match. Copy the secret again, replace ${BASE44_SECRET} in Base44's Secrets, publish, then sign in again.`,
      copyAgain: "Copy secret again",
      stillWaiting: "Still waiting for a sign in that works. This checks every few seconds.",
    },
    doneRows: { prompt: "Copy the prompt", secret: "Give Base44 the secret" },
    details: "Details for developers: key id and address",
    keyId: "Key id",
    address: "Address",
    next: {
      title: "What's next",
      ai: "Let Base44's AI propose your app's steps",
      optional: "Optional",
      aiBody: "A second key, for Base44's AI, not your app. Needs Base44's Builder plan.",
      setUp: "Set it up",
    },
    done: "Done",
  },

  /** The keys step, for a Base44 app. */
  keysHint: `You'll enter the secret in Base44 when its AI asks for ${BASE44_SECRET}. Keep it until then.`,

  /** The Base44 step. */
  stepsTitle: "Connect your Base44 app",
  rows: [
    { title: "Copy the prompt", body: "It holds this product's key id and the function to write. It holds no secret." },
    {
      title: "Paste it into your app's AI chat in Base44",
      body: `When the AI asks for ${BASE44_SECRET} with a Set secrets request, enter the secret in that form, never in the chat.`,
    },
    { title: "Publish, then sign in with a test account", body: "Publish the app again so the live app has the secret. Your test account shows on the next step." },
  ],
  guideLink: "The guide Base44's AI reads",
  next: "Next: wait for a test sign in",

  /** The listen step, for a Base44 app. */
  listen: "Sign in to your app with a test account. It shows here within a minute, and a refused write shows why.",

  /** The copy box, in the wizard and on a product's guide. */
  copyTitle: "Hand this to Base44's AI",
  copyBody: "A prompt for your app's AI chat in Base44: the function to write, when to call it, and how to check it works. It holds no secret.",
  copyButton: "Copy prompt",
  copied: "Copied",
  preview: "Preview the prompt",

  /**
   * Route 2 (BASE44_MCP_ENABLED): Base44's AI calls YouGrow itself with a key of its own. In Connect a
   * product, a second tab beside the prompt; on a product's Integration guide, its own section.
   */
  ai: {
    tabPrompt: "Paste a prompt",
    tabAi: "Connect Base44's AI",
    title: "Connect Base44's AI to YouGrow",
    intro: "Base44's AI calls YouGrow itself: it gets the function to write and the name of the secret to ask you for, checks your first sign up arrives, and can propose your app's steps for you to review.",
    keyTitle: "Make a key for Base44's AI",
    keyText: "The key opens Sites and Products for this whole brand, never Work, and acts with your role. Everyone in the Base44 workspace you add it to, and every app there, can use it. YouGrow shows it once.",
    makeKey: "Make key",
    making: "Making the key",
    shownOnce: "Copy it now: YouGrow shows it once. Paste it only into Base44's settings, never into the AI chat or your app's code.",
    signInNote: `Your product is saved, and after you sign in you come back to its Integration guide to make the key. Keep the secret you copied: Base44's AI asks for ${BASE44_SECRET}.`,
    signIn: "Sign in again",
    addTitle: "Add YouGrow in Base44",
    addWait: "Make the key first. Then these are the settings to fill in.",
    askTitle: "Ask Base44's AI",
    prompt: "Use YouGrow to send my app's sign ups to YouGrow, and check the first one arrives.",
    askText: `When it asks for ${BASE44_SECRET} with a Set secrets request, enter the secret in that form, never in the chat. Then publish the app and sign in with a test account.`,
    copy: "Copy",
    copied: "Copied",
  },

  /** The Learn from repo tab, for a map Base44's AI proposed (propose_catalog, BASE44_MCP_ENABLED). */
  learn: {
    from: "Proposed by Base44's AI",
    badge: "from Base44's AI",
    note: "Base44's AI proposed these from your app. Nothing changes until you tick what's right and add it to the catalog.",
  },

  /** Home's Base44 card: in the next action card's place until the app sends its first sign up. */
  card: {
    title: "Grow your Base44 app",
    lead: "Three steps to your first lifecycle emails.",
    waitlist: { title: "Put your waitlist in your app", detail: "For people who haven't signed up yet." },
    signups: { title: "Send your app's sign ups", detail: "A prompt for Base44's AI does the work." },
    welcome: { title: "Turn on the welcome journey", detail: "After step 2." },
    domain: (where: string) =>
      `A base44.app address can't send email. Add a domain you own in ${where} so your emails come from you.`,
  },
} as const;
