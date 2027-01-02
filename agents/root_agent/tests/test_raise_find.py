"""Find investors in Raise Ops (ADR-0051): only while the app sends `raiseFind` "1", and the brand's own
investors that fit what it is raising only while it sends `raiseLists` "1" (RAISE_BRIEF_ENABLED).

Every firm here is made up.
"""

from __future__ import annotations

import json
import re
import types

import pytest

from root_agent_pkg.context.brand_context import RAISE_FIND_BLOCK, RAISE_FIRMS_BLOCK, RAISE_LISTS_BLOCK, build_dynamic_instruction
from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.sub_agents.raise_ops.instruction_builder import build_raise_ops_instruction, find_on, firms_on, lists_on
from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_FIND_INSTRUCTION, RAISE_FIRMS_INSTRUCTION, RAISE_LISTS_INSTRUCTION, RAISE_OPS_INSTRUCTION
from root_agent_pkg.sub_agents.raise_ops.tools import find_client as fc

STATE = {"ctxToken": "tok", "raiseFind": "1"}
FIRMS = {"ctxToken": "tok", "raiseFind": "", "raiseFirms": "1"}
LISTS = {"ctxToken": "tok", "raiseFind": "", "raiseFirms": "", "raiseLists": "1"}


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


def test_the_firms_that_need_a_person_are_named_with_their_own_flag_and_no_tool_needed():
    # Firms already added go on waiting once the tool that found them is disconnected.
    assert RAISE_FIRMS_INSTRUCTION in build_raise_ops_instruction(_ctx(FIRMS)) and firms_on(FIRMS) and not find_on(FIRMS)
    assert RAISE_FIRMS_BLOCK in build_dynamic_instruction(_ctx(FIRMS)) and "raise_ops_agent" in RAISE_FIRMS_BLOCK
    for state in ({}, STATE, {**STATE, "raiseFirms": ""}, {**STATE, "raiseFirms": 1}):
        assert "needs_person" not in build_raise_ops_instruction(_ctx(state)) and not firms_on(state), state
        assert RAISE_FIRMS_BLOCK not in build_dynamic_instruction(_ctx(state)), state
    # With it off the rest is as it was, word for word.
    both = {**STATE, "raiseFirms": "1"}
    assert build_raise_ops_instruction(_ctx(both)).replace(RAISE_FIRMS_INSTRUCTION, "").split() == build_raise_ops_instruction(_ctx(STATE)).split()
    assert build_dynamic_instruction(_ctx(both)).replace(RAISE_FIRMS_BLOCK, "").split() == build_dynamic_instruction(_ctx(STATE)).split()


def test_the_brands_own_investors_are_read_with_their_own_flag_and_no_tool_needed():
    assert RAISE_LISTS_INSTRUCTION in build_raise_ops_instruction(_ctx(LISTS)) and lists_on(LISTS) and not find_on(LISTS)
    assert RAISE_LISTS_BLOCK in build_dynamic_instruction(_ctx(LISTS)) and "raise_ops_agent" in RAISE_LISTS_BLOCK
    everything = {**STATE, "raiseFirms": "1", "raiseShortlist": "1"}
    for state in ({}, STATE, everything, {**everything, "raiseLists": ""}, {**everything, "raiseLists": 1}):
        assert "on_your_lists" not in build_raise_ops_instruction(_ctx(state)) and not lists_on(state), state
        assert RAISE_LISTS_BLOCK not in build_dynamic_instruction(_ctx(state)), state
    # With it off the rest is as it was, word for word.
    both = {**everything, "raiseLists": "1"}
    assert build_raise_ops_instruction(_ctx(both)).replace(RAISE_LISTS_INSTRUCTION, "").split() == build_raise_ops_instruction(_ctx(everything)).split()
    assert build_dynamic_instruction(_ctx(both)).replace(RAISE_LISTS_BLOCK, "").split() == build_dynamic_instruction(_ctx(everything)).split()


def test_from_their_own_lists_it_gives_facts_and_never_who_is_best():
    text = " ".join(RAISE_LISTS_INSTRUCTION.split())
    for line in (
        "It searches nothing and uses no read.",
        "Give facts and leave the choice to them.",
        "never rank these firms, score them, or say who is likely to invest",
        "never fill it in from your own knowledge",
        "Never say who the people are, and never guess a partner's name",
        "a shortlist, is a different question: use `investor_fit_read`",
    ):
        assert line in text, line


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
    firms = " ".join(RAISE_FIRMS_INSTRUCTION.split())
    for line in ("It searches nothing and uses no read.", "with `showing` when it's there", "You can't add the person", "Never say who the people are, and never guess a partner's name"):
        assert line in firms, line
    # No digits (the test set's allow list) and no dashes as punctuation (house style).
    for words in (RAISE_FIND_INSTRUCTION, RAISE_FIND_BLOCK, RAISE_FIRMS_INSTRUCTION, RAISE_FIRMS_BLOCK, RAISE_LISTS_INSTRUCTION, RAISE_LISTS_BLOCK):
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
    monkeypatch.setattr(rt._find_client, "needs_person", lambda state: calls.append(state) or {"status": "needs_person"})
    assert rt.find_investors(types.SimpleNamespace(state=STATE), needs_person=True) == {"status": "unavailable", "message": fc.FIRMS_OFF}
    # Nothing else it was given turns it into a search, and it needs no tool connected.
    assert rt.find_investors(types.SimpleNamespace(state=FIRMS), stage="seed", add=["larch-capital.example"], needs_person=True)["status"] == "needs_person"
    assert calls[1:] == [FIRMS]
    assert rt.find_investors(types.SimpleNamespace(state=FIRMS), stage="seed")["status"] == "unavailable"
    monkeypatch.setattr(rt._find_client, "your_lists", lambda state: calls.append(state) or {"status": "your_lists"})
    assert rt.find_investors(types.SimpleNamespace(state=FIRMS), on_your_lists=True) == {"status": "unavailable", "message": fc.LISTS_OFF}
    assert rt.find_investors(types.SimpleNamespace(state=LISTS), stage="seed", add=["larch-capital.example"], on_your_lists=True)["status"] == "your_lists"
    assert calls[2:] == [LISTS]
    assert rt.find_investors(types.SimpleNamespace(state=LISTS), stage="seed")["status"] == "unavailable"


def test_the_firms_that_need_a_person_are_relayed_as_the_app_gives_them(sent):
    firms = [{"name": "Larch Capital", "inPeople": 1}]
    sent.answer["body"] = {"ok": True, "status": "needs_person", "firms": firms, "how": "Add a person at each.", "url": "/admin/crm?tab=investors"}
    assert fc.needs_person(FIRMS) == {"status": "needs_person", "firms": firms, "how": "Add a person at each.", "url": "/admin/crm?tab=investors"}
    assert sent.calls == [("POST", "https://app.example.test/api/agent/raise/investors", "tok", {"needsPerson": True})]
    sent.answer["body"] = {"ok": True, "status": "none_waiting", "message": "Every firm has someone."}
    assert fc.needs_person(FIRMS) == {"status": "none_waiting", "message": "Every firm has someone."}
    sent.answer.update(status=500, body={"ok": False, "error": "failed"})
    assert "look at the investor board" in fc.needs_person(FIRMS)["message"]
    assert fc.needs_person({})["status"] == "unavailable"


def test_the_brands_own_investors_are_relayed_as_the_app_gives_them(sent):
    body = {"status": "your_lists", "raising": "Seed, £500,000", "said": "1 matches", "firms": [{"name": "Larch Capital", "fits": {"Seed": "Seed"}}], "url": "/admin/crm?tab=investors&find=1"}
    sent.answer["body"] = {"ok": True, **body}
    assert fc.your_lists(LISTS) == body
    assert sent.calls == [("POST", "https://app.example.test/api/agent/raise/investors", "tok", {"onYourLists": True})]
    sent.answer["body"] = {"ok": True, "status": "save_first", "message": "Save it first.", "url": "/admin/crm?tab=investors&find=1"}
    assert fc.your_lists(LISTS) == {"status": "save_first", "message": "Save it first.", "url": "/admin/crm?tab=investors&find=1"}
    sent.answer.update(status=409, body={"ok": False, "error": "no_board", "message": "This brand has no investor board."})
    assert fc.your_lists(LISTS) == {"status": "error", "code": "no_board", "message": "This brand has no investor board."}
    sent.answer.update(status=500, body={"ok": False, "error": "failed"})
    assert "Find investors on the board" in fc.your_lists(LISTS)["message"]
    assert fc.your_lists({})["status"] == "unavailable"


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
