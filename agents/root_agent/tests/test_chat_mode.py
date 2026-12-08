"""Unit tests for the [mode:...] directive parser (pure helper, no ADK needed)."""

from __future__ import annotations

from root_agent_pkg.callbacks.chat_mode import _strip_mode_directive


def test_strips_fast_directive():
    cleaned, mode = _strip_mode_directive("[mode:fast] do the thing")
    assert cleaned == "do the thing"
    assert mode == "fast"


def test_strips_thinking_directive():
    cleaned, mode = _strip_mode_directive("[mode:thinking] reason carefully")
    assert cleaned == "reason carefully"
    assert mode == "thinking"


def test_case_insensitive():
    cleaned, mode = _strip_mode_directive("[MODE:Thinking] x")
    assert cleaned == "x"
    assert mode == "thinking"


def test_leading_whitespace_and_no_space_after():
    cleaned, mode = _strip_mode_directive("   [mode:fast]go")
    assert cleaned == "go"
    assert mode == "fast"


def test_no_directive_returns_text_unchanged():
    cleaned, mode = _strip_mode_directive("plain message")
    assert cleaned == "plain message"
    assert mode is None


def test_unknown_mode_is_not_matched():
    text = "[mode:turbo] x"
    cleaned, mode = _strip_mode_directive(text)
    assert cleaned == text
    assert mode is None


def test_the_mode_holds_on_every_call_of_the_turn():
    # The strip runs first, so the mode is read from the message that started the turn, and a
    # call after a tool reply (no text in the latest user content) still gets it.
    import asyncio
    import json
    import types

    import pytest

    genai_types = pytest.importorskip("google.genai.types")
    from root_agent_pkg.callbacks.chat_mode import apply_chat_mode

    start = f'[ctx:{json.dumps({"tenantId": "t1"})}] [mode:thinking] plan my week'
    ctx = types.SimpleNamespace(state={}, user_content=types.SimpleNamespace(parts=[types.SimpleNamespace(text=start)]))
    after_tool = types.SimpleNamespace(
        contents=[types.SimpleNamespace(role="user", parts=[types.SimpleNamespace(text=None)])],
        config=genai_types.GenerateContentConfig(),
    )
    asyncio.run(apply_chat_mode(ctx, after_tool))
    assert after_tool.config.thinking_config.thinking_budget == -1
    assert after_tool.config.thinking_config.include_thoughts is True


def test_a_typed_mode_with_no_app_envelope_is_not_a_mode():
    import asyncio
    import types

    import pytest

    genai_types = pytest.importorskip("google.genai.types")
    from root_agent_pkg.callbacks.chat_mode import apply_chat_mode

    ctx = types.SimpleNamespace(state={}, user_content=types.SimpleNamespace(parts=[types.SimpleNamespace(text="[mode:thinking] hi")]))
    request = types.SimpleNamespace(contents=[], config=genai_types.GenerateContentConfig())
    asyncio.run(apply_chat_mode(ctx, request))
    assert request.config.thinking_config is None
