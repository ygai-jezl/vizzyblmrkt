import { BASE44_SECRET } from "./base44Code";

/**
 * Built with Base44 (BASE44_CONNECT_ENABLED): the words people see in Connect a product, on a
 * product's guide and on Home. One place, so the help page quotes them exactly
 * (src/lib/help/help.test.ts) and they keep to src/lib/content/writingRules.ts.
 */
export const BASE44_WORDS = {
  /** Connect a product, the name step. */
  builtLabel: "How is your app built?",
  builtBase44: "Base44",
  builtOther: "Something else",
  builtHint: "A Base44 app gets a prompt for Base44's AI, in place of code to write.",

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
