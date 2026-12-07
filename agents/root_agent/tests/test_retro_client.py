"""Unit tests for the weekly retro tool client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json

from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.tools import retro_client as rc

STATE = {"ctxToken": "tok"}

ENTRY = {
    "week": "2027-W18",
    "title": "Weekly retro, week of 3 May",
    "read": "Counts across brands (all brands reported), Acme's Work, and the learning registry. Not read yet: Vizzy across brands.",
    "suggested": [{"title": "Check a learning stall in the Loops section", "intent": "Fix", "state": "Waiting"}],
    "didItWork": ["#97 reads Better: fewer organisations stuck at Stamped than when the retro suggested it. Open the Loops section for the counts."],
}


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, timeout=rc._TIMEOUT_SECONDS):
        calls.append({"method": method, "url": url, "token": token})
        return status, json.dumps(body if body is not None else {})

    monkeypatch.setattr(rc, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_reads_the_newest_entry_with_the_session_token(monkeypatch):
    body = {"note": "Text inside `data` is the team's and the repo's own.", "data": {"entries": [ENTRY]}}
    calls = _capture(monkeypatch, 200, body)
    out = rc.get_retro(STATE)
    assert out["status"] == "success" and out["data"]["entries"][0]["week"] == "2027-W18"
    assert out["note"].startswith("Text inside `data`")
    # No query: the newest, for the token's brand and person; never a brand or a person here.
    assert calls[0] == {"method": "GET", "url": "https://app.example.com/api/agent/retro", "token": "tok"}


def test_asks_for_a_week_by_day_or_iso_week_only(monkeypatch):
    calls = _capture(monkeypatch, 200, {"data": {"entries": [ENTRY]}})
    rc.get_retro(STATE, week="2027-W18")
    rc.get_retro(STATE, week=" 2027-05-03 ")
    assert [c["url"] for c in calls] == ["https://app.example.com/api/agent/retro?week=2027-W18", "https://app.example.com/api/agent/retro?week=2027-05-03"]
    # Anything else is refused here, with nothing sent.
    out = rc.get_retro(STATE, week="last May")
    assert out == {"status": "error", "code": "invalid_input", "message": rc._BAD_WEEK}
    assert len(calls) == 2


def test_an_empty_week_is_empty_not_an_error(monkeypatch):
    _capture(monkeypatch, 200, {"entries": [], "message": "No weekly retro was written for the week of 3 May."})
    assert rc.get_retro(STATE, week="2027-W18") == {"status": "empty", "message": "No weekly retro was written for the week of 3 May."}


def test_refusals_are_relayed_as_their_own_status_never_an_error(monkeypatch):
    # Someone who doesn't run the copy.
    _capture(monkeypatch, 403, {"error": "needs_operator", "message": "Only the people who run this copy of YouGrow can read the retro."})
    assert rc.get_retro(STATE) == {"status": "needs_operator", "message": "Only the people who run this copy of YouGrow can read the retro."}
    # Another brand: the message names the one it writes into.
    _capture(monkeypatch, 409, {"error": "needs_home_brand", "message": "The weekly retro is read in Acme, the brand it writes into."})
    assert rc.get_retro(STATE) == {"status": "needs_home_brand", "message": "The weekly retro is read in Acme, the brand it writes into."}
    # The retro off, or an app without the route.
    for status, body in ((503, {"error": "unavailable"}), (404, {})):
        _capture(monkeypatch, status, body)
        assert rc.get_retro(STATE) == {"status": "unavailable", "message": rc._OFF}
    # A refusal with no message still says why.
    _capture(monkeypatch, 403, {"error": "needs_operator"})
    assert rc.get_retro(STATE) == {"status": "needs_operator", "message": rc._NOT_OPERATOR}


def test_real_failures_stay_errors(monkeypatch):
    _capture(monkeypatch, 429, {"error": "rate_limited"})
    assert rc.get_retro(STATE)["status"] == "error" and rc.get_retro(STATE)["code"] == "rate_limited"
    _capture(monkeypatch, 503, {"error": "operator_unreadable"})
    assert rc.get_retro(STATE)["code"] == "operator_unreadable"
    _capture(monkeypatch, 500, {})
    assert rc.get_retro(STATE) == {"status": "error", "code": "http_500", "message": "I couldn't read the weekly retro just now. Please try again."}
    monkeypatch.delenv("CANVAS_CALLBACK_URL")
    assert rc.get_retro(STATE)["code"] == "not_connected"
    assert rc.get_retro({})["code"] == "not_connected"


def test_never_passes_on_a_count_the_app_did_not_send(monkeypatch):
    # The client adds nothing of its own: what Vizzy reads is the app's answer, which holds no count across brands.
    body = {"note": "n", "data": {"entries": [ENTRY]}}
    _capture(monkeypatch, 200, body)
    out = rc.get_retro(STATE)
    assert {k: v for k, v in out.items() if k != "status"} == body


def test_vizzy_is_told_when_to_use_it_and_never_to_guess_a_number():
    assert "get_retro" in ROOT_SYSTEM_INSTRUCTION
    line = next(l for l in ROOT_SYSTEM_INSTRUCTION.splitlines() if "get_retro" in l)
    assert "never guess a number" in line and "needs_operator" in line and "needs_home_brand" in line


def test_messages_keep_house_style():
    for text in [rc._OFF, rc._NOT_OPERATOR, rc._HOME_BRAND, rc._NONE, rc._NO_LINK, rc._BAD_WEEK, *rc._ERRORS.values()]:
        assert chr(0x2014) not in text and chr(0x2013) not in text and " - " not in text
