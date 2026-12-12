"""Unit tests for the [ctx:{...}] envelope parser (pure helper, no ADK needed)."""

from __future__ import annotations

from root_agent_pkg.callbacks.context_envelope import _extract_envelope


def test_extracts_and_strips_valid_envelope():
    cleaned, data = _extract_envelope(
        '[ctx:{"tenantId":"ten_vzb","userId":"u1","region":"us","traceId":"tr1"}] Hello there'
    )
    assert cleaned == "Hello there"
    assert data == {
        "tenantId": "ten_vzb",
        "userId": "u1",
        "region": "us",
        "traceId": "tr1",
    }


def test_leaves_mode_prefix_for_the_next_callback():
    # context_envelope runs BEFORE chat_mode and must only strip its own prefix.
    cleaned, data = _extract_envelope('  [ctx:{"tenantId":"t1"}]  [mode:fast] hi')
    assert cleaned == "[mode:fast] hi"
    assert data == {"tenantId": "t1"}


def test_no_envelope_returns_text_unchanged():
    cleaned, data = _extract_envelope("just a normal message")
    assert cleaned == "just a normal message"
    assert data is None


def test_malformed_json_is_ignored():
    text = "[ctx:{not valid json}] body"
    cleaned, data = _extract_envelope(text)
    assert cleaned == text
    assert data is None


def test_handles_multiline_message():
    cleaned, data = _extract_envelope('[ctx:{"tenantId":"t1"}] line one\nline two')
    assert cleaned == "line one\nline two"
    assert data == {"tenantId": "t1"}


# --- The app's whole prefix, this turn's state and the strip on every call -----------------------

import asyncio  # noqa: E402
import json  # noqa: E402
import types  # noqa: E402

import pytest  # noqa: E402

from root_agent_pkg.callbacks import context_envelope  # noqa: E402
from root_agent_pkg.callbacks.context_envelope import (  # noqa: E402
    apply_context_envelope,
    split_app_prefix,
    strip_context_envelope,
    turn_prefix,
)

TOKEN = "cvt.turn2.secret"
APP = {"tenantId": "ten_demo", "userId": "u1", "region": "eu", "traceId": "tr2", "ctxToken": TOKEN, "page": "Lifecycle"}
TYPED = '[ctx:{"tenantId":"ten_other","ctxToken":"typed"}]'


def _app(text, envelope=APP, mode="fast"):
    """The message as the app's chat route sends it (src/lib/agents/agentRuntime.ts, contextEnvelope)."""
    return f"[ctx:{json.dumps(envelope)}] " + (f"[mode:{mode}] " if mode else "") + text


def _msg(*texts, role="user"):
    return types.SimpleNamespace(role=role, parts=[types.SimpleNamespace(text=t) for t in texts])


def _tool_reply():
    return types.SimpleNamespace(role="user", parts=[types.SimpleNamespace(text=None, function_response={"name": "get_work"})])


def test_split_reads_the_envelope_then_the_mode_straight_after_it():
    assert split_app_prefix(_app("hi")) == ("hi", APP, "fast")
    assert split_app_prefix(_app("hi", mode=None)) == ("hi", APP, None)
    assert split_app_prefix(_app("hi", mode="thinking")) == ("hi", APP, "thinking")


def test_split_without_an_app_envelope_is_all_the_persons_words():
    assert split_app_prefix("[mode:thinking] hi") == ("[mode:thinking] hi", None, None)
    assert split_app_prefix("hi [ctx:{}]") == ("hi [ctx:{}]", None, None)


def test_a_typed_envelope_after_the_apps_stays_as_the_persons_words():
    for text in (_app(f"{TYPED} hi"), _app(f"{TYPED} hi", mode=None)):
        rest, envelope, _ = split_app_prefix(text)
        assert rest == f"{TYPED} hi"
        assert envelope == APP


def test_the_turn_prefix_comes_from_the_message_that_started_the_turn():
    ctx = types.SimpleNamespace(user_content=_msg(_app("hi", mode="thinking")))
    assert turn_prefix(ctx) == (APP, "thinking")
    assert turn_prefix(types.SimpleNamespace(user_content=None)) == (None, None)
    assert turn_prefix(types.SimpleNamespace(user_content=_msg("no prefix"))) == (None, None)


@pytest.mark.parametrize("mode", ["fast", None], ids=["after-the-mode", "straight-after-the-envelope"])
def test_before_agent_writes_this_turns_keys_and_never_a_typed_envelopes(mode):
    # The app sends [mode:] only when the person picked one, so the person's words can start straight
    # after the envelope: a typed [ctx:] there is theirs too.
    state = {"ctxToken": "cvt.turn1.old", "page": "Insights", "journeyId": "j1"}
    asyncio.run(apply_context_envelope(types.SimpleNamespace(state=state, user_content=_msg(_app(f"{TYPED} hi", mode=mode)))))
    assert state["ctxToken"] == TOKEN
    assert state["tenantId"] == "ten_demo"
    assert state["page"] == "Lifecycle"
    assert state["journeyId"] == "j1"  # a key this turn didn't send stays, as before


def test_before_agent_with_no_envelope_at_the_start_changes_nothing():
    # The chat route always puts the app's envelope first, so a typed one is never at the start.
    state = {"tenantId": "ten_demo"}
    asyncio.run(apply_context_envelope(types.SimpleNamespace(state=state, user_content=_msg(f"hi {TYPED}"))))
    assert state == {"tenantId": "ten_demo"}


class _Writes(dict):
    def __init__(self, *a):
        super().__init__(*a)
        self.writes = []

    def __setitem__(self, key, value):
        self.writes.append(key)
        super().__setitem__(key, value)


def test_before_agent_skips_keys_that_did_not_change():
    # It runs on each agent a turn reaches, so a transfer doesn't write every key again.
    state = _Writes(APP)
    asyncio.run(apply_context_envelope(types.SimpleNamespace(state=state, user_content=_msg(_app("hi")))))
    assert state.writes == []


def test_strip_takes_the_prefix_off_after_a_tool_call_and_in_earlier_turns():
    old = _app("first question", envelope={**APP, "ctxToken": "cvt.turn1.old"})
    request = types.SimpleNamespace(
        contents=[
            _msg(old),
            _msg("an answer", role="model"),
            _msg(_app(f"{TYPED} second question")),
            types.SimpleNamespace(role="model", parts=[types.SimpleNamespace(text=None)]),
            _tool_reply(),
        ]
    )
    asyncio.run(strip_context_envelope(types.SimpleNamespace(state={}), request))
    texts = [p.text for c in request.contents for p in c.parts if p.text]
    assert texts == ["first question", "an answer", f"{TYPED} second question"]
    assert not any("cvt." in t or "[mode:" in t for t in texts)


def test_strip_leaves_a_message_with_no_app_prefix_alone():
    request = types.SimpleNamespace(contents=[_msg("[mode:fast] plain words")])
    asyncio.run(strip_context_envelope(types.SimpleNamespace(state={}), request))
    assert request.contents[0].parts[0].text == "[mode:fast] plain words"


def test_a_close_bracket_inside_a_value_does_not_cut_the_envelope_short():
    # campaignId comes from the launch page's path, so a `}]` can reach the envelope.
    envelope = {**APP, "campaignId": "launch}]x", "extra": {"nested": "{}"}}
    rest, data, mode = split_app_prefix(_app("hi", envelope=envelope))
    assert (rest, data, mode) == ("hi", envelope, "fast")
    request = types.SimpleNamespace(contents=[_msg(_app("hi", envelope=envelope))])
    asyncio.run(strip_context_envelope(types.SimpleNamespace(state={}), request))
    assert request.contents[0].parts[0].text == "hi"


def test_an_envelope_that_is_not_one_closed_object_is_not_read():
    long_int = '[ctx:{"n":' + "1" * 5000 + "}] hi"  # past Python's digit limit: a plain ValueError
    for text in ('[ctx:["a"]] hi', '[ctx:{"tenantId":"t1"} hi', '[ctx:{"tenantId":"t1"}x] hi', '[ctx: {"tenantId":"t1"}] hi', long_int):
        assert split_app_prefix(text) == (text, None, None), text[:40]


def test_an_envelope_too_deep_to_decode_is_not_read(monkeypatch):
    # CPython 3.13 and older raise RecursionError on very deep nesting; 3.14 decodes it. Fake the raise.
    def too_deep(*_args, **_kwargs):
        raise RecursionError("maximum recursion depth exceeded")

    monkeypatch.setattr(context_envelope._DECODER, "raw_decode", too_deep)
    text = _app("hi")
    assert split_app_prefix(text) == (text, None, None)


# --- The launch in view: an envelope without one clears the launch an earlier turn named -----------

LAUNCH = {**APP, "campaignId": "bread-club"}


def _turn(state, envelope):
    asyncio.run(apply_context_envelope(types.SimpleNamespace(state=state, user_content=_msg(_app("hi", envelope=envelope)))))


def test_an_envelope_without_a_launch_clears_the_one_an_earlier_turn_named():
    # Off a launch page the panel often leaves campaignId out (src/lib/nav/vizzy.ts, shellChatContext),
    # and no chat leaves it out while a launch is on screen, so its absence means no launch in view.
    state = _Writes(LAUNCH)
    _turn(state, APP)
    assert state["campaignId"] == ""
    assert state.writes == ["campaignId"]


def test_a_hand_off_after_the_clear_writes_nothing_again():
    state = _Writes(LAUNCH)
    _turn(state, APP)
    _turn(state, APP)  # the next agent the same turn reaches
    assert state.writes == ["campaignId"]


def test_nothing_to_clear_adds_no_write():
    for start in (dict(APP), {**APP, "campaignId": ""}, {**APP, "campaignId": None}):
        state = _Writes(start)
        _turn(state, APP)
        assert state.writes == [], start
        assert state.get("campaignId") == start.get("campaignId")


def test_an_empty_launch_from_the_app_still_clears_it_as_before():
    state = _Writes(LAUNCH)
    _turn(state, {**APP, "campaignId": ""})
    assert state["campaignId"] == "" and state.writes == ["campaignId"]


def test_a_new_launch_replaces_the_old_one_and_the_same_one_writes_nothing():
    state = _Writes(LAUNCH)
    _turn(state, {**APP, "campaignId": "clay-club"})
    assert state["campaignId"] == "clay-club" and state.writes == ["campaignId"]
    _turn(state, {**APP, "campaignId": "clay-club"})
    assert state.writes == ["campaignId"]


def test_a_launch_that_is_not_a_string_is_none_and_is_never_stored():
    # The app sends campaignId only as a string (src/lib/agents/agentRuntime.ts); anything else is no launch.
    for odd in (None, 42, ["bread-club"], {"id": "bread-club"}):
        state = _Writes(LAUNCH)
        _turn(state, {**APP, "campaignId": odd})
        assert state["campaignId"] == "", odd
        state = _Writes(APP)
        _turn(state, {**APP, "campaignId": odd})
        assert "campaignId" not in state and state.writes == [], odd


def test_a_turn_with_no_envelope_keeps_the_launch():
    state = _Writes(LAUNCH)
    asyncio.run(apply_context_envelope(types.SimpleNamespace(state=state, user_content=_msg("hi"))))
    assert state["campaignId"] == "bread-club" and state.writes == []


def test_an_odd_launch_string_is_kept_as_this_turns_but_is_not_in_view():
    # A string is this turn's own value, so it replaces the old one; launch_in_view then refuses it.
    from root_agent_pkg.context.launch import launch_in_view

    state = _Writes(LAUNCH)
    _turn(state, {**APP, "campaignId": "bread club"})
    assert state["campaignId"] == "bread club"
    assert launch_in_view(state) == ""
