"""Pure, ADK-free client logic for Raise Ops' find_investors (ADR-0051).

Lives apart from raise_tools.py (which imports ADK's ToolContext at runtime) so it stays
unit-testable without ADK. The HTTP call is raise_client's `_request`, so tests monkeypatch that.

Filters go as words and the app matches them to the connected tool's own choices, turning down one
it doesn't know before any search. A card is made from firms named by domain only: the app takes
their details from the tool's own answer. Vizzy never adds a firm. The firms that still need a person
on the board, and the brand's own investors that fit what it is raising, come from its own Companies:
nothing is searched for them.
"""

from __future__ import annotations

from . import raise_client as _raise

FIND_PATH = "/api/agent/raise/investors"
FIRMS_MAX = 50

OFF = "Finding investors isn't on for this chat: no tool that finds investors is connected, or it isn't switched on here."
FIRMS_OFF = "Naming the firms that still need a person isn't switched on here. The investor board shows who is on it."
LISTS_OFF = "Looking through the brand's own investors isn't on for this chat: it needs an admin, an investor board, and Find investors switched on here."
_ERRORS = {
    "unavailable": "Finding investors isn't switched on here.",
    "http_404": "Finding investors isn't switched on here.",
    "canvas_auth_unconfigured": "Finding investors from chat isn't set up in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    "invalid_input": "That wasn't quite right",
}
_FAILED = "I couldn't search just now. Please try again, or use Find investors on the board."
_FIRMS_FAILED = "I couldn't read that just now. Please try again, or look at the investor board."
_LISTS_FAILED = "I couldn't read your lists just now. Please try again, or use Find investors on the board."


def _payload(stage: str, sector: str, place: str, closed_within_months: int, add: "list | None", tool: str) -> dict:
    out: dict = {}
    for key, value in (("stage", stage), ("sector", sector), ("place", place), ("tool", tool)):
        if (value or "").strip():
            out[key] = value.strip()
    if closed_within_months and int(closed_within_months) > 0:
        out["closedMonths"] = int(closed_within_months)
    firms = list(dict.fromkeys(str(d).strip() for d in (add or []) if str(d or "").strip()))[:FIRMS_MAX]
    if firms:
        out["add"] = firms
    return out


def find(state: "dict | None", stage: str = "", sector: str = "", place: str = "", closed_within_months: int = 0, add: "list | None" = None, tool: str = "") -> dict:
    """One search, or with `add` one card from the firms named. Never raises."""
    return _ask(state, _payload(stage, sector, place, closed_within_months, add, tool), _FAILED)


def needs_person(state: "dict | None") -> dict:
    """The firms added from a search that have nobody on the board. Never raises."""
    return _ask(state, {"needsPerson": True}, _FIRMS_FAILED)


def your_lists(state: "dict | None") -> dict:
    """The investors on the brand's own lists that fit what it is raising. Never raises."""
    return _ask(state, {"onYourLists": True}, _LISTS_FAILED)


def _ask(state: "dict | None", payload: dict, failed: str) -> dict:
    got = _raise._base_and_token(state)
    if isinstance(got, dict):
        return {"status": "unavailable", "message": "Finding investors isn't available in this session yet."}
    base, token = got
    status_code, body_text = _raise._request("POST", base + FIND_PATH, token, payload)
    body = _raise._json(body_text)
    if 200 <= status_code < 300 and body.get("ok"):
        out = {k: v for k, v in body.items() if k not in ("ok", "summary", "id")}
        if body.get("status") == "ready":
            out["message"] = " ".join(s for s in (body.get("summary"), body.get("gone")) if s)
        return out
    # The app's own words, such as why the tool refused; ours for the gate's codes.
    said = body.get("message")
    if isinstance(said, str) and said.strip():
        out = {"status": "error", "code": body.get("error") or f"http_{status_code}", "message": said}
        if isinstance(body.get("choices"), list) and body["choices"]:
            out["choices"] = body["choices"]
        return out
    result = _raise.error_result(status_code, body, _ERRORS)
    if result["code"] not in _ERRORS:
        result["message"] = failed
    return result
