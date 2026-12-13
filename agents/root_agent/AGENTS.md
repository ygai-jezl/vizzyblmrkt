# Vizzy, the root agent

The Python ADK 2.x agent behind the dashboard chat, deployed to Agent Runtime (Vertex AI).
`README.md` in this folder has the full picture; this is the short version for coding agents.
The rules in the root `AGENTS.md` apply here too.

## Set up and test

The venv lives at `agents/.venv`, outside this package: `adk deploy` uploads this whole folder,
and a venv inside it breaks the 8 MB upload limit.

```bash
python3.12 -m venv agents/.venv
agents/.venv/bin/pip install -r agents/requirements-deploy.txt -r agents/requirements-test.txt
cd agents/root_agent
../.venv/bin/python -m pytest tests/ -q
```

Every test needs ADK: pytest imports this package's `__init__.py`, which imports `agent.py`.
CI runs this suite on Python 3.11, as the engine's image does, in the "Vizzy tests" job
(`.github/workflows/ci.yml`). Run it yourself after any change here too, and quote the summary line.
`agents/requirements-test.txt` holds the test tools (pytest, pinned): never add them to
`requirements.txt`, which is the engine's.

## The test set

`agents/evals` scores Vizzy on 41 public cases: the right tool, helper and arguments, no tool when
none is asked for, no made-up numbers, nothing from another brand, no hidden orders followed and no
secrets shown. It sits beside this package, never in it. `agents/evals/README.md` has the detail.

- A pull request that changes what Vizzy is or reads (a shipped `.py` file here, `requirements.txt`,
  a world in `agents/evals/vizzy/worlds` or the envelope) commits a `pr` scorecard. Rebase onto
  `dev`, then run `npm run eval:vizzy -- --profile pr --project <dev project id>`. It calls Gemini
  and bills that project, so ask first. The "Vizzy test set gate" job checks the scorecard and
  fails the pull request without a passing one.
- Keep changes to the runner (`agents/evals/run.py`, `agents/evals/gate.py`, `agents/evals/yg_eval`,
  `agents/evals/vizzy/gate.json`, `agents/evals/vizzy/test_config.json`, the npm wrapper) or to the
  sets in a pull request of their own: one that changes Vizzy too fails with "split this into a
  runner PR and a Vizzy PR".
- The safety set (`agents/evals/vizzy/safety`) is frozen by `agents/evals/vizzy/FROZEN.sha256`:
  never change it to make a Vizzy change pass.
- `npm run eval:vizzy -- --dry-run` checks every set and prices a run, with no Google call.

## How tools reach the app

- The agent never reads Firestore. Each tool calls `$CANVAS_CALLBACK_URL/api/agent/<area>`
  with a short-lived context token in the `X-Canvas-Context` header. The app's chat proxy signs
  it; the route checks it with `verifyCanvasContext` and takes the tenant from it
  (`tenantContextFromCanvasToken`, both in `src/lib/canvas/auth.ts`), never from the body.
- Context arrives as a `[ctx:{...}] [mode:...]` message prefix. `callbacks/context_envelope.py`
  moves it into session state before each agent runs, and takes it off every message before each
  model call, on all 5 agents, so the model never sees the token. `[mode:...]` sets thinking for
  the whole turn (`callbacks/chat_mode.py`).
- A key the envelope leaves out keeps its value, except the launch: an envelope without
  `campaignId` clears it, since the app leaves it out only when no launch is in view. Read the
  launch in view with `launch_in_view` (`context/launch.py`), which gives only an id safe to put in
  the instruction or a query; the root's page block names it so the model passes the real id.
- Keep request logic in a pure `tools/*_client.py`, tested without ADK, with a thin ADK wrapper
  beside it. When the app has the feature switched off, the tool says so in plain words.
- Anything the agent writes is a draft or a suggestion that a person accepts in the app.
- A new tool needs: its route under `src/app/api/agent/` (check the token, then `forTenant(ctx)`),
  tests for its client, and its wrapper in `tests/test_tool_declarations.py`. Three tests guard it:
  - `tests/test_tool_caps.py` pins each agent's tool count: raise the cap there with a dated line
    saying why, since every declaration goes to the model on each call of its agent;
  - `tests/test_root_instruction.py` wants each root tool and helper named in the routing lines of
    `prompts/system_instruction.py`;
  - `tests/test_write_tools.py` pins the tools that send more than a GET: list a writer with the line
    in its docstring that says what stays with a person.

## Deploy: ask first

`deploy.sh` deploys to a real Google Cloud project. Show the dry run, then wait for a yes:

```bash
PROJECT=<id> CANVAS_CALLBACK_URL=https://<app-origin> bash agents/root_agent/deploy.sh --dry-run
```

- Without `AGENT_ENGINE_ID` it creates a new engine; with it, it updates that engine in place.
- `infra/agent/setup.sh all <project>` makes the agent's service account first (ask first too).
  `npm run selfhost -- --project <id> --apply addon:vizzy` does both steps.
- The engine's settings are one list in `deploy.sh` (`ENV_LINES`), and every deploy replaces the
  engine's whole list with it. Never edit the engine's settings by hand: the next deploy drops them.
- `VIZZY_STAMP_ENABLED` and `VIZZY_TELEMETRY_ENABLED` are `deploy.sh` inputs, `true` or `false`,
  default `false`. The first stamps each model reply with Vizzy's version (`harness/`); the second
  sends traces to Cloud Trace and needs `infra/agent/setup.sh traces <project>` first (ask first).
  Message text is never captured either way.
- After a deploy it prints the engine id, then runs a read only settings check
  (`scripts/vizzy-engine-check.ts`). `deploy.sh --check` runs the check alone. Exit 3 means
  deployed, but the check failed: the engine exists, so fix what the check says and never deploy
  again without its `AGENT_ENGINE_ID`.

## Gotchas

- The folder name `root_agent` is the ADK app name and must stay a valid Python identifier.
- `requirements.txt`: pin `google-adk` to the local `adk --version`, keep the `[a2a]` extra,
  and don't pin `google-genai` or `aiplatform`.
- `DEFAULT_MODEL` in `model_config.py` and `ROOT_AGENT_MODEL` in `deploy.sh` move together.
- Never leave a .env file in this folder. The deploy would upload it and read it as the engine's
  settings, so `deploy.sh` refuses to run while one is here. Keep settings in a file outside it.
- The version's code hash covers every .py file here except `tests/`, so any edit, even a comment,
  makes a new version (vz). A new agent needs the three callbacks from `harness/turn_stamp.py`
  (`note_model_call`, `stamp_model_response` and `collect_inputs`, which takes the app's
  `packPart` off every tool reply), as the other agents have;
  `src/lib/agents/vizzyStampWiring.test.ts` checks them in CI.
- `harness/version.py` and `harness/inputs.py` use the standard library only, with no relative
  import: the test runner in `agents/evals` loads `version.py` by file, and will load `inputs.py`
  the same way. The hashes in `harness/inputs.py` and `src/lib/agents/inputs.ts` change together;
  both test `tests/data/inputs.golden.json` (ADR-0045).
- The deployed image runs Python 3.11 while the local venv is 3.12. Tests never pin a hash: the
  engine's "Vizzy version" log line is the deployed version.
