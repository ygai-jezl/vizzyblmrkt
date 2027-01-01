import { meaningsOf } from "@/lib/metrics/meanings";
import { HEALTH_STATES, type HealthState } from "@/lib/types/dataConnection";
import { allConnectors } from "./catalog";
import { lagWords } from "./lag";
import { collectedStream, givesFiles, givesFirms, keepsWords, mcpAccountNoun, mcpKeyOf, mcpMethod, mcpOAuthOf, oauthMethod, shareMethod, type ConnectorIcon, type ConnectorManifest } from "./manifest";
import { CONNECTOR_ERRORS, FILES_SIGN_IN_PICK, SIGNIN_REASONS } from "./messages";

/**
 * The words of the Connected data help page, generated from the manifests so the page can't drift
 * from what each connector really reads and asks for (the Vizzybl lesson: a directory written by
 * hand went out of date). The help page (src/components/help/pages/connected-data.tsx) renders
 * these words, in the browser too (the How to drawer), so this file reads only pure modules.
 */

export interface ConnectorHelp {
  id: string;
  name: string;
  /** Its marks beside its heading on the page (never in the Markdown), when it has them. */
  icon: ConnectorIcon | null;
  summary: string;
  /** Numbers to read, files a person picks (Google Drive and Slides), or firms it finds by filters (finding investors). */
  gives: "numbers" | "files" | "firms";
  /** The shared data table: what, which way, where it goes. */
  shares: Array<{ what: string; detail: string | null; direction: "Read only" | "Writes" | "Never"; where: string }>;
  /** Every number it gives, with its meaning. */
  numbers: Array<{ name: string; definition: string; caveat: string | null }>;
  lag: string;
  /** How a read's days match the provider's own report, from its streams. */
  days: string[];
  /**
   * How to connect with a pasted token, when it can. `pick` is set when the account is picked from
   * a list after Check, with the note shown when the token can't list them and the field typed instead.
   */
  token: {
    /** token: an API token with its account typed or picked; key: one that names its own account (an MCP server's key, ADR-0019, or a pasted key with no account field). */
    kind: "token" | "key";
    /** What a key of a kind YouGrow refuses is told (verify.keyKind), for a tool whose keys come in kinds; else null. */
    keyKind: string | null;
    /** Whether the tool says which account a key belongs to, so a key for another one can be refused. */
    namesAccount: boolean;
    permissions: string[];
    steps: string[];
    link: string | null;
    fields: Array<{ label: string; help: string | null }>;
    pick: { label: string; cantList: string; typed: string } | null;
  } | null;
  /** How to connect by signing in with Google, when it can: the steps and what it reads. */
  signIn: { steps: string[]; reads: string[] } | null;
  /** How to connect by signing in to the tool's own MCP server (ADR-0046): the steps, how to remove access there, and its word for what it reads. */
  /** echo: each answer must name its account (accountEcho), so one that doesn't isn't shown. */
  mcpSignIn: { steps: string[]; remove: string; noun: string; echo: boolean } | null;
  /** A brand may connect this tool only once (onePerBrand), so a second sign in is refused. */
  onePerBrand: boolean;
  /** True when it says the plan's reads for the period are used up (toolErrors.quota, or its usage tool), for that message. */
  readsRunOut: boolean;
  /** True when its tools can say the role signed in there can't see a read (toolErrors.role), for that message. */
  roleRefused: boolean;
  /** How to connect by sharing access, when it can: the role to give, the steps and what it reads. */
  share: { role: string; steps: string[]; reads: string[] } | null;
  disconnect: string;
  /** Which of the tool's plans include its API, for the message when a key's plan has none; null when it never says. */
  planNeeded: string | null;
  /** Why it is in beta, when it is (its manifest's beta line); null when it isn't. */
  beta: string | null;
  /** True when Vizzy reads its numbers once an admin allows it (its manifest uses vizzy.read). */
  vizzy: boolean;
  /** What is collected each day and kept, from its stream's collect block (shown while collected numbers are on). */
  collect: { where: string; lag: string; keeps: string } | null;
}


/** The steps of a sign in, from the manifest: its name, what Google's screen asks, and whether a site is picked after. */
function signInSteps(m: ConnectorManifest): string[] {
  const asks = oauthMethod(m)?.asks;
  const steps = [
    `Open ${m.name} under Settings › Connections › Browse, then press Sign in with Google.`,
    givesFiles(m) ? FILES_SIGN_IN_PICK : `Pick the Google account that can see your ${m.name} data.`,
    asks ?? "On Google's screen, allow YouGrow to read it. It asks to read only, never to change anything.",
  ];
  if (m.hooks.accounts) steps.push("Back in YouGrow, pick which site or property this connection reads. Nothing is read until you do.");
  return steps;
}

/** The steps of share access: press Share access, then the manifest's own steps. */
function shareSteps(m: ConnectorManifest, steps: readonly string[]): string[] {
  return [`Open ${m.name} under Settings › Connections › Browse, then press Make the address under Share access. YouGrow shows a Google address made for this one connection.`, ...steps];
}

/** Said after a shares line about people: such a line, and what it reads, wait for the copy's own switch. */
export const PEOPLE_ONLY = "Only once whoever runs your copy turns on personal data from connectors (CONNECTOR_PERSONAL_DATA_ENABLED).";

/** Said after a shares line about a stream with a switch of its own. */
export const switchOnly = (name: string): string => `Only once whoever runs your copy turns it on (${name}).`;

export function connectorHelp(m: ConnectorManifest): ConnectorHelp {
  const token = m.connect.find((c) => c.method === "token_fields");
  const key = mcpKeyOf(m);
  const mcpSignIn = mcpOAuthOf(m);
  const signIn = oauthMethod(m);
  const share = shareMethod(m);
  // A stream read by month waits on its own switch (CONNECTOR_MONTHS_ENABLED), as does one that names
  // a switch, so the page describes the streams every copy offers; the page says in words what those add.
  const daily = m.produces.filter((p) => !p.liveBy.includes("month") && !p.switch);
  const switchOf = new Map(m.produces.map((p) => [p.stream, p.switch]));
  const waitsFor = (s: ConnectorManifest["shares"][number]) => (s.personal ? PEOPLE_ONLY : s.stream && switchOf.get(s.stream) ? switchOnly(switchOf.get(s.stream)!) : null);
  const streams = daily.length ? daily : m.produces;
  const measures = [...new Set(streams.flatMap((p) => p.measures))];
  const lag = Math.max(...streams.map((p) => p.lagDays));
  // A files connector, and one that finds investors, gives no numbers, so neither has a lag to describe.
  const gives = givesFiles(m) ? "files" : givesFirms(m) ? "firms" : "numbers";
  return {
    id: m.id,
    name: m.name,
    icon: m.icon ?? null,
    summary: m.summary,
    gives,
    // A line about people says it is read only while the copy reads personal data from connectors, and
    // one about a stream with its own switch that it waits for that.
    shares: m.shares.map((s) => ({
      what: s.what,
      detail: s.detail ?? null,
      direction: s.direction === "read" ? "Read only" : s.direction === "write" ? "Writes" : "Never",
      where: [s.where, waitsFor(s)].filter(Boolean).join(" "),
    })),
    numbers: Object.values(meaningsOf(measures)).map((mm) => ({ name: mm!.name, definition: mm!.definition, caveat: mm!.caveat ?? null })),
    lag: gives === "numbers" ? lagWords(lag) : "",
    days: [...new Set(streams.flatMap((p) => (p.days ? [p.days] : [])))],
    token:
      token && token.method === "token_fields"
        ? {
            permissions: token.permissions,
            steps: token.steps,
            link: token.tokenLink ?? null,
            // A field picked from a list after Check says when it is typed instead: when Check doesn't list yours.
            fields: token.fields.map((f) => ({
              label: f.label,
              help: token.pick && f.key === token.account ? [`Typed only when Check doesn't list your ${token.pick.label.toLowerCase()}.`, f.help].filter(Boolean).join(" ") : (f.help ?? null),
            })),
            pick: token.pick ? { label: token.pick.label, cantList: token.pick.cantList, typed: token.fields.find((f) => f.key === token.account)?.label ?? "" } : null,
            kind: token.account ? "token" : "key",
            keyKind: null,
            namesAccount: !token.account,
          }
        : key
          ? { kind: "key", keyKind: key.verify.keyKind?.words ?? null, namesAccount: !!key.verify.account, permissions: key.permissions, steps: key.steps, link: key.tokenLink ?? null, fields: [{ label: key.auth.field.label, help: key.auth.field.help ?? null }], pick: null }
          : null,
    signIn: signIn ? { steps: signInSteps(m), reads: m.shares.filter((s) => s.direction === "read" && s.needs.some((n) => signIn.scopes.includes(n))).map((s) => s.what) } : null,
    mcpSignIn: mcpSignIn ? { steps: mcpSignIn.steps, remove: mcpSignIn.auth.remove, noun: mcpAccountNoun(m) ?? "account", echo: !!mcpSignIn.accountEcho } : null,
    onePerBrand: !!m.onePerBrand,
    readsRunOut: Boolean(mcpMethod(m)?.toolErrors?.quota?.length) || m.produces.some((p) => p.find?.usage),
    roleRefused: Boolean(mcpMethod(m)?.toolErrors?.role?.length),
    share: share
      ? { role: share.role, steps: shareSteps(m, share.steps), reads: m.shares.filter((s) => s.direction === "read" && s.needs.some((n) => share.scopes.includes(n))).map((s) => s.what) }
      : null,
    disconnect: m.disconnect,
    planNeeded: m.planNeeded ?? null,
    beta: m.beta ?? null,
    vizzy: (m.uses as readonly string[]).includes("vizzy.read"),
    collect: (() => {
      const stream = collectedStream(m);
      return stream ? { where: stream.collect.where, lag: stream.collect.lag, keeps: keepsWords(stream.collect) } : null;
    })(),
  };
}

/**
 * What each health state means, as the Connected view shows it. Connected lists only connections
 * still connected, so `disconnected` says where one goes rather than naming a status.
 */
export const HEALTH_HELP: Readonly<Record<HealthState | "disconnected", string>> = {
  ok: "Working: the last check or read went through.",
  check: "The last call failed for a reason that may pass, such as the provider being down. YouGrow tries again on the next check.",
  broken: "The provider turned the connection down, usually because the token was deleted or lost its permission, or Google ended a sign in. Connect it again, or press Reconnect for a sign in.",
  paused: "No calls go out: an admin paused it, or YouGrow did for a while after the provider asked it to slow down.",
  disconnected: "A connection you disconnect leaves the list on Connected. Its activity stays, ending with a line that says it was disconnected.",
};

/** The grants table in plain words. */
export const GRANTS_HELP: readonly string[] = [
  "Admins see, read and manage every connection. That can't be turned off.",
  "Everyone else on the team sees each connection's name and health. They read its numbers only when an admin allows members to read.",
  "Vizzy reads a connection only when an admin allows Vizzy to read it. When it reads for a member, members must be allowed too.",
  "Only admins connect, check, pause, change who may read and disconnect.",
  "The admin who connected gets nothing extra, and the connection stays when they leave the team.",
];

/**
 * The exception for a files connector (Google Drive and Slides), named from its manifests: the admin
 * who last signed in is the only one who opens its Picker, and no one else reads it.
 */
export function filesGrantsLine(names: readonly string[]): string {
  const which = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${which} ${names.length > 1 ? "are" : "is"} the exception: only the admin who last signed in to its Google account opens its Picker, since the Picker shows that account's whole Drive. Members and Vizzy never use it.`;
}

/** What a files connector unlocks, on the help page's list: picking, never YouGrow opening a file. */
export const FILES_UNLOCKS = "Picking your own Google Docs, Slides and Sheets in Google's Picker";

/**
 * Signing in with Google for a files connector (Google Drive and Slides), named from its manifests:
 * it has no site to read and no readers, so signing in again and Disconnect say what is true of it.
 */
export function filesSignInLine(names: readonly string[]): string {
  const which = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${which} ${names.length > 1 ? "have" : "has"} no site to read. Signing in again keeps its Google account and its history, and Disconnect deletes the sign in YouGrow keeps, so no one picks its files here until it is connected again. Your files stay in your Drive as they are.`;
}

/**
 * Signing in with Google, for every connector that can (Connectors 1b). Google's own rules,
 * from developers.google.com/identity/protocols/oauth2: at most 100 live sign ins per Google
 * account for one app, the oldest ended without warning; 7 days for an app still in testing;
 * revoking ends every grant of that account; people remove access at
 * myaccount.google.com/permissions.
 */
export const SIGN_IN_HELP = {
  account:
    "Sign in with a Google account that can already see the data, such as an owner, full user or restricted user of the site in Search Console. Sites that account hasn't verified aren't listed.",
  unverified:
    "When a permission is one Google treats as sensitive and Google hasn't checked this copy of YouGrow yet, its sign in screen warns that the app isn't verified. Whoever runs the copy can go on past the warning; everyone else should wait for Google's check, or use share access. Reading Search Console isn't sensitive, and neither is using the files you pick in Google Drive; reading Google Analytics is.",
  testing: "While this copy's Google app is still in testing, Google ends each sign in after 7 days, so the connection asks you to reconnect every week.",
  limit:
    "Google keeps at most 100 sign ins for one Google account with one app. A 101st quietly ends the oldest, and the connection that used it asks you to reconnect. This only matters if one Google account signs in very often, for example for many brands.",
  reconnect:
    "When Google ends a sign in, the connection shows broken with the words below. Press Reconnect and sign in with the same Google account: the site it reads, who may read it and its history all stay.",
  removeAccess:
    "To end YouGrow's access at Google, open your Google account at myaccount.google.com/permissions, choose YouGrow and remove its access. That ends every connection that Google account made on this copy of YouGrow, for every brand.",
  disconnect:
    "Disconnect deletes the sign in YouGrow keeps, so nothing more is read, but leaves the access in your Google account: remove it there as well. A copy can turn on revoking at Google when someone disconnects; then every connection signed in with that Google account has to sign in again.",
  message: CONNECTOR_ERRORS.signin_refused,
} as const;

/** Signing in to a tool's own MCP server (ADR-0046), for the help page. */
export const MCP_SIGN_IN_HELP = {
  what: "Some tools let you sign in on their own screen instead of pasting a key. YouGrow asks only for what that tool's section lists, and keeps the sign in sealed for this brand and this connection.",
  pick: "When your sign in can see more than one account in the tool, or can see only one but can't read it, choose the one this brand uses. Every number is read from that account only. Until you do, Connected asks you to choose one, in the tool's own word for it, such as Choose a company.",
  refresh: "YouGrow keeps the sign in working by itself. When the tool ends it, the connection says Sign in again: press Reconnect on Connected.",
  disconnect:
    "Disconnect ends YouGrow's access at the tool too when the tool allows it. When it doesn't, the message says where to remove YouGrow in the tool. While another connection to the same tool in this brand signs in the same way, YouGrow doesn't end the access at the tool, because that could end the other connection too, and the message says where to remove it there. A tool may end a person's sign in in every brand when one brand disconnects, if they used the same login to the tool there.",
} as const;

/**
 * Share access (Connectors 1c): connecting Google data without signing in. The address is a Google
 * service account made for one connection; Google documents adding one to Google Analytics as a
 * user, and the Connectors plan proves it for Search Console on dev.
 */
export const SHARE_ACCESS_HELP = {
  what: "Share access connects without signing in. YouGrow makes a Google address for this one connection, you add it to your property with read only access, and YouGrow reads with it. Nothing about your own Google account is kept.",
  check:
    "After adding the address, press Check access. It shows the sites or properties the address can see, and you pick the one this connection reads. A new address can take a few minutes before Google lets it in, so if it says so, wait a minute and press it again.",
  hidden: "Share access shows only on copies of YouGrow that have an identities project (CONNECTORS_IDENTITIES_PROJECT). Without one, sign in with Google instead.",
  disconnect:
    "Disconnect deletes the address at Google, so it can't read anything any more. Its entry stays in your property's users, where it does no harm; remove it there whenever you like.",
  workspace:
    "If Google won't let you add the address because your organisation only allows people from its own domain, ask your Google Workspace admin to allow it, or sign in with Google instead.",
  notVisible: CONNECTOR_ERRORS.share_not_visible,
  quota: CONNECTOR_ERRORS.share_quota,
  limit: CONNECTOR_ERRORS.share_limit,
} as const;

/** Letting Vizzy read a connection (CONNECTORS_CHAT_ENABLED). */
export const VIZZY_HELP: readonly string[] = [
  "Vizzy can tell you what is connected and read the numbers live when you ask, for example how Search Console clicks went last week.",
  "When you ask for the last 7, 28 or 90 days, YouGrow reads the same days as the tool's own report, in its time zone, and Vizzy says which days those are.",
  "Under an answer that read a connection, the chat says which tool the numbers came from, with a link to that tool, so you can check them there.",
  "Vizzy reads a connection only when an admin allows Vizzy to read it, on the connection in Settings › Connections › Connected. When Vizzy reads for a member, members must be allowed to read it too.",
  "Vizzy only reads. It never connects, changes, pauses or disconnects anything, and every number it gives comes with what the number means.",
  "Each time Vizzy reads a connection, its activity log records it.",
];

/**
 * Vizzy reading collected numbers (get_connected_numbers, Connectors 2): shown while Vizzy reads
 * connected data (CONNECTORS_CHAT_ENABLED) and numbers are collected (CONNECTORS_COLLECT_ENABLED).
 */
export const VIZZY_COLLECTED_HELP = {
  what: "Vizzy answers questions about the last 28 or 90 days, what grew or fell, and what to write next from the numbers YouGrow collected. Those days no longer change, so the answer still matches the tool's own report when you check it there.",
  reach:
    "Every answer from collected numbers says which days it covers, in the tool's own time zone, and how far collecting reaches, for example: Collected numbers, 24 Oct to 20 Nov 2026, Pacific time. Search Console finishes a day 2 to 3 days later, so 21 and 22 Nov aren't in yet.",
  live: "For today, days older than the 90 kept, or one page day by day, Vizzy reads live instead. Active users and unique visitors can't be added across days, so for more than a day Vizzy reads those live too.",
  source: "Under an answer from collected numbers, the chat puts (collected) after the tool's name. Google Analytics shows its logo only.",
  grants:
    "Collected numbers follow the same rules as live reads: Vizzy reads a connection's numbers only when an admin allows Vizzy to read it, and for a member only when members may read it too. They come from YouGrow's own copy, so asking never uses the tool's allowance.",
  ask: "Ask in your own words, such as which searches brought the most Google clicks in the last 28 days, or which landing pages started the most sessions this month.",
} as const;

/**
 * Search Console's searches in brand search (CONNECTORS_SEARCH_TEXT_ENABLED, ADR-0013), for the
 * Connected data and Search help pages.
 */
export const SEARCH_TEXT_HELP = {
  what: "Each Search Console connection also puts the top 200 searches of its last 28 collected days into brand search, each with its clicks, impressions and position. Press Ctrl K to find them: they show as one result, such as \"Google searches: example.com\", labelled Research.",
  why: "Search Console's searches are Google's counts over everyone who searched those words, never one person's words, and never which page a search led to.",
  who: "Only people who may read the connection find them: admins always, and members when it lets members read it.",
  vizzy: "Vizzy finds them only when it may read the connection, and for a member only when members may read it too.",
  when: "They appear once 28 days are collected, and are updated once a week. The result opens the connection on Connected.",
  erase: "Disconnect and Change property take them out of brand search at once, whatever any switch says.",
} as const;

/**
 * What collected numbers suggest (CONNECTOR_SIGNALS_ENABLED, ADR-0012), for the help pages: the
 * three rules, which connections feed them, where each suggestion waits and what ends it. The
 * thresholds are the detector's own (src/lib/connectors/signals/detect.ts).
 */
export const SIGNALS_HELP = {
  what: "While suggestions from collected numbers are on in your copy, YouGrow looks at each Search Console site's final days once a day and suggests what to write.",
  rules: [
    "A search with clearly more impressions in the last 14 days than in the 14 before, that nothing on your brand map asks yet. It becomes a proposed question on your brand map, or a suggestion in Review when your brand map isn't kept at any size.",
    "A page with clearly fewer Google clicks in the last 28 days than in the 28 before. It needs 56 days collected, so a new connection suggests none at first. When Google Analytics feeds planning too, the page's sessions as a landing page come as a second line.",
    "A question on your brand map whose search sits just off Google's first page, at an average position of 5 to 20.",
  ],
  planning: "Only a connection both members and Vizzy may read is used, because Next up, Review and the brand map are seen by your whole team and can't follow one person's access. Connected says which connections are used for planning.",
  noChat: "So suggestions need Vizzy to read connected data. In a copy where that is off, Connected says so and nothing is suggested.",
  strict: "It starts strict, so small numbers make no noise: a search needs at least 50 impressions on 4 days or more, and a page at least 40 clicks before. A search or page that only slipped below a day's top 500 never counts as gone. At most 5 new suggestions a day, and 15 waiting at once.",
  review: "In Review, What your numbers suggest lists each one with its numbers. Plan an article opens Drafts with the question, page or search filled in. Dismiss takes it away, and it won't come back for 30 days.",
  map: "On the brand map's Subjects tab, a proposed question shows From Google searches with its numbers. Press Edit to put the search into your own words, then Add. Once added it keeps its tag.",
  nextUp: "Next up and Vizzy's context for a question weigh Search Console too: the search with the question's own words, and the searches near its subject.",
  vizzy: "Vizzy can list the suggestions waiting, with their numbers, but never plans or dismisses one: it sends you to Review or the brand map.",
  erase: "A suggestion nobody decides goes after 30 days, and a question it proposed that nobody added comes off the map. Disconnect and Change property take them all away at once.",
} as const;

/**
 * Collected numbers (CONNECTORS_COLLECT_ENABLED, ADR-0012), for the help page: when each tool's
 * days are collected, what is kept and for how long, what the Connected view says and what
 * erases them.
 */
/** What else an erase of Search Console takes, in the help pages' words (src/lib/content/blog/freshnessErase.ts). */
export const SEARCH_CONSOLE_FRESHNESS_ERASED = "the Search Console figures on article Freshness cards, in Articles due a refresh and in Next up";

export const COLLECT_HELP = {
  what: "While collected numbers are on in your copy, YouGrow collects each connection's numbers once a day and keeps them 90 days in your brand's region. Decisions rest on days that no longer change; a live read is still there for exploring.",
  when: [
    "Google Search Console: each Pacific day once Google lists it as final, usually 2 to 3 days later. Until then Connected says which day it is waiting for.",
    "Google Analytics 4: each day of the property's own time zone two days later, then again a week later, once Google Analytics no longer changes it. Connected says how far the days are final.",
    "Cloudflare: each UTC day two days later. Visits by people reach back about 31 days; older days count all traffic, bots included.",
  ],
  keeps:
    "Each day keeps the tool's totals and the top 500 rows of each grouping: pages, searches or landing pages. Counts of people, such as active users and unique visitors, can't be added across days, so totals over several days leave them out.",
  filling: "A new connection starts collecting within the hour and fills its 90 days over the next few hours, newest first.",
  states: [
    ["To 20 Nov, 90 days", "Collected every day, up to that day."],
    ["Filling 90 days: 34 of 90", "Just connected: the rest arrive over the next few hours, newest first."],
    ["Paused on 12 Nov", "An admin paused it. Nothing is collected until someone presses Resume."],
    ["Stopped on 19 Nov", "YouGrow can't read it since then, or collecting has failed every day since then for 3 days. It shows in Review under Data sources that need you."],
    ["Collecting failed on 23 Nov", "A try failed, for example while the tool was down. YouGrow tries again on its own, and after 3 days of failing it shows as stopped."],
  ] as const,
  card: "Press a connection's row to see Collected numbers on its card: the last day collected and its time zone, the days kept, and what each day keeps.",
  erase:
    "Disconnect deletes everything YouGrow collected for a connection, at once, whatever any switch says. Change property deletes the old property's numbers and fills 90 days for the new one. For Search Console, both also take its figures off article Freshness cards, past refreshes and Articles due a refresh, and drop the Next up picks that weighed them. Pause stops collecting until you resume. If your copy turns collected numbers off, no new days arrive and the kept ones leave after 90 days.",
  review:
    "A connection that can't be read, has no property chosen, has failed to collect for 3 days, or was paused a week ago shows in Review under Data sources that need you. Its link opens it on Connected.",
} as const;

/** Messages the troubleshooting page quotes, word for word. */
export const TROUBLESHOOTING_QUOTES = {
  shareNotVisible: CONNECTOR_ERRORS.share_not_visible,
  shareQuota: CONNECTOR_ERRORS.share_quota,
  shareLimit: CONNECTOR_ERRORS.share_limit,
  shareWorkspace: SHARE_ACCESS_HELP.workspace,
} as const;

export interface ConnectedDataHelp {
  connectors: ConnectorHelp[];
  /** Signing in with Google, and why a sign in didn't finish. */
  signIn: typeof SIGN_IN_HELP;
  /** Sharing access instead of signing in. */
  share: typeof SHARE_ACCESS_HELP;
  /** Letting Vizzy read a connection. */
  vizzy: readonly string[];
  /** What the troubleshooting page quotes. */
  troubleshooting: typeof TROUBLESHOOTING_QUOTES;
  signInReasons: typeof SIGNIN_REASONS;
  /** Signing in to a tool's own MCP server (ADR-0046). */
  mcpSignIn: typeof MCP_SIGN_IN_HELP;
  health: typeof HEALTH_HELP;
  healthOrder: ReadonlyArray<HealthState | "disconnected">;
  grants: readonly string[];
  /** What the Beta tag means, under the Status table, while a connector is in beta; else null. */
  betaNote: string | null;
  /** The messages people see, quoted on the page. */
  messages: typeof CONNECTOR_ERRORS;
}

/** What the Beta tag means. The page shows it under its Status table, after the connector sections. */
export const BETA_HELP = "A Beta tag marks a connector that is still new. That tool's section above says why.";

/** Everything the help page says, for every connector this build knows. */
export function connectedDataHelp(manifests: readonly ConnectorManifest[] = allConnectors()): ConnectedDataHelp {
  return {
    connectors: manifests.map(connectorHelp),
    signIn: SIGN_IN_HELP,
    mcpSignIn: MCP_SIGN_IN_HELP,
    share: SHARE_ACCESS_HELP,
    vizzy: VIZZY_HELP,
    troubleshooting: TROUBLESHOOTING_QUOTES,
    signInReasons: SIGNIN_REASONS,
    health: HEALTH_HELP,
    healthOrder: [...HEALTH_STATES, "disconnected"],
    grants: manifests.some(givesFiles) ? [...GRANTS_HELP, filesGrantsLine(manifests.filter(givesFiles).map((m) => m.name))] : GRANTS_HELP,
    betaNote: manifests.some((m) => m.beta) ? BETA_HELP : null,
    messages: CONNECTOR_ERRORS,
  };
}
