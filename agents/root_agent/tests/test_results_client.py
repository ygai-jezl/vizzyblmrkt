"""Unit tests for the results tool client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json

from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.tools import results_client as rc

STATE = {"ctxToken": "tok"}


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, timeout=rc._TIMEOUT_SECONDS):
        calls.append({"method": method, "url": url, "token": token})
        return status, json.dumps(body if body is not None else {})

    monkeypatch.setattr(rc, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_reads_email_results_with_the_session_token(monkeypatch):
    calls = _capture(monkeypatch, 200, {"scope": "overview", "meanings": {"sends": {"name": "Sends"}}})
    out = rc.get_email_results(STATE)
    assert out["status"] == "success" and out["meanings"]["sends"]["name"] == "Sends"
    assert calls[0]["url"] == "https://app.example.com/api/agent/results/email?scope=overview"
    assert calls[0]["token"] == "tok"
    rc.get_email_results(STATE, "journey", "lcj_1")
    assert calls[1]["url"].endswith("/api/agent/results/email?scope=journey&id=lcj_1")


def test_asks_for_an_id_before_calling_and_never_sends_a_brand(monkeypatch):
    calls = _capture(monkeypatch)
    assert rc.get_email_results(STATE, "launch", "")["code"] == "id_required"
    assert rc.get_email_results(STATE, "journey", "a/b")["code"] == "id_required"
    assert calls == []
    rc.get_email_results(STATE, "people")
    assert "tenant" not in calls[0]["url"] and calls[0]["url"].endswith("scope=overview")


def test_reads_post_results_with_a_bounded_period(monkeypatch):
    calls = _capture(monkeypatch)
    rc.get_post_results(STATE)
    assert calls[0]["url"].endswith("/api/agent/results/posts?days=30")
    rc.get_post_results(STATE, "x", 9999, " p1 ")
    assert calls[1]["url"].endswith("/api/agent/results/posts?channel=x&days=365&post=p1")
    rc.get_post_results(STATE, "instagram", "soon")
    assert calls[2]["url"].endswith("/api/agent/results/posts?days=30")


def test_relays_the_apps_errors_plainly(monkeypatch):
    _capture(monkeypatch, 503, {"error": "unavailable"})
    assert rc.get_post_results(STATE)["message"] == rc._OFF
    _capture(monkeypatch, 404, {"error": "not_found"})
    assert rc.get_email_results(STATE, "journey", "lcj_9")["message"] == "I couldn't find that waitlist or journey."
    assert rc.get_email_results({})["code"] == "not_connected"


def test_the_instruction_routes_results_questions_and_uses_meanings():
    assert "get_email_results" in ROOT_SYSTEM_INSTRUCTION
    assert "get_post_results" in ROOT_SYSTEM_INSTRUCTION
    assert "meanings" in ROOT_SYSTEM_INSTRUCTION


# --- scope launch with no id: the launch in view, only when it is current and safe ----------------

ON_LAUNCH = {**STATE, "campaignId": "bread-club"}


def test_a_launch_read_with_no_id_uses_the_launch_in_view(monkeypatch):
    calls = _capture(monkeypatch)
    for no_id in ("", "   ", None):
        rc.get_email_results(ON_LAUNCH, "launch", no_id)
    assert [c["url"] for c in calls] == ["https://app.example.com/api/agent/results/email?scope=launch&id=bread-club"] * 3


def test_an_id_the_model_gives_always_wins(monkeypatch):
    calls = _capture(monkeypatch)
    rc.get_email_results(ON_LAUNCH, "launch", "clay-club")
    assert calls[0]["url"].endswith("?scope=launch&id=clay-club")
    assert rc.get_email_results(ON_LAUNCH, "launch", "a/b")["code"] == "id_required"
    assert len(calls) == 1


def test_no_launch_in_view_or_one_that_is_not_safe_still_asks(monkeypatch):
    calls = _capture(monkeypatch)
    for odd in ("", None, 42, "bread club", "bread-club\n", "a`b", "x" * 121):
        assert rc.get_email_results({**STATE, "campaignId": odd}, "launch", "")["code"] == "id_required", repr(odd)
    assert calls == []


def test_only_a_launch_read_falls_back(monkeypatch):
    calls = _capture(monkeypatch)
    assert rc.get_email_results(ON_LAUNCH, "journey", "")["code"] == "id_required"
    assert calls == []
    rc.get_email_results(ON_LAUNCH)
    rc.get_email_results(ON_LAUNCH, "overview", "")
    assert [c["url"] for c in calls] == ["https://app.example.com/api/agent/results/email?scope=overview"] * 2


def test_a_launch_the_person_left_is_never_read(monkeypatch):
    # The envelope clears the launch when the person leaves its page (callbacks/context_envelope.py).
    import asyncio
    import types

    from root_agent_pkg.callbacks.context_envelope import apply_context_envelope

    calls = _capture(monkeypatch)
    state = dict(ON_LAUNCH)
    message = types.SimpleNamespace(parts=[types.SimpleNamespace(text='[ctx:{"tenantId":"ten_demo","page":"Work"}] hi')])
    asyncio.run(apply_context_envelope(types.SimpleNamespace(state=state, user_content=message)))
    assert rc.get_email_results(state, "launch", "")["code"] == "id_required"
    assert calls == []


# --- get_page_results: an idea's page visits, sign-ups and rate --------------------------------


def test_reads_page_results_for_the_launch_and_days(monkeypatch):
    calls = _capture(monkeypatch, 200, {"period": "last 30 days", "meanings": {"pageVisits": {"name": "Page visits"}}})
    out = rc.get_page_results(STATE, "bread-club", 30)
    assert out["status"] == "success" and out["meanings"]["pageVisits"]["name"] == "Page visits"
    assert calls[0]["url"] == "https://app.example.com/api/agent/results/page?launch=bread-club&days=30"
    assert calls[0]["token"] == "tok"


def test_page_results_read_7_days_unless_30_and_the_launch_in_view(monkeypatch):
    calls = _capture(monkeypatch)
    rc.get_page_results(ON_LAUNCH)
    rc.get_page_results(ON_LAUNCH, "", 14)
    rc.get_page_results(ON_LAUNCH, "", "soon")
    assert [c["url"] for c in calls] == ["https://app.example.com/api/agent/results/page?launch=bread-club&days=7"] * 3


def test_page_results_ask_which_idea_without_a_safe_one(monkeypatch):
    calls = _capture(monkeypatch)
    assert rc.get_page_results(STATE)["code"] == "id_required"
    assert rc.get_page_results(STATE, "a/b")["code"] == "id_required"
    assert rc.get_page_results(STATE, 42)["code"] == "id_required"
    assert calls == []


def test_page_results_say_plainly_when_page_visits_are_off(monkeypatch):
    _capture(monkeypatch, 503, {"error": "sites_pages_disabled"})
    assert rc.get_page_results(STATE, "bread-club")["message"] == "Page visits aren't switched on in this environment yet."


def test_the_prompt_names_the_page_tool():
    assert "get_page_results" in ROOT_SYSTEM_INSTRUCTION
