"""Unit tests for Lifecycle Ops' company fields client (ADK-free; HTTP monkeypatched). Read only."""

from __future__ import annotations

import json

from root_agent_pkg.sub_agents.lifecycle_ops.tools import company_fields_client as cf

COMPANY = "co_" + "a" * 40


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, payload=None):
        calls.append({"method": method, "url": url, "token": token, "payload": payload})
        return status, json.dumps(body if body is not None else {})

    monkeypatch.setattr(cf, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def test_lists_the_fields_with_the_session_token_and_remembers_they_are_on(monkeypatch):
    calls = _capture(monkeypatch, body={"fields": [{"id": "fld_1", "label": "Invests at", "type": "multi_select"}], "note": "Values: ..."})
    state = {"ctxToken": "tok"}
    out = cf.list_fields(state)
    assert out == {"status": "success", "fields": [{"id": "fld_1", "label": "Invests at", "type": "multi_select"}], "note": "Values: ..."}
    assert calls == [{"method": "GET", "url": "https://app.example.com/api/agent/audience/companies/fields", "token": "tok", "payload": None}]
    assert state["companyFieldsEnabled"] is True


def test_reads_one_company_by_name_web_address_or_id(monkeypatch):
    calls = _capture(monkeypatch, body={"status": "found", "companyId": COMPANY, "name": "Meadow Seed Fund", "domain": "meadowseed.test", "people": 3, "fields": [], "note": "n"})
    state = {"ctxToken": "tok"}
    out = cf.read_company(state, "Meadow Seed Fund")
    assert out == {"status": "success", "companyId": COMPANY, "name": "Meadow Seed Fund", "domain": "meadowseed.test", "people": 3, "fields": [], "note": "n"}
    assert calls[-1]["url"] == "https://app.example.com/api/agent/audience/companies?q=Meadow+Seed+Fund"
    cf.read_company(state, "meadowseed.test")
    assert calls[-1]["url"].endswith("/companies?q=meadowseed.test")
    cf.read_company(state, COMPANY)
    assert calls[-1]["url"].endswith(f"/companies?companyId={COMPANY}")
    assert all(c["method"] == "GET" and c["payload"] is None for c in calls)


def test_asks_which_when_several_share_the_name_and_needs_a_name(monkeypatch):
    _capture(monkeypatch, body={"status": "several", "companies": [{"name": "Oak Lane Capital"}, {"name": "Oak Hill Partners"}], "more": False})
    out = cf.read_company({"ctxToken": "tok"}, "oak")
    assert out["status"] == "several" and len(out["companies"]) == 2 and "ask which" in out["message"]
    assert cf.read_company({"ctxToken": "tok"}, "  ")["code"] == "invalid_input"


def test_filters_with_the_conditions_as_given_and_a_limit_kept_to_50(monkeypatch):
    calls = _capture(monkeypatch, body={"total": 2, "companies": [{"name": "Meadow Seed Fund"}], "scanned": 4, "complete": True, "note": "n"})
    where = [{"field": "fld_1", "has": ["Seed"]}, {"field": "fld_2", "is": "Fintech"}]
    out = cf.filter_companies({"ctxToken": "tok"}, where, 80)
    assert out == {"status": "success", "total": 2, "companies": [{"name": "Meadow Seed Fund"}], "scanned": 4, "complete": True, "note": "n"}
    assert calls[-1]["method"] == "POST" and calls[-1]["url"] == "https://app.example.com/api/agent/audience/companies/filter"
    assert calls[-1]["payload"] == {"where": where, "limit": 50}
    cf.filter_companies({"ctxToken": "tok"}, where)
    assert calls[-1]["payload"] == {"where": where}
    assert len(cf.build_filter_payload([{"field": "fld_1", "set": True}] * 12)["where"]) == 10
    assert cf.filter_companies({"ctxToken": "tok"}, [])["code"] == "invalid_input"


def test_switched_off_says_so_and_forgets_the_rule(monkeypatch):
    _capture(monkeypatch, status=503, body={"error": "unavailable"})
    state = {"ctxToken": "tok", "companyFieldsEnabled": True}
    out = cf.list_fields(state)
    assert out == {"status": "error", "code": "unavailable", "message": "Reading companies' fields isn't switched on in this environment."}
    assert state["companyFieldsEnabled"] is False


def test_plain_words_for_each_refusal(monkeypatch):
    for code in ("company_not_found", "field_not_allowed", "invalid_condition", "unknown_option", "rate_limited", "unauthorized"):
        _capture(monkeypatch, status=400, body={"error": code})
        out = cf.filter_companies({"ctxToken": "tok"}, [{"field": "fld_1", "set": True}])
        assert out["code"] == code and out["message"] == cf._ERRORS[code]
    _capture(monkeypatch, status=400, body={"error": "invalid_input", "issues": ["where.0.field: Invalid"]})
    assert cf.filter_companies({"ctxToken": "tok"}, [{"field": "x"}])["message"] == "The request was missing something: where.0.field: Invalid."
    _capture(monkeypatch, status=400, body={"error": "invalid_input"})
    assert cf.filter_companies({"ctxToken": "tok"}, [{"field": "x"}])["message"] == "The request was missing something."


def test_an_id_that_isnt_found_says_so_and_a_name_that_isnt_says_so(monkeypatch):
    _capture(monkeypatch, status=404, body={"error": "company_not_found"})
    by_id = cf.read_company({"ctxToken": "tok"}, "co_" + "b" * 40)
    assert by_id["code"] == "company_id_not_found" and "with that id" in by_id["message"]
    by_name = cf.read_company({"ctxToken": "tok"}, "Nowhere Partners")
    assert by_name["code"] == "company_not_found" and "by that name or web address" in by_name["message"]


def test_without_a_session_or_callback_it_never_calls(monkeypatch):
    calls = _capture(monkeypatch)
    assert cf.read_company({}, "Meadow")["status"] == "unavailable"
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "")
    assert cf.list_fields({"ctxToken": "tok"})["status"] == "unavailable"
    assert calls == []


def test_nothing_here_writes():
    import inspect

    source = inspect.getsource(cf)
    assert '"PATCH"' not in source and '"PUT"' not in source and '"DELETE"' not in source
