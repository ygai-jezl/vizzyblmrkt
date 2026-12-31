/**
 * Built with Base44 (BASE44_CONNECT_ENABLED): the names and code a Base44 app uses to send its
 * users to YouGrow. One place, so the prompt for Base44's AI and the /developers/base44 guide
 * always show the same function, the same secret name and the same calls.
 *
 * The code runs in a Base44 backend function (Deno). It reads the secret with `secrets.get` from
 * `base44:runtime` inside the handler, as Base44's docs ask, and never prints it.
 */

/** The secret's name in Base44's Secrets page: the same name the coding agent prompt uses. */
export const BASE44_SECRET = "YOUGROW_SECRET";
/** The backend function that sends one person's state. */
export const BASE44_FUNCTION = "sendToYouGrow";
/** The one off backend function that sends the people the app already has. */
export const BASE44_BACKFILL_FUNCTION = "sendEveryoneToYouGrow";
/** The SDK, as a Base44 function imports it. */
export const BASE44_SDK_IMPORT = "npm:@yougrowai/node@^0.7.0";

export interface Base44CodeInput {
  /** This YouGrow, e.g. `https://app.example.com`. */
  origin: string;
  /** The connection's public key id (`ygk_…`), or a placeholder on the public guide. */
  keyId: string;
}

const head = (p: Base44CodeInput) => `import { createClientFromRequest } from "npm:@base44/sdk";
import { secrets } from "base44:runtime";
import { YouGrow } from "${BASE44_SDK_IMPORT}";

// Not secret: the key id and this YouGrow's address.
const KEY_ID = "${p.keyId}";
const ORIGIN = "${p.origin}";

// Base44 keeps times in UTC. YouGrow wants a timezone on each one.
const utc = (t: string) => (/(Z|[+-]\\d\\d:?\\d\\d)$/.test(t) ? t : \`\${t}Z\`);

// One person's state, as YouGrow keeps it. Read what else it needs from this app's data here.
const stateOf = async (user: { created_date: string; email: string; full_name?: string }) => ({
  signedUpAt: utc(user.created_date),
  email: user.email,
  firstName: user.full_name?.split(" ")[0] || null,
  // Only if the app asks for marketing email: "consent" when they ticked it, "none" when they didn't, and left
  // out for anyone who was never asked, so YouGrow keeps an answer it already has.
  // consent: user.marketing_ok == null ? undefined : user.marketing_ok ? "consent" : "none",
  // Only if they can turn it off later, from an answer of its own: a box left unticked at sign up is a "none" above.
  // subscribed: user.marketing_off == null ? undefined : !user.marketing_off,
  updatedAt: new Date().toISOString(),
});`;

/**
 * `sendToYouGrow`: sends the signed in person, and only them. It takes no user id: Base44 gives every
 * function a public address, so a function that sent whoever a request named would let anyone make
 * YouGrow writes, and spend the key's rate limit, for any user id. Never breaks sign up.
 */
export function base44FunctionCode(p: Base44CodeInput): string {
  return `${head(p)}

export default async function (req: Request): Promise<Response> {
  const base44 = createClientFromRequest(req);
  // Only ever the person who is signed in: never a user id from the request.
  const user = await base44.auth.me().catch(() => null);
  if (!user) return Response.json({ error: "sign_in_first" }, { status: 401 });

  const secret = secrets.get("${BASE44_SECRET}");
  if (!secret) return Response.json({ error: "${BASE44_SECRET} is not set" }, { status: 500 });
  const yg = new YouGrow({ keyId: KEY_ID, secret, origin: ORIGIN });
  try {
    await yg.users.update(user.id, await stateOf(user));
  } catch (err) {
    // Never let YouGrow break sign up or sign in: log it. The next sign in sends it again.
    console.error("YouGrow", err instanceof Error ? err.message : err);
  }
  return Response.json({ ok: true });
}`;
}

/** The same PATCH with plain fetch, for when the SDK won't load. */
export function base44FetchCode(): string {
  return `const res = await fetch(\`\${ORIGIN}/api/v2/users/\${encodeURIComponent(user.id)}\`, {
  method: "PATCH",
  headers: {
    authorization: \`Basic \${btoa(\`\${KEY_ID}:\${secret}\`)}\`,
    "content-type": "application/json",
  },
  body: JSON.stringify(await stateOf(user)),
});
if (!res.ok) console.error("YouGrow", res.status, await res.text());`;
}

/**
 * `sendEveryoneToYouGrow`: run once by an admin, a thousand users a page. It has a `stateOf` of its own,
 * since each function here is one file, so it has to be given what the first one was given since.
 */
export function base44BackfillCode(p: Base44CodeInput): string {
  return `${head(p)}

// Run once, by an admin, to send the people who signed up before the connection. First give stateOf all that
// ${BASE44_FUNCTION} sends by now: a step left out here reads as not done. The one signed in here is the admin, so
// read each person's own records with base44.asServiceRole, filtered by their id.
export default async function (req: Request): Promise<Response> {
  const base44 = createClientFromRequest(req);
  const me = await base44.auth.me().catch(() => null);
  if (me?.role !== "admin") return Response.json({ error: "admins_only" }, { status: 403 });

  const secret = secrets.get("${BASE44_SECRET}");
  if (!secret) return Response.json({ error: "${BASE44_SECRET} is not set" }, { status: 500 });
  const yg = new YouGrow({ keyId: KEY_ID, secret, origin: ORIGIN });

  let sent = 0;
  let failed = 0;
  for (let skip = 0; ; skip += 1000) {
    const users = await base44.asServiceRole.entities.User.list("created_date", 1000, skip);
    if (!users.length) break;
    // The SDK sends them 100 a call.
    const people = await Promise.all(users.map(async (u) => ({ userId: u.id, ...(await stateOf(u)) })));
    const result = await yg.users.batch(people);
    sent += result.applied;
    failed += result.failed;
    if (users.length < 1000) break;
  }
  return Response.json({ sent, failed });
}`;
}

/**
 * Erasing a person, in the backend function that deletes their account: here first, so a call that fails
 * leaves an account they can delete again, and not someone in YouGrow no one knows about. An erase clears
 * them out of everywhere YouGrow keeps them, which takes longer than the SDK waits for other calls.
 */
export function base44DeleteCode(): string {
  return `// Just before the app deletes the account in Base44. An erase can take longer than other calls.
const yg = new YouGrow({ keyId: KEY_ID, secret, origin: ORIGIN, timeoutMs: 30_000 });
// personId is whoever is being deleted: the one signed in, or the one an admin chose, never the admin.
// If this throws, stop there: keep the account and ask them to try again, so no one stays in YouGrow by mistake.
await yg.users.delete(personId);`;
}
