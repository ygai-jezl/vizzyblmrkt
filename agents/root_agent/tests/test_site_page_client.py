"""Unit tests for the idea page tools' client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json

import pytest

from root_agent_pkg.sub_agents.campaign_ops.tools import canvas_client as cc
from root_agent_pkg.sub_agents.campaign_ops.tools import site_page_client as sp

ON = {"ctxToken": "t", "sitePages": "1", "campaignId": "box"}


@pytest.fixture
def posted(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    calls = []

    def fake(url, payload, token, timeout=cc._TIMEOUT_SECONDS):
        calls.append({"url": url, "payload": payload, "token": token, "timeout": timeout})
        return calls_reply[0]

    calls_reply = [(200, json.dumps({"ok": True, "summary": "Plan ready.", "url": "/admin/launches/box/page", "card": {"kind": "site_page", "id": "box"}}))]
    monkeypatch.setattr(cc, "_post_canvas", fake)
    return calls, calls_reply


def test_payloads_carry_only_what_the_route_takes():
    assert sp.build_site_page_payload("plan", "box", ask="  aim it\nat landlords ") == {
        "kind": "site_page",
        "action": "save_draft",
        "mode": "plan",
        "scope": {"campaignId": "box"},
        "ask": "aim it at landlords",
    }
    assert sp.build_site_page_payload("write", "box", look="Paper", replace=True)["look"] == "paper"
    assert sp.build_site_page_payload("write", "box", look="Paper", replace=True)["replace"] is True
    # A replace means nothing outside write, a block nothing outside change, and an unknown look is left out.
    assert "replace" not in sp.build_site_page_payload("change", "box", replace=True)
    assert "block" not in sp.build_site_page_payload("write", "box", block="hero")
    assert "look" not in sp.build_site_page_payload("write", "box", look="neon")
    assert sp.build_site_page_payload("change", "box", block="HERO", ask="shorter")["block"] == "hero"
    assert len(sp.build_site_page_payload("plan", "box", ask="x" * 5000)["ask"]) == 1000


def test_stops_early_while_pages_are_off_or_not_included(posted):
    calls, _ = posted
    off = sp.site_page_via_canvas({"ctxToken": "t", "campaignId": "box"}, "plan")
    assert off["status"] == "unavailable"
    assert "Make a page" in off["message"]
    not_included = sp.site_page_via_canvas({"ctxToken": "t", "campaignId": "box", "sitePages": ""}, "write", look="paper")
    assert not_included["status"] == "not_included"
    assert "free" in not_included["message"]
    assert calls == []


def test_needs_a_token_an_idea_and_a_callback(monkeypatch):
    assert sp.site_page_via_canvas({"sitePages": "1", "campaignId": "box"}, "plan")["status"] == "unavailable"
    assert sp.site_page_via_canvas({"sitePages": "1", "ctxToken": "t"}, "plan") == {"status": "needs_campaign", "message": "Which idea is the page for?"}
    # An id the envelope couldn't have sent isn't used as the idea in view.
    assert sp.site_page_via_canvas({"sitePages": "1", "ctxToken": "t", "campaignId": "box\n"}, "plan")["status"] == "needs_campaign"
    monkeypatch.delenv("CANVAS_CALLBACK_URL", raising=False)
    assert sp.site_page_via_canvas(ON, "plan")["status"] == "unavailable"
    assert sp.site_page_via_canvas(ON, "publish")["status"] == "error"


def test_plans_for_the_idea_in_view_and_relays_the_card(posted):
    calls, _ = posted
    out = sp.site_page_via_canvas(ON, "plan", ask="aim it at landlords")
    assert out == {"status": "success", "message": "Plan ready.", "url": "/admin/launches/box/page", "card": {"kind": "site_page", "id": "box"}}
    assert calls[0]["url"] == "https://app.example.com/api/agent/canvas"
    assert calls[0]["token"] == "t"
    assert calls[0]["payload"]["scope"] == {"campaignId": "box"}
    assert calls[0]["timeout"] == cc._TIMEOUT_SECONDS


def test_writing_and_changing_wait_longer_and_name_the_idea_asked_for(posted):
    calls, _ = posted
    sp.site_page_via_canvas(ON, "write", "other_idea", look="paper")
    sp.site_page_via_canvas(ON, "change", block="hero", ask="shorter")
    assert calls[0]["payload"]["scope"] == {"campaignId": "other_idea"}
    assert calls[0]["timeout"] == sp.WRITE_TIMEOUT_SECONDS
    assert calls[1]["timeout"] == sp.WRITE_TIMEOUT_SECONDS


@pytest.mark.parametrize(
    "status, code, expected",
    [
        (409, "replace_needed", "needs_replace"),
        (404, "no_page", "needs_page"),
        (403, "not_included", "not_included"),
        (503, "unavailable", "unavailable"),
        (409, "draft_changed", "error"),
        (429, "rate_limited", "error"),
        (502, "write_failed", "error"),
        (403, "forbidden", "error"),
        (404, "not_found", "error"),
    ],
)
def test_each_refusal_has_its_status_and_plain_words(posted, status, code, expected):
    calls, reply = posted
    reply[0] = (status, json.dumps({"error": code}))
    out = sp.site_page_via_canvas(ON, "write", look="paper")
    assert out["status"] == expected
    assert out["code"] == code
    assert out["message"] == sp.ERROR_WORDS[code]
    # A refusal is never a success, so a whole draft only counts as a build when it saved.
    assert out["status"] != "success"


def test_a_refused_change_says_nothing_was_saved(posted):
    _, reply = posted
    reply[0] = (502, json.dumps({"error": "change_failed"}))
    out = sp.site_page_via_canvas(ON, "change", block="hero", ask="shorter")
    assert "nothing was saved" in out["message"]
    reply[0] = (400, json.dumps({"error": "invalid_input", "issues": ["look: one of the plan's looks"]}))
    assert "look: one of the plan's looks" in sp.site_page_via_canvas(ON, "write")["message"]
    reply[0] = (500, "not json")
    assert sp.site_page_via_canvas(ON, "plan")["status"] == "error"


def test_no_words_have_dashes():
    for words in sp.ERROR_WORDS.values():
        assert " - " not in words and "—" not in words and "–" not in words


def test_replace_counts_only_when_the_operator_asked_this_turn():
    assert sp.person_asked_to_replace("Replace the draft for Rare plant box, in the Paper look")
    assert sp.person_asked_to_replace("yes, replace it")
    assert not sp.person_asked_to_replace("yes")
    assert not sp.person_asked_to_replace("")
    # Not a word inside another, and never the Write button's words, whatever the idea is called.
    assert not sp.person_asked_to_replace("Write a page for the Boiler Replacement Plan")
    assert not sp.person_asked_to_replace("Write the draft for Replace My Boiler in the Bold look")
    assert sp.person_asked_to_replace("Replace the draft for Never Replace Your Boiler, in the Bold look")
    assert sp.person_asked_to_replace("No problem, replace it")
    assert sp.person_asked_to_replace("Oui, remplace-le")
    assert sp.person_asked_to_replace("下書きを置き換えてください")
    assert sp.person_asked_to_replace("Sí, reemplázalo")
    assert sp.person_asked_to_replace("Reemplace el borrador")
    assert sp.person_asked_to_replace("Oui, remplaçons-le")


def test_write_answers_needs_replace_unless_the_operators_own_message_asked(posted):
    from types import SimpleNamespace

    from root_agent_pkg.sub_agents.campaign_ops.tools import site_page

    calls, _ = posted

    def ctx(words):
        return SimpleNamespace(state=dict(ON), user_content=SimpleNamespace(parts=[SimpleNamespace(text=words)]))

    out = site_page.write_idea_page("box", "paper", ctx("Write the draft for Rare plant box in the Paper look"), replace=True)
    assert out["status"] == "needs_replace" and calls == []
    out = site_page.write_idea_page("box", "paper", ctx("Replace the draft for Rare plant box, in the Paper look"), replace=True)
    assert out["status"] == "success" and calls[-1]["payload"]["replace"] is True
    # Without replace, the operator's words don't matter: the route says if a draft is in the way.
    out = site_page.write_idea_page("box", "paper", ctx("Write the draft for Rare plant box in the Paper look"))
    assert out["status"] == "success"


def test_a_slow_server_is_a_network_error_not_a_crash(monkeypatch):
    def slow(req, timeout):
        raise TimeoutError("The read operation timed out")

    monkeypatch.setattr(cc.urllib.request, "urlopen", slow)
    status, body = cc._post_canvas("https://app.example.com/api/agent/canvas", {}, "t", timeout=1)
    assert status == 0 and json.loads(body)["error"] == "network_error"
