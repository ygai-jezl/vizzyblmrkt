"""Pure, ADK-free client logic for the get_ideas tool.

Mirrors brand_figures_client.py: the request/response logic lives here (no ADK import) so it stays
unit-testable without ADK; the only side effect, the HTTP call, is isolated in `_request` so tests
can monkeypatch it. Auth reuses the signed canvas capability token (`ctxToken` in session state);
the app takes the brand from that token, never from here.

The answer is what each of the brand's ideas is, in the team's own words (Work task 87), read only.
Vizzy passes on what the app says, so a line the app adds needs no change here. Never a person.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

PATH = "/api/agent/ideas"
_TIMEOUT_SECONDS = 30
_ID = re.compile(r"^[A-Za-z0-9_-]{1,128}$")

_OFF = "Ideas can't say what they are in this environment yet: that isn't switched on."
_NO_LINK = "I can't reach the app from this chat yet. Please send that again."
_NOT_FOUND = "I couldn't find that idea in this brand. Ask me what ideas there are to see them."

_ERRORS = {
    "unavailable": _OFF,
    "http_404": _OFF,
    "not_found": _NOT_FOUND,
    "invalid_input": _NOT_FOUND,
    "rate_limited": "I've read a lot just now. Please try again in a minute.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    "canvas_auth_unconfigured": "Reading ideas from chat isn't set up in this environment yet.",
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
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return 0, json.dumps({"error": "network_error", "detail": str(exc)})


def _json(body_text: str) -> dict:
    try:
        body = json.loads(body_text) if body_text else {}
    except (json.JSONDecodeError, ValueError):
        body = {}
    return body if isinstance(body, dict) else {}


def error_result(status_code: int, body: dict) -> dict:
    code = body.get("error") or f"http_{status_code}"
    return {"status": "error", "code": code, "message": _ERRORS.get(code, "I couldn't read the brand's ideas just now. Please try again.")}


def get_ideas(state: "dict | None", idea: str = "") -> dict:
    """What the brand's ideas are, read only: them all, or one by its id. Never raises."""
    ident = idea.strip() if isinstance(idea, str) else ""
    if ident and not _ID.match(ident):
        return error_result(400, {"error": "invalid_input"})
    token = (state or {}).get("ctxToken")
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not token or not base:
        return {"status": "error", "code": "not_connected", "message": _NO_LINK}
    query = f"?{urllib.parse.urlencode({'idea': ident})}" if ident else ""
    status_code, body_text = _request("GET", f"{base}{PATH}{query}", token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body)
