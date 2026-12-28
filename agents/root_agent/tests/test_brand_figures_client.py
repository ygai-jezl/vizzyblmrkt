"""Unit tests for the brand figures tool client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json
import re

from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.tools import brand_figures_client as fc

STATE = {"ctxToken": "tok"}


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, timeout=fc._TIMEOUT_SECONDS):
        calls.append({"method": method, "url": url, "token": token})
        return status, json.dumps(body if body is not None else {})

    monkeypatch.setattr(fc, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_reads_the_figures_with_the_session_token(monkeypatch):
    body = {"products": [{"product": "Acme app", "approved": [{"figurePeople": 1437, "mayBeUsed": True}]}], "note": "Read only.", "meanings": {"figurePeople": {"name": "People"}}}
    calls = _capture(monkeypatch, 200, body)
    assert fc.get_brand_figures(STATE) == {"status": "success", **body}
    assert calls == [{"method": "GET", "url": "https://app.example.com/api/agent/figures", "token": "tok"}]


def test_passes_errors_on_in_plain_words(monkeypatch):
    _capture(monkeypatch, 503, {"error": "unavailable"})
    assert fc.get_brand_figures(STATE) == {"status": "error", "code": "unavailable", "message": "Your figures isn't switched on in this environment yet."}
    _capture(monkeypatch, 429, {"error": "rate_limited"})
    assert fc.get_brand_figures(STATE)["code"] == "rate_limited"
    _capture(monkeypatch, 500, {})
    assert fc.get_brand_figures(STATE)["code"] == "http_500"
    assert fc.get_brand_figures({})["code"] == "not_connected"
    monkeypatch.delenv("CANVAS_CALLBACK_URL")
    assert fc.get_brand_figures(STATE)["code"] == "not_connected"


def test_a_slow_count_is_an_answer_not_a_crash(monkeypatch):
    def slow(*_args, **_kwargs):
        raise TimeoutError("The read operation timed out")

    monkeypatch.setattr(fc.urllib.request, "urlopen", slow)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    assert fc.get_brand_figures(STATE) == {"status": "error", "code": "network_error", "message": "I couldn't reach the app just now. Please try again."}


def test_vizzy_states_only_approved_figures_and_approves_none():
    lines = [line for line in ROOT_SYSTEM_INSTRUCTION.split("\n") if line.startswith("- For **what the brand can say from its own data**")]
    assert len(lines) == 1
    line = lines[0]
    assert "call `get_brand_figures`" in line
    assert "may state only a figure in `approved` whose `mayBeUsed` is true, in the words of its `sayItAs`" in line
    assert "Never put a waiting one in a draft" in line
    assert "you can't approve, change or withdraw one" in line
    # House style, and no digit joins the numbers every answer may repeat.
    assert "\N{EM DASH}" not in line and "\N{EN DASH}" not in line and " - " not in line
    assert re.search(r"\d", line) is None
