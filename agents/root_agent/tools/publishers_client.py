"""Pure, ADK-free client logic for the get_publishers tool.

Mirrors competitors_client.py: the request/response logic lives here (no ADK import) so it
stays unit-testable without ADK; the only side effect, the HTTP call, is isolated in
`_request` so tests can monkeypatch it. Auth reuses the signed canvas capability token
(`ctxToken` in session state); the app takes the tenant from that token, never from here.

Publishers are the big independent sites writing about a brand's field that it watches, kept
apart from its competitors: each one's posts this month, how many are on the brand's subjects
and which subjects, and, where publisher reads are on, its latest articles read (title,
question, our points and the names it gives). Read only: Vizzy never starts or stops watching
one, and the tool never carries a post's text.
With Suggested publishers on, the app adds `suggestions` (site, name, evidence in our own words);
the client passes them on and never watches or dismisses one.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

PATH = "/api/agent/publishers"
_TIMEOUT_SECONDS = 30

_OFF = "Publishers isn't switched on in this environment yet."
_NO_LINK = "I can't reach the app from this chat yet. Please send that again."

_ERRORS = {
    "unavailable": _OFF,
    "http_404": _OFF,
    "not_included": "Publishers isn't included for this brand.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    "canvas_auth_unconfigured": "Reading publishers from chat isn't set up in this environment yet.",
    "network_error": "I couldn't reach the app just now. Please try again.",
}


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


def error_result(status_code: int, body: dict) -> dict:
    code = body.get("error") or f"http_{status_code}"
    return {"status": "error", "code": code, "message": _ERRORS.get(code, "I couldn't read your publishers just now. Please try again.")}


def get_publishers(state: "dict | None") -> dict:
    """Read the publishers the brand watches, with this month's numbers. Never raises, never writes."""
    token = (state or {}).get("ctxToken")
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not token or not base:
        return {"status": "error", "code": "not_connected", "message": _NO_LINK}
    status_code, body_text = _request("GET", base + PATH, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body)
