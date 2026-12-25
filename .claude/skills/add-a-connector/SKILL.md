---
name: add-a-connector
description: Add a YouGrow data connector the one way every connector is added. Choose how it connects (the vendor's own MCP server first, else an API token, else OAuth), write its data only manifest, give every number a meaning, declare its uses, say what it shares in plain words, add its mark, its learning registry lines, its help words, a check:instance allow entry when its host needs one, and the tests. Use it whenever someone wants to connect a new tool or vendor, add or change a stream, or change what a connector reads.
---

# Add a connector

Connectors are data (ADR-0019 in `docs/DECISIONS.md`). Every connector is one manifest in
`src/lib/connectors/manifests/`, checked by `src/lib/connectors/manifest.ts`, and features read
kinds of data through `readByUse` (`src/lib/connectors/byUse.ts`), never a vendor. Work through
the list in order, behind a switch, as one pull request against `dev`. Read ADR-0011, ADR-0012
and ADR-0019 first if you haven't.

## 1. Choose how it connects

In this order:

1. **MCP**, when the vendor runs a remote MCP server over Streamable HTTP. The connector is data
   only: `connect: [{ method: "mcp", ... }]`, and the one engine in `src/lib/connectors/mcp/` runs
   every stream from the manifest. You write no handler code. A key is pasted as one sealed field
   (`auth.kind: "bearer"`), or the brand signs in at the vendor (`auth.kind: "oauth"`, below).
2. **API token** (`token_fields`), when there is no MCP server, or when its server takes only a
   person's login and the API has a key that can be limited to reading (ADR-0053). Its code is hooks in
   `src/lib/connectors/handlers/<connector>.ts`, named `<connector>.<name>` and listed in
   `src/lib/connectors/handlers/index.ts`. Calls go through `connectorFetch` only. A vendor that takes
   the key as a Basic sign in's user name sets `auth.scheme: "Basic"`. A key that names its own
   account leaves `account` out, and the verify hook gives the account.
3. **OAuth** (`oauth_pkce`, Google only today) or share access (Google only).

### A sign in to an MCP server

When the vendor's MCP server takes a sign in rather than a key, use `auth.kind: "oauth"` (ADR-0046
in `docs/DECISIONS.md`). It is offered only while `CONNECTOR_MCP_OAUTH_ENABLED` is on, which needs
`CONNECTOR_MCP_ENABLED` too, and while the copy has a sign in address (`isSignInOriginAvailable` in
`src/lib/connectors/google.ts`): `CONNECTORS_OAUTH_ORIGIN` set in production, where without it Sign
in isn't offered; a local run uses the request's own origin. With a made-up vendor:

```ts
auth: {
  kind: "oauth",
  scopes: ["read"],                                    // [] asks for the server's own
  issuer: "https://auth.acme.example",                 // required pin
  client: {                                            // optional: a client registered ahead
    idEnv: "CONNECTOR_ACME_OAUTH_CLIENT_ID",
    secretEnv: "CONNECTOR_ACME_OAUTH_CLIENT_SECRET",
    issuer: "https://auth.acme.example",
  },
  accounts: { tool: "list_companies", rows: "companies", id: "id", label: "name", noun: "company" },
  remove: "In Acme, open Settings, then Apps, and remove YouGrow.",
},
```

- `scopes`: each one needs a shares line naming it in `needs`, as a permission does.
- `issuer`: required. The server's protected resource metadata must name exactly this
  authorization server, or the sign in stops, so an MCP server can't send the sign in on to
  another vendor's. Take it from the vendor's docs or its metadata, never a guess. YouGrow names
  itself "YouGrow for <connector name>" on the vendor's consent screen.
- `client`: leave it out and YouGrow signs in with its client metadata document when the server
  takes one, else registers on the spot. A client registered ahead at the vendor names its env
  variables exactly `CONNECTOR_<ID>_OAUTH_CLIENT_ID` and `CONNECTOR_<ID>_OAUTH_CLIENT_SECRET` (the
  id in capitals, `-` as `_`), and `client.issuer` is the server it was registered with. It is
  used only at that issuer. The secret lives in Secret Manager, named in a deployment's own
  `apphosting.<env>.yaml`, never in this repo.
- `accounts`: when one sign in can read several accounts, the tool that lists them, with
  `hooks.accounts: "mcp.accounts"`. The brand picks one, and `noun` is what the screens call it
  (`account` when left out). Every stream's `mcp.fill` then fills `account`, a stream can't
  have `detail`, and `verify` can't name a `currency`: those calls can't name the account picked.
  `verify` can't name an `account` either: the account comes from the accounts tool. When the tool
  lists other kinds of account too, and marks the ones the connector reads by a prefix on the id,
  `idPrefix` keeps only those, each without the prefix, as the vendor's tools take them. `cap`
  is the most the tool lists unasked (the rest only by a search): the picker then says some may be
  missing, and a saved account missing from that list isn't taken as gone.
- Only the person who signed in lists or picks the accounts: the list is everything their login sees.
- `accountEcho` names where each read's result says which account it answered for, for a vendor
  that finds an account by name as well as id: a read for another is refused (account_refused).
- `verify.stream` names one of the connector's own streams (no days, page or id) read once on
  Check now and on a pick, so a login that can't read it is caught there.
- `remove`: one sentence on where the brand removes YouGrow at the vendor, shown on Disconnect.
- A connector that signs in to its MCP server lists that method alone: never beside `oauth_pkce`
  (Sign in with Google), since the start route chooses the sign in by connector.
- Each connector has its own callback, `/api/admin/connectors/mcp-callback/<id>`, and its own
  client metadata document, `/api/connectors/oauth/client/<id>`, which lists only that callback.
  When you register a client ahead at the vendor, give it that callback on the copy's own address
  (`CONNECTORS_OAUTH_ORIGIN`).
- Test it against `fakeOAuthServer` in `src/lib/connectors/testing/oauthServer.ts`, as
  `src/lib/connectors/oauth/oauth.test.ts` does.

## 2. Read the vendor's tools first

Take tool names, argument names and result shapes from the vendor's own docs or its `tools/list`,
never from a guess. Write down which tools only read. A connector only reads: never call a tool
that writes, sends anything or spends the brand's credits, and say so in a `never` shares line.

## 3. Write the manifest

`src/lib/connectors/manifests/<id>.ts`, added to `MANIFESTS` in
`src/lib/connectors/manifests/index.ts`. Pure data: no functions, no imports beyond types. An MCP
connector, with a made-up vendor:

```ts
connect: [{
  method: "mcp",
  url: "https://mcp.acme.example/v1/mcp",           // its host goes in api.hosts
  auth: { kind: "bearer", field: { key: "apiKey", label: "API key", secret: true, pattern: "^acme_[A-Za-z0-9]+$", minLength: 20, maxLength: 200 } },
  verify: { tool: "who_am_i", account: "site", label: "name" }, // the account the key reads
  permissions: ["read:stats"],                       // each needs a shares line
  steps: ["In Acme, open Settings, then API Keys.", "Make a key that can only read, then paste it here."],
}],
verify: { method: "POST", url: "https://mcp.acme.example/v1/mcp", hook: "mcp.verify" },
hooks: { live: "mcp.live", collect: "mcp.collect" }, // collect only with a collected stream
produces: [{
  stream: "daily", keys: ["day"], measures: ["acmeVisits"], joins: { day: "day" }, liveBy: ["day"], /* ... */
  mcp: {
    tool: "history",
    args: { status: "active" },                        // fixed arguments
    fill: { startDate: "from", endDate: "to", limit: "limit" }, // filled on each read
    rows: "data", more: "pagination.hasMore",          // paths into the result
    keys: { day: "date" }, measures: { acmeVisits: "visits" },
  },
}],
```

- Paths are names joined by dots, or `$` for the value itself. A number's path that names a list
  counts its items. Fills: `from`, `to`, `fromTime`, `toTime`, `limit`, `account`, `page`,
  `pageUrl` and `id`; a stream whose call takes a page lists `page` in `liveFilters` and is read for
  one page only, and one that takes an `id` lists `id` and is read for that one thing only.
- A list in pages names its `cursor` (the argument it sends, the path to the next one, at most 10
  pages); it then lists up to 500 rows a read. `oneRow` reads an object as one row. `detail` makes
  one more call per row for numbers the list lacks, at most 20 a read, the newest per `latestPer`.
  `without` leaves out rows with a value at a path, so sub items a top row already counts (a sub
  plan whose shares come from its parent) aren't added twice.
- Besides numbers, a stream can be `records` (the tool's own things, no numbers) or `events` (rows
  that name one person by email and say when, in `at`). A stream with a key that joins on `person`
  is `personal`, with a `personal` shares line: it is offered only while
  `CONNECTOR_PERSONAL_DATA_ENABLED` is on, and its emails are matched to the brand's own people on
  the server (`src/lib/connectors/people.ts`), so no email leaves. Vizzy's generic reads take
  numbers only.
- `toolErrors` says where a refusing tool names its reason, and which reasons mean a plan without
  the API (with `planNeeded`), a refused key, slow down, an item that isn't there, or a role at the
  vendor that can't see one read (`role`, which leaves the connection well, and which a connector
  that collects can't list). `account` lists reasons that mean the account itself can't be read,
  and `accountField` where a refusal names its argument, which arguments carry the account and
  which reasons there (not found, say) are about the account, never the argument's shape: both are
  account_refused, which needs attention. With `accountEcho`, an answer that names no account is
  account_unconfirmed and isn't shown. When the vendor's docs don't settle where the
  reason is, `code` lists up to three paths, tried in order.
- An MCP stream is collected by day only, one row of totals a day, and at most one stream is
  collected. A day the tool doesn't list is kept with no numbers, never as zero.
- The schema refuses an MCP connector with hooks of its own, a server off its hosts, a stream with
  no `mcp` block, or a key or number with no place in a row.

## 4. Every number a meaning

Each measure is a key in `src/lib/metrics/meanings.ts`, namespaced by what it is (`cfVisits`,
`aiShareOfVoice`), in its group, with a plain definition, grain, unit and source. A number that
isn't a count (a share, a rank, a score) says so in its unit, so collected totals never add it up.
Each new meaning is claimed by an ontology type in `src/lib/ontology/registry.ts`:
`data_connection` for live reads (`read_connected_live`), `metric_snapshot` too for a collected
one (`get_connected_numbers`).

## 5. Its uses

`uses` names the kinds of data it gives, from `USES` in `src/lib/connectors/manifest.ts`
(`vizzy.read`, `signals.search`, `signals.traffic`, `signals.bots`, `signals.ai_answers`). A
feature asks `readByUse(ctx, use, { measures, by, period })` and gets rows by shared key and
meaning, from connections that feed planning only. A feature that needs numbers several streams
give adds `across: true`: each number's first stream is read, all of one connection's in one read
(one MCP session, one outcome on its health), so count a whole read's requests against
`api.limits`. Add a use when a new kind of data needs one; never import a manifest into a feature.

A tool that finds investors declares `investors.find` and one stream of `firms` with a `find` block
(ADR-0051): its filters, the most firms a search gives and where each thing is in a row.
`src/lib/connectors/manifests/fundMomentum.ts` is the model. When its keys come in kinds and one
charges for each search, refuse that kind with `verify.keyKind`.

## 6. What it shares, in plain words

Every permission or scope has a shares line naming it in `needs`, and at least one `never` line
says what it never reads or writes. The words follow `src/lib/content/writingRules.ts`: no em
dashes, en dashes or spaced hyphens as punctuation, none of the `AI_TELLS`. The manifest test
checks every string.

## 7. Its switch

Use the `add-a-switch` skill. `CONNECTOR_<NAME>_ENABLED`, read in `src/lib/connectors/flags.ts`
(the core and its own switch), listed in `CONNECTOR_SWITCHES` in
`src/lib/connectors/registry.ts`, in the Connectors group of the switch list
(`src/lib/switches/switches.json`), and in `KEPT_OFF` in `scripts/selfhost/spec.mjs`. An MCP connector is offered
only while `CONNECTOR_MCP_ENABLED` is on too: the registry checks it for the method.

## 8. Its mark

The owner's own mark, never one drawn for YouGrow. Take it from the owner's own servers: the icon
their site names (`<link rel="icon">` or `apple-touch-icon`), their app icon, or their press kit.
Ask before downloading it, and say the file, where it comes from and its size.

- A square svg or png in `public/marks/connectors/<id>/`, named by the manifest's `icon` with its
  owner. Scale a big file down (128 by 128 is usual, at least 64) without recolouring or reshaping.
- A row in `public/marks/NOTICE.md` with its owner, the https address it came from and its SHA-256.
- `src/lib/connectors/marks.test.ts` checks the file is there, safe, listed and unchanged, that it
  came from an https address, and that the owner is one it knows (add a new owner there).
- Every connector ships with its owner's own mark, in the same pull request: `marks.test.ts` fails on a
  manifest with no `icon`. The two letters (`initials`) are only a fallback, never the end state.
- Built from the vendor's docs and not yet tried with a real account (its API needs a paid plan, say)?
  Add a `beta` line saying so, one sentence. Browse and Connected show a Beta tag, its Listing the tag
  and the line, and the help page the line. Take the line out once a real account has been tried.

## 9. The learning registry

A connector that only reads numbers adds no line. A rule that picks something from its numbers
(a detection rule, a match) gets a `RULE_DECISIONS` entry and its line in
`src/lib/loops/registry.ts` (`gap`, `none` or `own`, with a plain reason, as the
`build-a-feature` skill says), and its key in the `madeBy` of the ontology type that keeps what
it makes.

## 10. Its help words

`src/components/help/pages/connected-data.tsx` renders every manifest's steps, shares, numbers
and Disconnect words through `src/lib/connectors/helpText.ts`, so check they read well there. Add
what the page writes by hand: a Before you start line, and any message of the tool's own in If you
see this. `src/lib/help/help.test.ts` checks quoted messages are the app's.

## 11. check:instance

If the vendor's host is one of the names `scripts/lib/instance-values.mjs` lists, add one entry
for the manifest file to `scripts/instance-values.allow`, with the reason "a vendor connector's
own API host". Tests are allowed already. No other file names the host: read it from the manifest.

## 12. Tests

- A test file beside the manifest: it parses, its server's host is in `api.hosts`, every number
  has a meaning, and it calls no tool that writes or spends.
- The engine against a fake MCP server (`fakeMcpServer` in
  `src/lib/connectors/testing/mcpServer.ts`), answering as the vendor's server does: verify, each
  stream live, the collected stream, a refused key (401) and a bad path.
- Connect through `connect()` in `src/lib/connectors/service.ts` with the fake server, and
  `readByUse` when it declares a `signals.*` use.
- Made-up brands, sites and numbers only (`example.com`, `.example`, `.test`).

## 13. Finish

Run `npm run ontology:doc` as the last commit, then use the `check-my-change` skill.
