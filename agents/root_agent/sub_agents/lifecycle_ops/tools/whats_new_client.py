"""Pure, ADK-free client logic for Lifecycle Ops' What's new tools (get_whats_new, draft_whats_new).

Lives apart from its wrapper (whats_new.py, which imports ADK's ToolContext at runtime) so the
request and response logic stays unit-testable without ADK. The only side effect, the HTTP call,
is isolated in `_request` so tests can monkeypatch it.

Every call carries the signed capability token (`ctxToken` in session state) as `X-Canvas-Context`
and at most a product id: the app takes the brand and the member from that token. The app answers
with a product's latest What's new draft: its lines, each with its meaning check and the pull
request titles it comes from, and how each pull request was sorted. Never a pull request's
description, its file names or any code. A draft is saved for a person to approve on the Weekly
page; nothing here approves, edits or sends one. `whatsNewEnabled` is written on every answer that
shows whether the switch is on.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request

WHATS_NEW_PATH = "/api/agent/whats-new"
DRAFT_PATH = "/api/agent/whats-new/draft"
_TIMEOUT_SECONDS = 30
# A draft reads GitHub and runs three model steps: give it longer than a read.
_DRAFT_TIMEOUT_SECONDS = 150

_ERRORS = {
    "unavailable": "What's new isn't switched on in this environment.",
    "canvas_auth_unconfigured": "What's new from chat isn't enabled in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    "rate_limited": "I've asked about What's new a lot in the last hour. Please try again a bit later.",
    "admins_only": "Only an admin can draft What's new.",
    "invalid_input": "The request was missing something.",
}


def _request(method: str, url: str, token: str, payload: "dict | None" = None, timeout: int = _TIMEOUT_SECONDS) -> "tuple[int, str]":
    """One HTTP call to the app. Isolated so tests can monkeypatch it."""
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"X-Canvas-Context": token}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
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
        return {"status": "unavailable", "message": "What's new isn't available in this session yet."}
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not base:
        return {"status": "unavailable", "message": "What's new isn't configured (no callback URL)."}
    return base, token


def _product_id(value: "str | None") -> str:
    return str(value or "").strip()[:100]


def parse_response(state: "dict | None", status_code: int, body_text: str) -> dict:
    """The app's answer as a tool result, with the switch's state written for the instruction."""
    body = _json(body_text)
    if 200 <= status_code < 300:
        if state is not None:
            state["whatsNewEnabled"] = True
        return {**body, "status": "success"}
    code = body.get("error") or f"http_{status_code}"
    if state is not None and code == "unavailable":
        state["whatsNewEnabled"] = False
    # The app's own words for a product's errors (off, nothing merged, too many today, GitHub).
    message = _ERRORS.get(code) or body.get("message") or "I couldn't reach What's new just now. Please try again."
    out = {"status": "error", "code": code, "message": message}
    if isinstance(body.get("products"), list):
        out["products"] = body["products"]
    return out


def get_whats_new(state: "dict | None", product_id: "str | None" = None) -> dict:
    """A product's latest What's new draft. Never raises."""
    resolved = _base_and_token(state)
    if isinstance(resolved, dict):
        return resolved
    base, token = resolved
    pid = _product_id(product_id)
    url = base + WHATS_NEW_PATH + (f"?{urllib.parse.urlencode({'productId': pid})}" if pid else "")
    status_code, body_text = _request("GET", url, token)
    return parse_response(state, status_code, body_text)


def draft_whats_new(state: "dict | None", product_id: "str | None" = None) -> dict:
    """A new What's new draft from a product's merged pull requests, saved for a person to approve. Never raises."""
    resolved = _base_and_token(state)
    if isinstance(resolved, dict):
        return resolved
    base, token = resolved
    pid = _product_id(product_id)
    status_code, body_text = _request("POST", base + DRAFT_PATH, token, {"productId": pid} if pid else {}, timeout=_DRAFT_TIMEOUT_SECONDS)
    return parse_response(state, status_code, body_text)
