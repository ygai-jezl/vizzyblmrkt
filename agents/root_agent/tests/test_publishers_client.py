"""Unit tests for the Publishers tool client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import inspect
import json

from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.tools import publishers_client as pc

STATE = {"ctxToken": "tok"}


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, timeout=pc._TIMEOUT_SECONDS):
        calls.append({"method": method, "url": url, "token": token})
        return status, json.dumps(body if body is not None else {})

    monkeypatch.setattr(pc, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_reads_the_publishers_with_the_session_token_and_only_reads(monkeypatch):
    body = {"total": 1, "publishers": [{"name": "The Health Desk", "postsThisMonth": 12, "postsOnYourSubjects": 3}]}
    calls = _capture(monkeypatch, 200, body)
    assert pc.get_publishers(STATE) == {"status": "success", **body}
    assert calls == [{"method": "GET", "url": "https://app.example.com/api/agent/publishers", "token": "tok"}]
    # The client only ever reads.
    source = inspect.getsource(pc)
    assert '"POST"' not in source and '"PATCH"' not in source and '"DELETE"' not in source


def test_relays_the_apps_errors_plainly(monkeypatch):
    _capture(monkeypatch, 503, {"error": "unavailable"})
    assert pc.get_publishers(STATE)["message"] == pc._OFF
    _capture(monkeypatch, 403, {"error": "not_included"})
    assert pc.get_publishers(STATE)["message"] == "Publishers isn't included for this brand."
    _capture(monkeypatch, 500, {})
    assert pc.get_publishers(STATE)["code"] == "http_500"
    assert pc.get_publishers({})["code"] == "not_connected"
    monkeypatch.delenv("CANVAS_CALLBACK_URL")
    assert pc.get_publishers(STATE)["code"] == "not_connected"


def test_vizzy_keeps_publishers_apart_from_competitors_and_never_starts_watching():
    assert "get_publishers" in ROOT_SYSTEM_INSTRUCTION
    assert "Never call a publisher a competitor" in ROOT_SYSTEM_INSTRUCTION
    assert "presses Watch on Brand › Who we watch › Publishers" in ROOT_SYSTEM_INSTRUCTION


def test_the_tool_says_posts_waiting_to_be_sorted_count_in_no_share():
    from root_agent_pkg.tools import publishers as tool

    doc = tool.get_publishers.__doc__ or ""
    assert "notSortedYet" in doc
    assert "Never a post's text" in doc


def test_the_tool_explains_the_articles_read_where_publisher_reads_are_on():
    from root_agent_pkg.tools import publishers as tool

    doc = tool.get_publishers.__doc__ or ""
    for field in ("articlesReadThisMonth", "latestRead", "question", "namesYou", "names"):
        assert field in doc
    assert "main points in our own words" in doc


def test_relays_the_latest_articles_read_as_the_app_sends_them(monkeypatch):
    latest = [{"title": "Running after 50", "question": "Is running bad for my knees after 50?", "points": ["Start slowly on soft ground"], "namesYou": True, "names": ["Heel Clinic"]}]
    body = {"total": 1, "publishers": [{"name": "The Health Desk", "articlesReadThisMonth": 1, "latestRead": latest}]}
    _capture(monkeypatch, 200, body)
    got = pc.get_publishers(STATE)
    assert got["status"] == "success"
    assert got["publishers"][0]["latestRead"] == latest
