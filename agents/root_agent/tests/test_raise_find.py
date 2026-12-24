"""Find investors in Raise Ops (ADR-0051): only while the app sends `raiseFind` "1".

Every firm here is made up.
"""

from __future__ import annotations

import json
import re
import types

import pytest

from root_agent_pkg.context.brand_context import RAISE_FIND_BLOCK, build_dynamic_instruction
from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.sub_agents.raise_ops.instruction_builder import build_raise_ops_instruction, find_on
from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_FIND_INSTRUCTION, RAISE_OPS_INSTRUCTION
from root_agent_pkg.sub_agents.raise_ops.tools import find_client as fc

STATE = {"ctxToken": "tok", "raiseFind": "1"}


def _ctx(state):
    return types.SimpleNamespace(state=state)


@pytest.fixture
def sent(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    calls: list = []
    answer = {"status": 200, "body": {"ok": True, "status": "found", "firms": []}}

    def fake(method, url, token, payload=None):
        calls.append((method, url, token, payload))
        return answer["status"], json.dumps(answer["body"])

    monkeypatch.setattr(fc._raise, "_request", fake)
    return types.SimpleNamespace(calls=calls, answer=answer)


def test_the_section_and_the_routing_are_there_only_while_a_tool_is_connected():
    on = build_raise_ops_instruction(_ctx({"raiseFind": "1"}))
    assert "# Find investors" in on and on.startswith(RAISE_OPS_INSTRUCTION)
    assert RAISE_FIND_BLOCK in build_dynamic_instruction(_ctx({"raiseFind": "1"})) and "raise_ops_agent" in RAISE_FIND_BLOCK
    for state in ({}, {"raiseFind": ""}, {"raiseFind": "0"}, {"raiseFind": 1}, {"raiseShortlist": "1"}):
        assert "find_investors" not in build_raise_ops_instruction(_ctx(state)), state
        assert RAISE_FIND_BLOCK not in build_dynamic_instruction(_ctx(state)), state
    assert find_on({"raiseFind": "1"}) and not find_on(None)


def test_it_searches_once_never_guesses_and_never_says_a_firm_was_added():
    text = " ".join(RAISE_FIND_INSTRUCTION.split())
    for line in (
        "Never search again to look around",
        "An error with `choices` searched nothing.",
        "never call it a ranking",
        "never say a firm was added",
        "Never guess a partner's name or an email address.",
        "Don't answer with firms from your own knowledge instead.",
    ):
        assert line in text, line
    # No digits (the test set's allow list) and no dashes as punctuation (house style).
    for words in (RAISE_FIND_INSTRUCTION, RAISE_FIND_BLOCK):
        assert re.search(r"\d", words) is None
        assert "\N{EM DASH}" not in words and "\N{EN DASH}" not in words and " - " not in words


def test_connected_data_gives_a_reason_in_its_own_words_and_knows_a_connection_can_give_firms():
    assert "give that reason in its words" in ROOT_SYSTEM_INSTRUCTION
    assert 'A connection with `gives` "firms" finds investors and has no numbers' in ROOT_SYSTEM_INSTRUCTION


def test_the_tool_calls_nothing_without_it(monkeypatch):
    pytest.importorskip("google.adk")
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_tools as rt

    calls: list = []
    monkeypatch.setattr(rt._find_client, "find", lambda *a: calls.append(a) or {"status": "found"})
    out = rt.find_investors(types.SimpleNamespace(state={"raiseFind": ""}), stage="seed")
    assert out == {"status": "unavailable", "message": fc.OFF} and calls == []
    assert rt.find_investors(types.SimpleNamespace(state=STATE), stage="seed", add=["larch-capital.example"])["status"] == "found"
    assert calls == [(STATE, "seed", "", "", 0, ["larch-capital.example"], "")]


def test_a_search_sends_only_what_was_said(sent):
    sent.answer["body"] = {"ok": True, "status": "found", "tool": "Fund Finder", "firms": [{"name": "Larch Capital"}], "reads": "3 used"}
    out = fc.find(STATE, stage=" seed ", place="Denmark", closed_within_months=12)
    assert sent.calls == [("POST", "https://app.example.test/api/agent/raise/investors", "tok", {"stage": "seed", "place": "Denmark", "closedMonths": 12})]
    assert out == {"status": "found", "tool": "Fund Finder", "firms": [{"name": "Larch Capital"}], "reads": "3 used"}
    fc.find(STATE)
    assert sent.calls[-1][3] == {}


def test_a_card_names_each_firm_once_and_relays_what_waits_and_what_has_gone(sent):
    sent.answer["body"] = {"ok": True, "status": "ready", "id": "aa_x", "url": "/admin/crm?paste=aa_x", "summary": "1 firm is on one card.", "gone": "teal.example isn't there.", "card": {"kind": "paste_batch"}}
    out = fc.find(STATE, stage="seed", add=["larch-capital.example", " larch-capital.example", "", "teal.example"])
    assert sent.calls[-1][3] == {"stage": "seed", "add": ["larch-capital.example", "teal.example"]}
    assert out["status"] == "ready" and out["message"] == "1 firm is on one card. teal.example isn't there."
    assert out["card"] == {"kind": "paste_batch"} and "id" not in out


def test_a_refusal_is_relayed_in_the_apps_words_with_its_choices(sent):
    sent.answer.update(status=400, body={"ok": False, "error": "unknown_choice", "message": "Fund Finder has no stage called growth.", "choices": ["Pre-seed", "Seed"]})
    assert fc.find(STATE, stage="growth") == {"status": "error", "code": "unknown_choice", "message": "Fund Finder has no stage called growth.", "choices": ["Pre-seed", "Seed"]}
    sent.answer.update(status=403, body={"ok": False, "error": "no_agent_grant", "message": "Vizzy isn't allowed to read this connection."})
    assert fc.find(STATE)["message"] == "Vizzy isn't allowed to read this connection."
    sent.answer.update(status=503, body={"ok": False, "error": "unavailable"})
    assert "switched on" in fc.find(STATE)["message"]
    sent.answer.update(status=500, body={"ok": False, "error": "failed"})
    assert "Find investors on the board" in fc.find(STATE)["message"]
    assert fc.find({})["status"] == "unavailable"
