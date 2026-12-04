"""Pure, ADK-free client logic for the get_retro tool.

Mirrors learning_client.py: the request/response logic lives here (no ADK import) so it stays
unit-testable without ADK; the only side effect, the HTTP call, is isolated in `_request` so tests
can monkeypatch it. Auth reuses the signed canvas capability token (`ctxToken` in session state);
the app takes the brand and the person from that token, never from here.

The answer is this copy's weekly retro, for the people who run the copy, in the brand it writes
into: the newest entry (or a named week's) and the one before it, in words, with no count across
brands. Read only.

Refusals are not failures: the app answers `needs_operator` for someone who doesn't run the copy,
`needs_home_brand` in another brand, and `unavailable` with the retro off. Each comes back with
that status and a message to relay, never "error", so Vizzy's weekly counts don't count them as a
failing tool. Real failures stay "error".
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

PATH = "/api/agent/retro"
_TIMEOUT_SECONDS = 30
_WEEK = re.compile(r"^\d{4}-[Ww]\d{2}$|^\d{4}-\d{2}-\d{2}$")

_OFF = "The weekly retro isn't switched on in this copy of YouGrow."
_NOT_OPERATOR = "Only the people who run this copy of YouGrow can read the retro."
_HOME_BRAND = "The weekly retro is read in the brand it writes into."
_NONE = "No weekly retro has been written yet."
_NO_LINK = "I can't reach the app from this chat yet. Please send that again."
_BAD_WEEK = "Name a week as a day in it (2027-05-03) or as an ISO week (2027-W18)."

_ERRORS = {
    "rate_limited": "I've read a lot just now. Please try again in a minute.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    "canvas_auth_unconfigured": "Reading the weekly retro from chat isn't set up in this environment yet.",
    "operator_unreadable": "I couldn't check who runs this copy just now. Please try again.",
    "invalid_input": _BAD_WEEK,
    "network_error": "I couldn't reach the app just now. Please try again.",
}

# Refusals, by the app's code: each is relayed as its own status, never as an error.
_NEEDS = {"needs_operator": _NOT_OPERATOR, "needs_home_brand": _HOME_BRAND}


def _request(method: str, url: str, token: str, timeout: int = _TIMEOUT_SECONDS) -> "tuple[int, str]":
    """One HTTP call to the app. Isolated so tests can monkeypatch it."""
    req = urllib.request.Request(url, method=method, headers={"X-Canvas-Context": token})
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


def _message(body: dict, fallback: str) -> str:
    message = body.get("message")
    return message if isinstance(message, str) and message.strip() else fallback


def result_of(status_code: int, body: dict) -> dict:
    """The tool's answer from the app's: success or empty, a refusal to relay, or an error."""
    if 200 <= status_code < 300:
        entries = (body.get("data") or {}).get("entries") if isinstance(body.get("data"), dict) else None
        if not entries:
            return {"status": "empty", "message": _message(body, _NONE)}
        return {"status": "success", **body}
    code = body.get("error") or f"http_{status_code}"
    if code in ("unavailable", "http_404"):
        return {"status": "unavailable", "message": _OFF}
    if code in _NEEDS:
        return {"status": code, "message": _message(body, _NEEDS[code])}
    return {"status": "error", "code": code, "message": _ERRORS.get(code, "I couldn't read the weekly retro just now. Please try again.")}


def query_string(week: str = "") -> str:
    """The query the app reads: the week only, never a brand or a person."""
    w = str(week or "").strip()
    return f"?{urllib.parse.urlencode({'week': w})}" if w and _WEEK.match(w) else ""


def get_retro(state: "dict | None", week: str = "") -> dict:
    """This copy's weekly retro, for the person in chat. Never raises."""
    w = str(week or "").strip()
    if w and not _WEEK.match(w):
        return {"status": "error", "code": "invalid_input", "message": _BAD_WEEK}
    token = (state or {}).get("ctxToken")
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not token or not base:
        return {"status": "error", "code": "not_connected", "message": _NO_LINK}
    status_code, body_text = _request("GET", f"{base}{PATH}{query_string(w)}", token)
    return result_of(status_code, _json(body_text))
