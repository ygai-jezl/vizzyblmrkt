---
name: add-a-switch
description: Add, rename, remove or retire a YouGrow feature switch so new behaviour ships off. Covers the exact "true" read, the line in the switch list (src/lib/switches/switches.json) with its kind and review date, how a deployment turns it on with SWITCHES_ON, the NEXT_PUBLIC build rule, the test that checks them, and retiring a release switch once its feature is on everywhere. Use it whenever a change adds behaviour that should be off by default, touches an *_ENABLED variable, or a release switch is past its review date.
---

# Add a feature switch

## 1. Name it

`<AREA>_<FEATURE>_ENABLED` in capitals. Add the `NEXT_PUBLIC_` prefix only when browser code
(a client component) must read it. Server switches are better when you can: a deployment
changes them without a new build.

## 2. Read it in one place

Add a small function to the area's `flags.ts` (for example `src/lib/email/flags.ts`,
`src/lib/lifecycle/flags.ts` or `src/lib/help/flags.ts`):

```ts
/** What it turns on, in one line. Off = the app behaves as before. */
export function isMyFeatureEnabled(): boolean {
  return process.env.MY_FEATURE_ENABLED === "true";
}
```

- Compare with the exact string `"true"`, written out like that. The switch scan in
  `scripts/config/feature-switches.mjs` finds switches by that pattern, so don't use
  `process.env[name]` or `Boolean(...)`.
- A switch that needs another one combines them here (see `isSetupGuideEnabled` in
  `src/lib/help/flags.ts`).
- Check it at the edges: API routes answer with a clear "off" response (for example status 503
  and `{ error: "my_feature_disabled" }`), pages hide the way in. With the switch off, the app
  must behave exactly as before.

## 3. List it in the switch list

Add one line to `src/lib/switches/switches.json`, in the group it belongs to (next to the
switches of the same feature), with today's date, its kind and what it turns on:

```json
    {"name": "MY_FEATURE_ENABLED", "group": "Create", "added": "2026-12-16", "kind": "release", "review": "2027-03-16", "what": "What it turns on (needs OTHER_FEATURE_ENABLED)."},
```

Pick its kind (ADR-0048):

- `release`: it ships a feature dark and goes once the feature is on wherever it should be. Almost
  every new switch. It needs a `review` date at most 90 days ahead: when that day passes, the
  weekly retro lists it, and whoever maintains the code retires it (section 8) or sets a new date.
- `capability`: it stays, because it stands for something a copy has to set up or pay for outside
  the code: a vendor app or key, a Google Cloud service, a provider, the copy's own legal texts.
  A feature that only needs such a thing is still `release`: when it is retired, it checks the
  capability's switch instead.
- `ops`: it stays, as a safety, cost, privacy or policy choice about how a copy runs (a kill
  switch, a delete sweep, personal data only once a privacy notice names it), or something only
  the hosted service uses.

A `capability` or `ops` switch has no `review`. A `NEXT_PUBLIC_` twin takes its server switch's
kind. When in doubt, pick `release`: it is the kind that gets looked at again.

That is all a new switch needs: it is off everywhere until a deployment turns it on. Don't add
it to `apphosting.yaml` or `.env.example` (ADR-0047: one entry per switch is what filled App
Hosting's 50 KB config, and a rollout then ran with no settings at all).

A `NEXT_PUBLIC_` switch is built into the page, so a deployment needs a new build to change it.
A server switch is turned on when the server starts, so don't read one in `next.config.ts` or
anywhere else that runs only at build: it reads as off there.

## 4. Test it both ways

- `npm test` runs `scripts/config/feature-switches.test.ts`. It fails when a switch the code
  reads is missing from the switch list, when the list names one nothing reads any more, when a
  line lacks its group, date, kind or description, or when a release switch's review date is
  missing or more than 90 days ahead.
- In the feature's own tests, cover on and off: `vi.stubEnv("MY_FEATURE_ENABLED", "true")` in
  `beforeEach` and `vi.unstubAllEnvs()` in `afterEach` (see
  `src/app/api/waitlist/[campaignId]/signup/route.test.ts`). Test that off changes nothing.
- A switch read when a module loads needs `vi.hoisted(() => { process.env.X = "true"; })`
  before the imports (see `src/lib/help/help.test.ts`).

## 5. Locally

`npm run local` turns on every `*_ENABLED` switch in the switch list, and adds new ones to the
`.env.local` it wrote when it starts. Restart it after adding a switch. If the feature can't
work on the emulators, add it to `SWITCHES_KEPT_OFF` in `scripts/lib/local-env.mjs` with the
reason. For `npm run selfhost`, a switch that needs outside setup goes in `KEPT_OFF` in
`scripts/selfhost/spec.mjs`, with the add-on that turns it on.

## 6. How a deployment turns it on

In its own `apphosting.<env>.yaml`, one added line in `SWITCHES_ON`:

```yaml
  - variable: SWITCHES_ON
    value: >-
      OTHER_FEATURE_ENABLED
      MY_FEATURE_ENABLED
    availability:
      - BUILD
      - RUNTIME
```

The app turns each listed switch into `"true"` (`src/lib/switches/expand.mjs`). An entry of its
own wins, so `value: "false"` holds a switch off; don't list it in `SWITCHES_ON` too.
`npm run check:settings -- --env <name>` checks the file: under 80% of the 51,200 bytes App
Hosting can hand to a rollout, and only real switch names in the list.
`npm run switches:pack -- apphosting.<env>.yaml` moves an older file's one entry per switch
into the list and proves nothing changes.

## 7. Rename or remove

Change the read and the switch list line together. Say so in the pull request: deployments name
the switch in their own `SWITCHES_ON` (or an entry of its own) and need to rename it there, and
`npm run check:settings` fails on a name that is no longer a switch.

## 8. Retire a release switch

When a release switch is past its `review` date and its feature is on wherever it should be:

1. Remove the read: the feature is simply on. Where it also needed a `capability` switch, check
   that one instead. Keep the code the switch guarded; drop the "off" branch and its "off" response.
2. Remove its line from the switch list, and any `NEXT_PUBLIC_` twin with it.
3. Fix the tests that stubbed it, and keep a test that the feature works without it.
4. In the pull request, say that every copy that upgrades now has the feature on, whether its
   `SWITCHES_ON` named it or not.
5. Each deployment then drops the name from its own `SWITCHES_ON`. Until it does, the name is
   harmless (the server ignores names that aren't switches and logs them) and
   `npm run check:settings` points at it.

If the feature isn't ready to be on everywhere, set a new `review` date (at most 90 days ahead)
and say why in the pull request. Retire switches in small batches, one group at a time.

## Don't

- Add a switch to `apphosting.yaml` or `.env.example`, or turn one on there. Each deployment turns
  it on in its own settings file.
- Commit an `apphosting.<env>.yaml` or `.firebaserc`.
