import { sessionSignedInAt } from "@/lib/auth/session";
import { nowOf, type WorkScope } from "../scope";
import { listWorkKeys, type WorkKeyDeps, type WorkKeysPage, type WorkKeyState, type WorkKeyView } from "./service";
import { pluginRepo, pluginSource } from "@/lib/sites/mcp/plugin";
import { everyoneKeysTitle, freshUntilOf, KEY_CAN_WORDS, keyExpiryWords, keySessionsWords, keyTitle, keyTranscriptsWords, keyUsedWords, revokeTitle, workKeyUrls, type ConnectUrls, type KeyTone } from "./screenWords";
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
  /** "expires 24 Feb", "expires in 6 days", "revoked 12 Nov by you, Lost or leaked". */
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

export interface KeysScreen {
  /** The page's facts from the keys service, without its key lists (the rows carry them). */
  page: Omit<WorkKeysPage, "yours" | "everyone"> & { everyone: Omit<NonNullable<WorkKeysPage["everyone"]>, "keys"> | null };
  view: WorkScope["view"];
  yours: KeyRow[];
  /** Other people's keys, for a brand's admins and the organisation's owners; null for everyone else. */
  everyone: { title: string; rows: KeyRow[] } | null;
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

/**
 * This copy's addresses for the connect lines, with the plugin's source while keys may open Sites,
 * and where the other editors take it from while SITES_MORE_EDITORS_ENABLED is on too.
 */
export function connectUrlsFor(origin: string, sites: boolean, moreEditors = false): ConnectUrls {
  const { mcp, rest } = workKeyUrls(origin);
  if (!sites) return { mcp, rest };
  return moreEditors ? { mcp, rest, plugin: pluginSource(), pluginRepo: pluginRepo() } : { mcp, rest, plugin: pluginSource() };
}

/** The keys page for the person, with this copy's own address for the lines they run. */
export async function keysScreen(scope: WorkScope, o: { origin: string }, deps: WorkKeyDeps = {}): Promise<KeysScreen> {
  const now = nowOf(deps);
  const [listed, signed, transcripts] = await Promise.all([listWorkKeys(scope, deps), (deps.signedInAt ?? sessionSignedInAt)().catch(() => null), transcriptsRowFor(scope, deps).catch(() => null)]);
  // The service answers the list for anyone who reached Work, so a refusal is a bug to see.
  if (!listed.ok) throw new Error(`work keys list refused: ${listed.error}`);
  const page = listed.value;
  const timeZone = scope.session.timeZone;
  const brands = scope.view === "organisation" && scope.brands.length > 1;
  const { yours, everyone, ...rest } = page;
  const freshUntil = signed && signed.userId === scope.userId ? freshUntilOf(signed.at) : null;
  return {
    page: { ...rest, everyone: everyone ? { scope: everyone.scope, leavers: everyone.leavers, otherBrands: everyone.otherBrands } : null },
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
    can: page.writeBack ? [KEY_CAN_WORDS.read, ...KEY_CAN_WORDS.write] : [KEY_CAN_WORDS.read],
    never: [...KEY_CAN_WORDS.never],
    transcripts,
  };
}
