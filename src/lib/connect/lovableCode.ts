import {
  LOVABLE_EDGE_FUNCTION,
  LOVABLE_EVERYONE_FUNCTION,
  LOVABLE_FUNCTION,
  LOVABLE_SECRET,
} from "./lovableNames";
import { V2_LIMITS } from "./v2/contract";

/**
 * Built with Lovable (LOVABLE_CONNECT_ENABLED, Work task 85): the code a Lovable app uses to send its
 * users to YouGrow. One place, so the prompt for Lovable's AI and the /developers/lovable guide always
 * show the same files, the same secret name and the same calls (./lovableNames.ts has the names).
 *
 * Lovable apps come on two stacks (docs.lovable.dev/features/projects/overview). Newer ones, on TanStack
 * Start, run server code inside the app as server functions. Older ones, on React + Vite, run it as edge
 * functions on the built-in backend. One file says what is sent and is the same on both; a short one per
 * stack finds out on the server who is signed in. Neither takes a person from the call: anyone who knows
 * a function's address can call it. It uses `fetch`, so there is no package to add on either stack.
 */

/** Sending everyone reads this many people at a time, and stops after this many pages whatever it's given. */
const EVERYONE_PAGE = 500;
const EVERYONE_PAGES = 100;

export interface LovableCodeInput {
  /** This YouGrow, e.g. `https://app.example.com`. */
  origin: string;
  /** The connection's public key id (`ygk_…`), or a placeholder on the public guide. */
  keyId: string;
}

/** The shared file: what YouGrow gets about a person, and the calls that send it. The same on both stacks. */
export function lovableSharedCode(p: LovableCodeInput): string {
  return `// Server only: never import this file from a page or a component.

// Not secret: the key id and this YouGrow's address.
const KEY_ID = "${p.keyId}";
const ORIGIN = "${p.origin}";

// A person, as this app's sign in knows them.
export interface Person {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  created_at: string;
  user_metadata?: Record<string, unknown> | null;
}

// One person's state, as YouGrow keeps it. Read what else it needs from this app's database here.
async function stateOf(person: Person) {
  // People can write their own metadata, so only text counts as a name.
  const names = [person.user_metadata?.full_name, person.user_metadata?.name];
  const name = names.find((n): n is string => typeof n === "string" && n.trim() !== "");
  return {
    signedUpAt: new Date(person.created_at).toISOString(),
    email: person.email,
    // Left out when there is none, so YouGrow keeps a name it already has.
    firstName: name?.trim().split(/\\s+/)[0],
    // Only if the app asks for marketing email: "consent" when they ticked it, "none" when they didn't, and left
    // out for anyone who was never asked, so YouGrow keeps an answer it already has.
    // consent: marketingOk == null ? undefined : marketingOk ? "consent" : "none",
    updatedAt: new Date().toISOString(),
  };
}

async function callYouGrow(secret: string | undefined, method: string, path: string, body?: unknown) {
  if (!secret) throw new Error("${LOVABLE_SECRET} is not set");
  // Erasing someone takes longer than sending them: YouGrow clears them out of everywhere it keeps them.
  const waitFor = path === "batch" ? 60_000 : method === "DELETE" ? 30_000 : 10_000;
  const res = await fetch(\`\${ORIGIN}/api/v2/users/\${path}\`, {
    method,
    headers: { authorization: \`Basic \${btoa(\`\${KEY_ID}:\${secret}\`)}\`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(waitFor),
  });
  if (!res.ok) throw new Error(\`\${res.status} \${(await res.text()).slice(0, 300)}\`);
  return res;
}

// Someone to write to: not a guest with no email, nor the made up people a draft starts with, at example.com.
const canWriteTo = (p: Person) => Boolean(p.email) && !/@example\\.(com|net|org)$/i.test(p.email ?? "");

// Sends one person. Never throws, so YouGrow can't break a sign up: the next time they open the app sends them again.
export async function sendPerson(secret: string | undefined, person: Person): Promise<boolean> {
  if (!canWriteTo(person)) return false;
  try {
    await callYouGrow(secret, "PATCH", encodeURIComponent(person.id), await stateOf(person));
    return true;
  } catch (err) {
    console.error("YouGrow", err instanceof Error ? err.message : err);
    return false;
  }
}

// Sends everyone the app already has, newest first. \`list\` reads one page of them: none ends it.
export async function sendEveryone(secret: string | undefined, list: (page: number) => Promise<Person[]>) {
  let sent = 0;
  let failed = 0;
  let leftOut = 0;
  // One call. If it fails, its people count as failed and the rest still go.
  const sendBatch = async (people: Person[]) => {
    try {
      const users = await Promise.all(people.map(async (p) => ({ userId: p.id, ...(await stateOf(p)) })));
      const result = await (await callYouGrow(secret, "POST", "batch", { users })).json();
      sent += result.applied;
      failed += result.failed;
      if (result.failed) console.error("YouGrow", JSON.stringify(result.results).slice(0, 300));
    } catch (err) {
      failed += people.length;
      console.error("YouGrow", err instanceof Error ? err.message : err);
    }
  };
  for (let page = 1; page <= ${EVERYONE_PAGES}; page += 1) {
    const everyone = await list(page);
    if (!everyone.length) break;
    // Someone who hasn't confirmed their email yet arrives when they next sign in.
    const people = everyone.filter((p) => canWriteTo(p) && p.email_confirmed_at);
    leftOut += everyone.length - people.length;
    const calls: Promise<void>[] = [];
    for (let i = 0; i < people.length; i += ${V2_LIMITS.maxBatch}) calls.push(sendBatch(people.slice(i, i + ${V2_LIMITS.maxBatch})));
    await Promise.all(calls);
    if (failed && !sent) break; // Nothing gets through, such as with a wrong secret: the log says why.
  }
  return { sent, failed, leftOut };
}

// Erases one person. Call it just before this app deletes their account. If it throws, stop there, so they
// can try again and no one stays in YouGrow by mistake.
export async function removePerson(secret: string | undefined, id: string) {
  await callYouGrow(secret, "DELETE", encodeURIComponent(id));
}`;
}

/** A newer app: a server function. `requireSupabaseAuth` is the check Lovable generates; it verifies the caller's token. */
export function lovableNewerCode(): string {
  return `import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Sends the signed in person, and only them: it takes nothing from the call.
export const ${LOVABLE_FUNCTION} = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase.auth.getUser();
    if (!data.user) throw new Error("Sign in first");
    const { sendPerson } = await import("./yougrow.server");
    return { ok: await sendPerson(process.env.${LOVABLE_SECRET}, data.user) };
  });`;
}

/**
 * The top of each edge function. Supabase retires its anon and service_role keys in early 2027
 * (supabase.com/docs/guides/api/api-keys), and the two names every example reads hold those. A function that
 * reads only them would one day find no one signed in and send no one, so it takes the newer ones first. A
 * self hosted Supabase can have the newer name with an empty key in it, and a changed key can have a name of
 * its own.
 */
const edgeHead = (imports: string) => `import { createClient } from "npm:@supabase/supabase-js@2";
import { ${imports} } from "../_shared/yougrow.ts";

// The headers to allow are the ones asked for: they differ between versions of the Supabase client.
const cors = (req: Request) => ({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") ?? "authorization, content-type",
});
const tokenOf = (req: Request) => (req.headers.get("Authorization") ?? "").replace(/^Bearer\\s+/i, "");
// One of this app's own keys, which its backend gives every function: the newer kind where there is one.
const appKey = (newer: string, older: string) => {
  const keys = JSON.parse(Deno.env.get(newer) || "{}");
  return keys.default || Object.values(keys)[0] || Deno.env.get(older);
};`;

/** An older app: an edge function, on the built-in backend. */
export function lovableOlderCode(): string {
  return `${edgeHead("sendPerson")}

// Sends the signed in person, and only them: it takes nothing from the call but their own sign in.
Deno.serve(async (req) => {
  const headers = cors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, appKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"));
  const { data } = await supabase.auth.getUser(tokenOf(req));
  if (!data.user) return Response.json({ error: "sign_in_first" }, { status: 401, headers });
  return Response.json({ ok: await sendPerson(Deno.env.get("${LOVABLE_SECRET}"), data.user) }, { headers });
});`;
}

/** The call each function answers with \`{ ok }\`, on each stack. */
export const LOVABLE_CALL = {
  newer: `(await ${LOVABLE_FUNCTION}()).ok`,
  older: `(await supabase.functions.invoke("${LOVABLE_EDGE_FUNCTION}")).data?.ok === true`,
} as const;

/**
 * In the app, once: calls the function for whoever is signed in, right after they sign in and when they
 * open the app already signed in. Supabase says SIGNED_IN only to code that is already listening, so an
 * app that starts listening after a confirm link was read hears INITIAL_SESSION alone. The first line is
 * the only one that differs between the stacks.
 */
export function lovableSignInCode(): string {
  return `// A newer app:
const send = async () => ${LOVABLE_CALL.newer};
// An older app:
// const send = async () => ${LOVABLE_CALL.older};

// Who has been sent since the page loaded.
let sentFor = "";

// Once, in the component that wraps the whole app.
useEffect(() => {
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    // They just signed in, or opened the app already signed in. SIGNED_IN also comes when a browser tab wakes up.
    if (!session || (event !== "SIGNED_IN" && event !== "INITIAL_SESSION")) return;
    const { id } = session.user;
    if (sentFor === id) return;
    sentFor = id;
    // After this callback has ended: Supabase holds back other calls until then.
    setTimeout(async () => {
      if (!(await send().catch(() => false))) sentFor = "";
    }, 0);
  });
  return () => data.subscription.unsubscribe();
}, []);`;
}

/** Sending everyone, on each stack: run once by the app's owner, then removed. Like the function above, it takes nothing from the call. */
export function lovableEveryoneCode(stack: "newer" | "older"): string {
  const owner = `// Only you can run this: your own user id in this app, from More → Users.
const OWNER_ID = "YOUR_USER_ID";

// Run it once, then remove it. Sending someone twice is harmless.`;
  const list = (admin: string) => `async (page) => {
      const { data, error } = await ${admin}.auth.admin.listUsers({ page, perPage: ${EVERYONE_PAGE} });
      if (error) throw error;
      return data.users;
    }`;
  if (stack === "newer") {
    return `${owner}
export const ${LOVABLE_EVERYONE_FUNCTION} = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (context.userId !== OWNER_ID) throw new Error("Only the app's owner can run this");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendEveryone } = await import("./yougrow.server");
    return sendEveryone(process.env.${LOVABLE_SECRET}, ${list("supabaseAdmin")});
  });`;
  }
  return `${edgeHead("sendEveryone")}
${owner}
Deno.serve(async (req) => {
  const headers = cors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, appKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"));
  const { data: me } = await admin.auth.getUser(tokenOf(req));
  if (me.user?.id !== OWNER_ID) return Response.json({ error: "owner_only" }, { status: 403, headers });

  try {
    const result = await sendEveryone(Deno.env.get("${LOVABLE_SECRET}"), ${list("admin")});
    return Response.json(result, { headers });
  } catch (err) {
    console.error("YouGrow", err instanceof Error ? err.message : err);
    return Response.json({ error: "not_sent" }, { status: 502, headers });
  }
});`;
}

/** Erasing a person: in the server code that deletes their account, before it does. */
export function lovableDeleteCode(): string {
  return `// Just before this app deletes the account, in the same server code. If it throws, stop: they can try again.
await removePerson(process.env.${LOVABLE_SECRET}, userId); // An older app: Deno.env.get("${LOVABLE_SECRET}")`;
}

/**
 * The waitlist's script in every page's head, on each stack, with the brand's look when one is picked
 * (`css`) and the tag that proves a lovable.app address when there is one. A newer app has no index.html:
 * its root route's `head()` writes the head, and the server sends it with the page, so the tag check
 * finds it there (lovableCode.test.ts).
 */
export function lovableHeadCode(stack: "newer" | "older", o: { script: string; css?: string | null; tag?: { name: string; content: string } }): string {
  if (stack === "older") {
    return [
      ...(o.tag ? [`<meta name="${o.tag.name}" content="${o.tag.content}">`] : []),
      ...(o.css ? [`<link rel="stylesheet" href="${o.css}">`] : []),
      `<script src="${o.script}" defer></script>`,
    ].join("\n");
  }
  return [
    "// Add these to what the root route's head() already gives.",
    "head: () => ({",
    ...(o.tag ? [`  meta: [{ name: "${o.tag.name}", content: "${o.tag.content}" }],`] : []),
    ...(o.css ? [`  links: [{ rel: "stylesheet", href: "${o.css}" }],`] : []),
    `  scripts: [{ src: "${o.script}", defer: true }],`,
    "}),",
  ].join("\n");
}
