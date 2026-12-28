import { V2_LIMITS } from "./v2/contract";

/**
 * Built with Lovable (LOVABLE_CONNECT_ENABLED, Work task 85): the names and code a Lovable app uses to
 * send its users to YouGrow. One place, so the prompt for Lovable's AI and the /developers/lovable guide
 * always show the same files, the same secret name and the same calls.
 *
 * Lovable apps come on two stacks (docs.lovable.dev/features/projects/overview). Newer ones, on TanStack
 * Start, run server code inside the app as server functions. Older ones, on React + Vite, run it as edge
 * functions on the built-in backend. One file says what is sent and is the same on both; a short one per
 * stack finds out on the server who is signed in. Neither takes a person from the call: anyone who knows
 * a function's address can call it. It uses `fetch`, so there is no package to add on either stack.
 */

/** The secret's name in Lovable's Secrets. Lovable refuses names that start with VITE_, SUPABASE_ or LOVABLE_. */
export const LOVABLE_SECRET = "YOUGROW_SECRET";
/** What sends one signed in person: a server function on a newer app, an edge function on an older one. */
export const LOVABLE_FUNCTION = "sendToYouGrow";
export const LOVABLE_EDGE_FUNCTION = "send-to-yougrow";
/** What sends the people the app already has, once, for its owner. */
export const LOVABLE_EVERYONE_FUNCTION = "sendEveryoneToYouGrow";
export const LOVABLE_EVERYONE_EDGE_FUNCTION = "send-everyone-to-yougrow";
/** How a person or Lovable's AI tells the stacks apart: package.json lists this on a newer app. */
export const LOVABLE_NEWER_PACKAGE = "@tanstack/react-start";

/** Sending everyone reads this many people at a time, and stops after this many pages whatever it's given. */
const EVERYONE_PAGE = 500;
const EVERYONE_PAGES = 100;

/** Where each file goes, on each stack. */
export const LOVABLE_FILES = {
  shared: { newer: "src/lib/yougrow.server.ts", older: "supabase/functions/_shared/yougrow.ts" },
  send: { newer: "src/lib/yougrow.functions.ts", older: `supabase/functions/${LOVABLE_EDGE_FUNCTION}/index.ts` },
  everyone: { newer: "src/lib/yougrow.functions.ts", older: `supabase/functions/${LOVABLE_EVERYONE_EDGE_FUNCTION}/index.ts` },
  /** What goes in every page's head: the waitlist's script, and the tag that proves a page address. */
  head: { newer: "src/routes/__root.tsx", older: "index.html" },
} as const;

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
  user_metadata?: { full_name?: string; name?: string } | null;
}

// One person's state, as YouGrow keeps it.
const stateOf = (person: Person) => ({
  signedUpAt: new Date(person.created_at).toISOString(),
  email: person.email,
  firstName: (person.user_metadata?.full_name ?? person.user_metadata?.name ?? "").trim().split(/\\s+/)[0] || null,
  // Only if the app asks for marketing email: "consent" when they ticked it, "none" when they didn't.
  // consent: marketingOk ? "consent" : "none",
  updatedAt: new Date().toISOString(),
});

async function callYouGrow(secret: string | undefined, method: string, path: string, body?: unknown) {
  if (!secret) throw new Error("${LOVABLE_SECRET} is not set");
  const res = await fetch(\`\${ORIGIN}/api/v2/users/\${path}\`, {
    method,
    headers: { authorization: \`Basic \${btoa(\`\${KEY_ID}:\${secret}\`)}\`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(path === "batch" ? 60_000 : 10_000),
  });
  if (!res.ok) throw new Error(\`\${res.status} \${(await res.text()).slice(0, 300)}\`);
  return res;
}

// Sends one person. Never throws, so YouGrow can't break a sign up: the next sign in sends them again.
export async function sendPerson(secret: string | undefined, person: Person): Promise<boolean> {
  if (!person.email) return false; // A guest with no email: no one to write to.
  try {
    await callYouGrow(secret, "PATCH", encodeURIComponent(person.id), stateOf(person));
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
  for (let page = 1; page <= ${EVERYONE_PAGES}; page += 1) {
    const people = await list(page);
    if (!people.length) break;
    // Someone who hasn't confirmed their email yet arrives when they first sign in.
    const users = people.filter((p) => p.email && p.email_confirmed_at).map((p) => ({ userId: p.id, ...stateOf(p) }));
    const calls: Promise<Response>[] = [];
    for (let i = 0; i < users.length; i += ${V2_LIMITS.maxBatch}) {
      calls.push(callYouGrow(secret, "POST", "batch", { users: users.slice(i, i + ${V2_LIMITS.maxBatch}) }));
    }
    for (const res of await Promise.all(calls)) {
      const result = await res.json();
      sent += result.applied;
      failed += result.failed;
    }
  }
  return { sent, failed };
}

// Erases one person. Call it after this app has deleted their account.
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

const edgeHead = (imports: string) => `import { createClient } from "npm:@supabase/supabase-js@2";
import { ${imports} } from "../_shared/yougrow.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const tokenOf = (req: Request) => (req.headers.get("Authorization") ?? "").replace(/^Bearer\\s+/i, "");`;

/** An older app: an edge function, on the built-in backend. */
export function lovableOlderCode(): string {
  return `${edgeHead("sendPerson")}

// Sends the signed in person, and only them: it takes nothing from the call but their own sign in.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!);
  const { data } = await supabase.auth.getUser(tokenOf(req));
  if (!data.user) return Response.json({ error: "sign_in_first" }, { status: 401, headers: CORS });
  return Response.json({ ok: await sendPerson(Deno.env.get("${LOVABLE_SECRET}"), data.user) }, { headers: CORS });
});`;
}

/** The call each function answers with \`{ ok }\`, on each stack. */
export const LOVABLE_CALL = {
  newer: `(await ${LOVABLE_FUNCTION}()).ok`,
  older: `(await supabase.functions.invoke("${LOVABLE_EDGE_FUNCTION}")).data?.ok === true`,
} as const;

/** In the app, once: calls the function after a sign up and at each sign in. The first line is the only one that differs. */
export function lovableSignInCode(): string {
  return `// A newer app:
const send = async () => ${LOVABLE_CALL.newer};
// An older app:
// const send = async () => ${LOVABLE_CALL.older};

// Once, in the component that wraps the whole app.
useEffect(() => {
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (event !== "SIGNED_IN" || !session) return;
    // This event also comes when a browser tab wakes up: once a visit is enough.
    const key = \`yougrow:\${session.user.id}\`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "sent");
    // After this callback has ended: Supabase holds back other calls until then.
    setTimeout(async () => {
      if (!(await send().catch(() => false))) sessionStorage.removeItem(key);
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
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: me } = await admin.auth.getUser(tokenOf(req));
  if (me.user?.id !== OWNER_ID) return Response.json({ error: "owner_only" }, { status: 403, headers: CORS });

  try {
    const result = await sendEveryone(Deno.env.get("${LOVABLE_SECRET}"), ${list("admin")});
    return Response.json(result, { headers: CORS });
  } catch (err) {
    console.error("YouGrow", err instanceof Error ? err.message : err);
    return Response.json({ error: "not_sent" }, { status: 502, headers: CORS });
  }
});`;
}

/** Erasing a person: in the server code that deletes their account. */
export function lovableDeleteCode(): string {
  return `// After the account is deleted in this app, in the same server code:
await removePerson(process.env.${LOVABLE_SECRET}, userId); // An older app: Deno.env.get("${LOVABLE_SECRET}")`;
}

/**
 * The waitlist's script in every page's head, on each stack, with the tag that proves a lovable.app
 * address when there is one. A newer app has no index.html: its root route's `head()` writes the head,
 * and the server sends it with the page, so the tag check finds it there (lovableCode.test.ts).
 */
export function lovableHeadCode(stack: "newer" | "older", o: { script: string; tag?: { name: string; content: string } }): string {
  if (stack === "older") {
    return [...(o.tag ? [`<meta name="${o.tag.name}" content="${o.tag.content}">`] : []), `<script src="${o.script}" defer></script>`].join("\n");
  }
  return [
    "// Add these to what the root route's head() already gives.",
    "head: () => ({",
    ...(o.tag ? [`  meta: [{ name: "${o.tag.name}", content: "${o.tag.content}" }],`] : []),
    `  scripts: [{ src: "${o.script}", defer: true }],`,
    "}),",
  ].join("\n");
}
