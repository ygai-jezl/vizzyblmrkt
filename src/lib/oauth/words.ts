import { KEY_CAN_WORDS } from "@/lib/work/keys/screenWords";
import type { SignInServer } from "./types";

/**
 * The words of Sign in with YouGrow's page and Allow (website builder 9), in one place for the
 * screens, the routes and help.test.ts. House style: plain words, no dashes as punctuation.
 */

/** Why a sign in link shows the error page and sends nothing back to the app. */
export type PageRefusal = "unknown_app" | "app_page_unreadable" | "app_page_wrong" | "app_pages_busy" | "bad_return" | "builder_off" | "lovable_key" | "bad_state" | "bad_request" | "too_many" | "unavailable";

export const PAGE_REFUSAL_TITLE = "This sign in link can't be used";

export const PAGE_REFUSALS: Record<PageRefusal, string> = {
  unknown_app: "YouGrow doesn't know the app that sent you here, so it sent nothing back.",
  app_page_unreadable: "YouGrow couldn't read the page where the app says who it is, so it sent nothing back.",
  app_page_wrong: "The page where the app says who it is doesn't match how it asked to sign in, so YouGrow sent nothing back.",
  app_pages_busy: "YouGrow is reading too many apps' pages just now, so it sent nothing back. Try again in a few minutes.",
  bad_return: "The app asked YouGrow to send you back to an address it didn't register, so YouGrow sent nothing back.",
  builder_off: "YouGrow doesn't take sign ins from this app, so it sent nothing back.",
  /** Lovable's AI connects with a key (Work task 85, src/lib/connect/builders/signIn.ts). While none can be made here it's builder_off. */
  lovable_key: "Lovable connects to YouGrow with a key, not by signing in, so nothing was sent back to it.",
  bad_state: "The app's sign in link is longer than YouGrow takes, so it sent nothing back.",
  bad_request: "The app's sign in link asks for something YouGrow doesn't do, so it sent nothing back.",
  too_many: "Too many sign in pages were opened just now. Wait a minute and try again.",
  unavailable: "YouGrow couldn't check this sign in just now. Try again in a minute.",
};

export const PAGE_REFUSAL_NEXT = "Go back to your app and connect it again. If it keeps happening, the app's maker needs to know.";
/** The next step for the refusals that connecting again won't change; every other one says PAGE_REFUSAL_NEXT. */
export const BUILDER_OFF_NEXT = "You did nothing wrong, and connecting it again won't change this.";
export const LOVABLE_KEY_NEXT = "To make one, open your Lovable product in YouGrow and go to its Integration guide.";
export const pageRefusalNext = (why: PageRefusal): string => (why === "builder_off" ? BUILDER_OFF_NEXT : why === "lovable_key" ? LOVABLE_KEY_NEXT : PAGE_REFUSAL_NEXT);
export const PAGE_REFUSAL_SAFE = "Nothing was connected, and no one can use this link.";
/** The app's error, for its maker, under a bad_request page. */
export const pageRefusalForMaker = (detail: string) => `For the app's maker: ${detail}`;

/** What an app is told when it asked for something YouGrow won't do: sent back to an app on this computer, else shown on the page for its maker. */
export const APP_ERRORS = {
  response_type: "YouGrow signs in with response_type code only.",
  pkce: "Send a code_challenge with code_challenge_method S256.",
  target: "Name one of this copy's servers, /api/mcp/sites or /api/mcp/work, as the resource.",
  scope: "Ask for one server: the scope sites or work.",
  server_off: "That server isn't on for this copy of YouGrow.",
  denied: "The person pressed Cancel.",
} as const;

export const ALLOW_WORDS = {
  title: (app: string) => `Connect ${app} to YouGrow`,
  /** An app YouGrow checked by its address: the address leads the screen, in full, since its name is only its claim. */
  titleChecked: "Connect an app to YouGrow",
  address: "Its address",
  addressWhy: "Anyone who can put a file at this address can act as this app. Allow it only if you know the address.",
  /** After addressWhy while the Products tick shows (ADR-0061): someone else could have begun the sign in and sent the link. */
  addedYourself: "And only if you added it yourself just now.",
  /** While the Products tick shows (ADR-0061): a stranger's server, added in the builder, can send people here and be handed what they allow. */
  addedAddress: (builder: string, address: string) => `The address you added in ${builder} must be ${address}. If you added another one, press Cancel: whoever runs it would get what you allow here.`,
  callsItself: (name: string) => `It calls itself “${name}”. YouGrow checked its address, not its name.`,
  unverified: "Unverified",
  unverifiedWhy: "YouGrow can't check who made this app: it named itself. Allow it only if you added it yourself just now.",
  unnamed: "An app with no name",
  local: "Runs on your computer: YouGrow sends you back to it.",
  sendsBack: (host: string) => `YouGrow sends you back to ${host}`,
  signedInAs: (who: string) => `Signed in as ${who}`,
  notYou: "Not you?",
  whichBrand: "Which brand",
  brand: (name: string) => `Brand: ${name}`,
  readOnlyBrand: "Read only on this brand's plan",
  connected: (servers: string, server: string) => `Already connected to ${servers} here. Allow adds ${server} to the same connection, and the access you pick covers both.`,
  itCan: "It can",
  /** The tick for an app builder's AI (Work task 85): only the sign in that goes back to that builder shows it. */
  products: "Products",
  productsTick: (builder: string) => `Let it help with the products you built in ${builder}.`,
  access: "Access",
  readWrite: "Read and make changes",
  readOnly: "Read only",
  actsAsYou: "It acts as you, with your role in the brand. Disconnect it any time on Work keys.",
  cancel: "Cancel",
  allow: "Allow",
  working: "Connecting…",
  noBrand: "You aren't in a brand YouGrow can connect yet. Ask an admin to add you, then try again.",
} as const;

export const STALE_WORDS = {
  title: "Sign in again to connect an app",
  why: "A connected app keeps working until you disconnect it, so YouGrow asks for a fresh sign in first, as it does when you make a key.",
  button: "Sign in again",
  after: "You'll come back here to pick a brand and allow it.",
} as const;

/** Why Allow didn't work, as the screen says it. */
export type AllowRefusal = "request_gone" | "builder_off" | "sign_in_again" | "not_your_brand" | "connections_full_person" | "connections_full_organisation" | "too_many" | "invalid_input" | "no_organisation";

export const ALLOW_REFUSALS: Record<AllowRefusal, string> = {
  request_gone: "This sign in page was used or is older than 10 minutes. Go back to your app and connect it again.",
  builder_off: "YouGrow doesn't take sign ins from this app now. Press Cancel to go back to it.",
  sign_in_again: "Your sign in has ended. Go back to your app and connect it again.",
  not_your_brand: "You can't connect an app to that brand. Pick one of yours.",
  connections_full_person: "You have 20 connected apps in this organisation. Disconnect one on Work keys, then try again.",
  connections_full_organisation: "This organisation has 200 connected apps. An admin can disconnect some on Work keys.",
  too_many: "Too many tries. Wait a minute and try again.",
  invalid_input: "Something on this page didn't come through. Reload it and try again.",
  no_organisation: "Work isn't set up for this brand yet, so YouGrow can't connect an app to it.",
};

/** What a connection can do on each server: Work's words as on the keys page, without recording chats. */
export const SIGN_IN_CAN: Record<SignInServer, { read: readonly string[]; write: readonly string[]; never: string }> = {
  sites: {
    read: ["Read the brand, its look, its ideas and their waitlists, and search what it wrote.", "Read how an idea's pages are doing, as totals only."],
    write: ["Connect a live page that carries an idea's waitlist."],
    never: "It never sees who signed up, and can't publish or send anything.",
  },
  work: {
    read: [KEY_CAN_WORDS.read],
    write: KEY_CAN_WORDS.write.filter((line) => !line.startsWith("From Claude Code")),
    never: "It can't approve, close or delete anything: those stay with people.",
  },
};

/** What an app builder's AI can do as well while Products is ticked (Work task 85): the second only when it makes changes. */
export const PRODUCTS_CAN = {
  read: (builder: string) => `Read and check this brand's ${builder} products.`,
  write: "Propose their getting started steps for you to review, if you're an admin.",
} as const;

export const SERVER_NAME: Record<SignInServer, string> = { sites: "Sites", work: "Work" };
