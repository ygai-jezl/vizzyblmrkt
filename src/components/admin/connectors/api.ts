import { CONNECTOR_ERRORS } from "@/lib/connectors/messages";

/**
 * The Connections screens' calls to the routes under /api/admin/connectors. Every route answers
 * `{ error, message? }` when it refuses, with plain words in `message` for anything about the
 * connection; the few refusals without words get them here. Same origin only: the routes check it.
 */

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string; message: string };

export const API_WORDS = {
  network: "YouGrow couldn't be reached. Check your connection and try again.",
  forbidden: "Only admins can do this. Ask an admin on your team.",
  signedOut: "Your session ended. Sign in again.",
  gone: "That connection isn't here any more. Reload the page.",
  invalid: "Something was off with that request. Try again.",
  off: "Connected data is turned off here now. Reload the page.",
  other: "Something went wrong. Try again in a moment.",
} as const;

/** Words for a refusal that came without its own. */
export function refusalWords(status: number, error: string): string {
  if (status === 401) return API_WORDS.signedOut;
  if (status === 403 || error === "forbidden") return API_WORDS.forbidden;
  if (status === 429 || error === "busy") return CONNECTOR_ERRORS.busy;
  if (error === "invalid_input") return API_WORDS.invalid;
  if (error === "connector_off") return API_WORDS.off;
  if (status === 404) return API_WORDS.gone;
  return API_WORDS.other;
}

export async function callApi<T>(url: string, init: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown } = {}): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      cache: "no-store",
      ...(init.body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    return { ok: false, status: 0, error: "network", message: API_WORDS.network };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return { ok: true, data: body as T };
  const error = typeof body.error === "string" ? body.error : "error";
  const message = typeof body.message === "string" && body.message ? body.message : refusalWords(res.status, error);
  return { ok: false, status: res.status, error, message };
}

const ROOT = "/api/admin/connectors";

/** The route addresses, in one place. */
export const ROUTES = {
  list: ROOT,
  connect: (connectorId: string) => `${ROOT}/${encodeURIComponent(connectorId)}/connect`,
  checkToken: (connectorId: string) => `${ROOT}/${encodeURIComponent(connectorId)}/check`,
  start: (connectorId: string) => `${ROOT}/${encodeURIComponent(connectorId)}/start`,
  share: (connectorId: string) => `${ROOT}/${encodeURIComponent(connectorId)}/share`,
  connection: (id: string) => `${ROOT}/connections/${encodeURIComponent(id)}`,
  access: (id: string) => `${ROOT}/connections/${encodeURIComponent(id)}/access`,
  accounts: (id: string) => `${ROOT}/connections/${encodeURIComponent(id)}/accounts`,
  check: (id: string) => `${ROOT}/connections/${encodeURIComponent(id)}/check`,
  pause: (id: string) => `${ROOT}/connections/${encodeURIComponent(id)}/pause`,
  grants: (id: string) => `${ROOT}/connections/${encodeURIComponent(id)}/grants`,
  picker: (id: string) => `${ROOT}/connections/${encodeURIComponent(id)}/picker`,
} as const;

const ORG_ROOT = "/api/admin/organisation/connections";

/** The organisation's routes (Connectors 3): its connections, found by id on the server. */
export const ORG_ROUTES = {
  list: ORG_ROOT,
  connection: (id: string) => `${ORG_ROOT}/${encodeURIComponent(id)}`,
  start: (id: string) => `${ORG_ROOT}/${encodeURIComponent(id)}/start`,
  access: (id: string) => `${ORG_ROOT}/${encodeURIComponent(id)}/access`,
  pause: (id: string) => `${ORG_ROOT}/${encodeURIComponent(id)}/pause`,
  accounts: (id: string) => `${ORG_ROOT}/${encodeURIComponent(id)}/accounts`,
  parts: (id: string) => `${ORG_ROOT}/${encodeURIComponent(id)}/parts`,
} as const;

const ORG_BRANDS_ROOT = "/api/admin/organisation/brands";

/** The organisation's brands (Connectors 3 group 4): Bring in and Move out, by the brand's id. */
export const ORG_BRAND_ROUTES = {
  list: ORG_BRANDS_ROOT,
  moveOut: (tenantId: string) => `${ORG_BRANDS_ROOT}/${encodeURIComponent(tenantId)}/move-out`,
} as const;

/** Google's address must be Google's own, over https. */
const googleUrl = (r: ApiResult<{ url: string }>): ApiResult<{ url: string }> =>
  r.ok && (typeof r.data.url !== "string" || !r.data.url.startsWith("https://")) ? { ok: false, status: 502, error: "bad_response", message: API_WORDS.other } : r;

/** Start Sign in with Google for the organisation (a new connection, or again for one of its own). */
export async function startOrganisationSignIn(connectorId: string, sourceId?: string): Promise<ApiResult<{ url: string }>> {
  if (sourceId) return googleUrl(await callApi<{ url: string }>(ORG_ROUTES.start(sourceId), { method: "POST" }));
  return googleUrl(await callApi<{ url: string }>(ORG_ROUTES.list, { method: "POST", body: { connectorId, method: "oauth_pkce" } }));
}

/** Start Sign in with Google (a new connection, or again for one): the browser goes to Google next. */
export async function startSignIn(connectorId: string, connectionId?: string): Promise<ApiResult<{ url: string }>> {
  const r = await callApi<{ url: string }>(ROUTES.start(connectorId), { method: "POST", body: connectionId ? { connectionId } : {} });
  if (r.ok && (typeof r.data.url !== "string" || !r.data.url.startsWith("https://"))) return { ok: false, status: 502, error: "bad_response", message: API_WORDS.other };
  return r;
}
