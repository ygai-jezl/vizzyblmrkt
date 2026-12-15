"""Pure, ADK-free client logic for Vizzy's list tools: get_lists, draft_list and propose_list_entries.

Mirrors audience_client.py: the request and response logic lives here (no ADK import) so it stays
unit-testable without ADK; the only side effects, the HTTP GET and POST, are isolated in `_get` and
`_post` so tests can monkeypatch them. Auth reuses the signed canvas token (`ctxToken` in session
state); the app takes the brand from that token, never from here.

Lists never send and never add consent. get_lists reads counts only, never a name or an address.
draft_list fills in a form an admin saves; propose_list_entries makes one card an admin adds, or a
move of the person in view that an admin confirms. Vizzy never adds, moves or saves on its own.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request

LISTS_PATH = "/api/agent/lists"
CANVAS_PATH = "/api/agent/canvas"
_TIMEOUT_SECONDS = 30

_ERRORS = {
    "unavailable": "Lists aren't switched on in this environment.",
    "lists_vizzy_unavailable": "Drafting lists and proposing adds from chat isn't switched on here.",
    "canvas_auth_unconfigured": "Lists from chat aren't enabled in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    "forbidden": "Only an admin on the team can change lists, so I can't do that for you.",
    "rate_limited": "I've read or drafted lists a lot just now. Please try again in a few minutes.",
    "list_not_found": "I can't find that list. Ask me to list the lists, then use its name.",
    "stage_not_found": "That list has no stage by that name in use.",
    "view_not_found": "I can't find a team view by that name.",
    "source_not_found": "I can't find who you mean: a team view, an idea, a product or another list's stage.",
    "needs_person": "Open the person's page and ask me there: I can only move the person in view.",
    "nothing_to_add": "Everyone there is already in the list, so there is nothing to add.",
    "wrong_object": "That list holds the other kind of record.",
    "too_large": "That list is too big to fill in. Use fewer stages or fields.",
    "lists_full": "The brand keeps up to 50 lists in use. Archive one first.",
    "invalid_input": "That wasn't quite right",
}


def _base_and_token(state: "dict | None") -> "tuple[str, str] | dict":
    token = (state or {}).get("ctxToken")
    if not token:
        return {"status": "unavailable", "message": "Lists aren't available in this session yet."}
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not base:
        return {"status": "unavailable", "message": "Lists aren't configured here (no callback URL)."}
    return base, token


def _get(url: str, token: str) -> "tuple[int, str]":
    """GET the lists endpoint. Isolated so tests can monkeypatch it."""
    req = urllib.request.Request(url, method="GET", headers={"X-Canvas-Context": token})
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT_SECONDS) as resp:
            return resp.status, resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode("utf-8", errors="replace")
    except urllib.error.URLError as exc:
        return 0, json.dumps({"error": "network_error", "detail": str(exc.reason)})


def _post(url: str, token: str, payload: dict) -> "tuple[int, str]":
    """POST to the canvas endpoint. Isolated so tests can monkeypatch it."""
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST", headers={"X-Canvas-Context": token, "Content-Type": "application/json"})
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


def _error(status_code: int, body: dict, fallback: str) -> dict:
    code = body.get("error") or f"http_{status_code}"
    message = _ERRORS.get(code, fallback)
    issues = body.get("issues") or []
    if code == "invalid_input" and issues:
        message = f"{message}: " + "; ".join(str(i) for i in issues[:4])
    return {"status": "error", "code": code, "message": message}


def get_lists(state: "dict | None", list_id: str = "") -> dict:
    """The brand's lists with counts by stage, and the person in view's own entries when allowed. Never raises."""
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    params = {}
    if (list_id or "").strip():
        params["listId"] = list_id.strip()
    person = (state or {}).get("personId")
    if person:
        params["personId"] = str(person)
    url = base + LISTS_PATH + (f"?{urllib.parse.urlencode(params)}" if params else "")
    status_code, body_text = _get(url, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **{k: v for k, v in body.items() if k != "status"}}
    return _error(status_code, body, "I couldn't read the lists just now. Please try again.")


def build_draft_payload(name: str, holds: str, purpose: str, stages: "list | None", fields: "list | None", list_id: str) -> dict:
    """Only what was given. A list is never saved from here: an admin opens the form and saves it."""
    payload: dict = {"kind": "list_draft", "action": "save_draft"}
    if (list_id or "").strip():
        payload["listId"] = list_id.strip()
    for key, value in (("name", name), ("holds", holds), ("purpose", purpose)):
        text = (value or "").strip()
        if text:
            payload[key] = text
    if isinstance(stages, list) and stages:
        payload["stages"] = list(stages)
    if isinstance(fields, list) and fields:
        payload["fields"] = list(fields)
    return payload


def _canvas(state: "dict | None", payload: dict, fallback: str) -> dict:
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    status_code, body_text = _post(base + CANVAS_PATH, token, payload)
    body = _json(body_text)
    if 200 <= status_code < 300 and body.get("ok"):
        # No link of its own: the chat shows the card (with its link) under the reply, so Vizzy
        # never writes the form's address into its answer.
        return {
            "status": body.get("status") or "success",
            "id": body.get("id"),
            "card": body.get("card"),
            "warnings": body.get("warnings") or [],
            "message": body.get("summary") or "Done.",
        }
    return _error(status_code, body, fallback)


def draft(state: "dict | None", name: str, holds: str, purpose: str, stages: "list | None", fields: "list | None", list_id: str) -> dict:
    """Fill in New list (or List settings for `list_id`) for an admin to save. Never raises."""
    if not (list_id or "").strip() and not (name or "").strip():
        return {"status": "needs_name", "message": "Give the new list a name, from what the operator said."}
    return _canvas(state, build_draft_payload(name, holds, purpose, stages, fields, list_id), "I couldn't fill in the list just now. Please try again.")


def build_propose_payload(list_name: str, stage: str, view: str, idea: str, product: str, from_list: str, from_stage: str, person_in_view: bool, move_to: str) -> dict:
    """A reference the server resolves, never a list of people."""
    payload: dict = {"kind": "list_entries", "action": "save_draft", "list": (list_name or "").strip()}
    if (stage or "").strip():
        payload["stage"] = stage.strip()
    if person_in_view:
        payload["source"] = {"kind": "person"}
    elif (view or "").strip():
        payload["source"] = {"kind": "view", "name": view.strip()}
    elif (idea or "").strip():
        payload["source"] = {"kind": "idea", "name": idea.strip()}
    elif (product or "").strip():
        payload["source"] = {"kind": "product", "name": product.strip()}
    elif (from_list or "").strip():
        payload["source"] = {"kind": "list_stage", "list": from_list.strip(), "stage": (from_stage or "").strip()}
    if (move_to or "").strip():
        payload["moveTo"] = move_to.strip()
    return payload


def propose(state: "dict | None", list_name: str, stage: str, view: str, idea: str, product: str, from_list: str, from_stage: str, person_in_view: bool, move_to: str) -> dict:
    """One card to add to a list (it opens on the list), or a move of the person in view for an admin to confirm. Never raises."""
    if not (list_name or "").strip():
        return {"status": "needs_list", "message": "Say which list, by its name."}
    move = bool((move_to or "").strip())
    if (person_in_view or move) and not (state or {}).get("personId"):
        return {"status": "needs_person", "message": _ERRORS["needs_person"]}
    payload = build_propose_payload(list_name, stage, view, idea, product, from_list, from_stage, person_in_view or move, move_to)
    if move:
        payload["personId"] = str((state or {}).get("personId"))
        payload["kind"] = "list_entry"
    elif person_in_view:
        payload["personId"] = str((state or {}).get("personId"))
    elif "source" not in payload:
        return {"status": "needs_source", "message": "Say who to add: the person in view, a team view, an idea's sign-ups, a product's people or another list's stage."}
    return _canvas(state, payload, "I couldn't make that card just now. Please try again.")
