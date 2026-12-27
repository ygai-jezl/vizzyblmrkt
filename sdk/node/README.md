# @yougrowai/node

Keep your users' state in YouGrow lifecycle journeys, and verify the requests
YouGrow sends you. Your server tells YouGrow who each user is and how far
they've got: sign-up, onboarding steps, facts, opt-outs. YouGrow decides which
journeys they're in, and what to send them when.

**Full documentation: https://yougrow.ai/developers.** The published package and
https://yougrow.ai/developers are the contract. The source on GitHub isn't: its
main branch can be ahead of what's been released.

> **2026-09-25:** API v1 (`POST /api/v1/events`, HMAC signing) was removed.
> 0.3.0 and later are the client for API v2; 0.1.x only spoke v1, so upgrade to
> keep sending. See [Upgrading from 0.1.x](#upgrading-from-01x).

```sh
npm install @yougrowai/node
```

Node 18 or later, no dependencies. It works with `import` (ESM) and `require`
(CommonJS), e.g. in Cloud Functions compiled to CommonJS:

```js
const { YouGrow } = require("@yougrowai/node");
const { createVerifier, contextResponse } = require("@yougrowai/node/server");
```

Server-side only: your secret must never reach a browser or app bundle. The one
exception is the `work-hook` command, for a person's own computer: see
[Record Claude Code and Antigravity chats in Work](#record-claude-code-and-antigravity-chats-in-work-work-hook).

> Status: 0.x. The HTTP API is versioned (`/api/v2`); the SDK's own API may
> still change before 1.0.

## Quick start

```ts
import { YouGrow } from "@yougrowai/node";

const yg = new YouGrow({
  keyId: process.env.YOUGROW_KEY_ID!,   // from Products → your connection
  secret: process.env.YOUGROW_SECRET!,  // shown once; keep it server-side
  origin: process.env.YOUGROW_ORIGIN,   // optional; defaults to https://yougrow.ai
});

// Check the key (e.g. when you deploy): which connection and environment it's for
const { connection } = await yg.me(); // { name, environment: "production", status: "active", … }

// At sign-up: who they are, and the basis for emailing them
await yg.users.update(user.id, {
  email: user.email,
  firstName: user.firstName,
  timezone: user.timezone,               // IANA, e.g. "Europe/London"
  signedUpAt: user.createdAt.toISOString(),
  consent: "soft_opt_in",                // consent | soft_opt_in | corporate_subscriber | none
});

// As they get going: onboarding steps, facts and traits, in the same kind of update
await yg.users.update(user.id, {
  steps: { create_brand: new Date().toISOString() },
  facts: { competitors_tracked: 3 },
  traits: { plan: "pro" },
});

// They turned lifecycle email off in your product's settings
await yg.users.update(user.id, { subscribed: false });

// Staff, test accounts, invited teammates: never email them
await yg.users.update(user.id, { excluded: { reason: "staff" } });

// They deleted their account: erase them from YouGrow too
await yg.users.delete(user.id);
```

Each call resolves once YouGrow has answered; nothing is sent in the
background. For `userId`, use your own stable user id, not an email address
(which can change).

### A scheduled sync

`users.batch` takes any number of users. It sends them 100 per request, one
request after another, and returns one result for the lot:

```ts
const result = await yg.users.batch(
  accounts.map((a) => ({
    userId: a.id,
    steps: { create_brand: a.brandCreatedAt?.toISOString() ?? null },
    facts: { competitors_tracked: a.competitorCount },
    updatedAt: a.updatedAt.toISOString(),
  })),
);
// { applied: 248, ignored: 1, failed: 1,
//   results: [{ index: 17, userId: "u_42", status: "failed", reason: "invalid", fields: [{ path, message }] }, …] }
```

One bad item never fails the rest. `results` lists only the ignored and failed
items; `index` is the item's position in the array you passed. If any item
fails, one `console.warn` line says how many, with the first few user ids and
reasons (never the data you sent). Pass `{ quiet: true }` to skip that line, or
`{ throwOnItemError: true }` to get a `YouGrowBatchError` instead, carrying the
result as `err.result`, once every item has been sent.

If a request fails outright (a 401, say, or a 5xx that outlasts the retries),
`users.batch` rejects there. The requests before it were applied, and sending
the whole batch again is harmless. Requests are also kept under the API's
512 KB body limit; an item too big for any request fails as `body_too_large`.

### Events (optional)

Journeys run on state, so events are optional. Use them for milestones worth
branching on:

```ts
await yg.events.track(user.id, "report.exported", {
  properties: { format: "pdf" },                  // optional, up to 4 KB
  occurredAt: new Date().toISOString(),           // optional
  idempotencyKey: `report.exported:${report.id}`, // optional: the same key is recorded once
});
// { recorded: true, duplicate: false }
```

Event names are lower-case and dotted. The user must exist first: an event for
a user YouGrow hasn't seen rejects with a 404 (`not_found`). Without an
`idempotencyKey`, the SDK sends a random one per call, so its own retries never
record an event twice. A key that was already recorded resolves
`{ recorded: false, duplicate: true }`. The v1 lifecycle events (`user.signed_up`,
`onboarding.step_completed`, …) are state now, and sending one is refused
(400); see [Upgrading from 0.1.x](#upgrading-from-01x).

### Sign-ups from your own site

A sign-up box on your own site adds people to a launch with that launch's **site
key** (`ygl_…`, made on the launch's **Page & widget** tab under **Your own
form**), not a product key. YouGrow
emails them a confirmation, and they join once they press Confirm:

```ts
const site = new YouGrow({ keyId: process.env.YOUGROW_SITE_KEY_ID!, secret: process.env.YOUGROW_SITE_SECRET! });
await site.signups.add({
  email: form.email,
  source: "blog/pricing",   // optional: where on your site
  consentVersion: "4",      // optional: the version of the words your form showed
});
// { status: "confirmation_sent" }, or already_confirmed, or not_sent with a reason
```

`consentVersion` is the version of the words your form showed, as **Settings ›
Sending › What people agree to** lists it (`4`, or `d1.newsletter` for
YouGrow's own words). Copy those words onto your form and send their version:
once the person confirms, their proof shows the words they saw. It is optional
and never a reason to refuse a sign-up. Without it the proof says your own form
didn't send its words; a version YouGrow doesn't have is kept as you sent it,
and the proof says YouGrow doesn't have those words. It is kept only while the
YouGrow you send to has What people agree to turned on. `signups.add` with
`consentVersion` needs a YouGrow that knows the field: an older one answers 400
(`invalid`, naming `consentVersion`), so leave it out until yours has it.

## How an update merges

`users.update` sends the user's state as a JSON Merge Patch (RFC 7396):

- Fields you send replace YouGrow's; fields you leave out stay as they are.
- `null` clears a field: `{ lastName: null }`.
- `steps`, `facts` and `traits` merge key by key. `{ steps: { invite_team: "…" } }`
  adds that step and keeps the others; `{ traits: { plan: null } }` removes
  just `plan`.
- A step's value is when it was done (`null`: not done). Timestamps are ISO 8601
  with a zone (`Z` or `+01:00`), e.g. from `toISOString()`.
- `email`, `firstName`, `lastName`, `timezone` and `locale` are fields of their
  own, never traits. An invalid one doesn't sink the update: the rest applies,
  that field keeps its stored value, and the result lists it in
  `ignoredFields`. Anything else invalid, including an unknown field, is
  refused (400), so a typo can't be silently dropped.
- Up to 50 steps, 50 facts and 50 traits per user. Step ids are lower-case
  letters, digits, `_` and `-`; trait keys start with a letter.

### Several workspaces, brands or projects

When a person can have several of something, send them as `entities`, by your
own id. Each has a `kind` (your word for it; required the first time), a
`name`, the `parentId` it sits inside, the person's `role` (`owner`, `member` or
`invited`), and its own `steps` and `facts`. Each merges like the user, and
`null` removes one:

```ts
await yg.users.update(user.id, {
  entities: {
    brand_123: { kind: "brand", name: "Acme", role: "owner", steps: { run_audit: audit.finishedAt } },
    brand_456: null, // deleted in your product
  },
});
await yg.events.track(user.id, "audit.completed", { entityId: "brand_123" });
```

Journeys choose which of them each email is about, so send them all rather than
picking one. Up to 50 per user.

A user YouGrow hasn't seen is created by their first update.
`users.get(userId)` returns the state as YouGrow holds it, plus what YouGrow
decided: journey `enrolments`, and `optOuts` (unsubscribes made in YouGrow's
emails, which hold until the person lifts them; the API can't). It returns
`null` for a user YouGrow doesn't know.

## Stale writes

Set `updatedAt` to when you read the state you're sending. YouGrow ignores a
write older than the newest one it applied, so a slow retry or an out-of-order
job can't overwrite fresher state:

```ts
const r = await yg.users.update(user.id, { traits: { plan: user.plan }, updatedAt: user.updatedAt.toISOString() });
if (!r.applied) console.info(r.reason); // "stale_write" (with storedUpdatedAt) or "deleted_later"
```

An ignored write isn't an error: the call resolves with `applied: false` (in a
batch, the item is `ignored`). Writes without `updatedAt` always apply.

`users.delete` erases the user and their history. It always succeeds, even for
a user YouGrow never saw, so it's safe to repeat. A later write whose
`updatedAt` is from before the deletion is ignored (`deleted_later`); any other
write starts a fresh person, so stop sending a user once you've deleted them.

## Errors, retries and timeouts

Every method returns a promise; await it.

- A request that takes more than 10 s is abandoned. Timeouts, network errors,
  429 and 5xx are retried (3 times by default) with jittered backoff, waiting
  at most 5 s between tries; a 429's `Retry-After` is honoured up to that cap.
  Retries are safe: updates and deletes are idempotent, and events carry an
  idempotency key.
- Any other error status rejects straight away with a `YouGrowError`: `status`,
  `code` (the API's `error`, e.g. `invalid`, `unauthorized`, `body_too_large`),
  `fields` for a 400, and a message such as
  `YouGrow API 400 invalid: traits.plan: …`. A 429 or 5xx that outlasts the
  retries rejects the same way, and so does a network failure or timeout
  (`status` 0, `code` `network_error` or `timeout`, the original error as
  `cause`).
- `err.retryable` says whether trying again later may work: true for a 429, a
  5xx, a timeout or a network failure. In a queue worker, or a trigger with
  retries on, rethrow those so the work is redelivered, and log the rest: a
  400 won't succeed as it is. Every write is safe to repeat.
- A user id the API can't take (empty, over 256 characters, `"batch"`, `"."`
  or `".."`) rejects with a `TypeError` before anything is sent.

```ts
import { YouGrowError } from "@yougrowai/node";

try {
  await yg.users.update(user.id, patch);
} catch (err) {
  if (err instanceof YouGrowError && err.retryable) throw err; // 429, 5xx, timeout, network: let it be retried
  if (err instanceof YouGrowError) console.error(err.message, err.fields); // e.g. a 400: [{ path, message }]; fix it
  else throw err;
}
```

| Option | Default | |
|---|---|---|
| `origin` | `https://yougrow.ai` | YouGrow's origin. Set it (e.g. from `YOUGROW_ORIGIN`) when you're connected to another YouGrow instance, such as staging or a self-hosted one. |
| `timeoutMs` | `10000` | Abandon a request after this long; it's retried like a network error. |
| `maxRetries` | `3` | Retries per request for network errors, timeouts, 429 and 5xx. |
| `maxRetryWaitMs` | `5000` | The longest wait between retries. `Retry-After` is honoured up to this. |
| `fetch` | global `fetch` | A custom fetch (tests, proxies). |

A request that keeps failing takes at most `(maxRetries + 1) × timeoutMs`, plus
the waits between retries. For a function with a short time limit, lower
`timeoutMs` or `maxRetries`. If a large sync is rate-limited (429), raise
`maxRetryWaitMs` (e.g. to `60000`) so its retries wait for the limit to reset.

## Serverless

Every call is awaited: nothing is queued, nothing is sent in the background,
and there's nothing to flush or close. Once the promise resolves, YouGrow has
the update, so your function can return straight after:

```ts
const yg = new YouGrow({ keyId: process.env.YOUGROW_KEY_ID!, secret: process.env.YOUGROW_SECRET! }); // once, outside the handler

export const onSignup = functions.auth.user().onCreate(async (user) => {
  await yg.users.update(user.uid, {
    email: user.email ?? null,
    signedUpAt: new Date(user.metadata.creationTime).toISOString(),
  });
});
```

## Runtimes

Node 18 or later, as ESM or CommonJS. Edge runtimes (Vercel Edge Functions,
Next.js edge routes and middleware, Cloudflare Workers) aren't supported yet,
because the SDK uses `node:crypto`. Use a Node runtime route or function.

## Verify YouGrow's requests

YouGrow calls your server too: your context endpoint, just before it emails
someone, and your webhook endpoint. Every such request carries
`Authorization: Bearer <JWT>`, signed with **YouGrow's** private key. You
verify it against YouGrow's published public keys. Your secret isn't involved,
so nothing you store can be used to forge a request from YouGrow.

### Answer context requests

Before an email, YouGrow sends your context endpoint a `POST` about one user:

```ts
import { createVerifier, contextResponse } from "@yougrowai/node/server";

// Once, at startup. keyId is the token's audience: tokens for other connections fail.
const verifier = createVerifier({
  keyId: process.env.YOUGROW_KEY_ID!,
  origin: process.env.YOUGROW_ORIGIN, // optional; the same value as the client's
});

app.post("/yougrow/context", express.raw({ type: "application/json" }), async (req, res) => {
  // Verify the RAW body (here a Buffer) before parsing it.
  const v = await verifier.verify({ headers: req.headers, rawBody: req.body, direction: "context" });
  if (!v.ok) return res.status(401).end();

  // entity is { id, kind } when the email is about one of the user's entities
  // (a workspace, a project…): answer for that one. Otherwise it's absent.
  const { userId, entity } = JSON.parse(req.body.toString("utf8"));
  const u = await loadOnboardingState(userId, entity);
  res.type("json").send(
    contextResponse({
      steps: u.steps, // [{ id, label, done, url }]
      nextStep: u.nextStep,
      facts: [{ id: "sov", label: "Share of voice", value: 12, unit: "%" }],
      insights: [{ id: "sov", sentence: "Across 4 AI engines you appear in 12% of answers.", factIds: ["sov"] }],
      // exit: { reason: "staff" } stops lifecycle email for this user
    }),
  );
});
```

`verify` takes the body exactly as received, as a string or a Buffer (e.g.
`req.rawBody` in Firebase Cloud Functions), never re-serialised JSON. Plain
header objects match in any case (e.g. API Gateway's `event.headers`). How to
read the raw body in each framework: https://yougrow.ai/developers/security.

The verifier fetches `<origin>/.well-known/jwks.json` once. It caches the keys
for as long as their `Cache-Control` allows, and refetches early when a token
names a key it hasn't seen. That means YouGrow can rotate its keys without any
change on your side.

Numbers about the user appear only in your facts and insight sentences. YouGrow
never invents them.

### Webhooks

YouGrow tells your webhook endpoint about changes to mirror. Verify each request
with `verifier.verify({ …, direction: "webhook" })`, then read the body as a
`WebhookEvent` (a type from `@yougrowai/node/server`):

- `email_preferences.updated`: the person unsubscribed from one of YouGrow's
  emails (`data.scope` is `all` or `category`).
- `email.suppressed`: YouGrow stopped emailing them, because their address
  hard-bounced (`data.reason` `hard_bounce`) or they reported an email as spam
  (`complaint`).
- `connection.test`: the Test webhook button.

Reply 2xx to any type you don't handle. Webhook ids (`jti` in the token, `id` in
the body) are unique and the same on every retry, so you can drop duplicates.
API writes never trigger a webhook, so echoing a change back can't loop.

## Without the SDK

**The API** is HTTPS and JSON, with HTTP Basic auth: your key id as the
username, your secret as the password.

```sh
curl -X PATCH "https://yougrow.ai/api/v2/users/u_123" \
  -u "$YOUGROW_KEY_ID:$YOUGROW_SECRET" \
  -H "content-type: application/json" \
  -d '{"email":"alex@example.com","signedUpAt":"2026-09-25T10:00:00Z","consent":"soft_opt_in"}'
```

`PATCH`, `GET` and `DELETE /api/v2/users/{userId}` (URL-encode the id),
`POST /api/v2/users/batch` with `{ "users": [{ "userId": "…", …patch }] }`
(1–100 users), and `POST /api/v2/users/{userId}/events`. The full reference is
at https://yougrow.ai/developers.

**Requests YouGrow sends you** carry a JWT. Use any JWT library, then check:

1. `alg` is `ES256` (reject anything else, including `none`). Verify the
   signature with the key from `<origin>/.well-known/jwks.json` whose `kid`
   matches. Cache that file per its `Cache-Control`.
2. `iss` is YouGrow's origin (`https://yougrow.ai` unless you're connected to
   another instance), and `aud` is your key id.
3. `dir` is `context` or `webhook`, matching the endpoint that received it.
4. `exp` hasn't passed, allowing about 60 s of clock skew. `exp − iat` is at
   most 300.
5. `body_sha256` is the base64url SHA-256 of the raw body you received.

`test/vectors.json` (included in this package) holds reference tokens for
checking your own verifier.

## Record Claude Code and Antigravity chats in Work (`work-hook`)

The one part of this package for a person's own computer rather than a server.
`work-hook` records each Claude Code chat as a coding session in YouGrow Work,
through that person's Work key: the task it worked on, the repo and branch, its
commits, its compaction summaries and, where the organisation keeps them, its
transcript. The next chat on the task starts with the last one's closing note.

Make a key on **Work keys** in YouGrow (Claude Code, Read and write back, with
Record coding sessions ticked), then run these in your own terminal, with your
copy's address in place of `https://app.hearth.example`:

```sh
(
printf 'Paste your Work key, then press Enter: '
read -rs YOUGROW_WORK_KEY
echo
export YOUGROW_WORK_KEY
npx -y @yougrowai/node@0.8.0 work-hook install https://app.hearth.example
)
```

Paste the lines as one block. When it asks for your Work key, paste the key and
press Enter: nothing shows as you paste, and your shell history keeps only the
variable's name. The key stays inside the block and is gone from the terminal
when it ends. `install`:

- checks the key with your copy of YouGrow, shows what it will change and asks
  first (`--yes` skips the question);
- copies the hook to `~/.yougrow/`, so no chat waits on npx or the network to
  start;
- saves the key in macOS Keychain, in the Secret Service on Linux (through
  `secret-tool`), or else in `~/.yougrow/work-key`, readable only by you
  (`--key-store file` picks the file);
- adds nine hooks to your own `~/.claude/settings.json`, beside the hooks you
  have, after a dated backup of the file. It never writes a project's
  `.claude/settings.json`, which is often committed, and never Claude Code's
  `env` settings, where every command an agent runs would hold the key.

Claude Code picks the hooks up by itself, in every folder you trust.

| Claude Code event | What the hook does |
|---|---|
| `SessionStart` (waits up to 10 seconds) | Starts or finds the session. Prints the lines Work answers, which Claude Code adds to the chat before the first prompt |
| `Stop` (in the background) | At most once a minute: the turns, the new commits, the chat's name when it changed, and that it waits for you. Then the transcript's new lines, in parts |
| `PreCompact` (waits up to 5 seconds) | Prints the session's facts, so the summary keeps the task, branch and pull request. Sends nothing |
| `PostCompact` (in the background) | Claude Code's summary, after the scan |
| `SessionEnd` (waits up to 5 seconds) | The end and its reason. Anything left to send goes in the background, or with the next start |
| `UserPromptSubmit` (in the background) | That the chat is working. Prints nothing, and a process of its own sends it |
| `Notification` (in the background) | For three types only: waiting for you (`idle_prompt`), or needs you for a permission (`permission_prompt`) or a question (`elicitation_dialog`) |
| `StopFailure` (in the background) | That the turn stopped on an error |
| `PreToolUse` (waits up to 5 seconds) | For Work's own tools only (`mcp__yougrow-work__…`), from 0.8.0: adds this chat's session to a call that names none, so it lands on the right chat when several are open. The same call sent again within 10 minutes goes as the agent made it, in case Work refused the session. Changes nothing else in the call, sends nothing, and leaves the permission to your own settings |

**What leaves your computer:** Claude Code's session id, the model, the chat's
name, what it is doing now (working, waiting, needs you, or stopped on an
error, as that word alone: a status never carries a prompt or a notification's
text), the repo as `owner/name` (never its address), the branch, commit ids and
their first lines, the folder's own name (never its path), the summaries and,
when transcripts are on, the conversation: messages, tool calls and tool
results. Claude Code's own bookkeeping lines, thinking signatures, images and
subagents' own files stay on your computer.

**The chat's name** is the one Claude Code gives the chat, or yours from
`/rename`, read from the end of the chat's transcript file on your computer.
It goes on every key, whether or not transcripts are kept: with the start
when the chat already has one, and with a stop whenever it changes. A name you
gave with `/rename` sticks until you rename the chat again.

**The scan:** before anything is sent, the hook replaces what it recognises with
a label such as `[removed: API key]`: private keys, Work keys and tokens of known
shapes, `Authorization` headers and passwords in addresses, random values given
to names ending in `KEY`, `SECRET`, `TOKEN` or `PASSWORD`, the contents of secret
files an agent read (`.env.local`, key files), email addresses outside example
domains, phone numbers, card and bank numbers, and images. Work scans
everything again before it keeps it. A scan finds only the shapes it knows, so a
secret of a new shape or a person's name can still get through.

**It never stops a chat:** whatever fails, it exits 0 and a call to
Work's tools goes on as the agent made it. It prints nothing about a failure, except
one line at start when Work isn't recording, such as "Work isn't recording this
chat: the Work key on this computer was revoked. Make a new one on Work keys."

To update the hook, run the `install` line again: without `YOUGROW_WORK_KEY` in
the terminal, it uses the key it saved for that copy, so no new key is needed.
To take it out, with its key and its
files: `npx -y @yougrowai/node@0.8.0 work-hook uninstall`. Sessions already in
Work stay there.

### Cloud sessions

Your own settings don't reach Claude Code on the web, so a team that wants its
cloud sessions recorded commits the hooks to its repo's `.claude/settings.json`.
`npx -y @yougrowai/node@0.8.0 work-hook entries --cloud` prints them. They hold
no key and run `work-hook run <event>`, which does nothing unless
`YOUGROW_WORK_URL` is set on the cloud environment. Give the environment the
key as a network secret for your copy's host, so the session never holds it.
On a computer where the hook is installed, `work-hook run` does nothing, so no
chat is recorded twice.

### Antigravity conversations

From 0.7.0, `work-hook` records Antigravity conversations too, through the
YouGrow plugin for Antigravity. Make an Antigravity key with Work ticked and
recording on, on **Work keys** or from **Build in Antigravity**. Its lines are
one block: they install the plugin, add YouGrow's two servers with
`agy mcp add`, and end with `--for antigravity`:

```sh
npx -y @yougrowai/node@0.8.0 work-hook install https://app.hearth.example --for antigravity
```

- It checks the key is an Antigravity key, asks first, and saves it apart from
  any Claude Code key: under its own keychain service, `yougrow-work-antigravity`,
  or in `~/.yougrow/work-key.antigravity`, with its own
  `~/.yougrow/work-hook.antigravity.json`.
- It changes no settings file. The plugin's `hooks.json` runs
  `work-hook antigravity start` on `SessionStart` and `work-hook antigravity stop`
  on `Stop`, through the launcher in `~/.yougrow`; without this install they
  print `{}` and send nothing.
- A start sends what a Claude Code start sends, from the conversation's first
  workspace folder. Each `Stop` with the agent fully idle sends a stop, with the
  turns and the new commits, then an end, so the session waits for its person:
  Antigravity has no `SessionEnd`. A subagent's conversation sends nothing.
- No transcript, summary, chat name or status: Antigravity's transcript format
  isn't documented, and it runs no hook when its person writes again. Every
  event prints exactly one JSON object, as Antigravity reads hook output
  strictly.

To take it out, with its key: `npx -y @yougrowai/node@0.8.0 work-hook uninstall --for antigravity`.
Each uninstall keeps the launcher while the other app's hook still uses it.

## Upgrading from 0.7.0

- `work-hook` adds a hook, `PreToolUse`, for Work's own tools only: a call that
  names no session gets this chat's, so it lands on the right chat when several
  are open.
- The scan removes Sign in with YouGrow tokens too.
- Run the `install` line again to update the hook: it replaces its own entries
  and uses the key it saved. Nothing else changed.

## Upgrading from 0.6.2

- New: `work-hook install --for antigravity` and `work-hook antigravity <start|stop>`,
  for Antigravity conversations. Claude Code's hook works as before; running
  its `install` line again updates it.

## Upgrading from 0.6.0

- `work-hook` sends the chat's name, from the end of its transcript, with a
  stop whenever it changes, so Work names each coding session after its chat.
- It adds three hooks, `UserPromptSubmit`, `Notification` and `StopFailure`,
  and sends what the chat is doing now when that changes, so Work shows it.
- Run the `install` line again to update the hook: it replaces its own
  entries. Nothing else changed.

## Upgrading from 0.5

- New: the `work-hook` command, for a person's own computer. The client and
  `@yougrowai/node/server` are unchanged.

## Upgrading from 0.4

- New: `entities` in `users.update` and on the state it returns, `entityId` on
  `events.track`, and `entityId` on enrolments from `users.get`. Nothing
  existing changed.

## Upgrading from 0.3

- A network failure or timeout that outlasts the retries now rejects with a
  `YouGrowError` (`status` 0, `code` `network_error` or `timeout`) instead of
  the raw error, which is its `cause`.
- New: `yg.me()`, `err.retryable`, `ignoredFields` on update results (and
  `fields_ignored` in batch results), and the `WebhookEvent` type.

## Upgrading from 0.1.x

| 0.1.x (API v1) | 0.3.0 and later (API v2) |
|---|---|
| `identify({ userId, traits, consent })` | `users.update(userId, { email, firstName, …, consent, traits })`: profile fields are top-level, and `consent` is the basis itself, e.g. `"soft_opt_in"` |
| `track({ event: "user.signed_up" })` | `signedUpAt` in `users.update` |
| `stepCompleted(userId, step)`, `onboarding.completed` | `steps: { [step]: doneAt }` in `users.update` |
| `email_preferences.updated` | `subscribed` in `users.update` |
| `user.deleted` | `users.delete(userId)` |
| Any other `track()` | `events.track(userId, event, { properties })` |
| `flush()`, `close()`, `flushAt`, `flushIntervalMs`, `onError` | Gone with the queue: every method is awaited, and rejects if it fails |
| `sign`, `HEADERS`, `endpoint` | Gone: requests use HTTP Basic auth, to paths under `origin` |

`@yougrowai/node/server` (`createVerifier`, `contextResponse`) is unchanged.

## Credentials

Create a connection in YouGrow (**Products → Connect a product**) to get a key
id and a secret. Store them in your server's environment or secret manager as
`YOUGROW_KEY_ID` and `YOUGROW_SECRET`. Use a separate connection, with its own
key and secret, for each environment (e.g. staging and production).

If your connection is on a YouGrow instance other than https://yougrow.ai (e.g.
a staging or self-hosted one), also set `YOUGROW_ORIGIN` to its origin, and
pass it as `origin` to both `new YouGrow()` and `createVerifier()`.
