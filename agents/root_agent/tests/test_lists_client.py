"""Vizzy's list tools' client: what it sends, and what it answers for each reply."""

from __future__ import annotations

import json

import pytest

from root_agent_pkg.tools import lists_client as client

STATE = {"ctxToken": "tok", "personId": "ct_" + "a" * 40}


@pytest.fixture(autouse=True)
def _base(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example/")


def test_get_lists_reads_counts_and_the_person_in_view(monkeypatch):
    seen = {}

    def fake_get(url, token):
        seen["url"] = url
        seen["token"] = token
        return 200, json.dumps({"status": "success", "lists": [{"name": "Beta testers", "listEntries": 38}], "meanings": {}})

    monkeypatch.setattr(client, "_get", fake_get)
    r = client.get_lists(STATE)
    assert r["status"] == "success"
    assert r["lists"][0]["listEntries"] == 38
    assert seen["url"].startswith("https://app.example/api/agent/lists?")
    assert "personId=ct_" in seen["url"]
    assert seen["token"] == "tok"


def test_get_lists_reads_one_list_and_relays_refusals(monkeypatch):
    monkeypatch.setattr(client, "_get", lambda url, token: (404, json.dumps({"error": "list_not_found"})))
    r = client.get_lists({"ctxToken": "tok"}, "lst_000000000001")
    assert r == {"status": "error", "code": "list_not_found", "message": client._ERRORS["list_not_found"]}
    monkeypatch.setattr(client, "_get", lambda url, token: (503, json.dumps({"error": "unavailable"})))
    assert client.get_lists({"ctxToken": "tok"})["message"] == client._ERRORS["unavailable"]


def test_get_lists_needs_a_session():
    assert client.get_lists({})["status"] == "unavailable"


def test_draft_sends_only_what_was_given_and_never_saves():
    p = client.build_draft_payload("Design partners", "people", "", [{"name": "Asked", "role": "in_play"}], None, "")
    assert p == {"kind": "list_draft", "action": "save_draft", "name": "Design partners", "holds": "people", "stages": [{"name": "Asked", "role": "in_play"}]}
    assert client.draft({"ctxToken": "tok"}, "", "people", "", None, None, "")["status"] == "needs_name"


def test_draft_relays_the_card(monkeypatch):
    monkeypatch.setattr(
        client,
        "_post",
        lambda url, token, payload: (200, json.dumps({"ok": True, "id": "aa_x", "status": "draft", "url": "/admin/crm?tab=lists&draft=aa_x", "summary": "Filled in.", "card": {"cta": "Open the form"}})),
    )
    r = client.draft({"ctxToken": "tok"}, "Design partners", "people", "", None, None, "")
    assert r["status"] == "draft"
    assert r["card"]["cta"] == "Open the form"
    # The card carries the link; the result gives Vizzy none to write into its reply.
    assert "url" not in r
    assert "/admin/" not in json.dumps({k: v for k, v in r.items() if k != "card"})


def test_instruction_keeps_links_out_of_replies_and_defaults_to_people():
    from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION

    assert "never write the form's link or address yourself" in ROOT_SYSTEM_INSTRUCTION
    assert "with no asterisks or italics" in ROOT_SYSTEM_INSTRUCTION
    assert "A list holds people unless the request names companies, businesses" in ROOT_SYSTEM_INSTRUCTION
    assert "design partners, beta testers and people met at an event are people" in ROOT_SYSTEM_INSTRUCTION


def test_propose_names_a_reference_never_people(monkeypatch):
    sent = {}

    def fake_post(url, token, payload):
        sent.update(payload)
        return 200, json.dumps({"ok": True, "id": "aa_y", "status": "proposed", "summary": "One card in Review."})

    monkeypatch.setattr(client, "_post", fake_post)
    r = client.propose({"ctxToken": "tok"}, "Design partners", "Asked", "Agency founders", "", "", "", "", False, "")
    assert r["status"] == "proposed"
    assert sent == {"kind": "list_entries", "action": "save_draft", "list": "Design partners", "stage": "Asked", "source": {"kind": "view", "name": "Agency founders"}}


def test_propose_a_move_needs_the_person_in_view():
    assert client.propose({"ctxToken": "tok"}, "Beta testers", "", "", "", "", "", "", False, "Gave feedback")["status"] == "needs_person"
    assert client.propose({"ctxToken": "tok"}, "Beta testers", "", "", "", "", "", "", False, "")["status"] == "needs_source"


def test_propose_a_move_sends_the_person_in_view(monkeypatch):
    sent = {}
    monkeypatch.setattr(client, "_post", lambda url, token, payload: (sent.update(payload), (200, json.dumps({"ok": True, "status": "suggested"})))[1])
    client.propose(STATE, "Beta testers", "", "", "", "", "", "", False, "Gave feedback")
    assert sent["kind"] == "list_entry"
    assert sent["moveTo"] == "Gave feedback"
    assert sent["personId"] == STATE["personId"]
