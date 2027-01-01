import type { AgentPromptInput } from "@/lib/connect/agentPrompt";
import type { ConnectorIcon } from "@/lib/connectors/manifest";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";

/**
 * What YouGrow knows about one app builder (Work task 85): where its apps keep a secret, the host
 * they show on, the pages about it, and the words its screens show. Plain data, so a screen may hold
 * it in the browser. Whether a builder is on is a server switch (./on.ts), and its prompt is written
 * on the server (./prompt.ts).
 */
export interface Builder {
  id: BuiltWithPlatform;
  /** Its name, as its owner writes it. */
  label: string;
  /** Its owner's own logo, under public/marks/builders and listed in public/marks/NOTICE.md; never one drawn here. */
  icon: ConnectorIcon;
  /** The host each of its apps gets one name on, such as fernhill.base44.app; null for a builder that hosts no pages. */
  appHost: string | null;
  /** The name its apps keep YouGrow's secret under; null where the secret is a login's password, beside the key id. */
  secretName: string | null;
  /** Its page under /developers. */
  guide: string;
  /** Its page under /help. */
  help: string;
  /**
   * Where a sign in to YouGrow goes back to, for a builder whose AI signs in: the whole address, matched
   * exactly. Only the builder receives what is sent there, so it says which app is asking, where the name
   * an app gives itself says nothing.
   */
  signInReturn?: string;
  /**
   * Its own site, for a builder whose AI connects with a key and could sign in too: YouGrow takes no sign in
   * that goes back there (./signIn.ts). It is the builder's alone: no app built there gets a name on it.
   */
  signInSite?: string;
  words: BuilderWords;
}

/** One line and the words under it. */
interface Titled {
  title: string;
  body: string;
}

/** The steps that make a key for a builder's own AI, add YouGrow there and ask it something. */
export interface BuilderAiWords {
  /** The start of the key's name on Work keys, before the product it was made from. */
  keyName: string;
  intro: string;
  keyTitle: string;
  keyText: string;
  makeKey: string;
  making: string;
  shownOnce: string;
  signInNote: string;
  signIn: string;
  addTitle: string;
  addWait: string;
  askTitle: string;
  prompt: string;
  askText: string;
}

/** The words a builder's screens show: each builder writes its own, so they name its own places. */
export interface BuilderWords {
  /** What beta means, where its steps start and on its help and developer pages. */
  beta: string;
  /** Connect a product, under the choice while this is the only builder on: what picking it gives. */
  builtHint: string;
  /** The steps' title in Connect a product, and the link to the guide its AI reads. */
  stepsTitle: string;
  guideLink: string;
  /** The copy box, in Connect a product and on a product's Integration guide. */
  copyTitle: string;
  copyBody: string;
  /** The copy button and its preview, for a builder that isn't given a prompt. */
  copyButton?: string;
  preview?: string;
  /** The prompt was asked for on a product that isn't built with it. */
  noPrompt: string;
  /** What else its product may copy from the Integration guide, by what it's for (./prompt.ts writes it). */
  more?: Readonly<Record<BuilderExtra, Titled>>;

  /** Connect a product: the prompt, the secret, then the live check. */
  connect: {
    /** With a note under it, and a picture of what goes where, for a builder that needs one. */
    prompt: Titled & { note?: string; picture?: { label: string; boxes: readonly string[] } };
    secret: Titled & {
      locked: string;
      openNow: string;
      name: string;
      value: string;
      show: string;
      hide: string;
      copyName: string;
      copySecret: string;
      copied: string;
      keep: string;
      lost: string;
      makeNew: string;
      making: string;
      madeNew: string;
    };
    publish: Titled & {
      waiting: string;
      connectedTitle: string;
      connected: (time: string) => string;
      wrongTitle: string;
      wrong: (time: string) => string;
      copyAgain: string;
      stillWaiting: string;
    };
    doneRows: { prompt: string; secret: string };
    details: string;
    detailsWhy: string;
    keyId: string;
    address: string;
    done: string;
    /** What a connected app may do next, for a builder whose AI has a way in of its own. */
    next?: { title: string; ai: string; optional: string; aiBody: string; setUp: string };
  };

  /** For a builder whose AI calls with a key of its own (./ai.ts says when one can be made). */
  ai?: BuilderAiWords;

  /** The panel at the top of the product's Integration guide. */
  panel: {
    title: string;
    lead: string;
    secret: Titled & {
      where: string;
      waiting: string;
      lastUsed: (when: string) => string;
      wrong: (when: string) => string;
      makeNew: string;
      making: string;
      oldWorks: string;
      shownOnce: string;
    };
    /** Its AI's key, for a builder with `ai`. */
    ai?: Titled & {
      where: string;
      note: string;
      setUp: string;
      hide: string;
      /** In place of `lead`, for one that counts the credentials: with this one there are two. */
      lead?: string;
      /** In place of the steps on a copy only this computer reaches, where the key could never work. */
      local?: string;
    };
    /** The product's Settings tab, pointing here in place of Rotate secret. */
    settings: string;
    /** Added to the question Revoke connection asks, for a builder whose apps need something done first. */
    revoke?: string;
    openGuide: string;
  };

  /** Home's card, until the app sends its first sign up. */
  card: {
    title: string;
    lead: string;
    /** Left out for a builder whose products have no pages to put one on. */
    waitlist?: { title: string; detail: string };
    signups: { title: string; detail: string };
    welcome: { title: string; detail: string };
    /** Its own host can't send email: where to add a domain. */
    domain?: (where: string) => string;
  };
}

/** What a product may copy beside the prompt: for the people it already has, for what someone does later, and for someone who deletes their account. */
export type BuilderExtra = "everyone" | "changes" | "remove";

/** What a builder's prompt is written from: the product's name, public key id, address and catalog, never a secret. */
export type BuilderPromptInput = Pick<AgentPromptInput, "productName" | "keyId" | "origin" | "docs" | "steps" | "facts" | "proposed">;
