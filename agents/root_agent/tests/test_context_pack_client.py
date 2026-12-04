"""Unit tests for the context pack tool client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json

from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.tools import context_pack_client as cp

STATE = {"ctxToken": "tok"}


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, timeout=cp._TIMEOUT_SECONDS):
        calls.append({"method": method, "url": url, "token": token})
        return status, json.dumps(body if body is not None else {})

    monkeypatch.setattr(cp, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_reads_a_map_question_with_the_session_token(monkeypatch):
    calls = _capture(monkeypatch, 200, {"map": [{"text": "Subject: Share of voice."}], "meanings": {"googlePosition": {"name": "Google position"}}})
    out = cp.get_brand_context(STATE, question_id="q_abc123")
    assert out["status"] == "success" and out["meanings"]["googlePosition"]["name"] == "Google position"
    assert calls[0]["url"] == "https://app.example.com/api/agent/context-pack?question=q_abc123"
    assert calls[0]["token"] == "tok"


def test_reads_a_question_in_words(monkeypatch):
    calls = _capture(monkeypatch)
    cp.get_brand_context(STATE, text="  How do agencies   report share of voice? ")
    assert calls[0]["url"].endswith("/api/agent/context-pack?text=How+do+agencies+report+share+of+voice%3F")


def test_asks_for_a_question_before_calling_and_never_sends_a_brand(monkeypatch):
    calls = _capture(monkeypatch)
    assert cp.get_brand_context(STATE)["code"] == "ask_required"
    assert cp.get_brand_context(STATE, question_id="q_1/../x")["code"] == "ask_required"
    assert calls == []
    cp.get_brand_context(STATE, subject_id="sub_1")
    assert "tenant" not in calls[0]["url"]


def test_passes_errors_on_in_plain_words(monkeypatch):
    _capture(monkeypatch, 503, {"error": "unavailable"})
    out = cp.get_brand_context(STATE, question_id="q_1")
    assert out == {"status": "error", "code": "unavailable", "message": cp._ERRORS["unavailable"]}
    monkeypatch.delenv("CANVAS_CALLBACK_URL")
    assert cp.get_brand_context(STATE, question_id="q_1")["code"] == "not_connected"


def test_vizzy_is_told_when_to_use_it():
    assert "get_brand_context" in ROOT_SYSTEM_INSTRUCTION


def test_passes_what_competitors_cover_through_as_the_app_sends_it(monkeypatch):
    covers = {
        "points": [{"text": "Clicking without pain is usually harmless", "by": ["Heel Clinic", "Knee Co"]}],
        "pages": [{"title": "Knee clicking explained", "competitor": "Heel Clinic", "publishedAt": "2026-11-12", "url": "https://heelclinic.example/knees"}],
    }
    _capture(monkeypatch, 200, {"map": [], "theirCoverage": covers})
    out = cp.get_brand_context(STATE, question_id="q_knee0003")
    assert out["status"] == "success" and out["theirCoverage"] == covers


def test_the_tool_tells_vizzy_what_their_coverage_is_and_how_to_use_it():
    from root_agent_pkg.tools.context_pack import get_brand_context

    doc = get_brand_context.__doc__ or ""
    assert "`theirCoverage`" in doc
    assert "never copying their wording" in doc


def test_passes_what_the_press_says_through_as_the_app_sends_it(monkeypatch):
    press = {
        "points": [{"text": "Clicking without pain is usually harmless", "by": ["Runners Weekly"]}],
        "pages": [{"title": "Why knees click", "publisher": "Runners Weekly", "publishedAt": "2026-11-20", "url": "https://runners-weekly.example/knees"}],
        "sources": [
            {
                "url": "https://research.example.org/knees-2026",
                "title": "Knee sounds study",
                "publisher": "Example Research",
                "year": 2026,
                "fact": "Of them, 62% of people with clicking knees reported no pain at all.",
                "figure": "62%",
                "kind": "named",
                "via": {"publisher": "Runners Weekly", "title": "Why knees click", "url": "https://runners-weekly.example/knees"},
            }
        ],
        "leftOut": ["20% from Runners Weekly: its original is Heel Clinic, a competitor."],
    }
    _capture(monkeypatch, 200, {"map": [], "press": press})
    out = cp.get_brand_context(STATE, question_id="q_knee0003")
    assert out["status"] == "success" and out["press"] == press


def test_the_tool_tells_vizzy_what_the_press_is_and_to_cite_the_original():
    from root_agent_pkg.tools.context_pack import get_brand_context

    doc = get_brand_context.__doc__ or ""
    assert "`press`" in doc
    assert "`leftOut`" in doc
    assert "the original, never as the" in doc

