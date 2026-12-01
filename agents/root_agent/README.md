# Vizzy: the root agent (ADK 2.x)

The backend for the dashboard chat. A Python [ADK 2.x](https://adk.dev/2.0/)
`LlmAgent` deployed to the **Gemini Enterprise Agent Platform (Agent Runtime)**
as a `reasoningEngine`, with managed **Sessions** and **Memory Bank**. The
Next.js app talks to it through a same-origin streaming proxy
(`src/app/api/admin/agent/chat`), never directly from the browser.

## How context flows
Vertex `:streamQuery` rejects unknown root-level request fields, so the proxy
passes tenant/user context and the reasoning mode as **message prefixes**:

```
[ctx:{"tenantId":"...","userId":"...","region":"...","traceId":"...","ctxToken":"..."}] [mode:thinking] <user text>
```

`before_model_callback` runs three callbacks in order. The first two strip their
prefix before Gemini sees the text:
1. `callbacks/context_envelope.py` writes the envelope keys into session `state`.
2. `callbacks/chat_mode.py` sets `thinking_config` (fast = budget 0, thinking = dynamic).
3. `callbacks/business_profile.py` appends how to use what the brand told Vizzy
   about its business (read back, suggest, no chat onboarding), then the four
   answers, and for admins the facts they kept, as a fenced block of at most
   2,400 characters. The envelope carries only `profileRev` (the profile's rev,
   then 1 for an admin's view or 0 for a member's), sent only while
   ONBOARDING_ENABLED is on: without it nothing is added. The block is fetched
   from `/api/agent/business-profile?view=chat` when it changes and cached in
   the process, never in session state. It fails soft: no block, never an error.

Memory Bank is scoped per tenant per user by the composite `user_id`
(`{tenantId}_{userId}`) the proxy sends (see `context/memory_config.py`).

## Tools and sub-agents
The agent never reads Firestore itself. Every tool calls back to the app over
HTTPS (`$CANVAS_CALLBACK_URL/api/agent/*`) with `ctxToken`, a short-lived token
the proxy signs with `CANVAS_CONTEXT_SIGNING_KEY`. The app verifies it and takes
the tenant from the token, never from the request body. Anything the agent
writes is a draft or a suggestion that a person accepts in the app.

- **Root tools:** knowledge search, Insights summary, Email style, journey
  style, brand map, brand notes ("What we've seen"), setup status and help pages,
  the business profile (read it, read a kept conversation, suggest a fact
  for an admin to keep), and Work (read the tasks and Log, suggest a task for
  Review, draft a Log note or a decision that a person saves).
- **Sub-agents:** `campaign_ops` (launch journeys and invite waves),
  `lifecycle_ops` (product lifecycle journeys, learning a product from its repo,
  one person's plan), `content_ops` (content plans) and `raise_ops` (decks for
  investors and packs for lenders).

Each tool keeps its request logic in a pure `*_client.py` module with a thin ADK
wrapper beside it. If the app has the matching feature switched off, the tool
answers with a plain "not switched on" message.

## Layout
```
agent.py              root LlmAgent: instruction, 3 callbacks, tools, sub-agents
__init__.py           exposes root_agent for `adk deploy`
_project_fix.py       swaps the runtime's project number for AGENT_PROJECT_ID (ADK bug workaround)
model_config.py       DEFAULT_MODEL (overridden by ROOT_AGENT_MODEL)
callbacks/            [ctx:] envelope, [mode:] directive, business profile block
context/              dynamic instruction, language, Memory Bank scoping, business profile block
prompts/              base system instruction
tools/                root FunctionTools (pure *_client.py + ADK wrappers)
sub_agents/           campaign_ops, lifecycle_ops, content_ops, raise_ops (each with prompts/ and tools/)
agent_logging/        structured logging
tests/                unit tests (pure clients; the tool declaration tests need ADK)
deploy.sh             renders .agent_engine_config.json (not committed), then runs `adk deploy agent_engine`
```

## Local test
The callbacks keep ADK imports under `TYPE_CHECKING`, so most logic is tested
without ADK. Tests that need ADK start with `pytest.importorskip("google.adk")`.
The package's `__init__.py` imports `agent.py`, so run the suite from a Python
3.10+ venv with ADK installed (the deploy venv plus pytest). CI doesn't run it.

```bash
agents/.venv/bin/pip install pytest     # once
cd agents/root_agent
../.venv/bin/python -m pytest tests/ -q
```

> The package directory name becomes the ADK **app name**, which must be a valid
> Python identifier. That is why it is `root_agent`, not `root-agent`: a
> hyphenated name deploys but fails at query time with "Invalid agent name".

## Deploy
Build the deploy venv **outside** this package (at `agents/.venv`). `adk deploy`
uploads the whole package directory, and an in-package `.venv` breaks the 8 MB
upload limit.

```bash
# one time
python3.12 -m venv agents/.venv
agents/.venv/bin/pip install -r agents/requirements-deploy.txt
gcloud auth application-default login
bash infra/agent/setup.sh all <your-project>     # the agent's service account and roles

# see exactly what would be deployed (nothing is written or deployed)
PROJECT=<your-project> CANVAS_CALLBACK_URL=https://<your-app-origin> \
  bash agents/root_agent/deploy.sh --dry-run

# first deploy creates a new engine and prints its id
PROJECT=<your-project> CANVAS_CALLBACK_URL=https://<your-app-origin> \
  bash agents/root_agent/deploy.sh

# later deploys update that engine in place
PROJECT=<your-project> CANVAS_CALLBACK_URL=https://<your-app-origin> AGENT_ENGINE_ID=<engine-id> \
  bash agents/root_agent/deploy.sh
```

Keep your values in a file (for example `agent.env` with `PROJECT=`, `CANVAS_CALLBACK_URL=`
and `AGENT_ENGINE_ID=`) and run `set -a; . ./agent.env; set +a` first. `REGION`,
`DISPLAY_NAME`, `AGENT_SERVICE_ACCOUNT` and `ROOT_AGENT_MODEL` are optional; the top of
`deploy.sh` lists them with their defaults. `npm run selfhost -- --project <id> --apply addon:vizzy`
does all of this for you.

`deploy.sh` writes `.agent_engine_config.json` for the project (it is generated, so it is
not committed): the agent runs as the service account
`root-agent@<project>.iam.gserviceaccount.com` (`identity_type: SERVICE_ACCOUNT`), with
`ROOT_AGENT_MODEL`, `CANVAS_CALLBACK_URL` and `AGENT_PROJECT_ID` as runtime env.
Copy the engine id the first deploy prints into `ROOT_AGENT_RESOURCE_ID` in your
`apphosting.<env>.yaml`, then roll out the app. The query endpoint needs about 1 to 2
minutes to warm up after "Deployed" (a 404 until then).

**requirements.txt gotchas:**
- Pin `google-adk` to exactly the local `adk --version`. The container launcher
  calls `adk api_server` with version-specific flags.
- Keep the **`[a2a]`** extra. Agent Runtime's launcher imports the `a2a` SDK at
  startup.
- Do not pin `google-genai` or `aiplatform`. ADK owns those ranges, and a stale
  pin makes the build fail with ResolutionImpossible.

## IAM (least privilege)
- **The caller** (the App Hosting runtime service account) needs only
  `aiplatform.reasoningEngines.query` and `.get`, through the `reasoningEngineInvoker`
  custom role that `infra/agent/setup.sh` creates and grants, rather than the broad
  `roles/aiplatform.user`. The role also holds `aiplatform.sessions.update` and `.get`, so the app
  can set when each chat is deleted and see that one has ended (`VIZZY_CHAT_EXPIRY_ENABLED`,
  ADR-0035).
- **The agent** runs as its own `root-agent@<project>` service account. It needs
  Vertex AI access for Gemini (`roles/aiplatform.user`) and log writing, and nothing
  for app data, because it reaches app data only through the signed callback routes
  above. `infra/agent/setup.sh` creates it and grants these.
