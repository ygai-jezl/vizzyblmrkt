/**
 * Switches for connected accounts. Server only. Off = the app behaves as before: Disconnect
 * removes the connection from YouGrow and calls no provider, and connecting GitHub goes
 * straight to the app's install page.
 */

/** Disconnect also cancels YouGrow's access at GitLab and on an older (classic) GitHub
 *  connection, and a reconnect cancels the token it replaces. Never uninstalls a GitHub
 *  App, never touches LinkedIn. */
export function isConnectorRevokeEnabled(): boolean {
  return process.env.CONNECTOR_REVOKE_ENABLED === "true";
}

/** Disconnect also cancels YouGrow's access at X, and X tokens minted by a refresh that
 *  finds the connection gone are cancelled. Needs CONNECTOR_REVOKE_ENABLED. Its own
 *  switch because an X account connected to two brands may share one grant. */
export function isConnectorRevokeXEnabled(): boolean {
  return isConnectorRevokeEnabled() && process.env.CONNECTOR_REVOKE_X_ENABLED === "true";
}

/** Connecting GitHub authorises first, so an app already installed on an account or organisation
 *  can be linked from "Which GitHub account?", and an install made on GitHub finishes through the
 *  same card. The manage link opens the install's own settings page (ADR-0030). */
export function isGitHubAppLinkEnabled(): boolean {
  return process.env.GITHUB_APP_LINK_ENABLED === "true";
}
