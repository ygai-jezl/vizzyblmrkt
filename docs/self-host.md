# Host YouGrow on your own Google Cloud

This guide takes an empty Google Cloud project to your own running copy of YouGrow.
One command does the work, step by step, and shows you each change before it makes it.

**With a coding agent.** Open this repo in Claude Code or Cursor and say:

```
Host YouGrow on my Google Cloud project <your-project-id>. Follow docs/self-host.md.
```

The agent runs the read-only plan, asks you before each change, and hands you the
few steps that need a browser.

**Agents:** run the plan first. Before any `--apply`, show the user what the step changes
and get their yes; then add `--yes`. Never ask the user to paste a key or secret into
the chat: the add-ons that need keys ask for them in the user's own terminal.

## What you need

- **A Google Cloud project with billing on.** App Hosting needs the pay as you go (Blaze)
  plan. No project yet? `gcloud projects create <id>`, then
  [link a billing account](https://console.cloud.google.com/billing/linkedaccount).
- **The Google Cloud CLI**, signed in twice (your account, and the credentials scripts use):
  ```bash
  gcloud auth login
  gcloud auth application-default login
  ```
- **The Firebase CLI**, 14.4 or newer: `npm install -g firebase-tools`, then `firebase login`.
- **This repo** on your machine with Node 24 and `npm install` done. Fork it on GitHub
  first if you want every push to roll out by itself.
- **About 45 minutes.** Most of it is the first build.

## What it costs

You pay Google for what your copy uses. Left idle it costs little: the app scales to zero
(`minInstances: 0` in `apphosting.yaml`), so you mostly pay for builds, storage and the AI
calls people make. The parts that bill:

- **App Hosting** builds with Cloud Build, stores images in Artifact Registry and serves on
  Cloud Run.
- **Firestore**, **Cloud Storage** and **Secret Manager**: small amounts for a small copy.
- **Gemini on Vertex AI**: per use, when someone writes or makes images with AI.
- **Cloud KMS**: one HSM signing key, a small monthly charge.
- **Cloud Scheduler**: three jobs.
- **Hosting pages** (`addon:sites-hosting`), only if you add it: about $25 a month for the load
  balancer and its request limit, however few people visit, plus traffic.

Set a budget alert before you start: [Budgets and alerts](https://console.cloud.google.com/billing/budgets).
An alert tells you; it doesn't stop spending
([Google: create a budget](https://cloud.google.com/billing/docs/how-to/budgets)). For a
hard stop, `infra/billing-killswitch` turns billing off past a cap; its header explains it
([Google: disable billing with notifications](https://cloud.google.com/billing/docs/how-to/disable-billing-with-notifications)).

## 1. See the plan

```bash
npm run selfhost -- --project <your-project-id>
```

This only reads. It lists every step below as **done**, **to do** or **can't tell**, and
prints the exact next command. Run it whenever you want to see where things stand.

Options: `--region` (default `us-central1`), `--env` (default `live`: your settings file is
`apphosting.<env>.yaml`), `--backend` (default: the project id).

## 2. Run the core steps

```bash
npm run selfhost -- --project <your-project-id> --apply core
```

It runs the steps in order and skips the ones already done. Before each, it shows the
project and what will change, and asks `Go ahead? [y/N]`. Run one step on its own with
`--apply <step>`. If a step stops, fix what it says and run the same command again.

| Step | What it does | Check it worked |
| --- | --- | --- |
| `account` | Checks gcloud is signed in, the project exists and billing is on. Only checks: the fixes are yours. | The plan shows it done |
| `apis` | Turns on the 17 APIs the app uses (App Hosting, Firestore, Vertex AI, Secret Manager, Cloud Scheduler and others). | `gcloud services list --enabled --project <id>` |
| `firebase` | Adds Firebase to the project and makes a web app called YouGrow. | `firebase apps:list WEB --project <id>` |
| `firestore` | Creates the default Firestore database and deploys `firestore.rules` and `firestore.indexes.json` to it. Asks the location (default `nam5`, the US). **The location is permanent** ([locations](https://firebase.google.com/docs/firestore/locations)). | `gcloud firestore databases describe --database='(default)' --project <id>` |
| `storage` | Creates a private bucket, `<id>-yougrow-assets`, for brand files and images. | `gcloud storage buckets describe gs://<id>-yougrow-assets` |
| `secrets` | Makes the app's ten keys and worker secrets with random values, plus the web app's public API key, in Secret Manager. Values are never shown. | `gcloud secrets list --project <id>` |
| `workspace` | Creates your first workspace (your brand) with the app's own code. Asks its name and website domain. | `npx tsx scripts/selfhost/create-workspace.ts --project <id> --list` |
| `backend` | Creates the App Hosting backend, lets it use Vertex AI, the bucket and the secrets, and sets its environment name to `live` so it reads `apphosting.live.yaml`. | `firebase apphosting:backends:list --project <id>` |
| `connect` | Creates the key that signs requests to connected products, and turns on clean-up of old event data. | `bash infra/lifecycle/setup.sh verify <id>` |
| `envfile` | Writes `apphosting.live.yaml`: your project, your Google email as the first admin, your workspace, your app's address, every secret by name and the feature switches on. Asks your email and your privacy policy's URL. | Open the file |
| `signin` | Turns on Google sign-in. Needs the Firebase console once (it prints the links); then it adds your app's domain to the authorised domains. | The plan shows it done |
| `scheduler` | Creates the three scheduled jobs that run journeys, emails and posts. | `gcloud scheduler jobs list --location us-central1 --project <id>` |
| `rollout` | Builds and rolls out the app, then checks `/api/health`. | Open your app's address |

Your app's address is `https://<backend>--<project>.us-central1.hosted.app`. Open it, click
**Sign in with Google** and use the email you gave: you land in your workspace.

### Two choices along the way

- **Rolling out from GitHub.** Without GitHub, the `rollout` step uploads this folder
  ([deploy from local source](https://firebase.google.com/docs/app-hosting/alt-deploy)).
  To roll out on every push instead, connect your fork in the Firebase console: App
  Hosting, your backend, connect a GitHub repository, live branch `main`
  ([get started](https://firebase.google.com/docs/app-hosting/get-started)). Then commit
  `apphosting.live.yaml` and push it; `rollout` starts a rollout from the branch.
- **Your settings file is in your fork.** If your fork is public, so is the file. It holds
  no secrets (those are names in Secret Manager), but it does hold your project id and
  admin email.

### Coding agents and `--yes`

`--yes` skips the questions. Pass the answers as options too, or the step stops:
`--location`, `--admin-email`, `--privacy-url`, `--workspace-name`, `--workspace-domain`
and, for a workspace outside the US, `--workspace-region eu|asia`.

## 3. Add what you need

Each add-on is optional. Run it after the core steps:

```bash
npm run selfhost -- --project <your-project-id> --apply addon:<name>
```

| Add-on | What you get | How |
| --- | --- | --- |
| `addon:email` | Real email through Mandrill or Resend, from your own address | Automated. Asks for the API key in your terminal |
| `addon:vizzy` | Vizzy, the chat agent, on Agent Runtime | Automated. Needs Python 3.10+ (it prints the two setup lines) |
| `addon:knowledge` | Reading websites and repos into a brand's knowledge | Automated |
| `addon:github-app` | A read-only GitHub App, so YouGrow can learn a product from its repo, and Work's delivery line can follow a task's pull request into your copy (`WORK_DELIVERY_ENABLED`) | Opens GitHub in your browser, where you click Create. It also turns on `WORK_DELIVERY_ENABLED`. An App made before this version needs three reads added by hand: see [An App made before this version](#an-app-made-before-this-version) |
| `addon:linkedin`, `addon:x` | Posting to LinkedIn or X | You create the app on their developer site; then automated, asking for its keys in your terminal |
| `addon:regions` | EU and Asia databases, for workspaces whose data must stay there | Automated. Each database bills on its own |
| `addon:bigquery` | Analytics breakdowns from BigQuery, with anything deleted from YouGrow anonymised in its copy twice a day (`BQ_ANONYMISE_DELETED_ENABLED`) | Automated. The extensions deploy may ask you to accept their permissions. It also lets the app rewrite rows of the two changelog tables (a custom role on those tables only) and sets each dataset's time travel to 2 days. |
| `addon:search` | Search that finds what a brand wrote by its words and its meaning, for people and Vizzy | Automated. Makes a Firestore Enterprise database per region you use, which bills by data read and written. Needs the `gcloud beta` component. Once its settings are rolled out, fill it with `npx tsx scripts/search-backfill.ts --settings apphosting.<env>.yaml --all-brands` |
| `addon:recaptcha` | reCAPTCHA on waitlist sign-ups | Automated |
| `addon:work-transcripts` | Full transcripts of your team's coding sessions, kept 180 days in each region's own private bucket, for the people who may open them | Automated. Makes a bucket a region you use, beside its database, with soft delete off and one rule that deletes each part at 180 days, and gives the app `roles/storage.objectUser` on each. Then each organisation's owners turn transcripts on, on Work keys. Needs `WORK_KEYS_ENABLED`; `npm run doctor -- --cloud` checks each bucket |
| `addon:sites-hosting` | Pages people build in their own editor (Claude Code, Antigravity and others), published at an address of yours such as `acme.pages.example.com` | Automated. Asks for the name brands' addresses go under. Then you add two DNS records. About $25 a month while it is up. See [Host pages built in an editor](#host-pages-built-in-an-editor-optional) |
| `addon:password` | Email and password sign-in for the people on your admin list, with up to three alerts (two on plain Firebase Authentication) | Automated. Needs an email provider (`addon:email`) for the confirmation codes. See [Email and password sign-in](#email-and-password-sign-in-optional) |

**Reranking search results.** `SEARCH_RERANK_ENABLED` reorders a US brand's search results with
Google's Ranking API (it runs only in the US and global locations, so EU and Asia brands keep the
merged order). Turn on the Discovery Engine API (`gcloud services enable discoveryengine.googleapis.com`),
give the App Hosting runtime service account a role with `discoveryengine.rankingConfigs.rank`, then
set the switch to `"true"`. Without it, or if a call fails, search keeps its merged order.

**Cancelling access on Disconnect.** `npm run selfhost` turns on `CONNECTOR_REVOKE_ENABLED`, so
Disconnect also cancels YouGrow's access at GitLab and on an older GitHub connection. It leaves
`CONNECTOR_REVOKE_X_ENABLED` off: an X account connected to two brands may share one grant, so
cancelling it for one brand could end the other's access. Connect one X account to two test brands,
press Disconnect on one, and check the other still posts. Then set the switch to `"true"`.

Each add-on writes its settings into `apphosting.live.yaml` and turns its switches on.
Roll out afterwards: `npm run selfhost -- --project <id> --apply rollout` (or push).

**Vizzy in Edit mode.** `NEXT_PUBLIC_EDIT_MODE_VIZZY_ENABLED` lets people select text in Edit
mode and ask Vizzy to change it. It needs Gemini, which `addon:vizzy` sets up. For Vizzy to also
learn how each person likes their edits, run `DRY_RUN=1 bash infra/agent/setup.sh memory <your-project-id>`
to see what it does, then run it without `DRY_RUN`. It makes a Memory Bank and lets the app read and
write only memories scoped to a brand. Put the id it prints in your settings as `VIZZY_MEMORY_BANK_ID`
and set `EDIT_MODE_VIZZY_LEARNING_ENABLED` to `"true"`. Every brand gets it, and each person can switch
it off. To keep it for some brands only, set `GRANTED_ONLY_FEATURES` to `edit_vizzy_learning` and grant
brands with `scripts/grant-feature.ts`. `npm run selfhost` leaves `EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED`
off. With it on, that hold covers post edits only: Edit mode learning then comes with Vizzy in Edit mode
for brands that keep their data in the agent's region (`ROOT_AGENT_LOCATION`), so to keep Edit mode
learning to some brands, add `edit_vizzy` to `GRANTED_ONLY_FEATURES` as well, or leave the switch off.

**How long Vizzy keeps chats.** With `VIZZY_CHAT_EXPIRY_ENABLED` on, each chat with Vizzy is
deleted `VIZZY_CHAT_DAYS` days after it starts (180 unless you set it, from 1 to 365). Without it,
Google deletes a chat 365 days after it starts. The app sets each new chat's expiry itself, and
checks that a chat a page still holds hasn't ended, so the App Hosting runtime account needs
`aiplatform.sessions.update` and `aiplatform.sessions.get`: `addon:vizzy` grants them on a new copy,
and on a copy set up before, run `bash infra/agent/setup.sh roles <your-project-id>` once before you
turn the switch on. Chats made before keep their 365 days until you run
`GOOGLE_CLOUD_PROJECT=<your-project-id> ROOT_AGENT_RESOURCE_ID=<engine id> npx tsx scripts/vizzy-chat-expiry.ts`,
a dry run that counts them, and then the same with `--apply`. It runs with your own credentials,
which need `aiplatform.sessions.list` and `aiplatform.sessions.update`, and prints counts only.
Say how long you keep chats in your privacy policy.

**Vizzy's version and traces.** Three parts, each off until you turn it on (ADR-0037).

- `VIZZY_TRACE_ENABLED` counts each chat turn for its brand by the version of Vizzy that answered
  it: how the turn ended, the tools and helpers Vizzy used, and the tokens each model used. Counts
  and short hashes only, never words, people or chat ids. A brand's counts are one document a week
  in its own region (`loop_days`, ids starting `vw:`), deleted 400 days after their week by the
  time to live on `loop_days.ttlAt` that `infra/lifecycle/setup.sh ttl` sets and `npm run selfhost`
  runs. Vizzy reads a brand's last 8 weeks with `get_learning`. `npm run selfhost` keeps the switch
  off until `addon:vizzy` turns it on with Vizzy's other switches.
- The version comes from Vizzy itself. With `VIZZY_STAMP_ENABLED=true` in your agent settings (the
  file you load before `deploy.sh`), Vizzy stamps each model reply with short hashes of its prompt,
  its code, each helper and each tool. It is off by default and `addon:vizzy` doesn't set it, so add
  it to your agent settings and deploy the agent again. Until then every turn counts under `none`.
- After a deploy, `deploy.sh` prints the engine id first, then checks, read only, that the engine
  holds the settings it sent. Exit 3 means Vizzy was deployed but the check failed: fix what it
  says, then run `bash agents/root_agent/deploy.sh --check` with the same settings and
  `AGENT_ENGINE_ID`. `addon:vizzy` still saves the engine id on exit 3, so running it again updates
  that engine rather than making a second one. The check runs with `npx tsx`, so run `npm ci` first.
- Traces in Cloud Trace are their own step. Run `DRY_RUN=1 bash infra/agent/setup.sh traces <your-project-id>`
  to see what it does, then run it without `DRY_RUN`: it turns on the Telemetry API and lets the
  agent's account write traces. Then set `VIZZY_TELEMETRY_ENABLED=true` in your agent settings and
  deploy the agent again; its check also confirms the API is on. Message text is never captured, but
  spans still carry each chat's session and invocation ids, agent names, models and timings, kept in
  Cloud Trace rather than the brand's region. Say so in your privacy policy before you turn it on.
  Traces add a short wait at the end of each turn, and Google charges for the traces and logs it
  takes in. To stop, set it back to `false` and deploy again.
- Every deploy replaces the engine's whole settings list with the one in `deploy.sh`, so keep your
  values in your agent settings file: a value set by hand in the console is lost. `deploy.sh`
  refuses to run while a .env file sits in agents/root_agent, since the deploy would upload it and
  read it as the engine's settings.

**What went in (the inputs).** `STAMP_INPUTS_ENABLED` keeps which of a brand's things each article
draft and each Vizzy answer read, so a later look can say whether each one is the same, changed or
gone (ADR-0045). It is off until you turn it on.

- What is kept: ids only. Brand facts, notes, learned items, brand map questions and subjects,
  search hits and what the chat's envelope carried (the language, the chat mode, the launch or
  journey in view) go in by id; a line with no id, a knowledge address, a proof asset and the name of
  the page the person is on go in as a short hash. Never their words, never the id of a person in view (only that one was), and no
  memory.
- Where and how long: in the brand's own region, in `loop_days` (ids starting `in:` for one answer's
  or one draft's list, and `ip:` for what one tool reply read), deleted 400 days after last use by
  the same time to live on `loop_days.ttlAt` as Vizzy's weekly counts. No new index or time to live.
- Vizzy only ever holds hashes: the app keeps the ids and adds their hash (`packPart`) to each
  covered reply, Vizzy takes it off before its model reads the reply, and its stamp carries the
  hashes back. `get_learning`'s `vizzy` section counts, per week, the turns that carried them.
- Article drafts need only this switch. Vizzy's answers also need `VIZZY_TRACE_ENABLED` on, and
  Vizzy deployed from this version with `VIZZY_STAMP_ENABLED=true` in your agent settings. Deploy
  the app first, then Vizzy, then turn the switch on. A Vizzy from before this version would pass
  `packPart` to its model inside replies: harmless, but noise.
- `addon:vizzy` turns this switch on with Vizzy's other switches, but doesn't set
  `VIZZY_STAMP_ENABLED`. Until you add it and deploy the agent again, what each covered reply read
  is kept but no answer names it. Set `STAMP_INPUTS_ENABLED` to `"false"` in your settings file if
  you don't want that. To stop, set it to `"false"`: the next turn carries nothing, and what was
  kept goes at its time to live.

**Vizzy's test set.** Before you deploy a change to Vizzy, you can score it on the 41 public cases
in `agents/evals` (two made-up brands; [agents/evals/README.md](../agents/evals/README.md) has what
they check and what pass means).

- `npm run eval:vizzy -- --dry-run` checks every case and prices a run, with no Google call.
- `npm run eval:vizzy -- --profile pr --project <your-project-id>` runs Vizzy on this machine, from
  your checkout, with Gemini on Vertex AI in your project. It needs `agents/.venv` (the setup in
  [agents/root_agent/AGENTS.md](../agents/root_agent/AGENTS.md)) and your own login
  (`gcloud auth application-default login`) with permission to call Gemini there. Add
  `--impersonate <service account>` to run as an account that can only do that. Without
  `--project` it uses `GEMINI_API_KEY` from your own shell.
- It names the project before any call and stops before it would spend 1.5 times its estimate
  (`--cap` sets another limit). It reads nothing from your copy's database and writes only a
  scorecard in `agents/evals/scorecards/`, plus each case's detail in a folder git ignores.
- The `gate` and `full` profiles add the judge and more runs. Our sealed holdout doesn't come with the
  code, so on your copy they score the public cases only.
- The "Vizzy test set gate" job in `.github/workflows/ci.yml` runs only in the upstream repository,
  so your fork's CI doesn't ask for scorecards. "Vizzy tests", Vizzy's Python tests, runs everywhere.

**Competitors.** `COMPETITORS_ENABLED` and `NEXT_PUBLIC_COMPETITORS_ENABLED` add Brand › Competitors:
a person types a competitor's website and presses Monitor, and the app reads that site's sitemap, then
checks its news page every week and its sitemap every month. That means your copy fetches other
businesses' public pages (it obeys their robots.txt and names itself `YouGrowBot`) and calls Gemini
to describe what it finds. The checks ride the lifecycle tick, so they need its Cloud Scheduler job.
Each brand can watch up to 10 competitors. To keep it for some brands only, add `competitors` to
`GRANTED_ONLY_FEATURES` and grant brands with `scripts/grant-feature.ts`. Some sites sit behind a
bot screen that turns away readers on cloud servers like yours. With `COMPETITORS_GOOGLE_READER_ENABLED`
the app reads such a site's news through Gemini's URL reader instead, which costs a model call on
every weekly check. Without it, the competitor's page says the site can't be read.
`COMPETITOR_ARTICLES_ENABLED` reads each competitor article in full (what it covers, who it is for, the
stats, links and calls to action it uses), with one Gemini call per article and at most 200 a month
per brand; add `competitor_articles` to `GRANTED_ONLY_FEATURES` to keep it for some brands.
`COMPETITOR_ARTICLES_PLANNING_ENABLED` then feeds what they wrote into the brand map, Suggest an angle,
blog research and the writer.

**Connected data.** `CONNECTORS_ENABLED`, `NEXT_PUBLIC_CONNECTORS_ENABLED` and
`CONNECTOR_CLOUDFLARE_ENABLED` let a brand's admins connect outside sources and read their numbers
live, each number with its meaning. `npm run selfhost` keeps all three off: connected data is new,
so turn it on by hand once you have read this.

- Tokens are sealed with `CONNECTORS_VAULT_KEY`, a core secret the `secrets` step makes as
  `connectors-vault-key`. Without it, connecting is refused.
- Connectors that read their vendor's own MCP server with a pasted key need `CONNECTOR_MCP_ENABLED`
  as well as their own switch (ADR-0019). Next up weighs AI answers from such a connector with
  `CONNECTOR_AI_ANSWERS_ENABLED`, once an admin lets members and Vizzy read it. All three stay off
  until you turn them on.
- Each change to a connection is kept 90 days. The time to live that deletes older rows is set by
  `FIRESTORE_DATABASES='(default)' bash infra/lifecycle/setup.sh ttl <your-project-id>`, which the
  `connect` step runs on a new copy. A copy set up before connected data runs it once by hand; it
  is safe to run again. With the regions add-on on, use
  `FIRESTORE_DATABASES='(default) signups-eu signups-asia'` instead: without the variable the script
  covers all three databases and stops at the first one your copy doesn't have.
- Cloudflare needs nothing else on your side: an admin pastes a read only token (Zone Read, Zone
  Analytics Read and Account Analytics Read), presses Check and picks the site's zone from the
  list. Account Analytics Read is asked for so later features don't need a new token; nothing reads
  with it today. A token without Zone Read can still connect with the site's Zone ID typed in.
- Papermark (`CONNECTOR_PAPERMARK_ENABLED`, with `CONNECTOR_MCP_ENABLED`) reads a team's share links
  from Papermark's own MCP server. An admin pastes an API token made with the Read Only preset; the
  API comes with Papermark's Business and Data Rooms plans. Nothing is kept: each read is live.
- Carta (`CONNECTOR_CARTA_ENABLED`, with `CONNECTOR_MCP_ENABLED` and `CONNECTOR_MCP_OAUTH_ENABLED`)
  reads the cap table totals of one company from Carta's own MCP server. An admin signs in at Carta
  and picks the company; there is no key to paste, and your copy needs `CONNECTORS_OAUTH_ORIGIN` for
  Carta to send the sign in back. Carta takes your copy's client metadata document, so nothing is
  registered at Carta first. It never reads a holder by name. Each read is live and nothing is
  stored, though what Vizzy reads stays in that chat's history for as long as Vizzy chats are kept.
  Without `CONNECTORS_OAUTH_ORIGIN`, Carta isn't offered even with its switch on: nobody can connect
  it, so the cap table check in the Raise kit has nothing to read and shows no notice. Set it before
  you tell admins to connect Carta.
- Fund Momentum (`CONNECTOR_FUND_MOMENTUM_ENABLED`, with `CONNECTOR_MCP_ENABLED` and
  `CONNECTOR_INVESTORS_ENABLED`) finds venture funds by stage, sector, place and latest close. An
  admin pastes a normal API key from their own Fund Momentum account; a free one gives 300 searches
  a month. An agent key, which charges for every fund, is refused. Searching keeps nothing.
- ChartMogul (`CONNECTOR_CHARTMOGUL_ENABLED`) reads recurring revenue, annual recurring revenue, paying
  customers, customer churn and net revenue retention from ChartMogul's own API. An admin pastes an API
  key with the access level Read-only, from a ChartMogul plan that includes the API. Churn and net
  revenue retention are one figure a month, so they need `CONNECTOR_MONTHS_ENABLED` too. It reads
  totals only, never a customer, a subscription or an invoice. Each read is live, and a deck or an
  investor update keeps only the totals it shows.
- `CONNECTOR_PERSONAL_DATA_ENABLED` lets a connector read rows that name people, such as who opened
  a Papermark link. Turn it on only once your privacy notice and data processing terms name that
  data. A person is shown only when they are already one of the brand's people; anyone else is
  counted and never shown. Off, those connectors still connect and read everything else.
- To change the vault key: add a new version of `connectors-vault-key`, set the old value as
  `CONNECTORS_VAULT_KEY_PREVIOUS` (a secret too), roll out, then run
  `npx tsx scripts/reseal-connector-secrets.ts` as a dry run and again with `--apply`. Remove
  `CONNECTORS_VAULT_KEY_PREVIOUS` only when the dry run counts 0 off the current key. The script's
  first lines say how to pass both keys.
- To remove a brand's connected data, run `npx tsx scripts/connectors-purge.ts --tenant <id>`
  (a dry run), then add `--apply --by <label>`. Turning the switch off keeps the data sealed and
  unused; the purge is how it goes.

**Connect Google data on your own copy.** `CONNECTOR_SEARCH_CONSOLE_ENABLED` lets an admin connect
Google Search Console by signing in with Google. It needs a Google sign in client of your own, kept
in a Google Cloud project used only for it, so your app project's own admin sign in never goes
through Google's app checks. `npm run selfhost` keeps the switch off. Pick a neutral project id:
the people who sign in see your app's name and support email on Google's screen.

1. Make the project and turn on the Search Console API (these change only the new project):
   `gcloud projects create <identities-project-id>`, then
   `gcloud services enable searchconsole.googleapis.com --project <identities-project-id>`.
2. In the Google Cloud console, open **Google Auth Platform** for that project.
   - **Branding:** your app's name and a support email.
   - **Audience:** External. While it says Testing, add the Google accounts that will sign in;
     Google ends their sign ins after 7 days until you publish it.
   - **Data Access:** add `https://www.googleapis.com/auth/webmasters.readonly`. Google classes it
     as non sensitive, so publishing needs only Google's brand check, which takes a few days.
   - **Clients:** create a Web application client with the redirect address
     `https://<your app address>/api/admin/connectors/callback`. Add
     `http://localhost:3002/api/admin/connectors/callback` too if you will try it locally.
3. Store the client's secret on your app project (the command asks for it in your terminal) and
   give the backend access:
   `firebase apphosting:secrets:set connector-google-client-secret --project <your-project-id>`, then
   `firebase apphosting:secrets:grantaccess connector-google-client-secret --backend <backend> --project <your-project-id>`.
4. In `apphosting.live.yaml`, set `CONNECTOR_GOOGLE_CLIENT_ID` to the client id (not a secret),
   `CONNECTORS_OAUTH_ORIGIN` to `https://<your app address>` (the redirect's origin: without it a
   production server refuses to start a sign in, rather than trust the request's host), and
   `CONNECTOR_GOOGLE_CLIENT_SECRET` by name, `secret: connector-google-client-secret`. Then set
   `CONNECTORS_ENABLED` and `CONNECTOR_SEARCH_CONSOLE_ENABLED` to `"true"` and roll out.
5. Publish the consent screen (Audience, Publish app) before people rely on it, or every
   connection asks to reconnect each week.

- Sign in states last 10 minutes and are removed by the time to live that
  `FIRESTORE_DATABASES='(default)' bash infra/lifecycle/setup.sh ttl <your-project-id>` sets, with
  the activity's (add `signups-eu signups-asia` with the regions add-on).
- Google keeps at most 100 sign ins for one Google account with your client; the 101st quietly ends
  the oldest. The help page says so.
- `CONNECTOR_GOOGLE_REVOKE_ENABLED` stays off: on, Disconnect also revokes the sign in at Google,
  which ends every grant that Google account gave your app, for every brand. Off, Disconnect deletes
  the tokens YouGrow keeps and the help page says how to remove access in a Google account.
- A local run (`npm run local`) needs no origin: it uses `http://localhost:3002`. Add
  `CONNECTOR_GOOGLE_CLIENT_ID` and `CONNECTOR_GOOGLE_CLIENT_SECRET` to `.env.local` yourself.

**Google Analytics and share access.** `CONNECTOR_GA4_ENABLED` adds Google Analytics 4 the same way.
Its permission, `https://www.googleapis.com/auth/analytics.readonly`, is one Google classes as
sensitive: add it under **Data Access** too, and Sign in with Google for it waits for Google's
sensitive scope review (a privacy policy line saying your app reads these numbers helps). Its own
switch, `CONNECTOR_GA4_SIGNIN_ENABLED`, keeps it off until then even when Search Console's Sign in
is on; turn it on once Google has reviewed your app. Share
access needs no review: an admin adds a Google address that YouGrow makes for that one connection to
their Search Console site (as a Restricted user) or Google Analytics property (as a Viewer). It
needs the identities project above, and `npm run selfhost` keeps the switch off.

1. Turn on the APIs it calls (these change only the projects named): `gcloud services enable
   iam.googleapis.com iamcredentials.googleapis.com analyticsdata.googleapis.com
   analyticsadmin.googleapis.com searchconsole.googleapis.com --project <identities-project-id>`, then
   `gcloud services enable iamcredentials.googleapis.com --project <your-project-id>`.
2. Give your backend's runtime account three roles on the identities project only, never Service
   Account Admin or Token Creator. First a role that only mints tokens:
   `gcloud iam roles create connectorTokenMinter --project <identities-project-id> --title="Connector token minter" --permissions=iam.serviceAccounts.getAccessToken --stage=GA`.
   Then, for `--member=serviceAccount:firebase-app-hosting-compute@<your-project-id>.iam.gserviceaccount.com`,
   run `gcloud projects add-iam-policy-binding <identities-project-id>` three times, with
   `--role=roles/iam.serviceAccountCreator`, `--role=roles/iam.serviceAccountDeleter` and
   `--role=projects/<identities-project-id>/roles/connectorTokenMinter`.
3. In `apphosting.live.yaml`, set `CONNECTORS_IDENTITIES_PROJECT` to the identities project's id (not
   a secret), and set `CONNECTOR_GA4_ENABLED` to `"true"` if you want Google Analytics. Roll out.

- Give each copy (staging and production, say) an identities project of its own. Copies sharing
  one share its service account quota. Each address is tagged with a hash of the copy's
  `GOOGLE_CLOUD_PROJECT`, so the purge never deletes another copy's addresses, but only for
  addresses made since that tag; the purge leaves untagged ones alone.

- Each connection's address lives in the identities project and its tokens last 5 minutes; YouGrow
  stores none. Disconnect deletes the address. Its entry stays in the property's users, harmless.
- A project holds a limited number of service accounts (100 unless Google raises it; deleted ones
  don't count). Ask for more on the identities project's quotas page (Service Account Count) before
  you need it. When it is full, share access says so and offers Sign in with Google. One brand
  holds at most 5 addresses per connector, so no brand can fill the project for the others.
- If your projects sit in an organisation, turn on the policy `iam.disableServiceAccountKeyCreation`
  for the identities project: YouGrow never makes keys.
- A delete that failed is recorded and retried by
  `npx tsx scripts/connectors-purge.ts --tenant <id> --addresses` (a dry run; add
  `--apply --by <label>`), which also deletes any address no live connection owns. Your Application
  Default Credentials need to list and delete service accounts in the identities project.
- Without `CONNECTORS_IDENTITIES_PROJECT`, share access isn't offered and Sign in with Google still
  works.

**Google Drive and Slides.** `CONNECTOR_GOOGLE_DRIVE_ENABLED` lets an admin sign in with Google and
try Google's Picker on their own files: the card names the file they pick, and YouGrow doesn't open
it or keep it. It uses the same Google sign
in client and project as Search Console above, and asks for one permission,
`https://www.googleapis.com/auth/drive.file`, which lets YouGrow see, edit, create and delete only
the files someone uses with it (here, the files they pick in the Picker and the Slides files it
makes), never the rest of anyone's
Drive. Google classes it as non
sensitive, so publishing needs only Google's brand check. `npm run selfhost` keeps the switch off.

1. Turn on the two APIs it calls (these change only the project named): `gcloud services enable
   drive.googleapis.com picker.googleapis.com --project <identities-project-id>`.
2. In **Google Auth Platform**, **Data Access**, add `https://www.googleapis.com/auth/drive.file`.
3. In **APIs and services**, **Credentials**, create an API key for the Picker. Limit it to the
   Google Picker API, and to websites: your app's addresses (`https://<your app address>/*`) and
   `https://docs.google.com/*`, where the Picker runs. Google's Picker guide lists both.
4. In `apphosting.live.yaml`, set `CONNECTOR_GOOGLE_PICKER_KEY` to that key and
   `CONNECTOR_GOOGLE_PROJECT_NUMBER` to the project's number (IAM and admin, Settings), which the
   Picker uses as its app id. Neither is a secret: the browser uses both. The key and the sign in
   client must be in the same project, or the Picker can't open the files it lists. Then set
   `CONNECTOR_GOOGLE_DRIVE_ENABLED` to `"true"` and roll out.

- Without the key or the project number, the connection still signs in, and picking a file says
  the Picker isn't set up on this copy.

**Save to Google Slides.** `RAISE_SLIDES_EXPORT_ENABLED` lets the admin who signed in to a Google
Drive and Slides connection save a Raise kit deck version as a new Google Slides file in that Drive.
It needs `RAISE_KIT_ENABLED` and `CONNECTOR_GOOGLE_DRIVE_ENABLED` on, and the same `drive.file`
permission: no new one. YouGrow never changes or deletes a file it saved. `npm run selfhost` keeps
the switch off.

1. Turn on the Slides API in the same project (this changes only the project named):
   `gcloud services enable slides.googleapis.com --project <identities-project-id>`. Until then a
   save says Google refused to make the file.
2. Set `RAISE_SLIDES_EXPORT_ENABLED` to `"true"` in `apphosting.live.yaml` and roll out.

- Charts go in as pictures that Google fetches from your app once, through a link that lasts 15
  minutes. That needs the app on a public `https` address and `CONNECTORS_VAULT_KEY` set. Without
  either, a deck saves without its chart pictures and the page says so.
- Each brand can save 3 copies a minute and 30 an hour. Google allows 60 writes a minute for each
  person, and a save usually takes 2 to 6 of them.

**Google Drive files in Knowledge.** `KNOWLEDGE_GOOGLE_DRIVE_ENABLED` lets an admin add Google Docs,
Slides decks and Sheets picked from Drive to a programme's Knowledge, and any admin refresh one. It
needs `CONNECTOR_GOOGLE_DRIVE_ENABLED` and its setup above, and asks for no new permission:
`drive.file` already covers the files someone picks. The app reads each file itself through the
Drive API and embeds its text with Vertex AI in your project (the core steps' `apis` and `backend`),
so it needs no knowledge worker: `addon:knowledge` stays for websites and repos. The text it embeds
is counted in usage as search vectors, under the `knowledge` purpose. Drafts and Vizzy write from
knowledge only while `KNOWLEDGE_RAG_ENABLED` is on, for files as for websites. `npm run selfhost`
keeps the switch off; set it to `"true"` in `apphosting.live.yaml` and roll out. Turning it off again keeps the text
already read, as Disconnect does, until someone deletes the source.

**Vizzy reading connected data.** `CONNECTORS_CHAT_ENABLED` lets Vizzy list a brand's connections and
read them live (addon `vizzy`, and a Vizzy redeploy with its connector tools). Vizzy reads only the
connections an admin lets it read, never changes one, and every number it gives has its meaning.
`npm run selfhost` keeps it off.

**Plans stay off.** `PLANS_ENABLED` and `NEXT_PUBLIC_PLANS_ENABLED` are the hosted service's plans
(Free, Pro, Ultra and Enterprise). Leave both `"false"`; `npm run selfhost` keeps them off. Every brand
may then use every feature its switch turns on, and `GRANTED_ONLY_FEATURES` with
`scripts/grant-feature.ts` still works as above.

- The `workspace` step (`scripts/selfhost/create-workspace.ts`) gives your first brand an organisation
  on the Self-hosted plan, which stays open even if plans are turned on.
- `PLANS_NEW_ORGANISATION_PLAN` left empty means brands made in the app start on Self-hosted too.
- To turn plans on in a copy that already has brands: brands with no organisation stay open, but give
  each one an organisation first, so Settings › Plan and usage shows them. Run these in order:
  1. `GOOGLE_CLOUD_PROJECT=<your-project-id> npx tsx scripts/backfill-organisations.ts --plan self_hosted`
     (a dry run that changes nothing);
  2. the same command with `--apply --by <label>` added, which writes;
  3. `GOOGLE_CLOUD_PROJECT=<your-project-id> npx tsx scripts/backfill-organisations.ts --check`
     (with no other flags), which should say every brand and organisation agree;
  4. set both switches to `"true"` and roll out.
- AI credits (`AI_CREDITS_ENABLED` and `NEXT_PUBLIC_AI_CREDITS_ENABLED`) are the hosted service's
  price table, counted on top of plans. `npm run selfhost` keeps both off, and turning plans on
  leaves them off. With them on, Plan and usage shows the hosted prices, the four costly features
  (company lookups, AI lines, learning an app again, the sign-up voice chat) follow each plan, and
  scheduled trending runs only for brands someone opened in the last 14 days.
- `scripts/set-plan.ts` shows or changes an organisation's plan, name and owners, and
  `scripts/move-brand.ts` puts a brand on another organisation's plan or back on its own. Both are dry
  runs until you add `--apply --by <label>`, and refuse a change that narrows or widens access unless
  you add `--allow-narrower` or `--allow-wider`.

**Email: test mode first.** With a provider set, waitlist emails send. Product journeys
stay in test mode, sending nothing real, until you add `LIFECYCLE_MODE_CEILING` with the
value `"live"` to your settings file. Journeys also need `EMAIL_DEFAULT_PRIVACY_URL`, which
the `envfile` step asks for.

## Email and password sign-in (optional)

People on your admin list can sign in with their email address and a password as well as with
Google. Each new password account is confirmed by a 6-digit code emailed to it. Only an exact
address on `ADMIN_ALLOWED_EMAILS` gets in with a password: `ADMIN_ALLOWED_DOMAINS` stays Google
only. A founder with a [sign-up link](#let-founders-in-with-a-link-optional) needs to be on neither.
Passwords go from the browser to Identity Platform; your server never receives one. The help page
people read is `/help/sign-in-and-passwords`, shown while the switch is on.

1. **An email provider first.** The codes go by email, so run `addon:email` if you haven't. Without
   `MANDRILL_API_KEY` or `RESEND_API_KEY` in your settings file the sign-in page keeps offering
   Google only, whatever the switch says.
2. **Identity Platform, with one command:**
   ```bash
   npm run selfhost -- --project <your-project-id> --apply addon:password
   ```
   It reads your project's Identity Platform settings, shows what differs, and asks before it
   changes anything. First it makes Identity Platform's service agent and gives it
   `roles/identitytoolkit.serviceAgent`, which Google's reCAPTCHA guide asks for: without them
   reCAPTCHA has no keys and scores nothing. Then it sends one small change at a time, each with
   its own update mask, so every protection is on before the provider is:
   - one account per email address, email sign-in with a password (not email links), and email
     enumeration protection on;
   - a password policy of 12 characters or more, enforced, with no forced change at sign-in (the
     sign-in screens say the same 12);
   - reCAPTCHA bot protection for passwords in audit mode (it turns on the reCAPTCHA Enterprise API);
   - Identity Platform's request logging, which the sign-up alert counts (Cloud Logging bills past
     its free monthly allowance). Only on a project upgraded to Identity Platform: see
     **Plain Firebase Authentication or Identity Platform** below;
   - the reset email's link, so it opens `https://<your app>/auth/reset`. Firebase uses this one
     address for every email it sends, so the page also handles "undo the email change" links,
     letting someone whose sign-in email was changed without them change it back. Some projects
     refuse a template change: then it only warns, and you set it in the Firebase console
     (Authentication, Templates, Password reset, Customize action URL);
   - the Email/Password provider, last and on its own.

   It reads the settings back, makes the three alerts below (two on plain Firebase Authentication), and sets `PASSWORD_SIGNIN_ENABLED` to
   `"true"` in your settings file. If anything before the provider is refused, it stops there and
   leaves the provider and the switch as they were. Roll out afterwards.
3. **Check it:** `npm run doctor -- --cloud --project <your-project-id>`. While the switch is on, it
   fails without an email provider or when Identity Platform isn't set as above.

**Plain Firebase Authentication or Identity Platform.** A project where sign-in was turned on in the
Firebase console is often still on plain Firebase Authentication. That works for password sign-in,
but it can't log sign-in requests, so on such a project the add-on turns on everything else (the
account rules, the password policy, reCAPTCHA and the provider) and leaves out request logging and
the many password sign-ups alert. Its last lines say what it left out. To have both, add
`--upgrade-identity-platform` when you run the add-on, the first time or later:

```bash
npm run selfhost -- --project <your-project-id> --apply addon:password --upgrade-identity-platform
```

It upgrades the project to Firebase Authentication with Identity Platform before it changes any
sign-in setting (the APIs, the service agent and the code clean-up come first, as without the
flag). Your app needs no change. On the Blaze plan the upgrade is free up to 50,000 monthly active
users, then costs 0.0025 to 0.0055 dollars per user a month, and it adds user activity logging, an
SLA, multi-factor authentication and blocking functions. It can't be undone, so the add-on never
upgrades without the flag, and the list it shows before asking puts the upgrade first. A project
already on Identity Platform needs no flag. Once the switch is on, `npm run doctor -- --cloud`
notes when your project could have the upgrade. If you passed `--alert-email` the first time, pass
it again with the upgrade, so the sign-ups alert emails the same address as the other two.

**The backend's address.** The add-on reads your app's address from the App Hosting backend list,
which comes from the Firebase CLI. If that list can't be read, it stops with the reason. Most
often the Firebase CLI's sign-in has lapsed: sign it in again with `firebase login --reauth` (plain
`firebase login` only says you are logged in already), or pass the address with
`--app-url https://<your app's host>`. Otherwise fix what the reason says, such as an API that is
off.

**reCAPTCHA: audit first, then enforce.** Audit mode scores every password sign-in, sign-up and
reset email and blocks nothing. The sign-in page and Settings load your project's reCAPTCHA
config before any password call, so each call carries a token to score. After about a week, open Metrics explorer in Cloud Monitoring and look at
`identitytoolkit.googleapis.com/recaptcha/verdict_count`. If real people pass, switch it to enforce
(this changes your project; the add-on never moves it back to audit):

```bash
curl -X PATCH -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: <your-project-id>" -H "content-type: application/json" -d '{"recaptchaConfig":{"emailPasswordEnforcementState":"ENFORCE"}}' "https://identitytoolkit.googleapis.com/admin/v2/projects/<your-project-id>/config?updateMask=recaptchaConfig.emailPasswordEnforcementState"
```

Enforced, a request without a reCAPTCHA token is refused. To also refuse low scores, add a score
rule as [Google's reCAPTCHA guide](https://cloud.google.com/identity-platform/docs/recaptcha-enterprise)
shows.

**The three alerts.** Each emails the first address on `ADMIN_ALLOWED_EMAILS`, or the address you
pass with `--alert-email` when you run the add-on. Change who they email, or their thresholds, in
Cloud Monitoring, Alerting. Running the add-on again leaves the alerts you have as you left them
and makes only the ones missing, so a copy set up before the third alert gets just that one. On
plain Firebase Authentication it makes the last two only, until you upgrade.

| Alert | What it counts | Fires when |
| --- | --- | --- |
| YouGrow: many password sign-ups | Log metric `yougrow_auth_signups`: sign-ups in Identity Platform's request logs. Needs the Identity Platform upgrade (`--upgrade-identity-platform`), so a project on plain Firebase Authentication goes without it | More than 20 in an hour |
| YouGrow: accounts removed at sign-in | Log metric `yougrow_auth_accounts_removed`: the app's `auth_account_removed` log line, written when it removes an account on its first sign-in because it can't trust it | Any in an hour |
| YouGrow: sign-in codes locked | Log metric `yougrow_auth_codes_locked`: the app's `auth_code_locked` log line, written when an address reaches 15 wrong codes in a day and its codes lock. It gives the address's domain only | Any in an hour |

**Too many wrong codes.** After 15 wrong codes in a day for one address, that address gets no new
code and no check until a day has passed, so nobody can guess one. Anyone who creates a password
account with an address can type wrong codes for it and lock its owner out, so the code screen
then offers **Email me a link instead**. The link can't be guessed, works once, for 30 minutes,
and only in a browser signed in to that account. It points at `EMAIL_LINK_ORIGIN` when that is
set, like unsubscribe links, else `NEXT_PUBLIC_PLATFORM_ORIGIN`: the `envfile` step sets the
second to your backend's URL, and you change it if you add a custom domain. With neither set,
asking for the link sends nothing.

**A renamed Google address.** When an admin's Google address changes, for example after a rename
in Google Workspace, they keep access, with password sign-in on or off. The app remembers each
admin's Google account by its permanent id, which a rename keeps, and moves the account to the
new address. The new address must be on your admin list, by exact address or domain, unless they made
their brand with a sign-up link: a founder is on no list, and keeps their brand. Moving the
address signs the admin out on every device, as Firebase does for any email change, so their first
Google sign-in after the rename says the address changed and asks them to sign in with Google
once more, which then gets in. A different Google account is still refused, even one linked to
the admin's account. The id is recorded at an
admin's first sign-in, or at their next Google sign-in if they got in before this was added: until
then a rename is refused, and the app logs `jsonPayload.event="auth_sign_in_refused"` with the
reason `provider_email_changed`.

**Unconfirmed accounts.** Anyone holding your web app's public key can start a sign-up at Identity
Platform, so unconfirmed password accounts can collect. Once an hour the journey tick (the
`lifecycle-tick` job) looks for password accounts still unconfirmed after 7 days that never got
in. With `PASSWORD_CLEANUP_DELETE_ENABLED` off, as `npm run selfhost` leaves it, it only logs each
one: search Logs Explorer for `jsonPayload.event="auth_unconfirmed_sweep"` and look at the
`would_delete` lines (they give the address's domain, never the address). Once they look right,
set `PASSWORD_CLEANUP_DELETE_ENABLED` to `"true"` and roll out: it deletes them, at most 500 a run.
The sweep lists and deletes accounts as the app's runtime service account
(`firebase-app-hosting-compute@<your-project-id>.iam.gserviceaccount.com`), the same account that
already sets sign-in claims. If the `auth_unconfirmed_sweep_summary` line carries an `error` such as
`auth/insufficient-permission`, give that account a role with `firebaseauth.users.get` and
`firebaseauth.users.delete`, for example Firebase Authentication Admin.

**Visitor addresses behind Google's load balancer.** The limits on codes count requests per
visitor address. With `TRUSTED_CLIENT_IP_ENABLED` off, as `npm run selfhost` leaves it, that is the
first `X-Forwarded-For` entry, which a visitor can write themselves. On, it is the entry
`TRUSTED_PROXY_HOPS` places from the right (2 when empty, 0 to 5), the one Google's load balancer
adds. Measure your copy's header first: at most every 10 minutes per instance the app logs
`jsonPayload.event="forwarded_shape_sample"`, with how many entries the header had, the kind of
each (private, Google's front end, other) and the kind of the entry the switch would read, never
an address. When that entry is `other` (the visitor) on real traffic, set `TRUSTED_PROXY_HOPS` if
it isn't 2, then `TRUSTED_CLIENT_IP_ENABLED` to `"true"`, and roll out. A CDN in front of your
app adds its own hop: count it.

**Requests for the admin from other addresses.** A page on another address, one under your own
domain included, can't call the admin: the app answers 403 and logs
`jsonPayload.event="admin_door_note"` with the area asked for, never whose page it was. Links in
emails and the way back from signing in to another service still open. If something real is turned
away, set `ADMIN_DOOR_MODE` to `"notes"` in your settings file and roll out: the lines keep
coming and nothing is refused while you look into it.

**Trying it on your laptop.** `npm run local` turns password sign-in on with the Auth emulator. No
email is sent: the code is in the server log, `.local/local.log`, on a line that starts
`[email:log]` with the subject `<code> is your YouGrow code`. Only addresses on the local admin
list get a code, and people who came with a sign-up link that is open: add an address to
`ADMIN_ALLOWED_EMAILS` in `.env.local` and restart `npm run local`.

## Host pages built in an editor (optional)

A brand can build a page in its own AI editor, save it to an idea in YouGrow and press Publish. The
page then opens at the brand's own address under a name you pick, such as
`acme.pages.example.com`. A published page is code someone else wrote, so it is served by a small
server of its own that holds no keys, not by the app.

```bash
npm run selfhost -- --project <your-project-id> --apply addon:sites-hosting --pages-host pages.example.com
```

Pick a name under a domain you own that nothing else uses. The app can't be under it. The add-on
makes these, all called `yougrow-pages` or starting with it:

- a private bucket for the files of live pages, and one a region for drafts. A deleted file is gone
  at once;
- the pages server, on Cloud Run, with an identity that can read live pages and nothing else. Only
  the load balancer can reach it, it stops when nobody visits, and at most 10 copies run;
- one internet address, one certificate for every address under your name, and a load balancer that
  sends `http` on to `https` and makes one visitor wait after 1,200 requests in a minute.

To see every command first without running any, use the script the add-on runs:

```bash
node infra/sites-hosting/setup.mjs up --project <your-project-id> --pages-host pages.example.com --app-url https://<your-app> --dry-run
```

**Then add two DNS records** where your domain is looked after. The add-on prints them: a `CNAME`
that proves the name is yours, and an `A` record for every address under it. Keep both: Google
renews the certificate with the first. If your domain has `CAA` records, they have to allow
`pki.goog`. The certificate can take up to an hour. See where it is up to with:

```bash
node infra/sites-hosting/setup.mjs verify --project <your-project-id>
```

Roll out the app, and Publish is there for admins on an idea's Page & widget tab.

**Good to know.**

- Run the add-on again after you update YouGrow: it builds the pages server again when its code
  changed, and leaves the rest as it is. That is also how the server gets security updates to Node.
- Before you open hosting to brands you don't know, ask for your pages name to be added to the
  [Public Suffix List](https://publicsuffix.org/submit/). Browsers then keep each brand's cookies to
  its own address. Without it a hostile page can set so many that your other pages, and the app where
  it shares the domain, won't load for that visitor until they clear their cookies.
- Turning `SITES_HOSTING_ENABLED` off stops new drafts and publishing. Pages that are live stay
  live: take them offline first, or take hosting down.
- The people on `LOOPS_OPERATOR_EMAILS` can take any page down from Page reports. It is gone within a
  minute.
- At most 10 copies of the server run, but what visitors download is billed too, and nothing caps
  that. Set a [budget alert](https://cloud.google.com/billing/docs/how-to/budgets) on the project.
- Cloud Run keeps a log of requests for 30 days, with each visitor's internet address. Your privacy
  notice should say so.
- The add-on lets your reCAPTCHA key work under the name too. If you made the key by hand, add the
  name to its domains, or sign ups from hosted pages are refused.
- To keep hosting for some brands only, set `GRANTED_ONLY_FEATURES` to `site_hosting` and grant
  brands with `scripts/grant-feature.ts`.

**Take it down** when you no longer want it. Every hosted page stops opening.

1. Delete the `A` record. The script won't start while it still points here, because whoever Google
   gives the internet address to next could show pages under your name.
2. Run `node infra/sites-hosting/setup.mjs down --project <your-project-id>` (with `--dry-run` first
   to see what goes). It removes everything but the buckets, which hold brands' files.
3. Take `SITES_PAGES_HOST` out of your settings file and roll out.

## Let founders in with a link (optional)

You make a link, send it to a founder, and they make an account and a brand of their own on your copy,
without being on your admin list. They never see your brand. A link has a number of places and a last
day. The help pages for it are `/help/signup-links` for you and `/help/start-your-brand` for them.

Check these once, before you turn it on:

1. **Who may make links.** Put your own address, and those of anyone else who runs the copy, in
   `LOOPS_OPERATOR_EMAILS`, with commas between them. Only those people see Settings › Sign-up links.
2. **The main brand.** `ADMIN_BOOTSTRAP_TENANT_ID` has to name your copy's main brand, or no brand can be
   stopped.
3. **Plans.** With `PLANS_ENABLED` and `NEXT_PUBLIC_PLANS_ENABLED` on, a founder starts on Free. With
   plans off, every brand has every feature. What founders make with AI and the emails they send are on
   your bill either way: Free's AI credits and emails a month are shown, and going over them stops nothing
   yet.
4. **How they sign in.** Google works for any Google account once your project's consent screen lets
   everybody in: Google Auth Platform, Audience, then **Make external** and **Publish app**. While that page
   says Internal, only people in your organisation can sign in, and while it says Testing, only the accounts
   you add there. With links on, and after that for as long as a founder has a brand here, the sign-in page
   offers any Google account, also where `NEXT_PUBLIC_ADMIN_HD` names your domain. Who gets in is still your
   admin list and your founders. For an email and a password as well, set up
   [Email and password sign-in](#email-and-password-sign-in-optional). Its codes need an email provider.
5. **The name your emails come from.** Until a founder verifies a domain of their own, their emails go from
   your `EMAIL_FROM` address, and the name in the inbox is theirs, `via`, then yours. Give `EMAIL_FROM` the
   name you want there: `YouGrow <hello@example.com>`. Answers come to that address until they set a
   Reply-to of their own, so somebody should read it. Settings › Sending saves one only with a privacy
   policy of theirs; an idea's own Settings tab takes one without. An unhappy reader marks your address as
   spam, so send links to people you know, a few places at a time. Verifying a domain needs Mandrill as
   your email provider: on a copy that sends with Resend, `via` and your address stay.
6. **Your own pages.** With a [privacy policy and terms](#your-privacy-policy-terms-and-dpa) on the copy,
   founders agree to them as they make their brand, and the brand keeps which text it was. Other people's
   customers will be in your database: the DPA is for that. Their forms and emails link
   `EMAIL_DEFAULT_PRIVACY_URL` until they add a privacy policy of their own.
7. **An idea to start with (optional).** `IDEA_START_ENABLED` also asks a founder what they are making.
   Their sentence becomes their first idea, on a page that waits until they publish it, and no AI writes
   any of it. It needs the page editor: `SITES_PAGES_ENABLED`, `SITES_LOOKS_ENABLED`,
   `SITES_BLOCKS_ENABLED`, `SITES_PUBLISH_ENABLED` and `SITES_EDITOR_ENABLED`. Until the page has it, the
   sentence is kept with the brand's name in the default database, not in the region the founder picked.

Then add `SIGNUP_LINKS_ENABLED` to `SWITCHES_ON` in your settings file and roll out. Open Settings ›
Sign-up links, press **New link** and send its address to a founder.

A link's address lets in whoever has it, until its places run out or it ends. YouGrow's own log names a
link by its id alone. Google's request log for your app keeps the addresses people open, this one's
included, so whoever may read your project's logs could open it. With password sign-in, Google's
reCAPTCHA runs on the link's page too, as on your sign-in page.

Taking `SIGNUP_LINKS_ENABLED` out closes every link and hides the tab. Founders who have a brand still
sign in to it.

## Stop or delete a brand

The people who run a copy can close a brand and, a day later, delete it. Both are scripts you run in
this folder on your own computer, and neither changes anything until you add `--apply`. A brand made
with a sign-up link can also be stopped and started again in the app, on Settings › Sign-up links
([Let founders in with a link](#let-founders-in-with-a-link-optional)). Nobody can delete one from the
app.

Sign in once first, as someone who may change the project. The second line names the project your
requests count against, which Firebase Auth asks for:

```bash
gcloud auth application-default login
gcloud auth application-default set-quota-project <your-project-id>
```

`npx tsx scripts/selfhost/create-workspace.ts --project <your-project-id> --list` shows every brand's id.
The one in `ADMIN_BOOTSTRAP_TENANT_ID` in your settings file is your copy's main brand, the one its own
admins are in. It can't be stopped or deleted, so both scripts ask which it is.

### Stop it

```bash
GOOGLE_CLOUD_PROJECT=<your-project-id> ADMIN_BOOTSTRAP_TENANT_ID=<main-brand-id> npx tsx scripts/stop-brand.ts --tenant <brand-id>
```

That shows the brand and what would happen. Add `--apply --by <label>` to do it. The label is a short
name for who did it, such as `sam`, never an address.

While a brand is stopped:

- nobody can open it, and whoever tries is told it is stopped. People whose own brand it is are signed
  out. Somebody who works in it from a brand of their own stays signed in there;
- its pages, forms and invite links are closed, and its app's keys are refused;
- nothing is sent, posted, read or written for it;
- its work is kept, and what it owes people goes on: unsubscribe links, bounces, spam reports, a no to
  email its app sends, and erasing somebody who asked before or whom its app deletes.

It counts at once for anyone signing in. A page that was open can go on for about 30 seconds, its pages
at its own address for a minute, a job that was running for 2, and a chat with Vizzy, or a site or a
repo that was being read, for up to 15. For a brand with pages at its own address, put
`SITES_LIVE_BUCKET=<the bucket in your settings file>` in front too, or the app closes them within a
day.

**Start it again** with the same command and `--start`. Its people sign in as before. Nothing goes out
late: what came due meanwhile is marked not sent, for someone in the brand to send if it still makes
sense, and its journeys come back paused. If it has an app of its own connected, what that sent
meanwhile was refused. Wait a minute, then have it send every user's current state again before anyone
turns a journey on, and once more when the journeys are on, so whoever signed up meanwhile is taken in.
A journey leaves out sign-ups older than its settings say, 72 hours unless changed. So after a longer
stop, raise **Ignore events older than (hours)** on its Settings tab, up to 720, and **Stop after
(days)** too if that is shorter, and publish it before turning it on. **Your figures** offers nothing
of a month it was stopped in, since part of that month wasn't kept.

### Delete it

**There is no way back.** So the brand has to have been stopped for a day, and the script won't start
until it knows every place your copy keeps things.

1. Your copy needs its audit log: the record that the brand was deleted, in a bucket nobody can change.
   If `AUDIT_LOG_BUCKET` isn't in your settings file, make one with
   [`infra/audit-log`](../infra/audit-log/README.md).
2. Run it to look:

   ```bash
   GOOGLE_CLOUD_PROJECT=<your-project-id> ADMIN_BOOTSTRAP_TENANT_ID=<main-brand-id> AUDIT_LOG_BUCKET=<bucket> npx tsx scripts/delete-brand.ts --tenant <brand-id>
   ```

   It names each setting it still needs and what is kept there. Put those in front as your settings
   file has them. For one your copy doesn't have, add `--without` and its name. Be sure that it
   doesn't: this refuses when it finds a record of something there, but not everything has one, such
   as the views of the brand's forms, its chats with Vizzy and some pictures. It says each time what
   it didn't look in, and running it again with the setting takes what was there. The first lines say
   where it would delete from: check that each is this copy's. A bucket outside your project stops it.
3. Read what it shows: how much there is of each kind, what becomes of the brand's people, what stays
   and why, and what only you can remove, such as its domain at your email provider. Keep that last
   list.
4. Run it again with `--apply --by <label>`.

**What goes:** all the brand has. Its ideas, pages, sign ups, people, emails, journeys, posts, files,
knowledge, connections and keys, its chats with Vizzy and what Vizzy remembers. Somebody who is
in another brand keeps their account, and signs in to that one if they are on the admin list. Anybody
else's account is deleted. An organisation it shares stays with its other brands, and the brand takes
its own Work out of it first.
[ONTOLOGY.md](ONTOLOGY.md) says of every kind of thing whether it goes with its brand.

**What stays, and why:**

- The audit log: what was deleted, when, how much of it and by whom, with ids and your label. For an
  idea somebody archived, restored or deleted earlier it also has the idea's name, that person's email
  address and role, and the reason they gave.
- Who stopped, started and deleted the brand, by id. No other brand is ever given that id.
- Which domains it had, so the next brand to ask for one has to prove it, and the names its own address
  had, so an old link never opens another brand's page.
- BigQuery's copy of its sign ups and email events. A sweep takes out who they were about within two
  days, while `BQ_ANONYMISE_DELETED_ENABLED` is on.
- What Google keeps for a while of anything deleted, by your project's own settings: a bucket's soft
  delete and old versions, Firestore's point in time recovery and backups, BigQuery's history, and logs.
- Cloud Run's list of the site reader's last 1,000 runs, for all brands. Each has its brand's id, the
  address it read, and the topic and tags somebody gave it.
- In an organisation it shared, how a repo of its own ships, when neither its connections nor its tasks
  name that repo any more: nothing says whose it was.
- What your email provider keeps of the emails it sent, and its people in a Mailchimp audience until you
  take them out: the script says which.
- What is in accounts that belong to its people: posts it published on LinkedIn or X, and decks they
  saved to their Google Drive.

**If it stops half way**, it says where and why. What is gone is gone, and the brand can't be started
again. Put right what it names and run the same command: it carries on from there. Run it once more
whenever you like, to take anything that came in since, such as a late bounce, or what a wrong
`--without` left. The audit log keeps a line for each run, with what that run deleted: add them up for
the whole. A run that was cut off, rather than stopped by itself, left only that it began, so what it
had deleted by then is in no line.

**Afterwards**, an unsubscribe link in an old email says the sender's account has been deleted. If the
brand was in `MAILCHIMP_SHARED_AUDIENCE_TENANTS` or `WAITLIST_ENGINE_PILOT_TENANTS` in your settings
file, take it out.

To try both on your laptop, add `--local` while `npm run local` is running. There it needs no settings,
no audit log and no day's wait.

## Your settings file

`apphosting.live.yaml` sits beside `apphosting.yaml`. App Hosting merges it over
`apphosting.yaml` at build time when the backend's environment name is `live`
([multiple environments](https://firebase.google.com/docs/app-hosting/multiple-environments)).
Every feature starts off. Your file turns features on by listing their switches in
`SWITCHES_ON`, one name a line; `src/lib/switches/switches.json` lists every switch and what it
turns on.

- **To turn a feature on**, add its switch to `SWITCHES_ON` in your file and roll out. **To turn
  one off**, take it out of the list. To hold one off whatever the list says, give it an entry of
  its own with `value: "false"`.

  ```yaml
  - variable: SWITCHES_ON
    value: >-
      BRAND_MAP_ENABLED
      LIFECYCLE_ENABLED
    availability:
      - BUILD
      - RUNTIME
  ```

- **Check your file before you push**: `npm run check:settings -- --env live`. App Hosting can
  hand a rollout only 51,200 bytes of settings, and past that it rolls out with no settings at
  all, though the build says it succeeded. The check fails at 80% of that, and when `SWITCHES_ON`
  names something that isn't a switch. `npm run doctor -- --cloud` checks the same, and that the
  build serving your app has its settings.
- **A file from before `SWITCHES_ON`**, with an entry per switch, still works.
  `npm run switches:pack -- apphosting.live.yaml` moves those entries into the list and shows it
  changes nothing; add `--write` to save it.
- **Left off on purpose** (the top of your file lists them with why): YouGrow's own
  marketing site and Google Analytics, and the switches an add-on turns on.
- **Each switch has a kind** in `src/lib/switches/switches.json`. A `capability` switch needs something set up
  outside the code first (its add-on, a key, a Google Cloud service, your own legal texts), so
  turn it on after that. An `ops` switch is a choice about how your copy runs, such as deleting
  unconfirmed accounts or reading personal data from connectors: read its line before you turn
  it on. A `release` switch is a new feature on its way to being simply on: when an upgrade
  retires one, the feature is on whether your list named it or not, and
  `npm run check:settings` points at the name so you can take it out of `SWITCHES_ON`.
- **Secrets** are referenced by name (`secret: email-worker-secret`). Add one with
  `firebase apphosting:secrets:set <name> --project <id>` and give the backend access with
  `firebase apphosting:secrets:grantaccess <name> --backend <backend> --project <id>`
  ([configure App Hosting](https://firebase.google.com/docs/app-hosting/configure)).
- **A custom domain:** add it to the backend
  ([custom domains](https://firebase.google.com/docs/app-hosting/custom-domain)), then set
  `NEXT_PUBLIC_PLATFORM_ORIGIN`, `EMAIL_LINK_ORIGIN` and `CONNECT_ISSUER` to it (and
  `CONNECTORS_OAUTH_ORIGIN`, with the new redirect address on your Google client, if you use
  Sign in with Google for connected data), add it to the authorised domains, re-point the scheduled jobs with `--app-url https://<domain>
  --apply scheduler`, and roll out.

Re-running `--apply envfile` only adds entries that are missing. It never changes one you set.

## Keep your fork up to date

```bash
git remote add upstream https://github.com/ygai-jezl/vizzyblmrkt   # once
git fetch upstream
git merge upstream/main
```

Merges don't clash with your settings: they live in `apphosting.live.yaml`, a file the
upstream repo never has. New features arrive as switches in `src/lib/switches/switches.json`,
off until you add them to your `SWITCHES_ON`, so nothing changes until you turn them on. After a merge, run the plan:
it shows anything new to set up (a new secret, say). Then push, or `--apply rollout`.

**Upgrading to connected data.** It adds a core secret, `connectors-vault-key`. On a copy set up
before it, `npm run doctor -- --cloud` reports it missing. Run
`npm run selfhost -- --project <id> --apply core` before you roll out: the `secrets` step makes
the key, the `backend` step gives the backend access to every secret added since it last ran,
and the `envfile` step adds `CONNECTORS_VAULT_KEY` to your settings file by name. Then run
`FIRESTORE_DATABASES='(default)' bash infra/lifecycle/setup.sh ttl <id>` once for its time to
live (with the regions add-on, `FIRESTORE_DATABASES='(default) signups-eu signups-asia'`; see
Connected data above), and roll out.

**Upgrading to Sign in with Google for connected data.** Nothing changes until you follow Connect
Google data on your own copy above. Run
`FIRESTORE_DATABASES='(default)' bash infra/lifecycle/setup.sh ttl <id>` once more (with
`signups-eu signups-asia` added for the regions add-on), for the sign in states' time to live; it
is safe to run again.

**Upgrading from a version before 25 December 2026.** The admin's cookies have new names
(ADR-0052), and this version no longer reads the old ones. Everyone signs in once more, and anyone
who works in several brands picks theirs again. To keep people signed in, roll out `main` at commit
`53564d338` first, which reads both names, and the newest version 5 days later.

**Upgrading to collected numbers.** `CONNECTORS_COLLECT_ENABLED` collects each connection's numbers
once a day and keeps them 90 days (ADR-0012); `npm run selfhost` keeps it off. Before you turn it on:

1. Run `FIRESTORE_DATABASES='(default)' bash infra/lifecycle/setup.sh ttl <id>` once more (with
   `signups-eu signups-asia` added for the regions add-on). It adds the time to live on
   `metric_snapshots.ttlAt` and `data_signals.ttlAt`; `setup.sh verify <id>` shows both ACTIVE.
2. Deploy the index file, which exempts `metric_snapshots.rows` and both `ttlAt` fields from
   indexing: `firebase deploy --only firestore:indexes --non-interactive --project <id>`, then
   `setup.sh verify <id>` again. **Never add `--force`, and never answer yes to deleting field
   overrides:** every time to live comes from `setup.sh ttl`, not the index file, so that delete
   removes all of them.

With brand search too (`addon:search`, which turns it on), `CONNECTORS_SEARCH_TEXT_ENABLED` puts
each Search Console connection's top searches into brand search, found only by those who may read
the connection (ADR-0013). It does nothing until collected numbers are on.

**Shared connections across your brands.** `CONNECTORS_SHARING_ENABLED` lets an organisation's
owners connect Search Console, Google Analytics or Cloudflare once and give each of its brands one
site, property or zone (ADR-0015). The sign in is kept in the region of the brand it was connected
from, and each brand's numbers stay in that brand's own region. `npm run selfhost` keeps it off.
Organisations count only with plans on, so a copy that wants sharing:

1. turns plans on as above with `PLANS_NEW_ORGANISATION_PLAN` left empty, so every organisation is
   on Self-hosted and nothing is limited, and runs `scripts/backfill-organisations.ts --plan self_hosted`;
2. adds its owners with `scripts/set-plan.ts --organisation <orgId> --add-owner <uid>` and combines
   brands with `scripts/move-brand.ts`;
3. runs `setup.sh ttl <id>` once more (the time to live on `organisation_connection_activity.ttlAt`)
   and deploys the index file without `--force`, as for collected numbers below;
4. sets `CONNECTORS_SHARING_ENABLED` to `"true"` and rolls out.

Before you turn it off for good, or roll back to a build from before it, disconnect every shared
connection or run `npx tsx scripts/connectors-purge.ts --organisation all` (a dry run), then with
`--apply --by <label>`: older builds can't remove an organisation's sign ins or Google addresses.

**Brands in an organisation.** `ORGANISATION_JOIN_ENABLED` lets owners combine brands themselves on
Settings › Organisation (ADR-0015): **Bring in a brand you run** moves a brand from another
organisation they also own into theirs, on its plan, and **Move out** gives a brand an organisation of
its own on the same plan, with the mover as its only owner. Both need plans on, and a real
`tenant_users` row with role admin for the brand: the brand someone first signed in with counts only
once they have a row for it. Bring in refuses a plan that would turn a feature off or lower a cap.
Every move ends the brand's shared parts from the organisation it leaves, and disconnects that
organisation's connections when it is left with no brands, whatever `CONNECTORS_SHARING_ENABLED` says.
`npm run selfhost` keeps it off; with it off, `scripts/move-brand.ts` still combines and splits brands.

**Settings history.** `SETTINGS_HISTORY_ENABLED` turns on Settings › History: every change to fields,
journeys, product catalogs and shared connections, a restore as a new version (a journey into its
draft only) and JSON export. It needs the `lifecycle_versions` and `catalog_revisions` indexes in
`firestore.indexes.json` READY first, and nothing else.

**Erasing archived values.** `SETTINGS_ERASE_ENABLED` lets an owner erase an archived field's values
30 days after its archive (ADR-0023). It needs `SETTINGS_HISTORY_ENABLED`, plans on (`PLANS_ENABLED`)
and an owner of the organisation with a real `tenant_users` admin row for the brand (owners are added
with `scripts/set-plan.ts --organisation <orgId> --add-owner <uid>`). `npm run selfhost` keeps it off.

`CONNECTOR_SIGNALS_ENABLED` turns collected Search Console numbers into suggestions in the brand map,
Review, Next up and the context pack; `npm run selfhost` keeps it off. Turn it on only after
`CONNECTORS_COLLECT_ENABLED`, and only once the agent action indexes in `firestore.indexes.json`
(the `agent_actions` composites, deployed by step 2 above) show READY in every database:
`firebase firestore:indexes --project <id>` (with `--database signups-eu` and
`--database signups-asia` for the regions add-on) or the console's Indexes page. Its suggestions
come only from connections both members and Vizzy may read, so they also need
`CONNECTORS_CHAT_ENABLED` (the Vizzy add-on).

**Upgrading to email and password sign-in.** Nothing changes until you run `addon:password`
(Email and password sign-in above). Before you do, run
`FIRESTORE_DATABASES='(default)' bash infra/lifecycle/setup.sh ttl <id>` once more, for the time to
live on `email_codes.ttl`, `email_code_guards.ttl` and `email_confirm_links.ttl` that removes old
sign-in codes, their counts and the links sent in place of a code; it is safe to run again.

**Upgrading to image style versions.** `IMAGE_STYLE_VERSIONS_ENABLED` keeps the look each painted
image style learns from your team's thumbs up and down as versions in the brand's own database, with
Undo, Pause and Forget on Brand › Image style (ADR-0028; the how-to is `/help/what-yougrow-learned`).
It learns about once a day per brand on the lifecycle tick, so it needs the tick's Cloud Scheduler
job too. A new copy has it on, and its core steps deploy the index file and set the time to live. On
a copy set up before it, do these two first, because a later `--apply envfile` adds the switch as
`"true"`:

1. Deploy the index file, as for collected numbers above, never with `--force`:
   `firebase deploy --only firestore:indexes --non-interactive --project <id>`. It adds the image
   index read oldest first, `image_assets (tenantId, createdAt)` ascending, which the check on each
   look needs, and exempts the learning counts (`loop_days.d`, `loop_days.ttlAt`, `loop_lane.d`),
   each image's stamp (`image_assets.made`) and its team note (`image_assets.brandVoteNote`) from
   indexing. Wait until the image index shows READY: `firebase firestore:indexes --project <id>`
   (with `--database signups-eu` and `--database signups-asia` for the regions add-on).
2. Run `FIRESTORE_DATABASES='(default)' bash infra/lifecycle/setup.sh ttl <id>` once more (with
   `signups-eu signups-asia` added for the regions add-on). It adds the time to live on
   `loop_days.ttlAt`, which removes a week's learning counts 70 days after the week, or 2 years after
   it once they are folded; `setup.sh verify <id>` shows it ACTIVE. Nothing reads the counts by their
   age, so learning works before it is ACTIVE; old weeks just stay longer.

Learning calls Gemini under its own purpose, Learning and checking it helps: once when someone votes
on or uploads an image not yet described, and at most 2,000 times a day across your copy on the
tick. None of it counts against a brand's allowance. Turned off, images go back to the look on the
brand record as it was when the brand's looks were first copied into versions, less any that Forget
or Reset cleared.

**Upgrading to the learning loops.** `LOOPS_ENABLED` records what made each thing YouGrow makes,
counts what each brand's team does with it, widens the loops lane on the lifecycle tick to every
kind, and lets Vizzy read a brand's own counts with `get_learning` (ADR-0029; the how-to is
`/help/what-yougrow-learned#counts-across-brands`). A new copy keeps it off, since it counts what
every brand on the copy makes and keeps: turn it on in your settings file once your own privacy page
says so, set `LOOPS_OPERATOR_EMAILS`, and on a copy with Vizzy run `--apply addon:vizzy` again so
Vizzy has the new tool. **Loops counts stay inside this copy:** the weekly counts across brands
(`fleet_cells`) and the lane's bookkeeping (`loop_lane`) are written to your own project's
`(default)` database as counts of organisations, never images, words or people, and nothing is sent
to YouGrow or to any other copy. Settings › Loops shows them only to the addresses in
`LOOPS_OPERATOR_EMAILS`; left empty, no one sees them. A brand leaves them with Help check that
learning works in Settings › General. If your copy holds other people's brands, say this in your
privacy policy and DPA before you turn it on ([Your privacy policy, terms and DPA](#your-privacy-policy-terms-and-dpa)).
On a copy set up before it, deploy the index file first, as for image style versions above, never
with `--force`: it exempts the counts (`fleet_cells.n`) and each record's stamp
(`email_sends.made`, `campaign_scheduled_posts.made` and `agent_actions.made`) from indexing.

**The weekly retro.** `LOOPS_RETRO_ENABLED` gives the people who run your copy a weekly retro
(ADR-0042; the how-to is `/help/weekly-retro`). Every Tuesday, in the loops lane of the lifecycle
tick, it reads your copy's counts across brands, one organisation's Work and its delivery line, the
learning registry and the pull requests merged into your copy's repo. It writes one entry into that
organisation's Work › Log and suggests up to 3 tasks in Review. It never adds a task itself, calls no
model, and needs no new service, secret, scheduler job or GitHub permission. A new copy keeps it off,
and `npm run selfhost` leaves it off. To turn it on:

1. Set `LOOPS_OPERATOR_EMAILS` to the addresses of the people who run your copy. Only they see the
   retro; with none set, nobody does. No coding agent or Work key ever reads it.
2. Turn on `WORK_ENABLED`, and `WORK_DELIVERY_ENABLED` to read your repo (below). The repo is
   `LOOPS_SOURCE_REPO`, else the one your copy builds from ([Building from another repo](#building-from-another-repo)):
   list it on a GitHub App connection of one of the organisation's brands. With `LOOPS_ENABLED` off
   it reads your Work, delivery line, registry and repo, and says the counts across brands are off.
3. On a copy set up before it, deploy the index file, never with `--force`:
   `firebase deploy --only firestore:indexes --non-interactive --project <id>`. It exempts each
   entry's body (`work_log.retro`) from indexing.
4. Set the switch to `"true"` in your settings file and roll out. On a copy with Vizzy, run
   `--apply addon:vizzy` again so Vizzy has `get_retro`, which reads the retro for the people who
   run the copy in the brand it writes into, with no count across brands.
5. As an owner of the organisation it should write into, open Settings › Loops in one of its brands
   and press its Write it into button. Run it now there reads the last closed week once it is ready,
   from Tuesday 08:00 in that brand's time zone.

The entry keeps counts of 10 or more organisations, in words, in that organisation's own Work, and
"fewer than 10" for the rest, which stay in the Loops section. If your copy holds other people's
brands, say in your privacy policy and DPA that the people who run it read these counts weekly and
keep them in their own Work ([Your privacy policy, terms and DPA](#your-privacy-policy-terms-and-dpa)).

**Upgrading to Work's delivery line.** `WORK_DELIVERY_ENABLED` shows where each Work task's GitHub
pull request is: Building, In review, Merged, In this copy and On for users (ADR-0038; the how-to is
`/help/work#delivery`). It reads through your read-only GitHub App, with a token narrowed to one
repository that asks for pull requests, checks, commit statuses and metadata, all read only, and never
for code. It runs on the lifecycle tick, so it needs the tick's Cloud Scheduler job, and it needs
`WORK_ENABLED`. `addon:github-app` turns it on with a new App. On a copy whose App was made before
it, do these first, then turn it on yourself:

1. Deploy the index file, as for collected numbers above, never with `--force`:
   `firebase deploy --only firestore:indexes --non-interactive --project <id>`. It exempts each task's
   line (`work_tasks.delivery`) and each Log row's detail (`work_log.detail`) from indexing.
2. Add the three reads to your App and accept them on your own installation
   ([An App made before this version](#an-app-made-before-this-version)).
3. Say in your privacy policy what Work keeps from a pull request linked to a task: its number,
   title, state, branch, commit ids and check counts, never its description, comments, author or
   code, with the title cleared 30 days after YouGrow can no longer read it. A title from a private
   repository is kept with its task, in that task's region ([Your privacy policy, terms and DPA](#your-privacy-policy-terms-and-dpa)).
   If you turn on the weekly retro, it keeps the numbers of pull requests merged into your branch and
   the names of checks that failed on them, never their titles, descriptions, authors, files or code.
   If you turn on How you ship (`WORK_SHIP_PATH_ENABLED`), it keeps, for each repository your brands'
   tasks ship from, the numbers of the pull requests that took them to users, branch and check names,
   counts and times, never titles, descriptions, commit messages, authors, files or code.
4. If your pull requests are in a repo other than the one your copy builds from, set
   `LOOPS_SOURCE_REPO` to it, as owner/name ([Building from another repo](#building-from-another-repo)).
5. Set the switch to `"true"` in your settings file and roll out.

**One backend per database.** Each backend keeps what it runs in its own `delivery_copy` document,
named after the backend, but every backend on a database shares its tasks. Two backends on one
database would each write the same tasks' lines, so a task would show whichever read last. Give each
backend its own Firestore database, such as a dev copy and a live copy in separate projects.

**Brand search holds the brand map's meaning.** The brand map's duplicate checks, What we've seen's
matching and repeat checks, and the competitor article checks find things by meaning in brand search
(ADR-0025, ADR-0040), through `SEARCH_FAMILY_INDEX_ENABLED`, which `addon:search` turns on. It keeps
the brand map, the notes and competitor articles in brand search for every brand, with what each is
(proposed, decided, kept, asked or answered). People's search still shows only what it showed
before. On a copy whose `addon:search` was set up before this switch, run
`npm run selfhost -- --project <id> --apply addon:search` again, then:

1. Roll the new settings out first: until your app runs with the family switch on, its scheduled
   check takes out what the fill writes.
2. Fill it: `npx tsx scripts/search-backfill.ts --settings apphosting.live.yaml --all-brands --kinds
   subject,situation,note,question,competitor` prints each brand's chunks, tokens and cost, and why
   each record would be indexed; run it again with `--apply`. It follows the switches in the settings file you name, and refuses to run
   without one or `--all-brands`. Until it has run, the checks find less than they will.

Without `addon:search`, or with the family switch off, nothing is embedded for these checks and the
duplicate checks work by shared words (decision 43): a proposed subject is marked as looking like one
on your map when their names are close in wording, the nearest subjects are those sharing the most
words with the text, and an article's new questions for your team skip any whose wording is close to
one already asked. Notes then reach an article only through the subjects they are linked to, and
the competitor article checks say they can't tell rather than guess. Either way, a note ticked as
naming a customer reaches an article only through its subject.

**Coming from a version with `brand_map_vectors`.** Earlier versions kept this meaning in
`brand_map_vectors`, embedded with `text-embedding-005`, which Google retires on Vertex AI on
1 April 2027. This version never reads, writes or deletes it, and its four switches are gone:
delete `SEARCH_SUBJECT_READS_ENABLED`, `SEARCH_NOTE_READS_ENABLED`, `SEARCH_COMPETITOR_READS_ENABLED`
and `SEARCH_OLD_VECTORS_RETIRED_ENABLED` from your settings file (left in, they do nothing). On a
copy with `addon:search`, fill brand search as above before you upgrade, so the checks have it from
the start. Then empty the old store, which nothing reads any more:

1. With `addon:search`, before you upgrade: on the version you run now, turn on the three read
   switches, then `SEARCH_OLD_VECTORS_RETIRED_ENABLED`, and run that version's delete script,
   `retire-old-vectors.ts` in its scripts folder, with `--settings apphosting.live.yaml`, then
   again with `--apply`. It counts what each brand holds first, and refuses while a brand's notes
   or articles are missing from brand search.
2. Otherwise, or after you upgrade: delete the `brand_map_vectors` collection in each of your
   databases (`(default)`, and `signups-eu` and `signups-asia` with the regions add-on), in the
   Firebase console or with
   `firebase firestore:delete brand_map_vectors --recursive --database <database> --project <id>`.

**The delete can't be undone.** The old store's vector index has left the index file too:
deploying the file without `--force` leaves it in place, so delete it in the Firebase console, under
each database's indexes.

### An App made before this version

`infra/github-app/create-app.mjs` makes an App that asks for five reads: contents, metadata, pull
requests, checks and commit statuses. An App made before this version asks for the first two only,
and `addon:github-app` counts as done once `GITHUB_APP_ID` is set, so running it again leaves your
App as it is. Until the App asks for the three new reads, owners and admins see "This copy's GitHub
App doesn't ask for pull request reads yet. Its owner adds them on GitHub." on Work and in Settings ›
Connections. Knowledge and Learn from repo keep working. To add them:

1. On GitHub, open the App's settings: **Settings › Developer settings › GitHub Apps** on the
   account or organisation that owns it, then **Edit** next to the App, then **Permissions & events**.
2. Under **Repository permissions**, set **Pull requests**, **Checks** and **Commit statuses** to
   **Read-only**. Leave **Contents** and **Metadata** as they are, and the webhook off. Save.
3. GitHub asks every installation to accept the new permissions, your customers' too, so do this
   once your privacy policy says what Work keeps (above). An owner of each account accepts them on
   the installation's settings page. Until one does, that brand's GitHub row in Settings ›
   Connections says it is waiting, with **Review on GitHub** for its admins.
4. Change the App's description to say what it reads, if you like: "Read-only access so YouGrow can
   learn how your product works and follow your pull requests and their checks. YouGrow never
   changes your code."

### Building from another repo

Work's delivery line says In this copy once the commit your copy runs has a pull request's merge, so
each build needs to know its commit. It looks, in this order:

1. A `.build-commit` file at the root of the folder being built:

   ```
   repo acme/yougrow
   commit <the 40 character commit id>
   branch main
   ```

   The `branch` line is optional.
2. Git: the checkout's commit, its branch and its `origin` remote on GitHub.
3. Nothing, and the line stops at Merged.

Each build prints which it used, such as `[build] commit from file, .git missing`. The build log is in
the Firebase console: App Hosting, your backend, Rollouts.

- **A deployment repo** that merges this one, with your settings beside the code, builds its own
  merge commits, which GitHub doesn't know in this repo. Its sync writes `.build-commit` on every
  merge from upstream, naming this repo and the upstream commit it merged, and commits it to the
  deployment repo only. Never commit `.build-commit` to a public fork: `npm run check:private-paths`
  fails if you do. Set `LOOPS_SOURCE_REPO` to the repo your pull requests are in, such as
  `acme/yougrow`, since the build's own repo is the deployment repo.
- **`npm run selfhost`'s local source deploy** uploads the folder without `.git`. Before the upload
  it writes `.build-commit` from your git and removes it after, but only when there is none: one
  already there is left as it is, and the step says which commit it names. The file it writes starts
  with a line saying `npm run selfhost` wrote it, so one left behind by an upload you stopped is
  replaced by the next upload, and a build that has `.git`, such as `npm run local`, uses git over it.
- **A build that has the repo's `.git` folder** needs nothing more.

### Enterprise features

Merging upstream brings `src/ee`, the Enterprise code. Its features stay off without a
licence key, and none is released yet. To add a key once you have one:

1. Create the secret: `firebase apphosting:secrets:set enterprise-licence-key --project <id>`.
2. Give the backend access:
   `firebase apphosting:secrets:grantaccess enterprise-licence-key --backend <backend> --project <id>`.
3. Only then add `ENTERPRISE_LICENCE_KEY` to `apphosting.live.yaml` as
   `secret: enterprise-licence-key` (see [Your settings file](#your-settings-file)), and
   roll out.

**Keep that order.** A secret your settings file names but the project lacks, or the
backend can't read, fails the build with `Error resolving secret version`. Deleting `src/ee` gives a build with no
Enterprise code.

## When something goes wrong

Start with the read-only checks. Each problem comes with the command that fixes it:

```bash
npm run doctor -- --cloud --project <your-project-id>
```

| You see | Fix |
| --- | --- |
| The build fails with `Error resolving secret version` | The backend can't read a secret: `npm run selfhost -- --project <id> --apply backend` gives it access again |
| The sign-in popup says the domain isn't authorised | `--apply signin` adds your app's domain (or add it in the Firebase console, Authentication, Settings) |
| The sign-in page has no email and password fields | `PASSWORD_SIGNIN_ENABLED` must be `"true"` and an email provider set (`addon:email`); then roll out. `npm run selfhost -- --project <id> --json` says which is missing in the `detail` of `addon:password`, the switch included. Once the switch is on, `npm run doctor -- --cloud` checks the rest |
| Nobody gets a confirmation code | The address must be on `ADMIN_ALLOWED_EMAILS` exactly (the domain list is Google only), or the person has to have come with a sign-up link that is still open. Codes come from your email provider, so check its sending log too |
| "Access denied. This account isn't on the admin list." | Your Google email must be in `ADMIN_ALLOWED_EMAILS` in your settings file; roll out after changing it |
| "This workspace isn't set up yet." | `ADMIN_BOOTSTRAP_TENANT_ID` must name a workspace that exists (`npx tsx scripts/selfhost/create-workspace.ts --project <id> --list`) |
| Emails go to the log, not to people | No provider yet (`addon:email`). Product journeys also need `LIFECYCLE_MODE_CEILING` set to `"live"` |
| Scheduled jobs fail with 401 | The job's secret doesn't match the app's: `--apply scheduler`, then roll out |
| A hosted page doesn't open | `node infra/sites-hosting/setup.mjs verify --project <id>` says which part isn't ready: a DNS record, the certificate or the server |
| A founder reads "This link isn't open" | It ended, its places are used, or its address was cut short in a message. Settings › Sign-up links says which: copy it again, or make a new one. Every link reads the same while `SIGNUP_LINKS_ENABLED` is off |
| Somebody signs in and reads that their brand is stopped | Whoever runs your copy stopped it, or began to delete it. [Stop or delete a brand](#stop-or-delete-a-brand) says how to start it again |
| Delete a brand stops with `bad_data_connection` or `bad_organisation_connection` | The record of something it connected can't be read, and the last word says which part of it. In the Firebase console, Firestore, in the brand's region, look in `data_connections` by its `tenantId`, or in `organisation_connections` by its `organisationId`. Delete the record where that part is missing or wrong and run it again. Then end that sign-in at the service it was for, which YouGrow couldn't do |
| The backend doesn't read your settings file | Its environment name must match the file: App Hosting, your backend, Settings, Environment |
| Work's delivery line stops at Merged on your own repo's pull requests | The build log's `[build] commit from` line says where the build found its commit: with `none`, see [Building from another repo](#building-from-another-repo). When the pull request says "This pull request is in another repository, not the one this copy runs, so its line ends at Merged.", the copy counts another repo as its own: set `LOOPS_SOURCE_REPO` to the repo your pull requests are in, as owner/name. Owners and admins see which repo and commit the copy runs under the line only on a pull request in the repo it counts as its own. A private repo stops at Merged, because GitHub compares its commits only with code access, which the line never asks for |

The build log for each rollout is in the Firebase console: App Hosting, your backend,
Rollouts.

## Your privacy policy, terms and DPA

Your copy can show `/privacy`, `/terms` and `/dpa`, linked from the site footer. The texts are yours, so the code ships none.

1. Write them in Markdown as `legal/privacy.md`, `legal/terms.md` and `legal/dpa.md` at the root of your fork. Start each with a `# ` title. Any file you leave out just doesn't show.
2. Turn on `LEGAL_PAGES_ENABLED` in your settings file for the privacy policy and terms, and `LEGAL_DPA_ENABLED` as well for the DPA.

A page stays hidden while its text still has a `[placeholder]` in square brackets, so a draft never goes live by mistake. Links in the `[text](https://example.com)` form are fine.

## Embed the waitlist on another site

Copy the snippet from the admin **Widget** tab (`/admin/widget`). It looks like:

```html
<div data-vizzybl-campaign="beta-launch" data-vizzybl-type="WIDGET_1"></div>
<script src="https://<your-app-origin>/embed.js" async></script>
```

`/embed.js` turns each `div` into a self-resizing frame of `/embed/<campaign>` on your app's
address, so sign-ups, reCAPTCHA and the brand's look all work inside it. Widget types:
`WIDGET_1` (full form), `WIDGET_2` (email only, inline), `WIDGET_3` (email only, button
inside the field). Only `/embed/*` may be framed by other sites; every other page refuses
to be framed (see `next.config.ts`).

## How the steps map to Google's docs

- App Hosting: [get started](https://firebase.google.com/docs/app-hosting/get-started),
  [multiple environments](https://firebase.google.com/docs/app-hosting/multiple-environments),
  [configure](https://firebase.google.com/docs/app-hosting/configure),
  [deploy from local source](https://firebase.google.com/docs/app-hosting/alt-deploy),
  [custom domains](https://firebase.google.com/docs/app-hosting/custom-domain)
- Secrets: [Secret Manager best practices](https://cloud.google.com/secret-manager/docs/best-practices)
  (least privilege per secret; values sent on stdin, never on the command line)
- Firestore: [locations](https://firebase.google.com/docs/firestore/locations)
- Scheduled work: [Cloud Scheduler HTTP targets](https://cloud.google.com/scheduler/docs/schedule-run-cron-job)
- Sign-in: [Google sign-in for the web](https://firebase.google.com/docs/auth/web/google-signin),
  [password policy](https://cloud.google.com/identity-platform/docs/password-policy),
  [reCAPTCHA bot protection](https://cloud.google.com/identity-platform/docs/recaptcha-enterprise),
  [request logging](https://cloud.google.com/identity-platform/docs/activity-logging),
  [Admin API config](https://cloud.google.com/identity-platform/docs/reference/rest/v2/projects/updateConfig)
- Costs: [budgets](https://cloud.google.com/billing/docs/how-to/budgets)
- Vizzy's chats: [sessions and their time to live](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/sessions/manage-with-api)
- Vizzy's memory: [Memory Bank](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/memory-bank),
  [scopes](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/memory-bank/fetch-memories),
  [IAM conditions on scope](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/memory-bank/iam-conditions)
