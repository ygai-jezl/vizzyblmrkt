"""Pure, ADK-free client logic for Raise Ops' investor fit tools (RAISE_SHORTLIST_ENABLED).

Lives apart from raise_tools.py (which imports ADK's ToolContext at runtime) so it stays
unit-testable without ADK. The HTTP call is raise_client's `_request` and the canvas call is
lists_client's `_post`, so tests monkeypatch those.

Firms only, never a person: the fit read names firms and counts people, and a shortlist names
firms by their ids. The app finds the people at those firms when an admin adds them. Vizzy never
adds anyone, and never makes a list on its own: a new list is a form an admin saves.
"""

from __future__ import annotations

import re

from . import raise_client as _raise
from ....tools import lists_client as _lists

SHORTLIST_PATH = "/api/agent/raise/shortlist"
FIRMS_MAX = 50
_COMPANY_ID = re.compile(r"^co_[0-9a-f]{16,64}$")

_OFF = "Investors that fit isn't switched on for this brand yet."
_ERRORS = {
    "unavailable": _OFF,
    "canvas_auth_unconfigured": "Investors that fit from chat isn't set up in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    "not_included": "Investors that fit comes with the Raise kit, which this brand doesn't have.",
    "rate_limited": "I've read the board a lot just now. Please try again in a few minutes.",
    "field_not_allowed": "That isn't a firm field I can read: use a field id from `fields`.",
    "unknown_option": "That field has no option by that name: use an option from `fields`.",
    "invalid_condition": "That test doesn't fit the field's type: see the shapes in `note`.",
    "invalid_input": "That wasn't quite right",
}


def read_fit(state: "dict | None", where: "list | None" = None, limit: int = 0) -> dict:
    """The board's firms with their fields, the brand's category and round. Never raises."""
    got = _raise._base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    conditions = [c for c in (where or []) if isinstance(c, dict)]
    if conditions or limit:
        payload: dict = {}
        if conditions:
            payload["where"] = conditions
        if limit:
            payload["limit"] = int(limit)
        status_code, body_text = _raise._request("POST", base + SHORTLIST_PATH, token, payload)
    else:
        status_code, body_text = _raise._request("GET", base + SHORTLIST_PATH, token)
    body = _raise._json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return _raise.error_result(status_code, body, _ERRORS)


def _firm_ids(firm_ids: "list | None") -> "list[str]":
    out: "list[str]" = []
    for raw in firm_ids or []:
        value = str(raw or "").strip()
        if _COMPANY_ID.match(value) and value not in out:
            out.append(value)
    return out[:FIRMS_MAX]


def propose(state: "dict | None", firm_ids: "list | None", list_name: str, stage: str = "", purpose: str = "") -> dict:
    """One card to add the people at these firms to a People list; or, when the list isn't there
    yet, New list filled in, whose save opens the list with the people ready to add. Never raises."""
    firms = _firm_ids(firm_ids)
    if not firms:
        return {"status": "needs_firms", "message": "Name the firms by their ids (co_...) from investor_fit_read."}
    name = (list_name or "").strip()
    if not name:
        return {"status": "needs_list", "message": "Give the shortlist a name, such as \"Shortlist: seed, health software\"."}
    got = _lists._base_and_token(state)
    if isinstance(got, dict):
        return got
    payload: dict = {"kind": "list_entries", "action": "save_draft", "list": name, "source": {"kind": "firms", "firms": firms}}
    if (stage or "").strip():
        payload["stage"] = stage.strip()
    out = _lists._canvas(state, payload, "I couldn't make that card just now. Please try again.")
    if out.get("code") != "list_not_found":
        return out
    # No list by that name yet: fill in New list with the firms, for an admin to save.
    draft: dict = {"kind": "list_draft", "action": "save_draft", "name": name, "holds": "people", "addFirms": firms}
    if (purpose or "").strip():
        draft["purpose"] = purpose.strip()
    made = _lists._canvas(state, draft, "I couldn't fill in the list just now. Please try again.")
    if made.get("status") not in ("error", "unavailable"):
        made["newList"] = True
    return made
