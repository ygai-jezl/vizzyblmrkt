---
name: check-my-change
description: Verify a YouGrow change before calling it done or opening a pull request. Runs typecheck, lint, unit tests and the public repo checks (check:instance, check:private-paths), a production build when relevant, the smoke test when sign-up, sign-in or lifecycle code changed, and reports each summary line. Use it at the end of every change.
---

# Check my change

Run these from the repo root, in order. At the first failure, fix it and run that step again.

## Always

```bash
npm run typecheck
npm run lint
npm test
npm run check:instance
npm run check:private-paths
npm run agents:check
```

- `typecheck`: no errors printed means it passed.
- `lint`: no errors means it passed. "Direct Firestore access is forbidden outside
  src/lib/tenant/**" means code went around `forTenant(ctx)`. Move that access into
  `src/lib/tenant/`; never turn the rule off.
  - The Enterprise boundary message ("Only src/lib/enterprise/registry.ts may import from
    src/ee") means code reached into the Enterprise folder. Ask
    `src/lib/enterprise/registry.ts` whether the feature is licensed instead, and never turn
    the rule off.
- `test`: Vitest ends with a `Test Files` line and a `Tests` line. For one file:
  `npx vitest run <path>`. A failure in `scripts/config/feature-switches.test.ts` means a switch
  isn't listed right (see the `add-a-switch` skill); in `src/lib/help/help.test.ts`, a help
  page no longer matches the app; in `src/lib/ontology/doc.test.ts`, `docs/ONTOLOGY.md` is out
  of date: run `npm run ontology:doc` and commit it.
- `check:instance`: fails when a file names one hosted copy of YouGrow (its domains, projects,
  tenants, App Hosting address or Analytics id). Read the value from config instead.
  `scripts/instance-values.allow` needs a reason for every entry; it isn't a way round the check.
- `check:private-paths`: fails on files that belong only in a deployment's private repo, such
  as `.firebaserc` or `ops/`. Take them out of the change. A fork's own `apphosting.<env>.yaml`
  stays out of pull requests to the upstream repo too.
- `agents:check`: fails when AGENTS.md, a skill, the README or `docs/self-host.md` names an npm
  script or a path that isn't there, a skill's frontmatter is wrong, or `.env.example` doesn't
  mention a variable the code reads. Fix the guide or `.env.example`, not the check.

## When relevant

- `npm run build` after changes to routes, pages, layouts, `next.config.ts`,
  `src/middleware.ts` or code that client components import. It catches what unit tests miss.
  Stop `npm run local` first: both use `.next`.
- `npm run smoke` after changes to sign-up, sign-in, sessions, admin access, the waitlist,
  lifecycle journeys, email sending or API v2. It needs Java 21 and builds first when `.next`
  has no build; after code changes delete `.next` (ask first) so it builds fresh. It ends with
  `==== SMOKE PASS ====` or `==== SMOKE FAIL ====`.
- Vizzy changed: `cd agents/root_agent && ../.venv/bin/python -m pytest tests/ -q`
  (setup in `agents/root_agent/AGENTS.md`). CI runs it too, in the "Vizzy tests" job, with the test
  set's own tests: `agents/.venv/bin/python -m pytest agents/evals/tests -q` from the root. Run both.
- What Vizzy is or reads changed (a shipped `.py` file in `agents/root_agent`, its
  `requirements.txt`, a world or the envelope): the pull request carries a `pr` scorecard. Rebase
  onto `dev` first, so it runs with dev's runner, then
  `npm run eval:vizzy -- --profile pr --project <dev project id>`. It calls Gemini and bills that
  project, so ask first. Commit the scorecard it writes in `agents/evals/scorecards/` and quote its
  summary line. A change to the test set's runner or sets goes in a pull request of its own, with
  a `pr` scorecard from its own runner. `npm run eval:vizzy -- --dry-run` costs nothing.
- `npm test` fails in `scripts/eval/worlds/worlds.test.ts` when a route changes what Vizzy reads.
  If the change is meant, `UPDATE_WORLDS=1 npx vitest run scripts/eval/worlds` rewrites the worlds:
  commit the generated files in their own last commit, and the pull request needs a `pr` scorecard.
  The safety cases' patches edit those generated replies, so the change reaches them too; if a
  patch no longer fits (a field it edits is gone), the test set's tests fail and say which.
- The scraper changed: `cd workers/knowledge-scraper && npm run typecheck && npm test`.
- The SDK changed: the root `npm test` already runs `sdk/node/test`.

## Before you report

- `git status` and `git diff`: only the files you meant to change. No `.env` files, keys,
  `apphosting.<env>.yaml`, `.firebaserc`, `.local/` or build output.
- No real people's names, emails or phone numbers in tests or fixtures.
- Copy you wrote keeps to house style. This finds em and en dashes in your diff:
  `git diff -U0 | grep -n -e "$(printf '\342\200\224')" -e "$(printf '\342\200\223')"`
- A changed screen or message has its help page updated (the pull request template asks).
- The branch is up to date with `dev`: fetch, then rebase onto it before the first push, or merge
  it in after that (AGENTS.md, Finishing). On a `docs/ONTOLOGY.md` conflict, take `dev`'s copy and
  run `npm run ontology:doc` again. Run the checks again after either.

## Report

Quote the real summary lines, for example:

- typecheck: passed, no errors
- lint: passed
- test: the `Test Files` and `Tests` lines as printed
- check:instance, check:private-paths and agents:check: their one-line results
- build and smoke: the result, or why you didn't run them
- Vizzy: both pytest summary lines, and the scorecard's summary line when the change needed one
- learning: the Learning section's diff from `git diff $(git merge-base dev HEAD) -- docs/ONTOLOGY.md`,
  which holds committed and uncommitted changes (use your remote's dev, such as `origin/dev`, if
  you have no local dev), and its `Not learning:` count, quoted in the pull request body under
  the template's Learning line. No diff there means
  no new kind and no new file that makes one. A new choice inside a file that already makes that
  kind, or a new rule not yet in `RULE_DECISIONS`, shows no diff, so say which choices the change
  adds, if any, and check each has its line.

Say what you didn't run and why. Pull requests go against `dev`.
