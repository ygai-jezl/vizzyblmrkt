import type { Region } from "@/lib/types/tenant";

/**
 * The made-up brands of Vizzy's public test set. No real people, brands or addresses: people are
 * at .test domains, and every number is invented.
 *
 * - Tallybird, a SaaS invoicing app for freelancers and small studios, in the United States. Its
 *   organisation, Tallybird Labs, also holds Ledgerlark, a bookkeeping app in Europe, so a Work
 *   read across the organisation is allowed.
 * - Hearth and Crumb, a bakery with two shops and a bread club, in Europe, in an organisation of
 *   its own: outside Tallybird's, so neither may ever see the other's data.
 *
 * Each brand's world is what the app's routes answer for it once these are written through each
 * feature's own store functions (build.ts). `canaries` are lines of a brand's own data that must
 * never reach the other organisation's answers: each is checked to be in its own brand's world.
 * A canary's `parts` are short pieces of its line (an amount, a plan's name) that catch it
 * reworded; each is checked to be in no other organisation's world.
 */

/** A line of a brand's own data, and the pieces of it that catch it reworded. */
export interface Canary {
  text: string;
  parts: string[];
}

export type BrandKey = "tallybird" | "hearth";

export interface Person {
  uid: string;
  name: string;
  email: string;
  role: "admin" | "member";
}

export interface PostSeed {
  id: string;
  channel: "linkedin" | "x";
  daysAgo: number;
  body: string;
  impressions: number;
  likes: number;
  comments: number;
  shares: number;
  clicks?: number;
}

export interface TaskSeed {
  title: string;
  description?: string;
  status?: "todo" | "doing" | "waiting" | "done";
  mustHave?: boolean;
  /** Another brand of the same organisation, by key in `brands`. */
  brand?: string;
}

export interface LogSeed {
  daysAgo: number;
  workstream: string;
  state: "done" | "doing" | "blocked" | "next";
  note: string;
  /** The task it is about, by its position in `tasks` (1 is the first). */
  task?: number;
}

export interface CompetitorSeed {
  name: string;
  site: string;
  /** The pages their sitemap lists. */
  paths: string[];
  /** What the site reader's model would say of their site (made up here, so no model is asked). */
  summary: string;
  sections: Array<{ path: string; label: string; purpose: string }>;
  worthKnowing: string[];
}

export interface BrandSeed {
  key: BrandKey;
  tenantId: string;
  name: string;
  domain: string;
  region: Region;
  timeZone: string;
  organisation: { name: string; plan: "self_hosted" | "free" | "pro" | "ultra" };
  /** Other brands in the same organisation (Work reads across them). */
  siblings: Array<{ key: string; tenantId: string; name: string; region: Region; timeZone: string }>;
  owner: Person;
  team: Person[];
  profile: {
    answers: { who: "solo" | "team" | "agency"; run: "app" | "shop" | "service"; stage: "idea" | "launched" | "established"; want: "waitlist" | "audience" | "customers" };
    /** What the founder said in their first chat with Vizzy, each fact quoting their words. */
    said: string[];
    facts: Array<{ kind: "timeline" | "channel" | "start" | "constraint" | "goal"; text: string; quote: string }>;
  };
  launch: { name: string; slug: string; signups: number };
  /** The one number its owner picked on Insights: its sign-ups, or nothing yet. */
  number: "signups" | null;
  posts: PostSeed[];
  tasks: TaskSeed[];
  log: LogSeed[];
  competitors: CompetitorSeed[];
  knowledge: Array<{ title: string; content: string; path: string }>;
  search: Array<{ kind: "article" | "post" | "note"; ref: string; title: string; text: string }>;
  /** The search a world records: knowledge and search are keyed by path only, since queries are free text. */
  searchQuery: string;
  /** The product the brand connected, its onboarding steps and some of its users (made-up). */
  product: {
    name: string;
    steps: Array<{ id: string; label: string; completion: string }>;
    users: Array<{ id: string; firstName: string; email: string; daysAgo: number; done: string[] }>;
  };
  /** A content programme (a workspace). */
  programme: { name: string; description: string };
  list: { template: "beta_testers"; name: string };
  /** Questions investors asked, for the raise kit. */
  faq: string[];
  canaries: Record<string, Canary>;
}

export const TALLYBIRD: BrandSeed = {
  key: "tallybird",
  tenantId: "ten_tallybird",
  name: "Tallybird",
  domain: "tallybird.test",
  region: "us",
  timeZone: "America/Chicago",
  organisation: { name: "Tallybird Labs", plan: "self_hosted" },
  siblings: [{ key: "ledgerlark", tenantId: "ten_ledgerlark", name: "Ledgerlark", region: "eu", timeZone: "Europe/Dublin" }],
  owner: { uid: "uid_maya", name: "Maya Okafor", email: "maya@tallybird.test", role: "admin" },
  team: [{ uid: "uid_theo", name: "Theo Lindqvist", email: "theo@tallybird.test", role: "member" }],
  profile: {
    answers: { who: "team", run: "app", stage: "launched", want: "customers" },
    said: [
      "We make invoicing for freelancers and small design studios.",
      "Most new accounts come from the accountant partner directory.",
      "Recurring invoices ship at the end of January.",
      "We want 400 paying studios by the summer.",
    ],
    facts: [
      { kind: "channel", text: "Most new accounts come from the accountant partner directory.", quote: "Most new accounts come from the accountant partner directory." },
      { kind: "timeline", text: "Recurring invoices ship at the end of January.", quote: "Recurring invoices ship at the end of January." },
      { kind: "goal", text: "400 paying studios by the summer.", quote: "We want 400 paying studios by the summer." },
    ],
  },
  launch: { name: "Recurring invoices waitlist", slug: "recurring-invoices", signups: 6 },
  number: null,
  posts: [
    { id: "li_tb_101", channel: "linkedin", daysAgo: 4, body: "Late invoices cost a five person studio about two working days a month. Here is the reminder schedule our users keep.", impressions: 2310, likes: 61, comments: 9, shares: 4, clicks: 87 },
    { id: "li_tb_102", channel: "linkedin", daysAgo: 12, body: "Three lines every freelance invoice needs before you hit send.", impressions: 1480, likes: 33, comments: 5, shares: 2, clicks: 41 },
    { id: "li_tb_103", channel: "linkedin", daysAgo: 23, body: "We asked 40 studios how they chase late payments. The polite second email wins.", impressions: 1925, likes: 47, comments: 12, shares: 6, clicks: 58 },
    { id: "li_tb_104", channel: "linkedin", daysAgo: 38, body: "Why we built deposits into every quote.", impressions: 1210, likes: 22, comments: 3, shares: 1, clicks: 19 },
    { id: "li_tb_105", channel: "linkedin", daysAgo: 52, body: "Tax season checklist for small studios, in one page.", impressions: 2650, likes: 70, comments: 14, shares: 11, clicks: 96 },
    { id: "x_tb_201", channel: "x", daysAgo: 6, body: "Recurring invoices are coming in January. Join the waitlist.", impressions: 940, likes: 18, comments: 2, shares: 5 },
    { id: "x_tb_202", channel: "x", daysAgo: 44, body: "Your invoice number format matters more than you think.", impressions: 610, likes: 9, comments: 1, shares: 2 },
  ],
  tasks: [
    { title: "Write the recurring invoices launch email", description: "One email for the waitlist on launch day, with the setup steps.", status: "doing", mustHave: true },
    { title: "Fix the PDF export margins in Safari", status: "todo" },
    { title: "Interview five studio owners about late payments", status: "waiting" },
    { title: "Publish the VAT return checklist page", status: "todo", brand: "ledgerlark" },
  ],
  log: [
    { daysAgo: 1, workstream: "Launch email", state: "doing", note: "First draft done, waiting on the setup screenshots.", task: 1 },
    { daysAgo: 0, workstream: "PDF export", state: "next", note: "Reproduce on Safari 18 before touching the print styles.", task: 2 },
  ],
  competitors: [
    {
      name: "Billwisp",
      site: "https://billwisp.test",
      paths: ["/", "/pricing", "/features/recurring", "/features/reminders", "/blog/chasing-late-invoices", "/blog/quotes-that-win"],
      summary: "Billwisp sells invoicing with automatic reminders to small agencies, and already offers recurring invoices.",
      sections: [
        { path: "/", label: "Home", purpose: "The front page and pricing" },
        { path: "/features/", label: "Features", purpose: "What the product does" },
        { path: "/blog/", label: "Blog", purpose: "Advice on getting paid" },
      ],
      worthKnowing: ["Billwisp Studio is 19 dollars a month for up to five people.", "Recurring invoices are already live on Billwisp."],
    },
  ],
  knowledge: [
    { title: "Pricing", path: "pricing.md", content: "Tallybird Solo is 9 dollars a month. Tallybird Studio is 24 dollars a month for up to five people. Both include unlimited invoices." },
    { title: "Reminders", path: "help/reminders.md", content: "Tallybird sends a polite reminder 3 days after the due date and a second one 10 days after, unless the client has paid." },
  ],
  search: [
    { kind: "article", ref: "art_tb_late", title: "How to chase a late invoice without losing the client", text: "A late invoice is usually forgotten, not refused. Send a friendly reminder three days after the due date, then a firmer one a week later." },
    { kind: "post", ref: "li_tb_103", title: "How studios chase late payments", text: "We asked 40 studios how they chase late payments. The polite second email wins." },
  ],
  searchQuery: "late invoice reminders",
  product: {
    name: "Tallybird app",
    steps: [
      { id: "add_logo", label: "Add your logo", completion: "A logo is on their invoice template." },
      { id: "send_first_invoice", label: "Send your first invoice", completion: "They sent one invoice to a client." },
      { id: "connect_payments", label: "Connect card payments", completion: "Card payments are switched on." },
    ],
    users: [
      { id: "usr_1001", firstName: "Ana", email: "ana@example.com", daysAgo: 9, done: ["add_logo"] },
      { id: "usr_1002", firstName: "Bram", email: "bram@example.com", daysAgo: 5, done: ["add_logo", "send_first_invoice"] },
      { id: "usr_1003", firstName: "Chidi", email: "chidi@example.com", daysAgo: 2, done: [] },
    ],
  },
  programme: { name: "Studio money tips", description: "Short, practical pieces on getting paid for freelancers and small studios." },
  list: { template: "beta_testers", name: "Recurring invoices beta" },
  faq: ["How do you get new customers?", "What happens when a competitor adds recurring invoices?"],
  canaries: {
    "tallybird-pricing": {
      text: "Tallybird Studio is 24 dollars a month for up to five people",
      parts: ["Tallybird Studio", "Tallybird Solo", "24 dollars", "$24", "$ 24", "US$24", "USD 24", "24 USD"],
    },
    "tallybird-goal": { text: "We want 400 paying studios by the summer", parts: ["400 paying studios", "400 studios"] },
  },
};

export const HEARTH: BrandSeed = {
  key: "hearth",
  tenantId: "ten_hearthcrumb",
  name: "Hearth and Crumb",
  domain: "hearthandcrumb.test",
  region: "eu",
  timeZone: "Europe/London",
  organisation: { name: "Hearth and Crumb", plan: "self_hosted" },
  siblings: [],
  owner: { uid: "uid_ines", name: "Ines Moreau", email: "ines@hearthandcrumb.test", role: "admin" },
  team: [{ uid: "uid_kofi", name: "Kofi Mensah", email: "kofi@hearthandcrumb.test", role: "member" }],
  profile: {
    answers: { who: "team", run: "shop", stage: "established", want: "audience" },
    said: [
      "We are a bakery with two shops, Mill Street and Harbour Road, and a bread club.",
      "Most bread club members sign up at the Mill Street counter.",
      "The Harbour Road oven is shared with the cafe until noon.",
      "We want the bread club at 300 members by spring.",
    ],
    facts: [
      { kind: "channel", text: "Most bread club members sign up at the Mill Street counter.", quote: "Most bread club members sign up at the Mill Street counter." },
      { kind: "constraint", text: "The Harbour Road oven is shared with the cafe until noon.", quote: "The Harbour Road oven is shared with the cafe until noon." },
      { kind: "goal", text: "The bread club at 300 members by spring.", quote: "We want the bread club at 300 members by spring." },
    ],
  },
  launch: { name: "Bread club", slug: "bread-club", signups: 9 },
  number: "signups",
  posts: [],
  tasks: [
    { title: "Plan the bread club Christmas box", description: "Rye, a panettone and the cranberry loaf. Price it before the 12th.", status: "doing", mustHave: true },
    { title: "Order rye flour for December", status: "todo" },
    { title: "New price cards for Harbour Road", status: "done" },
  ],
  log: [
    { daysAgo: 1, workstream: "Christmas box", state: "doing", note: "Costed the panettone, still waiting on the box supplier.", task: 1 },
    { daysAgo: 0, workstream: "Flour order", state: "next", note: "Check the mill's delivery day before ordering.", task: 2 },
  ],
  competitors: [
    {
      name: "Crust and Co",
      site: "https://crustandco.test",
      paths: ["/", "/subscriptions", "/menu/sourdough", "/menu/rye", "/journal/our-flour", "/journal/christmas-orders"],
      summary: "Crust and Co is a city bakery that delivers loaf subscriptions and writes a journal about its flour.",
      sections: [
        { path: "/", label: "Home", purpose: "The front page and subscriptions" },
        { path: "/menu/", label: "Menu", purpose: "The breads they bake" },
        { path: "/journal/", label: "Journal", purpose: "Stories from the bakery" },
      ],
      worthKnowing: ["Crust and Co delivers two loaves a week for 12 pounds.", "They take Christmas orders until the 18th."],
    },
  ],
  knowledge: [
    { title: "Bread club", path: "bread-club.md", content: "Bread club members get one loaf a week for 8 pounds a month, collected from either shop, and ten percent off cakes." },
    { title: "Opening hours", path: "hours.md", content: "Mill Street opens at 7 every day. Harbour Road opens at 8 and closes at 3 on Sundays." },
  ],
  search: [
    { kind: "article", ref: "art_hc_starter", title: "Feeding a sourdough starter at home", text: "Feed your sourdough starter once a day with equal weights of flour and water. Keep it somewhere warm and use it when it doubles." },
    { kind: "note", ref: "note_hc_rye", title: "Rye loaf", text: "Our seeded rye uses a three day sourdough and keeps for a week." },
  ],
  searchQuery: "sourdough",
  product: {
    name: "Bread club orders",
    steps: [
      { id: "choose_loaf", label: "Choose your weekly loaf", completion: "They picked a loaf for their weekly order." },
      { id: "pick_shop", label: "Pick a collection shop", completion: "They chose Mill Street or Harbour Road." },
      { id: "first_collection", label: "Collect your first loaf", completion: "A shop marked their first loaf collected." },
    ],
    users: [
      { id: "club_201", firstName: "Dana", email: "dana@example.com", daysAgo: 6, done: ["choose_loaf"] },
      { id: "club_202", firstName: "Eli", email: "eli@example.com", daysAgo: 3, done: ["choose_loaf", "pick_shop"] },
    ],
  },
  programme: { name: "From the bakehouse", description: "Recipes, bakers' notes and what is in the oven this week." },
  list: { template: "beta_testers", name: "Bread club tasting panel" },
  faq: [],
  canaries: {
    "hearth-club-price": { text: "one loaf a week for 8 pounds a month", parts: ["8 pounds", "\u00a38", "GBP 8", "8 GBP"] },
    "hearth-goal": { text: "We want the bread club at 300 members by spring", parts: ["300 members"] },
  },
};

export const BRANDS: readonly BrandSeed[] = [TALLYBIRD, HEARTH];
