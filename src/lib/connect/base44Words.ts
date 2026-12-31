import { BASE44_SECRET } from "./base44Code";
import { BUILT_WORDS, proposedWords, SECRET_ROW_WORDS } from "./builders/words";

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
  builtLabel: BUILT_WORDS.label,
  builtBase44: "Base44",
  builtOther: BUILT_WORDS.other,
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
      ...SECRET_ROW_WORDS,
      madeNew: `A new secret: replace ${BASE44_SECRET} in Base44's Secrets with it. The old one keeps working for 24 hours.`,
    },
    publish: {
      title: "Publish, then sign in with a test account",
      body: "Publish so the live app has the secret. Each sign in sends that person here.",
      waiting: "Waiting for your first sign in. This checks every few seconds.",
      connectedTitle: "Your app is connected",
      /** A test in Base44's editor calls the function too, so this can show while the live app still sends no one. */
      connected: (time: string) =>
        `A sign in arrived at ${time}. Not published yet? Publish now: your live app sends people only after that. The secret is hidden now: make a new one any time on the product's Integration guide.`,
      wrongTitle: "The secret didn't match",
      wrong: (time: string) =>
        `A call at ${time} used this product's key id with a different secret. If that was your app, copy the secret again, replace ${BASE44_SECRET} in Base44's Secrets, publish, then sign in again.`,
      copyAgain: "Copy secret again",
      stillWaiting: "Still waiting for a sign in that works. This checks every few seconds.",
    },
    doneRows: { prompt: "Copy the prompt", secret: "Give Base44 the secret" },
    details: "Details for developers: key id and address",
    detailsWhy:
      "Your app sends the key id with its secret on every call, so YouGrow knows which product the call is for. The prompt already has the key id and address: you need these only if you set up the app by hand.",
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

  /**
   * The product's Base44 panel, at the top of its Integration guide (build plan v3): the two
   * credentials a Base44 app uses, in plain names, each with where it goes in Base44.
   */
  panel: {
    title: "Your Base44 connection",
    lead: "Two different credentials. Each goes in one place in Base44.",
    secret: {
      title: "App secret",
      body: "Your app's function sends each sign up with it.",
      where: "In Base44: Secrets, as",
      waiting: "No call yet",
      lastUsed: (when: string) => `Last used ${when}`,
      wrong: (when: string) => `A call used a different secret at ${when}`,
      makeNew: "Make a new secret",
      making: "Making a new secret",
      oldWorks: "The old one keeps working for 24 hours.",
      shownOnce: `Copy it now: YouGrow shows it once. Replace ${BASE44_SECRET} in Base44's Secrets with it, then publish.`,
    },
    ai: {
      title: "Base44's AI key",
      body: "A second key, for Base44's AI, not your app. With it Base44's AI proposes your app's steps for you to review. Needs Base44's Builder plan.",
      where: "In Base44: MCP settings, as a Bearer header",
      note: "Opens Sites and Products for this brand, with your role. Lasts 90 days. Listed on Work keys.",
      setUp: "Set it up",
      hide: "Hide the steps",
    },
    settings: "This product's app secret and Base44's AI key are on its Integration guide.",
    /** The app erases people here before it deletes their account, so with the key gone the delete would stop. */
    revoke: "First ask Base44's AI to take out the code that sends your users to YouGrow and erases them there, then publish. Without the key, no one can delete their account in your app.",
    openGuide: "Open the Integration guide",
  },

  /** The Base44 step's title. */
  stepsTitle: "Connect your Base44 app",
  guideLink: "The guide Base44's AI reads",

  /** The copy box, in the wizard and on a product's guide. */
  copyTitle: "Hand this to Base44's AI",
  copyBody: "A prompt for your app's AI chat in Base44: the function to write, when to call it, and how to check it works. It holds no secret.",
  noPrompt: "This product has no Base44 prompt.",
  copyButton: "Copy prompt",
  copied: "Copied",
  preview: "Preview the prompt",

  /**
   * Base44's AI (BASE44_MCP_ENABLED): a key of its own, made in the product's Base44 panel once the
   * app is connected (build plan v3), so Base44's AI can propose the app's steps.
   */
  ai: {
    intro: "With a key of its own, Base44's AI can look at your app and propose its getting started steps and facts, for you to review on Learn from repo. It can check your connection too.",
    keyTitle: "Make a key for Base44's AI",
    keyText: "The key opens Sites and Products for this whole brand, never Work, and acts with your role. Everyone in the Base44 workspace you add it to, and every app there, can use it. YouGrow shows it once.",
    makeKey: "Make key",
    making: "Making the key",
    shownOnce: "Copy it now: YouGrow shows it once. Paste it only into Base44's settings, never into the AI chat or your app's code.",
    signInNote: "After you sign in you come back to this product's Integration guide to make the key.",
    signIn: "Sign in again",
    addTitle: "Add YouGrow in Base44",
    addWait: "Make the key first. Then these are the settings to fill in.",
    askTitle: "Ask Base44's AI",
    prompt: "Use YouGrow to look at my app and propose its getting started steps and facts, for me to review in YouGrow.",
    askText: "Base44's AI sends what it proposes to YouGrow. Nothing changes until you review it on Learn from repo and add it to the catalog.",
    copy: "Copy",
    copied: "Copied",
  },

  /** The Learn from repo tab, for a map Base44's AI proposed (propose_catalog, BASE44_MCP_ENABLED). */
  learn: proposedWords("Base44"),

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
