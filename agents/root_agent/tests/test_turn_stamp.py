"""Vizzy's version stamp callbacks (harness/turn_stamp.py), with fake contexts: no ADK."""

from __future__ import annotations

import asyncio
import types

import pytest

from root_agent_pkg.harness import turn_stamp as ts
from root_agent_pkg.harness import version as v


def get_thing(tool_context, count: int = 1) -> dict:
    """Read one thing for the brand."""
    return {}


def _tree():
    core = types.ModuleType("fake_core")
    core.ROOT_TEXT = "You help Hearth Bakery."
    root = types.SimpleNamespace(name="root_x", description="The root.", instruction="Be brief.", tools=[get_thing], sub_agents=[])
    return root, [core]


class Log:
    def __init__(self):
        self.lines = []

    def info(self, message, **fields):
        self.lines.append(("info", message, fields))

    def warn(self, message, **fields):
        self.lines.append(("warn", message, fields))

    def messages(self, level=None):
        return [m for lvl, m, _ in self.lines if level is None or lvl == level]


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    monkeypatch.setattr(ts, "_manifest", None)
    log = Log()
    monkeypatch.setattr(ts, "logger", log)
    monkeypatch.delenv("VIZZY_STAMP_ENABLED", raising=False)
    yield log


def _request(model="gemini-3.8-flash", budget=-1):
    thinking = None if budget is None else types.SimpleNamespace(thinking_budget=budget)
    return types.SimpleNamespace(model=model, config=types.SimpleNamespace(thinking_config=thinking))


def _response(*names, partial=False, meta=None, text="Hello from Vizzy."):
    parts = [types.SimpleNamespace(text=text, function_call=None)]
    parts += [types.SimpleNamespace(text=None, function_call=types.SimpleNamespace(name=n, args={"brief": "secret words"})) for n in names]
    return types.SimpleNamespace(partial=partial, content=types.SimpleNamespace(role="model", parts=parts), custom_metadata=meta, model_version="gemini-3.8-flash-001")


def _ctx(agent="root_x", **state):
    return types.SimpleNamespace(agent_name=agent, state=dict(state))


def _run(coro):
    return asyncio.run(coro)


def _on(monkeypatch):
    monkeypatch.setenv("VIZZY_STAMP_ENABLED", "true")
    root, core = _tree()
    manifest = ts.setup_stamp(root, core, adk_version="2.2.0")
    assert manifest is not None and ts.current_manifest() is manifest
    return manifest


# ----- off -----


@pytest.mark.parametrize("value", [None, "false", "TRUE", "1", "yes", ""])
def test_off_builds_nothing_and_both_callbacks_do_nothing(monkeypatch, _clean, value):
    if value is not None:
        monkeypatch.setenv("VIZZY_STAMP_ENABLED", value)
    built = []
    monkeypatch.setattr(v, "build_manifest", lambda *a, **k: built.append(1))
    root, core = _tree()
    assert ts.stamp_enabled() is False
    assert ts.setup_stamp(root, core) is None
    assert ts.current_manifest() is None and built == []
    assert _clean.messages() == ["Vizzy stamp off"]

    ctx = _ctx()
    assert _run(ts.note_model_call(ctx, _request())) is None
    assert ctx.state == {}
    response = _response("get_thing")
    assert _run(ts.stamp_model_response(ctx, response)) is None
    assert response.custom_metadata is None


def test_turning_it_off_again_drops_the_manifest(monkeypatch):
    _on(monkeypatch)
    monkeypatch.setenv("VIZZY_STAMP_ENABLED", "false")
    root, core = _tree()
    assert ts.setup_stamp(root, core) is None
    assert ts.current_manifest() is None


# ----- on -----


def test_on_logs_the_version_once_with_hashes_and_names(monkeypatch, _clean):
    m = _on(monkeypatch)
    [(level, message, fields)] = _clean.lines
    assert (level, message) == ("info", "Vizzy version")
    assert fields == m.log_fields()
    assert set(fields) == {"vz", "core", "code", "adk", "agents", "tools"}
    assert fields["agents"] == {"root_x": m.core} and set(fields["tools"]) == {"get_thing"}
    assert "Hearth Bakery" not in repr(fields)


def test_note_model_call_keeps_the_model_and_thinking_in_temp_state(monkeypatch):
    _on(monkeypatch)
    assert ts.CALL_KEY.startswith("temp:")
    for budget, think in ((-1, "thinking"), (0, "fast"), (None, "default"), (512, "other")):
        ctx = _ctx()
        assert _run(ts.note_model_call(ctx, _request(budget=budget))) is None
        assert ctx.state == {ts.CALL_KEY: {"model": "gemini-3.8-flash", "think": think}}


def test_a_finished_response_gets_the_stamp_and_keeps_other_metadata(monkeypatch):
    m = _on(monkeypatch)
    ctx = _ctx()
    _run(ts.note_model_call(ctx, _request(budget=0)))
    response = _response("get_thing", "made_up_tool", meta={"keep": 1})
    assert _run(ts.stamp_model_response(ctx, response)) is None
    assert response.custom_metadata == {
        "keep": 1,
        "vizzy": {
            "s": 1,
            "vz": m.vz,
            "core": m.core,
            "code": m.code,
            "agent": f"root_x#{m.core}",
            "model": "gemini-3.8-flash",
            "think": "fast",
            "adk": "2.2.0",
            "tools": {"get_thing": m.tools["get_thing"]},
        },
    }
    # No words: not the reply, not the tool's arguments.
    assert "Hello" not in repr(response.custom_metadata) and "secret" not in repr(response.custom_metadata)


def test_a_partial_response_is_left_alone(monkeypatch):
    _on(monkeypatch)
    ctx = _ctx()
    _run(ts.note_model_call(ctx, _request()))
    response = _response("get_thing", partial=True, meta={"keep": 1})
    assert _run(ts.stamp_model_response(ctx, response)) is None
    assert response.custom_metadata == {"keep": 1}


def test_a_response_with_no_content_is_still_stamped(monkeypatch):
    # An engine error (an error code with no content) counts by version too.
    m = _on(monkeypatch)
    ctx = _ctx()
    _run(ts.note_model_call(ctx, _request()))
    response = types.SimpleNamespace(partial=False, content=None, custom_metadata=None, error_code="SAFETY")
    assert _run(ts.stamp_model_response(ctx, response)) is None
    assert response.custom_metadata["vizzy"]["vz"] == m.vz
    assert "tools" not in response.custom_metadata["vizzy"]


def test_without_a_noted_call_it_falls_back_to_the_model_version(monkeypatch):
    _on(monkeypatch)
    response = _response()
    _run(ts.stamp_model_response(types.SimpleNamespace(agent_name="root_x"), response))
    assert response.custom_metadata["vizzy"]["model"] == "gemini-3.8-flash-001"
    assert response.custom_metadata["vizzy"]["think"] == "other"


def test_an_agent_the_manifest_does_not_know_is_not_stamped(monkeypatch):
    _on(monkeypatch)
    ctx = _ctx(agent="someone_else")
    _run(ts.note_model_call(ctx, _request()))
    response = _response()
    assert _run(ts.stamp_model_response(ctx, response)) is None
    assert response.custom_metadata is None


# ----- never raises -----


def test_setup_with_a_build_that_raises_logs_and_returns(monkeypatch, _clean):
    monkeypatch.setenv("VIZZY_STAMP_ENABLED", "true")

    def boom(*a, **k):
        raise RuntimeError("no")

    monkeypatch.setattr(v, "build_manifest", boom)
    root, core = _tree()
    assert ts.setup_stamp(root, core) is None
    assert ts.current_manifest() is None
    assert _clean.messages("warn") == ["Vizzy stamp off: setting it up failed"]


def test_setup_with_a_build_that_gives_none_logs_and_returns(monkeypatch, _clean):
    monkeypatch.setenv("VIZZY_STAMP_ENABLED", "true")
    root, core = _tree()
    assert ts.setup_stamp(root, core, package_dir="/no/such/folder") is None
    assert ts.current_manifest() is None
    assert _clean.messages("warn") == ["Vizzy stamp off: its version could not be built"]


def test_setup_with_problems_still_stamps_and_warns(monkeypatch, _clean):
    monkeypatch.setenv("VIZZY_STAMP_ENABLED", "true")

    def broken(tool_context):
        """Doc."""

    broken.__signature__ = 42
    root, core = _tree()
    root.tools.append(broken)
    m = ts.setup_stamp(root, core, adk_version="2.2.0")
    assert m is not None and "broken" not in m.tools
    assert _clean.messages() == ["Vizzy version", "Vizzy version left parts out"]


def test_setup_when_logging_fails_never_raises(monkeypatch):
    monkeypatch.setenv("VIZZY_STAMP_ENABLED", "true")

    class Broken:
        def info(self, *a, **k):
            raise RuntimeError("no")

        warn = info

    monkeypatch.setattr(ts, "logger", Broken())
    root, core = _tree()
    assert ts.setup_stamp(root, core) is None
    assert ts.current_manifest() is None


def test_a_broken_state_never_raises(monkeypatch, _clean):
    _on(monkeypatch)

    class BadState(dict):
        def __setitem__(self, key, value):
            raise RuntimeError("no")

        def get(self, key, default=None):
            raise RuntimeError("no")

    ctx = types.SimpleNamespace(agent_name="root_x", state=BadState())
    assert _run(ts.note_model_call(ctx, _request())) is None
    response = _response("get_thing")
    assert _run(ts.stamp_model_response(ctx, response)) is None
    assert response.custom_metadata is None
    assert "Vizzy stamp: noting the model call failed" in _clean.messages("warn")
    assert "Vizzy stamp: stamping the response failed" in _clean.messages("warn")


def test_odd_requests_and_responses_never_raise(monkeypatch):
    _on(monkeypatch)
    ctx = _ctx()
    assert _run(ts.note_model_call(ctx, None)) is None
    assert ctx.state[ts.CALL_KEY] == {"model": "other", "think": "default"}
    for response in (
        types.SimpleNamespace(partial=False, content=types.SimpleNamespace(parts=None), custom_metadata="not a dict"),
        types.SimpleNamespace(partial=False, content=types.SimpleNamespace(parts=[None, 3, types.SimpleNamespace(function_call=types.SimpleNamespace(name=None))])),
    ):
        assert _run(ts.stamp_model_response(ctx, response)) is None
        assert set(response.custom_metadata) == {"vizzy"}
    # A response that refuses new attributes only logs.
    assert _run(ts.stamp_model_response(ctx, object())) is None
