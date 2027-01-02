import { dayWords } from "./period";

/**
 * What went wrong with a connection, as a code and the words people see. Codes are stored on a
 * connection's health and activity; a provider's own words never are (they can echo a token or a
 * query). The screens and the help page quote these messages. House style: no dashes.
 */

/**
 * The product people name, as the approved screens write it: "Search Console" for Google Search
 * Console, "Google Analytics" for Google Analytics 4; any other tool by its own name.
 */
export function productName(name: string): string {
  return name.replace(/^Google (Search Console)$/, "$1").replace(/^(Google Analytics) 4$/, "$1");
}

export const CONNECTOR_ERRORS = {
  token_refused: "The provider turned the token down. Make a new one with the same read permissions and connect again.",
  account_refused: "The token can't read that account. Check the ID you pasted, and that the token includes it.",
  // An answer that should name the account it is for (accountEcho) and doesn't: never shown as if it were.
  account_unconfirmed: "The provider didn't say which account this answer is for, so it isn't shown.",
  rate_limited: "The provider asked YouGrow to slow down, so calls are paused for a while. They start again by themselves.",
  provider_error: "The provider had a problem answering. YouGrow tries again on the next check.",
  timeout: "The provider took too long to answer. Try again in a minute.",
  network: "YouGrow couldn't reach the provider. Try again in a minute.",
  redirect_refused: "The provider sent the call somewhere else. YouGrow never follows that with your token, so nothing was read.",
  body_too_large: "The answer was too big to read. Ask for fewer days.",
  bad_response: "The provider's answer wasn't what YouGrow expected, so nothing was read.",
  query_refused: "The provider refused the question, often because the days are further back than your plan with them keeps.",
  item_not_found: "The provider has nothing under the item asked for, so nothing was read. It may have been deleted, or be a kind the provider gives no numbers for.",
  // The provider's own roles: the login connected can read the account, but its access there can't see this one read.
  role_refused: "The login connected here can't see this in the tool, so nothing was read. An admin there can give it more access.",
  // The plan's reads for the period are spent: the key still works, and the provider starts counting again by itself.
  quota_used: "This month's reads with the provider are used up, so nothing was read. They start again by themselves.",
  plan_refused: "Your plan with the provider has no API, so nothing was read. Check which of its plans includes it, then connect again.",
  // A provider whose keys come in kinds that differ in what a call may cost (verify.keyKind): the manifest's own words where it has them.
  key_kind_refused: "This kind of key can't be used here, so nothing was read. Make a normal API key in the tool and connect with that instead.",
  key_kind_unknown: "YouGrow doesn't know this kind of key, so it wasn't used. Make a normal API key in the tool and connect with that instead.",
  tool_missing: "The provider's server no longer offers something this connector reads, so nothing was read. Ask whoever runs your copy of YouGrow to update it.",
  host_not_allowed: "YouGrow stopped a call to an address this connector doesn't list.",
  // A listed host that resolves to a private address: refused by our own check, and counted as a failure like the network.
  address_private: "This connector's address leads to a private network, so YouGrow won't call it. Ask whoever runs your copy of YouGrow.",
  busy: "This connection was asked a lot in the last few minutes. Try again shortly.",
  paused: "This connection is paused. An admin can resume it.",
  vault_unconfigured: "This copy of YouGrow has no key to seal tokens yet (CONNECTORS_VAULT_KEY). Ask whoever runs it to set one.",
  secret_unopenable: "YouGrow can't open this connection's saved token any more. Connect it again.",
  disconnected: "This connection was disconnected. Connect again to read its numbers.",
  signin_refused: "Google asked YouGrow to sign in again, often because access was removed in the Google account or the sign in ran out. Reconnect to sign in again.",
  signin_unconfigured: "This copy of YouGrow has no working Google sign in yet (CONNECTOR_GOOGLE_CLIENT_ID and its secret). Ask whoever runs it to set one up.",
  // A sign in to a vendor's MCP server (ADR-0046).
  signin_again: "The provider ended YouGrow's sign in, often because access was removed there or the sign in ran out. Sign in again to fix it.",
  oauth_off: "Signing in to this provider is turned off on this copy of YouGrow, so nothing was read.",
  oauth_unconfigured: "This copy of YouGrow can't sign in to this provider right now, because the client it registered there isn't set up here. Ask whoever runs it to check.",
  account_needed: "Pick which site or property this connection reads first.",
  share_not_visible:
    "We can't see your property yet. Check that you added the address exactly as shown, with the role shown, then press Check access again. A new address can take a few minutes to start working.",
  share_access_lost: "YouGrow lost access to this property. Add the Google address again with the role shown, then press Check access.",
  share_pending: "Google is still setting up this connection's address. Wait a minute, then press Check access again.",
  share_unconfigured:
    "This copy of YouGrow can't use shared access right now (CONNECTORS_IDENTITIES_PROJECT, or an API or permission in that project). Ask whoever runs it to check, or sign in with Google instead.",
  share_quota:
    "YouGrow can't make a new address for shared access right now, because its Google project holds as many as Google allows. Sign in with Google instead, or try again later.",
  share_limit:
    "This brand already has 5 shared Google addresses for this connector, the most one brand can have. Disconnect one you no longer use, or sign in with Google instead.",
  org_share_limit:
    "This organisation already has 5 Google addresses for this connector, the most one organisation can have. Disconnect one it no longer uses, or sign in with Google instead.",
  org_connection_limit: "This organisation already has 20 connections for this connector, the most one organisation can have. Disconnect one it no longer uses first.",
  // A brand's part of its organisation's connection (Connectors 3, ADR-0015).
  managed_by_organisation: "Your organisation manages this connection. Its owners can change it.",
  part_ended: "Your organisation doesn't give this brand this part right now, so it reads nothing.",
  source_broken: "This connection comes from your organisation, and its sign in needs attention. An owner of your organisation can fix it.",
  source_paused: "Your organisation paused this connection, so nobody reads it live and nothing new is collected. Numbers already collected stay readable.",
  sharing_off: "Sharing is off in this copy, so this reads nothing.",
} as const;

export type ConnectorErrorCode = keyof typeof CONNECTOR_ERRORS;

/** Why the text of a file picked in Google's Picker can't be read, when that is about the Google account and not the file. */
export const DRIVE_ACCOUNT_MESSAGES = {
  not_signer: "Only the person who connected that Google account can pick files with it. Connect your own in Settings › Connections › Browse.",
  drive_paused: "This Google account's connection is paused. Resume it in Settings › Connections › Connected, then try again.",
  drive_disconnected: "That Google account is disconnected. Connect it again in Settings › Connections › Browse.",
  drive_signin_ended: "Google ended this connection's sign in. Sign in again in Settings › Connections › Connected, then try again.",
  drive_vault_unconfigured: CONNECTOR_ERRORS.vault_unconfigured,
  drive_signin_unconfigured: CONNECTOR_ERRORS.signin_unconfigured,
  drive_held: "Calls to Drive on this connection are paused for a while after some failed. They start again by themselves within an hour, so try again then.",
  drive_later: "Drive can't be read just now: too many requests, or Google is slow to answer. Try again in a minute.",
} as const;

/** The refusal when the brand's people couldn't be looked up for a read about people: nothing about anyone is shown. */
export const PEOPLE_UNAVAILABLE = "YouGrow couldn't check who is in this brand just now, so nothing was shown. Try again in a minute.";

/**
 * What a brand's own Disconnect says when revoking is on but YouGrow didn't revoke, because the
 * brand's organisation has a shared Google sign in made by the same person, which revoking could end
 * for every brand (Connectors 3).
 */
export const KEPT_AT_GOOGLE_MESSAGE =
  "Disconnected. YouGrow didn't remove its access at Google, because your organisation's shared connection may use the same Google account and would stop for every brand. Its saved sign in is deleted here.";

/**
 * What Disconnect on a sign in to an MCP server says when YouGrow didn't end its access at the
 * vendor, because another connection to the same connector in this brand signs in there as the same
 * client, and ending this grant could end that one too (ADR-0046). It promises nothing about a
 * later Disconnect: two people may have used different logins at the vendor, and this grant then
 * stays until it is removed there. `remove` is the manifest's steps for removing YouGrow there.
 */
export const mcpKeptMessage = (name: string, remove: string) =>
  `Disconnected. Another ${name} connection in this brand signs in the same way, so YouGrow didn't end the access at ${name}: that could end the other connection too. YouGrow no longer holds this sign in. ${remove}`.trim();

/** The same, when YouGrow couldn't check for another connection that signs in the same way, so it didn't end the access in case. */
export const mcpKeptUncheckedMessage = (name: string, remove: string) =>
  `Disconnected. YouGrow couldn't check whether another ${name} connection in this brand signs in the same way, so it didn't end the access at ${name}, in case that ended the other connection too. YouGrow no longer holds this sign in. ${remove}`.trim();

export function isConnectorErrorCode(code: unknown): code is ConnectorErrorCode {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(CONNECTOR_ERRORS, code);
}

/**
 * A turned down token in the words of its tool (owner, 22 Nov, as the approved Connected screen):
 * which tool turned it down, and what to do, the tool's name coming from its manifest.
 * - On a connection (the Connected banner, its panel, Check now, Vizzy's list): nothing is read
 *   until someone reconnects. `chat` is whether Vizzy reads connected data, so it is named only then.
 * - While connecting (Check or Connect on a Listing): nothing was saved, so try again.
 */
export function tokenRefusedMessage(name: string, when: "connected" | "connecting", chat: boolean): string {
  if (when === "connecting") return `${name} turned the token down, so nothing was saved. Paste the whole token again, or make a new one with the permissions listed here.`;
  return `${name} turned the token down. ${chat ? "Vizzy can't read it" : "Nobody can read it"} until you reconnect.`;
}

/** account_unconfirmed for a connector that names its accounts: "Carta didn't say which company this is for, so it isn't shown." */
export function accountUnconfirmedMessage(name: string, noun: string): string {
  return `${name} didn't say which ${noun} this is for, so it isn't shown.`;
}

/**
 * A read the provider refused for the access of the login connected (an MCP tool refusing for the
 * role, toolErrors role): which tool, and who there can change it. It names the connected login,
 * not the reader: a member, or Vizzy reading for one, holds no role in the tool. The connection
 * stays well.
 */
export function roleRefusedMessage(name: string): string {
  return `The ${name} login connected here can't see this. ${/^[AEIOU]/i.test(name) ? "An" : "A"} ${name} admin can give it more access.`;
}

/**
 * A key of a kind YouGrow doesn't use, for a provider whose keys come in kinds (verify.keyKind): the
 * manifest's words for one it refuses, or, for a kind nobody has listed, that YouGrow doesn't know
 * what it would cost, so it is never tried.
 */
export function keyKindMessage(name: string, code: "key_kind_refused" | "key_kind_unknown", words?: string | null): string {
  if (code === "key_kind_unknown") return `YouGrow doesn't know this kind of ${name} key, so it wasn't used. Create a normal API key in your ${name} account and paste that instead.`;
  return words ?? CONNECTOR_ERRORS.key_kind_refused;
}

/** The plan's reads for the period are used up (quota_used): which tool, with the day they start again where it said. */
export function quotaUsedMessage(name: string, resetsOn?: string | null): string {
  return `You've used this month's reads at ${name}, so nothing was read. ${resetsOn ? `They start again on ${dayWords(resetsOn)}.` : "They start again by themselves."}`;
}

/**
 * Listing or picking what an MCP sign in (ADR-0046) reads, by anyone but the person who signed in:
 * the list is everything that person's login in the tool can see, which a co-admin or Vizzy may not.
 */
export function signerPicksMessage(name: string, noun: string): string {
  return `Only the person who signed in to ${name} can choose the ${noun}.`;
}

/**
 * A sign in to a vendor's MCP server (ADR-0046) that the vendor ended, or whose token it turned
 * down after a fresh one: whoever connected it signs in there again, since only they hold that
 * login. Never the words for a pasted token.
 */
export function signInAgainMessage(name: string): string {
  return `${name} needs whoever connected it to sign in again.`;
}

/**
 * Connecting a key whose check a vendor's MCP server answered with an error: the check takes
 * nothing typed, so the key most likely lacks a permission the steps list. Nothing was saved.
 */
export function keyCheckRefusedMessage(name: string): string {
  return `${name} wouldn't answer the check with this key, so nothing was saved. Give the key the permissions listed here, then paste it again.`;
}

/**
 * Reconnect with a key that belongs to another account than the one the connection reads (an MCP
 * server's key names its own account, ADR-0019): nothing was changed or erased.
 */
export function otherAccountKeyMessage(name: string): string {
  return `${name} says this key belongs to another account, so nothing was changed. Paste the key for the account this connection reads, or connect the new one as a connection of its own.`;
}

/**
 * account_refused on a sign in to an MCP server that picked one of several accounts (ADR-0046): the
 * account it reads is no longer one its sign in lists. In the vendor's word for one (company).
 */
export function signedInAccountGoneMessage(name: string, noun: string, picks = true): string {
  return `This sign in can't see the ${noun} this connection reads any more. Sign in to ${name} again with the login that can${picks ? `, or choose another ${noun}` : ""}.`;
}

/**
 * A sign in to an MCP server refused at its start: this brand started too many (ADR-0046), 5 in a
 * minute or 30 in an hour, so the words cover both waits.
 */
export const MCP_SIGN_IN_BUSY = "Too many sign ins were started for this brand recently, so this one didn't start. Try again in a minute. If this shows again, wait up to an hour.";

/** A sign in to an MCP server whose account another connection of this brand reads already, in the tool's word for it. */
export function signInAccountTakenMessage(noun: string): string {
  return `Another connection reads this ${noun} already, so nothing was saved. Check or disconnect it on Connected.`;
}

/** A second sign in to a connector a brand may connect only once (onePerBrand), by the tool's name. */
export function onePerBrandMessage(name: string): string {
  return `This brand has a ${name} connection already, and it can have only one, so nothing was saved. To sign in with another login, press Reconnect on that connection on Connected.`;
}

/** A sign in again to an MCP server that can't see the account its connection reads any more, in the tool's word for it. */
export function signInAccountGoneMessage(noun: string): string {
  return `This sign in can't see the ${noun} this connection reads any more, so nothing was changed. Sign in with the login that can see it.`;
}

/** A live read on a sign in to an MCP server that hasn't chosen what it reads yet (account_needed), in the tool's word for it. */
export const signedInAccountNeededMessage = (noun: string) => `Choose which ${noun} this connection reads first.`;

/**
 * A key whose plan with the provider has no API (an MCP tool refusing for the plan, toolErrors):
 * which tool, and which of its plans include it, in the manifest's words (planNeeded).
 */
export function planRefusedMessage(name: string, planNeeded?: string | null): string {
  return `This ${name} plan has no API. ${planNeeded ?? `Check which ${name} plan includes it, then connect again.`}`;
}

/**
 * A shared connection that had worked, whose Google address was taken off the property later
 * (Connectors 2: the daily collect notices it the next day), dated when the failures began.
 */
export function accessLostMessage(since: string): string {
  return `YouGrow lost access to this property on ${dayWords(since.slice(0, 10))}. Add the Google address again with the role shown, then press Check access.`;
}

/**
 * A part whose organisation's sign in needs attention, naming the tool, the brand and the
 * organisation (the brand's own organisation, so nothing crosses brands): what Vizzy and the
 * screens say, and who can fix it.
 */
export function sourceBrokenMessage(tool: string, brand: string, organisation: string): string {
  return `${tool} for ${brand} comes from ${organisation}, and its sign in needs attention. An owner of ${organisation} can fix it.`;
}

/**
 * The words for a code, or a plain fallback for one this build doesn't know. With `about`, the
 * connection's tool and whether Vizzy reads connected data, a turned down token names its tool,
 * as does a role that can't see a read, an MCP sign in that ended or was turned down says to sign
 * in to its tool again, and lost access is dated by `since`, when the failures began.
 */
/** account_refused on a files connection (Google Drive and Slides): its sign in is now another Google account. */
/** Who can use a files connection (Google Drive) is fixed: admins only, and never Vizzy. */
export const FILES_GRANTS_MESSAGE = "Who can use a files connection doesn't change: only admins use it.";
/** Who can use a connection that finds investors: admins, and Vizzy for an admin when one allows it. Never members. */
export const FIRMS_GRANTS_MESSAGE = "Only admins find investors with this connection, so members can't be added. You can let Vizzy use it for admins.";
/** A files connector's sign in, its first step: the help page's steps and the Listing's card say it alike. */
export const FILES_SIGN_IN_PICK = "Pick the Google account whose files you want to use.";
/**
 * The buttons a connection's card offers, by the words on them, so a message that points to one names
 * it exactly: Reconnect on a connection that needs attention, and on a Google Drive and Slides card
 * Try Google's Picker for its signer and Sign in again to pick files for any other admin.
 */
export const CARD_BUTTONS = { reconnect: "Reconnect", pick: "Try Google's Picker", signInAgain: "Sign in again to pick files" } as const;
// Written out in full, as the help pages quote them; a test keeps each in step with CARD_BUTTONS.
export const FILES_ACCOUNT_MESSAGE = "The Google account signed in isn't the one this connection uses. Press Reconnect and sign in with the account it shows.";

/**
 * A files connection's own words (Google Drive and Slides), where the general ones talk about
 * numbers, days or reading: it has no numbers, only Google's Picker to open on its account. The
 * codes its sign in and its check can reach; any other code keeps the general words.
 */
export const FILES_ERRORS = {
  account_refused: FILES_ACCOUNT_MESSAGE,
  disconnected: "This connection was disconnected. Connect again to pick its files.",
  redirect_refused: "Google sent the call somewhere else. YouGrow never follows that with your sign in, so nothing changed.",
  body_too_large: "Google's answer was bigger than YouGrow takes, so nothing changed. Try again in a minute.",
  bad_response: "Google's answer wasn't what YouGrow expected, so nothing changed.",
  query_refused: "Google refused the call, so nothing changed. Try again in a minute, and if it happens again, connect again.",
} as const satisfies Partial<Record<ConnectorErrorCode, string>>;

/**
 * A connection that finds investors (ADR-0051), where the general words talk about numbers or days:
 * it searches by filters. Any other code keeps the general words.
 */
export const FIRMS_ERRORS = {
  disconnected: "This connection was disconnected. Connect again to search with it.",
  body_too_large: "The answer was too big to read, so nothing is shown. Add a filter and search again.",
  query_refused: "The tool wouldn't answer, so nothing was read. If you were searching, change a filter and try again.",
} as const satisfies Partial<Record<ConnectorErrorCode, string>>;

const isFirmsErrorCode = (code: string): code is keyof typeof FIRMS_ERRORS => Object.prototype.hasOwnProperty.call(FIRMS_ERRORS, code);

const isFilesErrorCode = (code: string): code is keyof typeof FILES_ERRORS => Object.prototype.hasOwnProperty.call(FILES_ERRORS, code);

export function connectorMessage(
  code: string | null | undefined,
  about?: { name: string; chat: boolean; since?: string | null; files?: boolean; firms?: boolean; plan?: string | null; keyKind?: string | null; signedInAccount?: string | null; signedInPicks?: boolean },
): string {
  if ((code === "token_refused" || code === "signin_again") && about?.signedInAccount) return signInAgainMessage(about.name);
  if (code === "token_refused" && about) return tokenRefusedMessage(about.name, "connected", about.chat);
  if (code === "role_refused" && about) return roleRefusedMessage(about.name);
  if (code === "quota_used" && about) return quotaUsedMessage(about.name);
  if ((code === "key_kind_refused" || code === "key_kind_unknown") && about) return keyKindMessage(about.name, code, about.keyKind);
  if (code === "account_unconfirmed" && about?.signedInAccount) return accountUnconfirmedMessage(about.name, about.signedInAccount);
  if (code === "account_refused" && about?.signedInAccount) return signedInAccountGoneMessage(about.name, about.signedInAccount, about.signedInPicks !== false);
  if (code === "account_needed" && about?.signedInAccount) return signedInAccountNeededMessage(about.signedInAccount);
  if (code === "plan_refused" && about) return planRefusedMessage(about.name, about.plan);
  if (about?.files && code && isFilesErrorCode(code)) return FILES_ERRORS[code];
  if (about?.firms && code && isFirmsErrorCode(code)) return FIRMS_ERRORS[code];
  if (code === "share_access_lost" && about?.since) return accessLostMessage(about.since);
  return isConnectorErrorCode(code) ? CONNECTOR_ERRORS[code] : "Something went wrong with this connection. Check it again, or connect it again.";
}

/**
 * Why a sign in with Google didn't finish: the callback sends people back with one of these as
 * `reason`, and the screens and the help page quote the words.
 */
export const SIGNIN_REASONS = {
  forbidden: "Only a brand's admins can connect data.",
  bad_state: "This sign in didn't match the brand it started in. Start again from Settings › Connections › Browse.",
  wrong_admin: "Another admin started this sign in, so only they can finish it. Start your own from Settings › Connections › Browse.",
  wrong_browser: "This sign in started in another browser, or its cookie ran out. Start again in this browser.",
  state_expired: "The sign in took longer than 10 minutes. Start again.",
  state_used: "This sign in was finished already. Start again if you need another.",
  denied: "Access wasn't given on Google's screen, so nothing was connected.",
  google_error: "Google stopped the sign in. Try again, or ask whoever runs YouGrow to check its Google setup.",
  missing_code: "Google didn't send the sign in back. Start again.",
  connector_off: "This connector isn't turned on here any more.",
  signin_unconfigured: CONNECTOR_ERRORS.signin_unconfigured,
  vault_unconfigured: CONNECTOR_ERRORS.vault_unconfigured,
  exchange_failed: "Google wouldn't finish the sign in. Start again.",
  scope_not_granted: "The permission to read your numbers was left unticked on Google's screen. Sign in again and tick it.",
  scope_too_wide: "Google gave YouGrow more access than it asked for, so nothing was saved. Start again.",
  no_refresh_token: "Google didn't give YouGrow a lasting sign in. Start again, and if it happens again, remove YouGrow in your Google account first.",
  check_failed: "You signed in, but the first check didn't go through, so nothing was saved. Try again in a minute.",
  site_not_visible: "This Google account can't see the site this connection reads. Sign in with the account that has access to it.",
  // Google Drive and Slides: its account is the Google account itself.
  files_scope_not_granted: "The permission for the Drive files you use with YouGrow was left unticked on Google's screen. Sign in again and tick it.",
  other_google_account: "You signed in with another Google account. Sign in with the one this connection uses.",
  save_failed: "You signed in, but saving it didn't go through, so nothing changed. Try again in a minute.",
  // Connecting for an organisation (Connectors 3): checked again, live, when Google sends you back.
  not_owner: "Only an owner of your organisation can connect for it. Ask an owner, or connect for this brand instead.",
  sharing_off: "Sharing connections across brands is off in this copy, so nothing was connected.",
  // A sign in to a vendor's MCP server (ADR-0046): the provider's own screen, not Google's.
  provider_denied: "Access wasn't given on the provider's screen, so nothing was connected.",
  provider_stopped: "The provider stopped the sign in. Try again, or ask whoever runs YouGrow to check this connector.",
  provider_no_code: "The provider didn't send the sign in back. Start again.",
  discovery_failed: "YouGrow couldn't find how to sign in to this provider, so nothing was connected. Try again later.",
  registration_refused: "The provider wouldn't let YouGrow sign in as an app, so nothing was connected. Ask whoever runs your copy of YouGrow to register it with the provider.",
  provider_exchange_failed: "The provider wouldn't finish the sign in. Start again.",
  wrong_issuer: "The sign in came back from somewhere other than where it started, so nothing was saved. Start again.",
  provider_scope_not_granted: "The provider gave YouGrow less access than it asked for, so nothing was saved. Sign in again and allow everything listed.",
  provider_no_refresh: "The provider didn't give YouGrow a lasting sign in, so nothing was saved. Start again.",
  account_taken: signInAccountTakenMessage("account"),
  one_per_brand: onePerBrandMessage("this tool"),
  oauth_unconfigured: CONNECTOR_ERRORS.oauth_unconfigured,
  account_gone: signInAccountGoneMessage("account"),
} as const;

export type SignInReason = keyof typeof SIGNIN_REASONS;
