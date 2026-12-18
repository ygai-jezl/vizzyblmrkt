"""Unit tests for get_whats_new and draft_whats_new's client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json

from root_agent_pkg.sub_agents.lifecycle_ops.tools import whats_new_client as wn

# A made-up draft, as the app answers it: lines with their check and source titles, no descriptions.
_DRAFT = {
    "product": {"productId": "pcn_1", "name": "Acme Reports", "url": "/admin/products/pcn_1?tab=settings#whats-new"},
    "latest": {
        "id": "wnd_1",
        "status": "draft",
        "heading": "What's new",
        "lines": [{"title": "CSV export", "text": "Download any report as a CSV file.", "check": "Checked against its pull request", "from": ["feat: CSV export"]}],
        "pulls": [{"title": "feat: CSV export", "kind": "New", "written": True}],
        "left": [],
    },
    "canDraft": True,
    "note": "Quote lines as they are.",
}


def _fake(calls, status=200, body=None):
    def fake(method, url, token, payload=None, timeout=30):
        calls.append({"method": method, "url": url, "token": token, "payload": payload, "timeout": timeout})
        return status, json.dumps(_DRAFT if body is None else body)

    return fake


def test_reads_the_latest_draft_with_the_session_token_and_at_most_a_product_id(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    calls = []
    monkeypatch.setattr(wn, "_request", _fake(calls))
    state = {"ctxToken": "tok"}
    out = wn.get_whats_new(state)
    assert out["status"] == "success" and out["latest"]["lines"][0]["title"] == "CSV export"
    assert calls[0] == {"method": "GET", "url": "https://app.example.com/api/agent/whats-new", "token": "tok", "payload": None, "timeout": 30}
    assert state["whatsNewEnabled"] is True
    wn.get_whats_new(state, " pcn_2 ")
    assert calls[1]["url"] == "https://app.example.com/api/agent/whats-new?productId=pcn_2"


def test_drafts_with_a_post_and_a_longer_wait(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com")
    calls = []
    monkeypatch.setattr(wn, "_request", _fake(calls, 201, {"product": _DRAFT["product"], "draft": _DRAFT["latest"], "note": "n"}))
    out = wn.draft_whats_new({"ctxToken": "tok"}, "pcn_1")
    assert out["status"] == "success" and out["draft"]["id"] == "wnd_1"
    assert calls[0]["method"] == "POST" and calls[0]["url"] == "https://app.example.com/api/agent/whats-new/draft"
    assert calls[0]["payload"] == {"productId": "pcn_1"} and calls[0]["timeout"] > 30
    wn.draft_whats_new({"ctxToken": "tok"})
    assert calls[1]["payload"] == {}


def test_relays_the_apps_words_and_the_products_to_ask_from(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com")
    calls = []
    monkeypatch.setattr(wn, "_request", _fake(calls, 409, {"error": "nothing_merged", "message": "No pull requests were merged since the last approved draft."}))
    out = wn.draft_whats_new({"ctxToken": "tok"})
    assert out == {"status": "error", "code": "nothing_merged", "message": "No pull requests were merged since the last approved draft."}
    monkeypatch.setattr(wn, "_request", _fake(calls, 404, {"error": "off", "message": "What's new is off for this product.", "products": [{"productId": "pcn_1", "name": "Acme Reports"}]}))
    out = wn.get_whats_new({"ctxToken": "tok"}, "pcn_9")
    assert out["code"] == "off" and out["products"][0]["productId"] == "pcn_1"
    monkeypatch.setattr(wn, "_request", _fake(calls, 403, {"error": "admins_only"}))
    assert wn.draft_whats_new({"ctxToken": "tok"})["message"] == "Only an admin can draft What's new."


def test_marks_the_switch_off_and_needs_a_session(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com")
    calls = []
    monkeypatch.setattr(wn, "_request", _fake(calls, 503, {"error": "unavailable"}))
    state = {"ctxToken": "tok"}
    out = wn.get_whats_new(state)
    assert out["code"] == "unavailable" and state["whatsNewEnabled"] is False
    assert wn.get_whats_new({})["status"] == "unavailable"
    monkeypatch.delenv("CANVAS_CALLBACK_URL")
    assert wn.draft_whats_new({"ctxToken": "tok"})["status"] == "unavailable"
    assert len(calls) == 1
