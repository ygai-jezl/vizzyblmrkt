/**
 * Origins for the waitlist on any page: the page's origin as a browser sends it, whether it is a
 * person's own computer, and which of a brand's verified web routing domains (the
 * `allowedOrigins` that provisionWebRouting keeps) a page may use. Pure, so the origin check and
 * the admin screen agree.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The `Origin` header as an origin (`https://example.com`), or null when it is missing, `null`,
 * not http(s), or carries anything an origin never has (a path, a user, a query).
 */
export function normaliseOrigin(value: string | null | undefined): string | null {
  if (!value || value === "null") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  // A browser sends exactly scheme, host and port, in lower case: anything else isn't one.
  return value === url.origin ? url.origin : null;
}

/** Whether an origin is a person's own computer: `localhost`, `127.0.0.1` or `[::1]`, any port. */
export function isLocalOrigin(origin: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/** Whether `origin` is exactly one of the brand's verified origins. No wildcards, no lookalikes. */
export function isVerifiedOrigin(origin: string, allowedOrigins: readonly string[]): boolean {
  return allowedOrigins.includes(origin);
}

/**
 * The verified origins to show a brand on the Page & widget tab: its `allowedOrigins`, without
 * YouGrow's own addresses (`exclude`), sorted, each once.
 */
export function pageOrigins(allowedOrigins: readonly string[], exclude: readonly string[] = []): string[] {
  const skip = new Set(exclude.filter(Boolean));
  return [...new Set(allowedOrigins.filter((o) => normaliseOrigin(o) === o && !skip.has(o)))].sort();
}

/**
 * What a visit and a sign-up keep of an address: its path only on one of the brand's verified domains
 * (`origins`), and its site alone anywhere else, since a path can hold a person's details. Never its query
 * or fragment. Null when it isn't an address.
 */
export function keptAddress(value: string, origins: readonly string[]): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // An app's own name has no origin, only a host: android-app://com.google.android.gm/.
  if (!url.host) return null;
  return origins.includes(url.origin) ? `${url.origin}${url.pathname}` : `${url.protocol}//${url.host}/`;
}

/**
 * The page's own address for links back to it: scheme, host, port and path, without its query or
 * fragment, and only when it sits on `origin`. Null when it doesn't.
 */
export function pageAddress(value: string | null | undefined, origin: string): string | null {
  if (!value || value.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.username || url.password) return null;
  return `${url.origin}${url.pathname}`;
}
