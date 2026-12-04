"""Pure, ADK-free client logic for Lifecycle Ops' company fields tools (read only).

Lives apart from lifecycle_tools.py (which imports ADK's ToolContext at runtime) so
the request and response logic stays unit-testable without ADK. The only side
effect, the HTTP call, is isolated in `_request` so tests can monkeypatch it.

Every call carries the signed capability token (`ctxToken` in session state) as
`X-Canvas-Context`; the app takes the brand from that token, never from here. The
app only ever sends a company's name, web address, how many people are linked to it
and its values of the field types Vizzy may read (select, multi select, status,
checkbox, number, currency and date, and text fields the brand lets it read). It never
says who the people are; a text value has email addresses, phone numbers and the names
of the people linked to the company taken out, and a filter sends only whether a text
field is set. Nothing here writes. `companyFieldsEnabled` is written
on every answer that shows whether the switch is on, so the instruction builder's
companies rule comes and goes with it.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request

FIELDS_PATH = "/api/agent/audience/companies/fields"
COMPANY_PATH = "/api/agent/audience/companies"
FILTER_PATH = "/api/agent/audience/companies/filter"
_TIMEOUT_SECONDS = 30
_MAX_CONDITIONS = 10

_ERRORS = {
    "unavailable": "Reading companies' fields isn't switched on in this environment.",
    "canvas_auth_unconfigured": "Reading companies from chat isn't enabled in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    "rate_limited": "I've read a lot of companies in the last hour. Please try again a bit later.",
    "company_not_found": "I couldn't find a company by that name or web address in this account.",
    "company_id_not_found": "I couldn't find a company with that id in this account. Try its name or web address.",
    "field_not_allowed": "I can only filter by the companies' select, multi select, status, checkbox, number, currency and date fields, and text fields the brand lets me read. Let me read the fields again.",
    "invalid_condition": "One of the conditions doesn't fit its field. Use is for select, status and checkbox, has or any for multi select, min and max for numbers, amounts and days, and set for any field.",
    "unknown_option": "One of those options isn't on the field. Let me read the fields again.",
    "invalid_input": "The request was missing something.",
}


def _request(method: str, url: str, token: str, payload: "dict | None" = None) -> "tuple[int, str]":
    """One HTTP call to the app. Isolated so tests can monkeypatch it."""
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"X-Canvas-Context": token}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT_SECONDS) as resp:
            return resp.status, resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode("utf-8", errors="replace")
    except urllib.error.URLError as exc:
        return 0, json.dumps({"error": "network_error", "detail": str(exc.reason)})


def _json(body_text: str) -> dict:
    try:
        body = json.loads(body_text) if body_text else {}
    except (json.JSONDecodeError, ValueError):
        body = {}
    return body if isinstance(body, dict) else {}


def _base_and_token(state: "dict | None") -> "tuple[str, str] | dict":
    token = (state or {}).get("ctxToken")
    if not token:
        return {"status": "unavailable", "message": "Reading companies isn't available in this session yet."}
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not base:
        return {"status": "unavailable", "message": "Reading companies isn't configured (no callback URL)."}
    return base, token


def _ok(state: "dict | None") -> None:
    if state is not None:
        state["companyFieldsEnabled"] = True


def _error(state: "dict | None", status_code: int, body: dict) -> dict:
    code = body.get("error") or f"http_{status_code}"
    if code == "unavailable" and state is not None:
        state["companyFieldsEnabled"] = False
    message = _ERRORS.get(code, "I couldn't do that just now. Please try again.")
    issues = body.get("issues") or []
    if code == "invalid_input" and issues:
        message = message.rstrip(".") + ": " + "; ".join(str(i) for i in issues[:4]) + "."
    return {"status": "error", "code": code, "message": message}


def list_fields(state: "dict | None") -> dict:
    """The brand's Companies fields Vizzy may read, with their options, no values, and how to filter."""
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    status_code, body_text = _request("GET", base + FIELDS_PATH, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        _ok(state)
        return {"status": "success", "fields": body.get("fields") or [], "note": body.get("note")}
    return _error(state, status_code, body)


def read_company(state: "dict | None", company: str) -> dict:
    """One company by its name, its web address or our id for it (co_...)."""
    asked = (company or "").strip()[:200]
    if not asked:
        return {"status": "error", "code": "invalid_input", "message": "Name the company, or give its web address."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    key = "companyId" if asked.startswith("co_") else "q"
    url = base + COMPANY_PATH + "?" + urllib.parse.urlencode({key: asked})
    status_code, body_text = _request("GET", url, token)
    body = _json(body_text)
    if key == "companyId" and body.get("error") == "company_not_found":
        body = {**body, "error": "company_id_not_found"}
    if 200 <= status_code < 300:
        _ok(state)
        if body.get("status") == "several":
            return {
                "status": "several",
                "companies": body.get("companies") or [],
                "message": "Several companies match that name: ask which one, by name or web address.",
            }
        return {"status": "success", **{k: body.get(k) for k in ("companyId", "name", "domain", "people", "fields", "note")}}
    return _error(state, status_code, body)


def build_filter_payload(conditions: "list | None", limit: int = 0) -> dict:
    """The filter body: every condition as given (the app checks each), and a limit of 1 to 50 when set."""
    where = [dict(c) for c in (conditions or []) if isinstance(c, dict)][:_MAX_CONDITIONS]
    payload: dict = {"where": where}
    if limit:
        payload["limit"] = max(1, min(50, int(limit)))
    return payload


def filter_companies(state: "dict | None", conditions: "list | None", limit: int = 0) -> dict:
    """The companies whose fields meet every condition: how many, and up to `limit` of them."""
    payload = build_filter_payload(conditions, limit)
    if not payload["where"]:
        return {"status": "error", "code": "invalid_input", "message": "Give at least one condition, each with a field id."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    status_code, body_text = _request("POST", base + FILTER_PATH, token, payload)
    body = _json(body_text)
    if 200 <= status_code < 300:
        _ok(state)
        return {"status": "success", **{k: body.get(k) for k in ("total", "companies", "scanned", "complete", "note")}}
    return _error(state, status_code, body)
