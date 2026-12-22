/**
 * Cross origin reads for sign in's public documents, self registration, tokens and revoke
 * (website builder 9). Any origin may call them: none reads a cookie or a session, so a page on
 * another site learns nothing it couldn't get from a script, and credentials are never allowed.
 * The sign in page and Allow never answer cross origin: they read the person's session.
 */

const ALLOW_HEADERS = "authorization, content-type, mcp-protocol-version";

function corsHeaders(methods: string): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": `${methods}, OPTIONS`,
    "access-control-allow-headers": ALLOW_HEADERS,
    "access-control-max-age": "600",
  };
}

/** The answer with cross origin reads allowed for these methods. */
export function withCors(res: Response, methods: "GET" | "POST"): Response {
  for (const [k, v] of Object.entries(corsHeaders(methods))) res.headers.set(k, v);
  return res;
}

/** The answer to a browser's preflight. */
export function preflight(methods: "GET" | "POST"): Response {
  return new Response(null, { status: 204, headers: corsHeaders(methods) });
}
