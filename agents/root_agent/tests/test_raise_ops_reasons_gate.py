"""What investors said in Raise Ops only while the app says the brand has it (`raiseReasons` "1")."""

from __future__ import annotations

import types

import pytest

from root_agent_pkg.sub_agents.raise_ops.instruction_builder import build_raise_ops_instruction, reasons_on
from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_OPS_INSTRUCTION, RAISE_REASONS_INSTRUCTION


def _ctx(state):
    return types.SimpleNamespace(state=state)


def test_the_section_is_there_only_while_the_brand_has_it():
    on = build_raise_ops_instruction(_ctx({"raiseReasons": "1"}))
    assert "# What investors said" in on and on.startswith(RAISE_OPS_INSTRUCTION)
    for state in ({}, {"raiseReasons": ""}, {"raiseReasons": "0"}, {"raiseReasons": 1}, {"raiseReasons": True}):
        out = build_raise_ops_instruction(_ctx(state))
        assert "# What investors said" not in out and "investor_fields_propose" not in out, state
    assert "# What investors said" not in RAISE_OPS_INSTRUCTION
    assert RAISE_REASONS_INSTRUCTION.startswith("# What investors said")
    assert reasons_on({"raiseReasons": "1"}) and not reasons_on(None)


def test_the_tools_say_not_switched_on_without_it(monkeypatch):
    pytest.importorskip("google.adk")
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_tools as rt

    calls = []
    monkeypatch.setattr(rt._fields_client, "read_person", lambda state, pid: calls.append(("read", pid)) or {"status": "success"})
    monkeypatch.setattr(rt._fields_client, "propose", lambda state, ch, why, pid: calls.append(("propose", pid)) or {"status": "success"})
    monkeypatch.setattr(rt._companies_client, "read_company", lambda state, c: calls.append(("company", c)) or {"status": "success"})
    off = types.SimpleNamespace(state={"raiseReasons": ""})
    for out in (rt.investor_fields_read(off, "ct_x"), rt.investor_fields_propose({"f": 1}, "why", off, "ct_x"), rt.fund_read("Meadow", off)):
        assert out["status"] == "unavailable" and "switched on" in out["message"]
    assert calls == []
    on = types.SimpleNamespace(state={"raiseReasons": "1"})
    assert rt.investor_fields_read(on, "ct_x")["status"] == "success"
    assert rt.investor_fields_propose({"f": 1}, "why", on, "ct_x")["status"] == "success"
    assert rt.fund_read("Meadow", on)["status"] == "success"
    assert calls == [("read", "ct_x"), ("propose", "ct_x"), ("company", "Meadow")]


def test_a_funds_deck_is_tuned_from_what_fund_read_returned():
    text = " ".join(RAISE_REASONS_INSTRUCTION.lower().split())
    assert "read the fund with `fund_read`" in text
    assert "the rewrite only knows what you put in its `ask`" in text
    assert "never invent a portfolio company" in text


def test_the_static_description_routes_no_pasted_reply_or_faq_here():
    pytest.importorskip("google.adk")
    from root_agent_pkg.sub_agents.raise_ops.agent import raise_ops_agent

    text = raise_ops_agent.description.lower()
    for word in ("reply", "replies", "pasted", "faq", "questions investors"):
        assert word not in text, word


def test_a_pasted_reply_is_three_steps_with_last_touch_and_an_faq_question_first():
    text = " ".join(RAISE_REASONS_INSTRUCTION.split())
    assert "1. Read the person with `investor_fields_read`" in text
    assert "2. One `investor_fields_propose`" in text and "Last touch" in text
    assert "3. List the questions they asked and ask the founder" in text
    assert "only after they say yes" in text


def test_a_proposal_names_what_comes_next(monkeypatch):
    pytest.importorskip("google.adk")
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_tools as rt

    monkeypatch.setattr(rt._fields_client, "propose", lambda state, ch, why, pid: {"status": "success", "card": {"kind": "person_fields"}})
    on = types.SimpleNamespace(state={"raiseReasons": "1"})
    out = rt.investor_fields_propose({"f": 1}, "why", on, "ct_x")
    assert out["status"] == "success" and out["card"] == {"kind": "person_fields"}
    assert "Last touch" in out["next"] and "FAQ" in out["next"]
    monkeypatch.setattr(rt._fields_client, "propose", lambda state, ch, why, pid: {"status": "error", "message": "x"})
    assert "next" not in rt.investor_fields_propose({"f": 1}, "why", on, "ct_x")
