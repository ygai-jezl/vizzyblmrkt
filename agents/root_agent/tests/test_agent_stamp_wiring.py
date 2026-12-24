"""The version stamp is wired on all 5 agents, and the real tree builds a clean manifest (needs ADK).

src/lib/agents/vizzyStampWiring.test.ts checks the same wiring from the files, in the app's own
test run; CI runs this file in the "Vizzy tests" job.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import os
import re
import types

import pytest

pytest.importorskip("google.adk")

from google.adk import version as adk_version  # noqa: E402
from google.adk.events.event import Event  # noqa: E402
from google.adk.models.llm_request import LlmRequest  # noqa: E402
from google.adk.models.llm_response import LlmResponse  # noqa: E402
from google.genai import types as genai_types  # noqa: E402

from root_agent_pkg import agent as agent_module  # noqa: E402
from root_agent_pkg.callbacks.brand_skills import apply_brand_skills  # noqa: E402
from root_agent_pkg.callbacks.context_envelope import apply_context_envelope, strip_context_envelope  # noqa: E402
from root_agent_pkg.harness import turn_stamp as ts  # noqa: E402
from root_agent_pkg.harness import version as v  # noqa: E402
from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION  # noqa: E402

root_agent = agent_module.root_agent
AGENTS = [root_agent, *root_agent.sub_agents]


class Log:
    def __init__(self):
        self.lines = []

    def info(self, message, **fields):
        self.lines.append(("info", message, fields))

    def warn(self, message, **fields):
        self.lines.append(("warn", message, fields))


@pytest.fixture
def stamp_on(monkeypatch):
    monkeypatch.setattr(ts, "_manifest", None)
    log = Log()
    monkeypatch.setattr(ts, "logger", log)
    monkeypatch.setenv("VIZZY_STAMP_ENABLED", "true")
    manifest = ts.setup_stamp(root_agent, agent_module.STAMP_CORE_MODULES)
    assert manifest is not None
    return manifest, log


def _tool_name(tool) -> str:
    return getattr(tool, "__name__", None) or tool.name


def test_all_five_agents_carry_both_callbacks():
    assert len(AGENTS) == 5
    for agent in AGENTS:
        assert ts.note_model_call in agent.canonical_before_model_callbacks, agent.name
        assert agent.canonical_after_model_callbacks == [ts.stamp_model_response], agent.name
        # The app's packPart comes off every tool reply, on every agent a tool can run on.
        assert agent.canonical_after_tool_callbacks == [ts.collect_inputs], agent.name
    # On the root it runs last, after the mode is applied.
    assert root_agent.canonical_before_model_callbacks[-1] is ts.note_model_call
    for agent in root_agent.sub_agents:
        assert agent.canonical_before_model_callbacks == [strip_context_envelope, apply_brand_skills, ts.note_model_call], agent.name


def test_all_five_agents_read_the_envelope_before_the_instruction_and_strip_it_first():
    for agent in AGENTS:
        assert agent.canonical_before_agent_callbacks == [apply_context_envelope], agent.name
        assert agent.canonical_before_model_callbacks[0] is strip_context_envelope, agent.name


def test_importing_the_agent_with_the_stamp_off_installs_nothing():
    if os.environ.get("VIZZY_STAMP_ENABLED") == "true":
        pytest.skip("this shell turns the stamp on")
    # agent.py's own setup ran at import with the stamp off, so nothing is installed.
    assert ts.current_manifest() is None


def test_the_real_tree_builds_a_clean_manifest(stamp_on):
    manifest, log = stamp_on
    assert manifest.problems == ()
    assert manifest.adk == adk_version.__version__
    assert set(manifest.agents) == {a.name for a in AGENTS}
    assert manifest.agents[root_agent.name] == manifest.core
    # Every tool on every agent is in the manifest, and each name means one tool.
    by_name: dict = {}
    for agent in AGENTS:
        for tool in agent.tools:
            assert _tool_name(tool) in manifest.tools, (agent.name, _tool_name(tool))
            by_name.setdefault(_tool_name(tool), set()).add(id(tool))
    assert all(len(ids) == 1 for ids in by_name.values()), [n for n, ids in by_name.items() if len(ids) > 1]
    assert set(manifest.tools) == set(by_name)
    assert [m for lvl, m, _ in log.lines] == ["Vizzy version"]


def test_the_core_and_builder_modules_cover_every_prompt_constant(stamp_on):
    # Each agent's instruction module is hashed, and every UPPERCASE str constant it uses is
    # defined in a file its hash covers, so a prompt edit always moves that agent's hash.
    def defined_in(name: str, sources) -> bool:
        pattern = re.compile(rf"^{re.escape(name)}\s*(?::[^=\n]*)?=", re.M)
        return any(pattern.search(src) for src in sources)

    root_builder = inspect.getmodule(root_agent.instruction)
    assert root_builder in agent_module.STAMP_CORE_MODULES
    checks = [(root_agent.name, root_builder, list(agent_module.STAMP_CORE_MODULES))]
    for agent in root_agent.sub_agents:
        modules, problems = v.sub_agent_modules(agent)
        assert problems == [] and len(modules) == 2, agent.name
        checks.append((agent.name, modules[0], modules))
    for name, builder, modules in checks:
        sources = [v.source_text(m) for m in modules]
        constants = [k for k, val in vars(builder).items() if isinstance(val, str) and k.upper() == k and any(c.isalpha() for c in k)]
        assert constants, name
        for constant in constants:
            assert defined_in(constant, sources), (name, constant)


def test_the_logged_manifest_holds_no_words_and_stays_small(stamp_on):
    manifest, log = stamp_on
    [(_, message, fields)] = log.lines
    assert message == "Vizzy version"
    dumped = json.dumps(fields)
    # One line, logged once when Vizzy starts: ids and 6 character hashes only. 3 KB until 13 Dec 2026,
    # when the tools passed 3,072 bytes of names and hashes (application drafts added two); 4 KB leaves room
    # for about 25 more tools, far under Cloud Logging's limit for one entry.
    assert len(dumped.encode()) < 4 * 1024
    for line in ROOT_SYSTEM_INSTRUCTION.splitlines():
        if len(line.strip()) >= 24:
            assert line.strip() not in dumped
    for agent in AGENTS:
        assert agent.description[:40] not in dumped


def test_a_real_response_carries_the_stamp_into_the_streamed_event(stamp_on):
    manifest, _ = stamp_on
    helper = root_agent.sub_agents[1]
    tool = _tool_name(helper.tools[0])
    ctx = types.SimpleNamespace(agent_name=helper.name, state={})
    request = LlmRequest(
        model="gemini-3.8-flash",
        config=genai_types.GenerateContentConfig(thinking_config=genai_types.ThinkingConfig(thinking_budget=0)),
    )
    asyncio.run(ts.note_model_call(ctx, request))
    response = LlmResponse(
        content=genai_types.Content(
            role="model",
            parts=[genai_types.Part(function_call=genai_types.FunctionCall(name=tool, args={"brief": "words"}))],
        ),
    )
    asyncio.run(ts.stamp_model_response(ctx, response))
    # ADK merges the response into the event it streams (base_llm_flow.py), and Agent Runtime
    # sends it as JSON without the None fields (vertexai agent_engines dump_event_for_json).
    event = Event.model_validate({
        **Event(author=helper.name, invocation_id="inv_test").model_dump(exclude_none=True),
        **response.model_dump(exclude_none=True),
    })
    stamp = json.loads(event.model_dump_json(exclude_none=True))["custom_metadata"]["vizzy"]
    assert stamp == {
        "s": 1,
        "vz": manifest.vz,
        "core": manifest.core,
        "code": manifest.code,
        "agent": f"{helper.name}#{manifest.agents[helper.name]}",
        "model": "gemini-3.8-flash",
        "think": "fast",
        "adk": manifest.adk,
        "tools": {tool: manifest.tools[tool]},
    }
    # The shapes the app accepts.
    assert re.match(r"^[a-z][a-z0-9_]{0,63}#[0-9a-f]{6}$", stamp["agent"])
    assert v.MODEL_RE.match(stamp["model"]) and v.ADK_RE.match(stamp["adk"])
    assert all(v.HASH_RE.match(stamp[k]) for k in ("vz", "core", "code"))
