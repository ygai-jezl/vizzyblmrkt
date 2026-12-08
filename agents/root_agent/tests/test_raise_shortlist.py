"""Investors that fit in Raise Ops (RAISE_SHORTLIST_ENABLED): only while the app sends `raiseShortlist` "1".

Firms only, never a person: the fit read names firms and counts people, and a shortlist names firms
by their ids. A list Vizzy can't find is filled in as New list, for an admin to save.
"""

from __future__ import annotations

import json
import types

import pytest

from root_agent_pkg.context.brand_context import RAISE_SHORTLIST_BLOCK, build_dynamic_instruction
from root_agent_pkg.sub_agents.raise_ops.instruction_builder import build_raise_ops_instruction, shortlist_on
from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_OPS_INSTRUCTION, RAISE_SHORTLIST_INSTRUCTION
from root_agent_pkg.sub_agents.raise_ops.tools import shortlist_client as sc

MEADOW = "co_" + "a" * 16
HARBOUR = "co_" + "b" * 16
STATE = {"ctxToken": "tok", "raiseShortlist": "1"}


def _ctx(state):
    return types.SimpleNamespace(state=state)


def test_the_section_and_the_routing_are_there_only_while_the_brand_has_it():
    on = build_raise_ops_instruction(_ctx({"raiseShortlist": "1"}))
    assert "# Investors that fit" in on and on.startswith(RAISE_OPS_INSTRUCTION)
    for state in ({}, {"raiseShortlist": ""}, {"raiseShortlist": "0"}, {"raiseShortlist": 1}, {"raiseReasons": "1"}):
        out = build_raise_ops_instruction(_ctx(state))
        assert "# Investors that fit" not in out and "shortlist_propose" not in out, state
        assert RAISE_SHORTLIST_BLOCK not in build_dynamic_instruction(_ctx(state)), state
    assert RAISE_SHORTLIST_BLOCK in build_dynamic_instruction(_ctx({"raiseShortlist": "1"}))
    assert "raise_ops_agent" in RAISE_SHORTLIST_BLOCK and "public investor directories" in RAISE_SHORTLIST_BLOCK
    assert shortlist_on({"raiseShortlist": "1"}) and not shortlist_on(None)


def test_the_steps_read_first_ask_the_round_explain_from_values_and_never_name_a_person():
    text = " ".join(RAISE_SHORTLIST_INSTRUCTION.split())
    assert "1. Call `investor_fit_read`" in text
    assert "If `round` is null" in text and "ask which round" in text
    assert "whatever the fields are called" in text
    assert "from its values only: never invent a fact" in text
    assert "When the founder says yes, call `shortlist_propose`" in text
    assert "Never name a person" in text
    assert "Never point them to public directories" in text


def test_more_firms_than_one_answer_are_reached_with_where_and_complete_means_the_caps():
    text = " ".join(RAISE_SHORTLIST_INSTRUCTION.split())
    assert "With `total` more than the firms returned, call it again with `where`" in text
    assert "`complete` false means the board was bigger than one read" in text
    assert "With `complete` false, call it again with `where` to narrow" not in text


def test_the_static_description_never_routes_a_shortlist_here():
    pytest.importorskip("google.adk")
    from root_agent_pkg.sub_agents.raise_ops.agent import raise_ops_agent

    text = raise_ops_agent.description.lower()
    for word in ("shortlist", "fit the brand", "which investors"):
        assert word not in text, word


def test_the_tool_says_the_list_has_one_stage_and_progress_stays_on_the_board():
    pytest.importorskip("google.adk")
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_tools as rt

    doc = " ".join((rt.shortlist_propose.__doc__ or "").split())
    assert "one stage, Shortlisted" in doc and "board's Stage" in doc
    assert "Contacted, Talking" not in doc


def test_the_tools_say_not_switched_on_without_it(monkeypatch):
    pytest.importorskip("google.adk")
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_tools as rt

    calls = []
    monkeypatch.setattr(rt._shortlist_client, "read_fit", lambda state, where, limit: calls.append(("read", where, limit)) or {"status": "success"})
    monkeypatch.setattr(rt._shortlist_client, "propose", lambda state, ids, name, stage, purpose: calls.append(("propose", ids, name)) or {"status": "proposed"})
    off = types.SimpleNamespace(state={"raiseShortlist": ""})
    for out in (rt.investor_fit_read(off), rt.shortlist_propose([MEADOW], "Shortlist", off)):
        assert out["status"] == "unavailable" and "switched on" in out["message"]
    assert calls == []
    on = types.SimpleNamespace(state={"raiseShortlist": "1"})
    assert rt.investor_fit_read(on, [{"field": "fld_x", "any": ["Seed"]}], 10)["status"] == "success"
    assert rt.shortlist_propose([MEADOW], "Shortlist", on)["status"] == "proposed"
    assert calls == [("read", [{"field": "fld_x", "any": ["Seed"]}], 10), ("propose", [MEADOW], "Shortlist")]


def test_the_fit_read_gets_everything_or_posts_conditions(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    sent = []

    def fake(method, url, token, payload=None):
        sent.append((method, url, token, payload))
        return 200, json.dumps({"setUp": True, "firms": [{"companyId": MEADOW, "name": "Meadow Seed Fund"}], "round": "Seed"})

    monkeypatch.setattr(sc._raise, "_request", fake)
    out = sc.read_fit(STATE)
    assert out["status"] == "success" and out["round"] == "Seed"
    assert sent[-1] == ("GET", "https://app.example.test/api/agent/raise/shortlist", "tok", None)
    sc.read_fit(STATE, [{"field": "fld_x", "any": ["Seed"]}, "junk"], 20)
    assert sent[-1][0] == "POST" and sent[-1][3] == {"where": [{"field": "fld_x", "any": ["Seed"]}], "limit": 20}


def test_the_fit_read_relays_a_refusal_plainly(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    monkeypatch.setattr(sc._raise, "_request", lambda *a, **k: (403, json.dumps({"error": "not_included"})))
    out = sc.read_fit(STATE)
    assert out["status"] == "error" and out["code"] == "not_included" and "Raise kit" in out["message"]
    assert sc.read_fit({})["status"] == "unavailable"


def test_a_shortlist_names_firms_by_id_only(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    posted = []
    monkeypatch.setattr(sc._lists, "_post", lambda url, token, payload: posted.append(payload) or (200, json.dumps({"ok": True, "status": "proposed", "id": "aa_x", "summary": "One card in Review."})))
    out = sc.propose(STATE, [MEADOW, "jo@meadowseed.test", MEADOW, HARBOUR, "Jo Example"], "Shortlist: seed, health", "Shortlisted")
    assert out["status"] == "proposed"
    assert posted == [{"kind": "list_entries", "action": "save_draft", "list": "Shortlist: seed, health", "source": {"kind": "firms", "firms": [MEADOW, HARBOUR]}, "stage": "Shortlisted"}]
    assert sc.propose(STATE, ["jo@meadowseed.test"], "Shortlist")["status"] == "needs_firms"
    assert sc.propose(STATE, [MEADOW], " ")["status"] == "needs_list"


def test_no_list_by_that_name_fills_in_new_list_with_the_firms(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    posted = []

    def fake(url, token, payload):
        posted.append(payload)
        if payload["kind"] == "list_entries":
            return 404, json.dumps({"error": "list_not_found"})
        return 200, json.dumps({"ok": True, "status": "draft", "id": "aa_y", "summary": "Filled in the form."})

    monkeypatch.setattr(sc._lists, "_post", fake)
    out = sc.propose(STATE, [MEADOW, HARBOUR], "Shortlist: seed, health", purpose="Seed funds in health software to contact first.")
    assert out["status"] == "draft" and out["newList"] is True
    assert posted[-1] == {
        "kind": "list_draft",
        "action": "save_draft",
        "name": "Shortlist: seed, health",
        "holds": "people",
        "addFirms": [MEADOW, HARBOUR],
        "purpose": "Seed funds in health software to contact first.",
    }


def test_another_refusal_is_relayed_without_filling_in_a_list(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    posted = []
    monkeypatch.setattr(sc._lists, "_post", lambda url, token, payload: posted.append(payload) or (403, json.dumps({"error": "forbidden"})))
    out = sc.propose(STATE, [MEADOW], "Shortlist")
    assert out["status"] == "error" and out["code"] == "forbidden"
    assert len(posted) == 1
