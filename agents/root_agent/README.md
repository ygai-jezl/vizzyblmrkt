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

`callbacks/context_envelope.py` handles the prefix on all 5 agents. Its
`before_agent_callback` writes this turn's envelope keys into session `state`
before the instruction is built. A key the envelope leaves out keeps its value,
except the launch: an envelope without a string `campaignId` clears the launch an
earlier turn named, since the app leaves it out only when no launch is in view.
`context/launch.py` gives the launch in view (only an id safe for the instruction
or a query), which the root's page block names by its id. The envelope's
`strip_context_envelope`, first in every agent's `before_model_callback`, takes
the `[ctx:] [mode:]` prefix off every user message, earlier turns included, so
Gemini never sees the token.

On the root, `before_model_callback` runs four callbacks in order:
1. `callbacks/context_envelope.py` strips the prefix (above).
2. `callbacks/chat_mode.py` sets `thinking_config` from this turn's mode, on every
   call of the turn (fast = budget 0, thinking = dynamic).
3. `callbacks/business_profile.py` appends how to use what the brand told Vizzy
   about its business (read back, suggest, no chat onboarding), then the four
   answers, and for admins the facts they kept, as a fenced block of at most
   2,400 characters. The envelope carries only `profileRev` (the profile's rev,
   then 1 for an admin's view or 0 for a member's), sent only while
   ONBOARDING_ENABLED is on: without it nothing is added. The block is fetched
   from `/api/agent/business-profile?view=chat` when it changes and cached in
   the process, never in session state. It fails soft: no block, never an error.
4. `harness/turn_stamp.py` notes the model and the thinking setting the call
   carries, for the version stamp (below). It does nothing while the stamp is off.

The chat reads no Memory Bank: no agent here has a memory tool or preloads
memories. The proxy still sends the composite `user_id` (`{tenantId}_{userId}`,
see `context/memory_config.py`), which would keep any memory to one brand and
one person.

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
agent.py              root LlmAgent: instruction, the envelope callback, 4 model callbacks, the stamp, the tool callback, tools, sub-agents
__init__.py           exposes root_agent for `adk deploy`
_project_fix.py       swaps the runtime's project number for AGENT_PROJECT_ID (ADK bug workaround)
model_config.py       DEFAULT_MODEL (overridden by ROOT_AGENT_MODEL)
callbacks/            [ctx:] envelope, [mode:] directive, business profile block
context/              dynamic instruction, language, Memory Bank scoping, business profile block, the launch in view
prompts/              base system instruction
tools/                root FunctionTools (pure *_client.py + ADK wrappers)
sub_agents/           campaign_ops, lifecycle_ops, content_ops, raise_ops (each with prompts/ and tools/)
agent_logging/        structured logging
harness/              Vizzy's version: the hashes (version.py), the stamp callbacks (turn_stamp.py) and the inputs (inputs.py)
tests/                unit tests (pure clients; the tool declaration tests need ADK)
deploy.sh             renders .agent_engine_config.json (not committed), then runs `adk deploy agent_engine`
```

## Version stamp and traces
Each model reply can carry which version of Vizzy made it, so the app can count
turns by version and compare a prompt, a model or a tool change (ADR-0037). It is
off unless the engine runs with `VIZZY_STAMP_ENABLED=true`.

At start, `harness/version.py` builds a manifest of 6 hex digit hashes, once:

- `core`: the root's prompt and context texts (`prompts/system_instruction.py`,
  `context/brand_context.py`, `context/language.py`, `context/business_profile.py`);
- `code`: every .py file in this package except `tests/`, so a fix to a callback,
  a tool's body, a client or the wiring is a new version too;
- one per agent: the root's is `core`, and a sub-agent's covers its description,
  its `instruction_builder.py` and its `prompts/instruction.py`;
- one per tool: its name, docstring and parameters, which is what the model reads;
- `vz`: one id over the ADK version, `core`, `code`, every agent and every tool.

`harness/turn_stamp.py` runs on all 5 agents. Before each model call it notes the
model and the thinking setting actually sent (last on the root, after `chat_mode.py`).
After each finished reply it writes the stamp into `custom_metadata["vizzy"]`,
which ADK copies into the event it streams:

```
{"s": 1, "vz": "3fa91c", "core": "f20114", "code": "b7e402",
 "agent": "lifecycle_ops_agent#9c1d2e", "model": "gemini-3.8-flash",
 "think": "thinking", "adk": "2.2.0", "tools": {"get_usage": "4e5f6a"}}
```

What moves each hash:
- a prompt edit moves `core`, `code` and `vz`;
- a tool's docstring or parameters move that tool, `code` and `vz`;
- a callback, client or wiring edit, even a comment, moves `code` and `vz` only;
- the model and the thinking setting never move `vz`: they ride in the stamp.

Only hashes and names are sent: never message text, tool arguments, replies or any
id of a person or chat. The full manifest is logged once per process as
"Vizzy version", hashes and names only. Building it never raises: on any failure it
logs one warning and stamps nothing, so Vizzy always starts and answers.

**What went in (the inputs).** While the app's `STAMP_INPUTS_ENABLED` and
`VIZZY_TRACE_ENABLED` are on, the stamp can also say what a reply read, as
hashes only. The ids stay in the brand's own region in the app, and Vizzy only
ever holds their hashes (`harness/inputs.py`, mirroring `src/lib/agents/inputs.ts`):

- the envelope carries `packEnv`, the hash of what the envelope carried. It counts
  for this turn only: `callbacks/context_envelope.py` keeps it in temp state under
  the invocation's id, never in the saved session;
- the business profile, brand notes, context pack and image style replies carry
  `packPart`. `collect_inputs`, the after tool callback on all 5 agents, takes it
  off before the model reads the reply, whether or not the stamp is on, and notes
  it for the turn by call id. Any other dict reply counts as `t:<tool>#<h6>`;
- the profile's part is kept beside its cached block (`callbacks/business_profile.py`);
- the stamp then adds `pack` (12 hex) for the inputs in force at that call, and
  `parts` (at most 32 tokens) the first time that pack shows in the turn:

```
{..., "pack": "60c87db69700", "parts": ["0a1b2c3d4e5f", "t:get_usage#4e5f6a"]}
```

With no `packEnv` this turn, every reply and every stamp is exactly as before.
The app must accept a 12 hex `pack` before an engine that sends one is deployed,
and the engine goes out before the app's switch is turned on.

The app reads the stamp in its chat route while `VIZZY_TRACE_ENABLED` is on
(`src/lib/agents/vizzyTrace.ts`), and counts each turn into the brand's weekly
`vw:` document in `loop_days`, in the brand's region, kept 400 days.
`get_learning` reads the last 8 weeks back to Vizzy.

**Traces** are separate and off by default. `VIZZY_TELEMETRY_ENABLED=true` sends
spans to Cloud Trace, after `bash infra/agent/setup.sh traces <your-project>`.
`deploy.sh` always sets both content capture settings to false, so spans hold no
message text, but they still carry each chat's session and invocation ids, agent
names, models and timings, outside the brand's region.

## Local test
The callbacks keep ADK imports under `TYPE_CHECKING`, so their logic is tested
with no ADK objects. But pytest imports the package's `__init__.py`, which
imports `agent.py`, so every test needs ADK: run the suite from a Python 3.10+
venv with ADK installed (the deploy venv plus `agents/requirements-test.txt`).
CI runs it on Python 3.11, as the engine's image does, in the "Vizzy tests" job.

```bash
agents/.venv/bin/pip install -r agents/requirements-test.txt     # once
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
npm ci                                           # the settings check after a deploy runs with npx tsx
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

# read only: check the engine holds the settings this script sends
PROJECT=<your-project> CANVAS_CALLBACK_URL=https://<your-app-origin> AGENT_ENGINE_ID=<engine-id> \
  bash agents/root_agent/deploy.sh --check
```

Keep your values in a file (for example `agent.env` with `PROJECT=`, `CANVAS_CALLBACK_URL=`
and `AGENT_ENGINE_ID=`) and run `set -a; . ./agent.env; set +a` first. `REGION`,
`DISPLAY_NAME`, `AGENT_SERVICE_ACCOUNT`, `ROOT_AGENT_MODEL`, `VIZZY_STAMP_ENABLED` and
`VIZZY_TELEMETRY_ENABLED` are optional; the top of `deploy.sh` lists them with their defaults.
`npm run selfhost -- --project <id> --apply addon:vizzy` does all of this for you, with the stamp
and traces off. Keep the file outside this folder: `deploy.sh` refuses to run while a .env file
sits here, since the deploy would upload it and read it as the engine's settings.

`deploy.sh` writes `.agent_engine_config.json` for the project (it is generated, so it is
not committed): the agent runs as the service account
`root-agent@<project>.iam.gserviceaccount.com` (`identity_type: SERVICE_ACCOUNT`), with
the 9 settings in its `ENV_LINES` list as runtime env: Gemini on Vertex AI and its location,
`ROOT_AGENT_MODEL`, `CANVAS_CALLBACK_URL`, `AGENT_PROJECT_ID`, `VIZZY_STAMP_ENABLED`, the
telemetry setting, and both content capture settings, always false. The same list goes in an env file outside this folder, passed with
`--env_file`. Every deploy replaces the engine's whole env with it, so a value set by hand in the
console is lost.
Copy the engine id the first deploy prints into `ROOT_AGENT_RESOURCE_ID` in your
`apphosting.<env>.yaml`, then roll out the app. The query endpoint needs about 1 to 2
minutes to warm up after "Deployed" (a 404 until then).

After a deploy, `deploy.sh` prints the engine id first, then runs the read only check
(`scripts/vizzy-engine-check.ts`): exit 0 means the settings match, and exit 3 means
the engine was deployed but the check failed. The check reads settings, not answers:
send one chat turn to see Vizzy answer.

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
