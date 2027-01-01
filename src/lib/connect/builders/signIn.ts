import type { WorkKey } from "@/lib/work/keys/types";
import { BUILDER_LIST, type Builder } from "./index";

/**
 * Signing in, for the app builders whose AI connects with a key (Work task 85, Builder.signInSite). YouGrow
 * takes no sign in that goes back to such a builder's own site, for either server and whatever the switches
 * say, and a connection one made earlier has ended, though its record still reads as live. Every place that
 * takes a sign in, or a connection one made, asks here. It reads no switch, so none can open it again.
 */

/** The builder whose own site this host is on, or null. A host with a dot at the end is the same host. */
export function builderOfSignInHost(host: string): Builder | null {
  const name = host.toLowerCase().replace(/\.+$/, "");
  return BUILDER_LIST.find((b) => b.signInSite !== undefined && (name === b.signInSite || name.endsWith(`.${b.signInSite}`))) ?? null;
}

/** Whether a sign in from such a builder made this connection: it takes no call, renews nothing and isn't listed. */
export function isClosedConnection(key: Pick<WorkKey, "signIn">): boolean {
  return key.signIn !== undefined && builderOfSignInHost(key.signIn.back) !== null;
}
