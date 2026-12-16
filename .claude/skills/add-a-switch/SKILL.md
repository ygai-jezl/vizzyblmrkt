---
name: add-a-switch
description: Add, rename or remove a YouGrow feature switch so new behaviour ships off. Covers the exact "true" read, the line in the switch list (src/lib/switches/switches.json), how a deployment turns it on with SWITCHES_ON, the NEXT_PUBLIC build rule and the test that checks them. Use it whenever a change adds behaviour that should be off by default, or touches an *_ENABLED variable.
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
switches of the same feature), with today's date and what it turns on:

```json
    {"name": "MY_FEATURE_ENABLED", "group": "Create", "added": "2026-12-16", "what": "What it turns on (needs OTHER_FEATURE_ENABLED)."},
```

That is all a new switch needs: it is off everywhere until a deployment turns it on. Don't add
it to `apphosting.yaml` or `.env.example` (ADR-0047: one entry per switch is what filled App
Hosting's 50 KB config, and a rollout then ran with no settings at all).

A `NEXT_PUBLIC_` switch is built into the page, so a deployment needs a new build to change it.
A server switch is turned on when the server starts, so don't read one in `next.config.ts` or
anywhere else that runs only at build: it reads as off there.

## 4. Test it both ways

- `npm test` runs `scripts/config/feature-switches.test.ts`. It fails when a switch the code
  reads is missing from the switch list, when the list names one nothing reads any more, or
  when a line lacks its group, date or description.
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

Remove a switch once its feature is on everywhere: the check goes (the feature is always on),
then its line, then the name in each deployment's `SWITCHES_ON`.

## Don't

- Add a switch to `apphosting.yaml` or `.env.example`, or turn one on there. Each deployment turns
  it on in its own settings file.
- Commit an `apphosting.<env>.yaml` or `.firebaserc`.
