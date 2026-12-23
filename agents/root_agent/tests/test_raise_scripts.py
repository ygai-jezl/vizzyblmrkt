"""Pitch scripts in Raise Ops only while the app says they are on (`raiseScripts` "1")."""

from __future__ import annotations

import json
import re
import types

import pytest

from root_agent_pkg.sub_agents.raise_ops.instruction_builder import build_raise_ops_instruction, scripts_on
from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_CAP_TABLE_INSTRUCTION, RAISE_OPS_INSTRUCTION, RAISE_SCRIPTS_INSTRUCTION
from root_agent_pkg.sub_agents.raise_ops.tools import raise_client as rc

BASE = RAISE_OPS_INSTRUCTION + "\n\n" + RAISE_CAP_TABLE_INSTRUCTION
OK = {"ok": True, "id": "rd_abcdefghij12", "status": "draft", "url": "/admin/raise/rd_abcdefghij12", "card": {"stats": [{"label": "version", "value": 4}]}, "warnings": [], "summary": "Wrote the 1 minute pitch script."}


def _ctx(state):
    return types.SimpleNamespace(state=state)


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, payload=None):
        calls.append({"method": method, "url": url, "token": token, "payload": payload})
        return status, json.dumps(body if body is not None else OK)

    monkeypatch.setattr(rc, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_the_section_is_there_only_while_the_app_says_so():
    on = build_raise_ops_instruction(_ctx({"raiseScripts": "1"}))
    assert on == BASE + "\n\n" + RAISE_SCRIPTS_INSTRUCTION
    assert scripts_on({"raiseScripts": "1"})
    for state in ({}, {"raiseScripts": ""}, {"raiseScripts": "0"}, {"raiseScripts": 1}, {"raiseScripts": True}, None):
        assert not scripts_on(state)
        assert build_raise_ops_instruction(_ctx(state)) == BASE
    text = " ".join(RAISE_SCRIPTS_INSTRUCTION.split())
    assert 'call `revise_raise_doc` with `change="script"` and `minutes` one or three' in text
    assert "It needs no version." in text
    assert "When one is `stale`" in text
    # House style: no digits and no dashes as punctuation.
    assert not re.search(r"\d", RAISE_SCRIPTS_INSTRUCTION)
    assert not re.search("[\u2013\u2014]| - ", RAISE_SCRIPTS_INSTRUCTION)


def test_writing_one_posts_the_length_the_ask_and_the_deck_in_view(monkeypatch):
    calls = _capture(monkeypatch)
    out = rc.write_script({"ctxToken": "tok", "raiseDocId": "rd_abcdefghij12"}, 1, "  Lead with the busywork  ")
    assert calls == [
        {
            "method": "POST",
            "url": "https://app.example.com/api/agent/canvas",
            "token": "tok",
            "payload": {"kind": "raise_deck", "action": "save_draft", "mode": "script", "minutes": 1, "scope": {"kind": "raise_deck", "docId": "rd_abcdefghij12"}, "ask": "Lead with the busywork"},
        }
    ]
    assert out["status"] == "success" and out["message"] == "Wrote the 1 minute pitch script."


def test_it_needs_a_length_and_says_what_went_wrong_in_its_own_words(monkeypatch):
    monkeypatch.setattr(rc, "_request", lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("no call expected")))
    assert rc.write_script({"ctxToken": "tok"}, 2)["status"] == "needs_minutes"
    assert rc.write_script({"ctxToken": "tok"}, 0)["status"] == "needs_minutes"
    for code, status, words in (
        ("not_written", 502, "couldn't write the script"),
        ("deck_full", 409, "too full to keep a script"),
        ("unavailable", 503, "Pitch scripts aren't switched on"),
        ("forbidden", 403, "Only an admin can write a pitch script"),
    ):
        _capture(monkeypatch, status, {"error": code})
        out = rc.write_script({"ctxToken": "tok"}, 3)
        assert out["status"] == "error" and out["code"] == code and words in out["message"], code


def test_the_tool_says_not_switched_on_without_it(monkeypatch):
    pytest.importorskip("google.adk")
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_tools as rt

    calls = []
    monkeypatch.setattr(rt.client, "write_script", lambda state, minutes, ask, doc_id: calls.append((minutes, ask, doc_id)) or {"status": "success"})
    off = types.SimpleNamespace(state={"raiseScripts": ""})
    out = rt.revise_raise_doc("script", off, minutes=1)
    assert out["status"] == "unavailable" and "switched on" in out["message"]
    assert calls == []
    on = types.SimpleNamespace(state={"raiseScripts": "1"})
    assert rt.revise_raise_doc("script", on, minutes=3, ask="Shorter")["status"] == "success"
    assert calls == [(3, "Shorter", "")]


def test_the_ask_fits_the_apps_length_as_it_counts_it(monkeypatch):
    calls = _capture(monkeypatch)
    rc.write_script({"ctxToken": "tok"}, 1, chr(0x1F680) * 200)
    sent = calls[0]["payload"]["ask"]
    assert len(sent.encode("utf-16-le")) // 2 <= 300
    assert sent == chr(0x1F680) * 150
