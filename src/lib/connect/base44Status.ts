/**
 * Where a Base44 app's connection stands (Work task 34, build plan v3), from the connection's health:
 * what Connect a product's last step and the product's Base44 panel show. Pure, so screens can use it.
 *
 *  - `waiting`: no call has arrived yet;
 *  - `connected`: a write was accepted, and no wrong secret since;
 *  - `wrong_secret`: the latest call used this key id with a secret that didn't match
 *    (src/lib/connect/wrongSecret.ts notes it, at most once a minute), and no call has signed in
 *    with the right one since (lastAuthOkAt).
 */
export type Base44ConnectStatus = "waiting" | "connected" | "wrong_secret";

export interface Base44Health {
  lastEventAt?: string | null;
  lastWrongSecretAt?: string | null;
  lastAuthOkAt?: string | null;
}

const at = (iso: string | null | undefined): number => {
  const ms = iso ? Date.parse(iso) : 0;
  return Number.isFinite(ms) ? ms : 0;
};

export function base44ConnectStatus(health: Base44Health | null | undefined): Base44ConnectStatus {
  const good = at(health?.lastEventAt);
  const wrong = at(health?.lastWrongSecretAt);
  if (wrong > 0 && wrong > Math.max(good, at(health?.lastAuthOkAt))) return "wrong_secret";
  return good > 0 ? "connected" : "waiting";
}
