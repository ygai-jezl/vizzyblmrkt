/**
 * Where a builder app's connection stands (Work tasks 34 and 85), from the connection's health: what
 * Connect a product's last step and the product's panel show. Pure, so screens can use it.
 *
 *  - `waiting`: no call has arrived yet;
 *  - `connected`: a write was accepted, and no wrong secret since;
 *  - `wrong_secret`: the latest call used this key id with a secret that didn't match
 *    (src/lib/connect/wrongSecret.ts notes it, at most once a minute), and no call has signed in
 *    with the right one since (lastAuthOkAt).
 */
export type ConnectStatus = "waiting" | "connected" | "wrong_secret";

export interface ConnectHealth {
  lastEventAt?: string | null;
  lastWrongSecretAt?: string | null;
  lastAuthOkAt?: string | null;
}

const at = (iso: string | null | undefined): number => {
  const ms = iso ? Date.parse(iso) : 0;
  return Number.isFinite(ms) ? ms : 0;
};

export function connectStatus(health: ConnectHealth | null | undefined): ConnectStatus {
  const good = at(health?.lastEventAt);
  const wrong = at(health?.lastWrongSecretAt);
  if (wrong > 0 && wrong > Math.max(good, at(health?.lastAuthOkAt))) return "wrong_secret";
  return good > 0 ? "connected" : "waiting";
}
