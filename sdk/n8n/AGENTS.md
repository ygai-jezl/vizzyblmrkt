# n8n node

`@yougrowai/n8n-nodes-yougrow`: a node people install in their n8n to send their product's users to YouGrow
(API v2). Licensed MIT (see `LICENSE` here), unlike the AGPL app. The root `AGENTS.md` rules apply.

## Working here

- It's a package of its own, with its own lock file: run `npm ci` in this folder. The root typecheck, lint and
  build leave it out, and CI checks it in its own job.
- `nodes/YouGrow/calls.ts` makes every call and imports nothing, so the app's
  `src/lib/connect/n8nPackage.test.ts` answers each one with the real API (part of the root `npm test`).
  `nodes/YouGrow/YouGrow.node.ts` sends them, `nodes/YouGrow/descriptions.ts` holds the fields, and
  `credentials/YouGrowApi.credentials.ts` the key.
- In this folder: `npm run build`, then `npm run lint` and `npm test` (which runs the built node). `npm run scan`
  is the check n8n makes before it lists a node.
- `npm run dev` opens an n8n with the node in it. Try a change there with a made up product.
- n8n's rules for a node it lists: nothing to install with it, no environment variables, no files, everything
  in English, names in Title Case. `n8n.strict` in `package.json` makes its linter hold them, and means
  `eslint.config.mjs` stays exactly as n8n wrote it.
- People's workflows keep the `name` and `value` of every field and operation. Never rename or remove one that
  is released: add a new `version` of the node instead.
- The HTTP API is the contract. A change here that needs an API change needs the app side too
  (`src/app/api/v2/`), behind a switch.

## Releases: ask first

- Releases go out only from the upstream repo: a maintainer bumps `version` in `package.json`, tags
  `n8n-node-v<version>` on `main`, and `.github/workflows/n8n-node-publish.yml` stages it on npm, where a
  maintainer approves it with 2FA.
- Never bump the version, create or push a tag, or run `npm publish` without the user asking. A fork can't
  publish this package name.
