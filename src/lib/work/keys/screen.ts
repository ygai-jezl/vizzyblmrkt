import { sessionSignedInAt } from "@/lib/auth/session";
import { isWorkRulesEnabled } from "../flags";
import { multiBrandOf, nowOf, type WorkScope } from "../scope";
import { listWorkKeys, type WorkKeyDeps, type WorkKeysPage, type WorkKeyState, type WorkKeyView } from "./service";
import { pluginRepo, pluginSource } from "@/lib/sites/mcp/plugin";
import { isLoopbackHost } from "@/lib/oauth/redirects";
import { isSignInServerOn, resourceUrl } from "@/lib/oauth/resources";
import { SIGN_IN_SERVERS } from "@/lib/oauth/types";
import { platformOrigin } from "@/lib/platform/origin";
import {
  appTitle,
  appUsedWords,
  CONNECTED_APPS_COPY,
  disconnectWords,
  everyoneAppsTitle,
  everyoneKeysTitle,
  freshUntilOf,
  KEY_CAN_RULES_WORDS,
  KEY_CAN_WORDS,
  keyExpiryWords,
  keySessionsWords,
  keyTitle,
  keyTranscriptsWords,
  keyUsedWords,
  revokeTitle,
  antigravityOrigin,
  workKeyUrls,
  type ConnectUrls,
  type KeyTone,
} from "./screenWords";
import type { WorkKeyApp } from "./types";
import { transcriptsRowFor, type TranscriptsRow } from "../sessions/page";

/**
 * What the Work keys page shows (K's Work slice, plan section 9, screen 1), read on the server and
 * handed to the page as plain data: the person's own keys, the keys of others they may see and
 * revoke, each row's words, whether their sign in is fresh enough to make a key, and this copy's
 * own addresses for the lines they run. Who sees which key comes from the keys service, worked out
 * from live data; nothing here is read from the request but the address the page was opened on.
 */

/** A key's row, in words. Never its hash and never the key. */
export interface KeyRow {
  id: string;
  name: string;
  app: WorkKeyApp;
  /** "Claude Code · Read and write back", with the brand when the list spans brands. */
  meta: string;
  /** "“Laptop”" in your own list, "Sam's “Desk”" in someone else's. */
  title: string;
  /** "last used 2 minutes ago". */
  used: string;
  /** The tool it called last, as the agent named it. */
  tool: string | null;
  /** "expires 24 Feb 2027", "expires in 6 days", "revoked 12 Nov by you, Lost or leaked". */
  state: string;
  tone: KeyTone;
  kind: WorkKeyState;
  /** The secret's last 4 characters, to tell keys apart. */
  hint: string;
  canRevoke: boolean;
  revokeTitle: string;
  /** "12 coding sessions", "Records coding sessions", or null for a key that never records them. */
  sessions: string | null;
  /** "Keeps transcripts" or "No transcripts…" for a key that records sessions where this copy keeps transcripts; else null. */
  transcripts: string | null;
}

/** An app connected by signing in (website builder 9), in words. Never its tokens. */
export interface AppRow {
  id: string;
  /** "Claude Code", "“Page helper”" when it named itself, "Jo Park's Claude" in someone else's list. */
  title: string;
  /** The address of the app's own page that YouGrow read (host and path); null when it named itself, shown as Unverified. */
  address: string | null;
  /** It sends people back to this computer. */
  local: boolean;
  /** "Sites and Work · Read and make changes", with the brand when the list spans brands. */
  meta: string;
  /** "Connected 22 Dec · last used 2 minutes ago". */
  used: string;
  /** Set when its person left the brand's team, so it has stopped. */
  stopped: string | null;
  canDisconnect: boolean;
  /** The Disconnect dialog's words. */
  disconnect: { title: string; about: string; again: string };
}

export interface KeysScreen {
  /** The page's facts from the keys service, without its key lists (the rows carry them). */
  page: Omit<WorkKeysPage, "yours" | "everyone" | "apps"> & { everyone: Omit<NonNullable<WorkKeysPage["everyone"]>, "keys" | "apps"> | null };
  view: WorkScope["view"];
  yours: KeyRow[];
  /** Other people's keys, for a brand's admins and the organisation's owners; null for everyone else. */
  everyone: { title: string; rows: KeyRow[] } | null;
  /** The apps the person connected by signing in; null while MCP_SIGN_IN_ENABLED is off. */
  apps: AppRow[] | null;
  /** Other people's connected apps, for those who see everyone's keys, while sign in is on; else null. */
  everyoneApps: { title: string; rows: AppRow[] } | null;
  /** The servers an app may sign in to, by address, for the empty Connected apps box; empty while sign in is off. */
  signInAt: SignInAddress[];
  /** When the person's sign in stops being fresh enough to make a key; null when it isn't now. */
  freshUntil: string | null;
  /** This copy's addresses for the lines; `plugin` only while keys may open Sites. */
  urls: ConnectUrls;
  can: string[];
  never: string[];
  /** Keep full transcripts of coding sessions, the organisation's owners' choice; null while WORK_TRANSCRIPTS_ENABLED is off. */
  transcripts?: TranscriptsRow | null;
}

function rowOf(k: WorkKeyView, o: { now: Date; timeZone: string; brands: boolean; transcripts: TranscriptsRow | null; sites: boolean }): KeyRow {
  const state = keyExpiryWords(k, o.now, o.timeZone);
  return {
    id: k.id,
    name: k.name,
    app: k.app,
    // What it opens shows only while keys may open Sites; until then every key opens Work alone.
    meta: [k.appLabel, ...(o.sites ? [k.opensLabel] : []), k.accessLabel, ...(o.brands ? [k.brandName] : [])].join(" · "),
    title: keyTitle(k),
    used: keyUsedWords(k.lastUsedAt, o.now, o.timeZone),
    tool: k.lastUsedAt ? k.lastTool : null,
    state: state.text,
    tone: state.tone,
    kind: k.state,
    hint: k.hint,
    canRevoke: k.canRevoke,
    revokeTitle: revokeTitle(k),
    sessions: keySessionsWords(k.records, k.sessions),
    transcripts: o.transcripts && k.records ? keyTranscriptsWords(k.transcripts, o.transcripts.keysMayKeep && k.mine) : null,
  };
}

/** The app page's address as the Allow screen showed it: its host, then its path as the browser sends it. */
function appAddress(signIn: WorkKeyView["signIn"]): string | null {
  if (!signIn?.host) return null;
  return `${signIn.host}${signIn.path ?? ""}`;
}

function appRowOf(k: WorkKeyView, o: { now: Date; timeZone: string; brands: boolean }): AppRow {
  const address = appAddress(k.signIn);
  const title = appTitle({ name: k.name, mine: k.mine, person: k.person });
  return {
    id: k.id,
    title,
    address,
    local: address === null && isLoopbackHost(k.signIn?.back ?? ""),
    meta: [k.opensLabel, k.access === "read_write" ? CONNECTED_APPS_COPY.readWrite : CONNECTED_APPS_COPY.readOnly, ...(o.brands ? [k.brandName] : [])].join(" · "),
    used: appUsedWords(k, o.now, o.timeZone),
    stopped: k.stopped,
    canDisconnect: k.canRevoke,
    disconnect: disconnectWords({ title, name: `“${k.name}”`, brandName: k.brandName }),
  };
}

/**
 * This copy's addresses for the connect lines, with the plugin's source while keys may open Sites,
 * and where the other editors take it from while SITES_MORE_EDITORS_ENABLED is on too.
 */
export function connectUrlsFor(origin: string, sites: boolean, moreEditors = false): ConnectUrls {
  const { mcp, rest } = workKeyUrls(origin);
  if (!sites) return { mcp, rest };
  return moreEditors ? { mcp, rest, plugin: pluginSource(), pluginRepo: pluginRepo() } : { mcp, rest, plugin: pluginSource() };
}

export interface SignInAddress {
  label: "Sites" | "Work";
  url: string;
}

/**
 * The servers an app may sign in to on this copy, each by the address an app adds (website builder
 * 9): at this copy's own address where it has one, since sign in is offered only there, https except
 * on this computer. Only the servers whose switches are on.
 */
export function signInAddresses(origin: string): SignInAddress[] {
  const base = antigravityOrigin(platformOrigin() || origin);
  return SIGN_IN_SERVERS.filter((s) => isSignInServerOn(s)).map((s) => ({ label: s === "sites" ? "Sites" : "Work", url: resourceUrl(base, s) }));
}

/** The keys page for the person, with this copy's own address for the lines they run. */
export async function keysScreen(scope: WorkScope, o: { origin: string }, deps: WorkKeyDeps = {}): Promise<KeysScreen> {
  const now = nowOf(deps);
  const [listed, signed, transcripts] = await Promise.all([listWorkKeys(scope, deps), (deps.signedInAt ?? sessionSignedInAt)().catch(() => null), transcriptsRowFor(scope, deps).catch(() => null)]);
  // The service answers the list for anyone who reached Work, so a refusal is a bug to see.
  if (!listed.ok) throw new Error(`work keys list refused: ${listed.error}`);
  const page = listed.value;
  const timeZone = scope.session.timeZone;
  // A stopped brand's keys are listed too, so each says its brand.
  const brands = multiBrandOf(scope);
  const { yours, everyone, apps, ...rest } = page;
  const freshUntil = signed && signed.userId === scope.userId ? freshUntilOf(signed.at) : null;
  const rules = isWorkRulesEnabled();
  return {
    page: { ...rest, everyone: everyone ? { scope: everyone.scope, leavers: everyone.leavers, otherBrands: everyone.otherBrands } : null },
    apps: apps ? apps.map((k) => appRowOf(k, { now, timeZone, brands })) : null,
    signInAt: apps ? signInAddresses(o.origin) : [],
    everyoneApps:
      everyone?.apps
        ? { title: everyoneAppsTitle(everyone.scope === "organisation" ? page.name : page.brand.name), rows: everyone.apps.map((k) => appRowOf(k, { now, timeZone, brands: brands && everyone.scope === "organisation" })) }
        : null,
    view: scope.view,
    yours: yours.map((k) => rowOf(k, { now, timeZone, brands, transcripts, sites: page.sites })),
    everyone: everyone
      ? {
          title: everyoneKeysTitle(everyone.scope === "organisation" ? page.name : page.brand.name),
          rows: everyone.keys.map((k) => rowOf(k, { now, timeZone, brands: brands && everyone.scope === "organisation", transcripts, sites: page.sites })),
        }
      : null,
    freshUntil: freshUntil && Date.parse(freshUntil) > now.getTime() ? freshUntil : null,
    urls: connectUrlsFor(o.origin, page.sites, page.moreEditors),
    can: page.writeBack ? [KEY_CAN_WORDS.read, ...KEY_CAN_WORDS.write, ...(rules ? [KEY_CAN_RULES_WORDS.write] : [])] : [KEY_CAN_WORDS.read],
    never: [...KEY_CAN_WORDS.never, ...(rules ? [KEY_CAN_RULES_WORDS.never] : [])],
    transcripts,
  };
}
