"""Unit tests for the look tool client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json

from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.tools import look_client as lk

STATE = {"ctxToken": "tok"}


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, timeout=lk._TIMEOUT_SECONDS):
        calls.append({"method": method, "url": url, "token": token})
        return status, json.dumps(body if body is not None else {})

    monkeypatch.setattr(lk, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_reads_the_look_with_the_session_token(monkeypatch):
    calls = _capture(monkeypatch, 200, {"look": {"key": "friendly", "label": "Friendly", "decks": False}, "links": {"css": "https://app.example.com/looks/ten_x/look.css"}})
    out = lk.get_look(STATE)
    assert out["status"] == "success" and out["look"]["label"] == "Friendly"
    assert calls[0] == {"method": "GET", "url": "https://app.example.com/api/agent/look", "token": "tok"}
    assert "tenant" not in calls[0]["url"]


def test_no_look_yet_is_a_success(monkeypatch):
    _capture(monkeypatch, 200, {"look": None, "noLook": "No look yet. Pick one on Brand › Look."})
    out = lk.get_look(STATE)
    assert out["status"] == "success" and out["look"] is None


def test_passes_errors_on_in_plain_words(monkeypatch):
    _capture(monkeypatch, 503, {"error": "unavailable"})
    assert lk.get_look(STATE) == {"status": "error", "code": "unavailable", "message": lk._OFF}
    _capture(monkeypatch, 401, {"error": "unauthorized"})
    assert lk.get_look(STATE)["code"] == "unauthorized"
    _capture(monkeypatch, 500, "not json")
    assert lk.get_look(STATE)["code"] == "http_500"
    monkeypatch.delenv("CANVAS_CALLBACK_URL")
    assert lk.get_look(STATE)["code"] == "not_connected"
    assert lk.get_look({})["code"] == "not_connected"


def test_vizzy_is_told_when_to_use_it():
    assert "get_look" in ROOT_SYSTEM_INSTRUCTION
