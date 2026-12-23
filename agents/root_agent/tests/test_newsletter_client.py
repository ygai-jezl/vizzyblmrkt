"""Unit tests for the newsletter tool client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json

from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.tools import newsletter_client as nc

STATE = {"ctxToken": "tok"}


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, timeout=nc._TIMEOUT_SECONDS):
        calls.append({"method": method, "url": url, "token": token})
        return status, json.dumps(body if body is not None else {})

    monkeypatch.setattr(nc, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_reads_the_newsletter_with_the_session_token(monkeypatch):
    body = {"newsletter": {"id": "ws_nl", "name": "Acme weekly"}, "whoGetsIt": {"newsletterReach": 43}, "meanings": {"newsletterReach": {"name": "Newsletter reach, at most"}}}
    calls = _capture(monkeypatch, 200, body)
    out = nc.get_newsletter(STATE)
    assert out["status"] == "success" and out["whoGetsIt"]["newsletterReach"] == 43
    assert calls[0] == {"method": "GET", "url": "https://app.example.com/api/agent/newsletter", "token": "tok"}
    assert "tenant" not in calls[0]["url"]


def test_says_when_there_is_no_newsletter_yet(monkeypatch):
    _capture(monkeypatch, 200, {"newsletter": None, "note": "This brand has no newsletter yet."})
    out = nc.get_newsletter(STATE)
    assert out == {"status": "success", "newsletter": None, "note": "This brand has no newsletter yet."}


def test_passes_errors_on_in_plain_words(monkeypatch):
    _capture(monkeypatch, 503, {"error": "unavailable"})
    assert nc.get_newsletter(STATE) == {"status": "error", "code": "unavailable", "message": nc._ERRORS["unavailable"]}
    _capture(monkeypatch, 429, {"error": "rate_limited"})
    assert nc.get_newsletter(STATE)["code"] == "rate_limited"
    _capture(monkeypatch, 500, {})
    assert nc.get_newsletter(STATE)["code"] == "http_500"
    assert nc.get_newsletter({})["code"] == "not_connected"
    monkeypatch.delenv("CANVAS_CALLBACK_URL")
    assert nc.get_newsletter(STATE)["code"] == "not_connected"


def test_vizzy_is_told_when_to_use_it():
    assert "get_newsletter" in ROOT_SYSTEM_INSTRUCTION
