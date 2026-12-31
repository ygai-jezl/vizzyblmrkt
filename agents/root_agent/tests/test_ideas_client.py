"""Unit tests for the ideas tool client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json
import re

import pytest

from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.tools import ideas_client as ic

STATE = {"ctxToken": "tok"}


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, timeout=ic._TIMEOUT_SECONDS):
        calls.append({"method": method, "url": url, "token": token})
        return status, json.dumps(body if body is not None else {})

    monkeypatch.setattr(ic, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_reads_them_all_or_one_with_the_session_token(monkeypatch):
    body = {"ideas": [{"id": "biscuits", "whatItCosts": "£12 a box", "cannotProveYet": []}], "note": "Read only."}
    calls = _capture(monkeypatch, 200, body)
    assert ic.get_ideas(STATE) == {"status": "success", **body}
    assert ic.get_ideas(STATE, " biscuits ") == {"status": "success", **body}
    base = "https://app.example.com/api/agent/ideas"
    assert calls == [{"method": "GET", "url": base, "token": "tok"}, {"method": "GET", "url": f"{base}?idea=biscuits", "token": "tok"}]


def test_a_line_the_app_adds_later_is_passed_on(monkeypatch):
    body = {"ideas": [{"id": "biscuits", "aLineAddedLater": "Said as it came"}]}
    _capture(monkeypatch, 200, body)
    assert ic.get_ideas(STATE)["ideas"] == body["ideas"]


@pytest.mark.parametrize("idea", ["a/b", "../x", "a?tenantId=ten_b", "x" * 129])
def test_an_id_that_could_be_no_idea_is_never_sent(monkeypatch, idea):
    calls = _capture(monkeypatch)
    assert ic.get_ideas(STATE, idea) == {"status": "error", "code": "invalid_input", "message": ic._NOT_FOUND}
    assert calls == []


def test_passes_errors_on_in_plain_words(monkeypatch):
    _capture(monkeypatch, 503, {"error": "unavailable"})
    assert ic.get_ideas(STATE)["message"] == "Ideas can't say what they are in this environment yet: that isn't switched on."
    _capture(monkeypatch, 404, {"error": "not_found"})
    assert ic.get_ideas(STATE, "gone") == {"status": "error", "code": "not_found", "message": ic._NOT_FOUND}
    # An app from before this tool answers 404 with no code: it isn't there, not that idea.
    _capture(monkeypatch, 404, {})
    assert ic.get_ideas(STATE)["message"] == ic._OFF
    _capture(monkeypatch, 500, {})
    assert ic.get_ideas(STATE)["code"] == "http_500"
    assert ic.get_ideas({})["code"] == "not_connected"
    monkeypatch.delenv("CANVAS_CALLBACK_URL")
    assert ic.get_ideas(STATE)["code"] == "not_connected"


def test_a_slow_read_is_an_answer_not_a_crash(monkeypatch):
    def slow(*_args, **_kwargs):
        raise TimeoutError("timed out")

    monkeypatch.setattr(ic.urllib.request, "urlopen", slow)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    assert ic.get_ideas(STATE) == {"status": "error", "code": "network_error", "message": "I couldn't reach the app just now. Please try again."}


def test_vizzy_keeps_an_unproven_claim_and_the_yes_out_of_what_it_writes():
    lines = [line for line in ROOT_SYSTEM_INSTRUCTION.split("\n") if line.startswith("- For **what the brand's ideas are**")]
    assert len(lines) == 1
    line = lines[0]
    assert "call `get_ideas`" in line
    assert "Keep a claim in `cannotProveYet` out of anything you draft" in line
    assert "never put them in anything the public reads" in line
    assert "never make up a line" in line
    assert "you can't change an idea" in line
    # House style, and no digit joins the numbers every answer may repeat.
    assert "\N{EM DASH}" not in line and "\N{EN DASH}" not in line and " - " not in line
    assert re.search(r"\d", line) is None
