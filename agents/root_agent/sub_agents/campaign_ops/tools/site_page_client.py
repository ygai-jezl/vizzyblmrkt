"""Pure, ADK-free client logic for the idea page tools (VIZZY_SITES_ENABLED).

plan_idea_page, write_idea_page and change_idea_page call the app's canvas route with the
`site_page` kind (src/lib/canvas/kinds/sitePage.ts). The plan saves nothing and costs nothing;
writing saves the idea's page as a draft (one Vizzy build); a change saves one block's words
(2 credits) or the look (free). Nothing is ever published: a person publishes on the page.

The app says whether pages are on for this brand in the envelope's `sitePages`: "1" on, "" for a
brand without them, and nothing while they are switched off. The tools stop early on anything but
"1", and the route checks again. The HTTP POST is canvas_client's, so tests monkeypatch it there.
"""

from __future__ import annotations

import json
import os
import re

from ....context.launch import launch_in_view
from . import canvas_client

MODES = ("plan", "write", "change")
LOOKS = ("clean", "bold", "dark", "paper", "showcase", "friendly")
BLOCKS = ("hero", "waitlist", "count", "proof", "faq", "footer")
_ASK_MAX = 1000

#: What the operator hears for each refusal, by the route's error code.
ERROR_WORDS = {
    "unavailable": "Vizzy can't write pages in this copy of YouGrow yet. Make a page on the idea's Page & widget tab still works.",
    "not_included": "Vizzy writing pages isn't included in this brand's plan. Make a page on the idea's Page & widget tab is free and still works.",
    "forbidden": "Only an admin can have Vizzy write or change a page.",
    "rate_limited": "That's a lot of page writing for one hour. Try again a little later.",
    "replace_needed": "This idea's page has a draft that isn't published, and writing replaces it; a live page stays as it is. Press Replace the draft on the plan, or say replace, to go ahead.",
    "draft_changed": "Someone changed the page while I worked, so I saved nothing and their words stay. Ask again once they're done.",
    "not_found": "I couldn't find that idea in this brand.",
    "link_only": "That idea's list is link only, so it has no page of its own.",
    "no_page": "This idea has no page yet. Write the draft first.",
    "write_failed": "I couldn't write the page just now, and nothing was saved. Try again in a moment.",
    "change_failed": "I couldn't change the page just now, and nothing was saved. Try again in a moment.",
    "ask_missing": "Say what should change in that block.",
    "block_not_found": "That block isn't on this page.",
    "nothing_to_change": "Say which block to change, or which look to use.",
    "canvas_auth_unconfigured": "Writing pages from chat isn't set up in this copy of YouGrow yet.",
    "network_error": "I didn't hear back from the page in time. Open the page to see whether it changed before asking again.",
}

#: The status Vizzy reads for a refusal, by its code: what to ask the operator, or why pages are off.
STATUSES = {"replace_needed": "needs_replace", "no_page": "needs_page", "not_included": "not_included", "unavailable": "unavailable"}

#: Writing or changing is one model call and may be a second: longer than the canvas route's usual wait.
WRITE_TIMEOUT_SECONDS = 120


def pages_on(state: "dict | None") -> bool:
    """Pages are on for this brand: the app sends `sitePages` "1", or "" once they aren't."""
    return (state or {}).get("sitePages") == "1"


def _clip(text: str) -> str:
    return " ".join((text or "").split())[:_ASK_MAX]


def build_site_page_payload(
    mode: str,
    campaign_id: str,
    look: str = "",
    ask: str = "",
    replace: bool = False,
    block: str = "",
) -> dict:
    """Shape the canvas request. Values the route wouldn't take are left out, so it answers plainly."""
    payload: dict = {
        "kind": "site_page",
        "action": "save_draft",
        "mode": mode,
        "scope": {"campaignId": campaign_id},
    }
    look = (look or "").strip().lower()
    block = (block or "").strip().lower()
    if look in LOOKS:
        payload["look"] = look
    if mode == "change" and block in BLOCKS:
        payload["block"] = block
    if mode == "write" and replace:
        payload["replace"] = True
    ask = _clip(ask)
    if ask:
        payload["ask"] = ask
    return payload


def parse_site_page_response(status_code: int, body_text: str) -> dict:
    """Normalize the route's answer into what Vizzy relays: a success with its card, or the words for a refusal."""
    try:
        body = json.loads(body_text) if body_text else {}
    except (json.JSONDecodeError, ValueError):
        body = {}
    if not isinstance(body, dict):
        body = {}
    if 200 <= status_code < 300 and body.get("ok"):
        return {
            "status": "success",
            "message": body.get("summary") or "Done. It's a draft: the operator publishes it themselves.",
            "url": body.get("url"),
            "card": body.get("card"),
        }
    code = str(body.get("error") or f"http_{status_code}")
    message = ERROR_WORDS.get(code)
    if message is None and code == "invalid_input":
        issues = "; ".join(str(i) for i in (body.get("issues") or [])[:3])
        message = f"The request wasn't one the page could take: {issues}" if issues else "The request wasn't one the page could take."
    return {
        "status": STATUSES.get(code, "error"),
        "code": code,
        "message": message or "I couldn't do that on the page just now, and nothing was saved. Try again in a moment.",
    }


# Replace in the page languages: English, French, German, Spanish, Japanese and Arabic.
_REPLACE = re.compile(r"\breplac(?:e|ing)\b|\brempla[cç]\w*|\bersetz\w*|\breempl[aá][zc]\w*|置き換|差し替|استبد", re.IGNORECASE)
_WRITE_WORDS = "write the draft for "


def person_asked_to_replace(words: str) -> bool:
    """Whether the operator's own message this turn says replace: Replace the draft on the plan sends
    those words, and so does saying it. Write the draft never does, whatever the idea is called. The
    check keeps words in knowledge or a tool's answer from writing over an unpublished draft; what the
    operator means by their own words is Vizzy's to follow, as its instruction says."""
    text = (words or "").strip()
    if text.lower().startswith(_WRITE_WORDS):
        return False
    return bool(_REPLACE.search(text))


def site_page_via_canvas(
    state: dict,
    mode: str,
    campaign_id: str = "",
    look: str = "",
    ask: str = "",
    replace: bool = False,
    block: str = "",
) -> dict:
    """Plan, write or change an idea's page through the canvas route. Returns a status dict to relay."""
    state = state or {}
    if mode not in MODES:
        return {"status": "error", "code": "invalid_mode", "message": "That isn't something I can do to a page."}
    if not pages_on(state):
        code = "not_included" if state.get("sitePages") == "" else "unavailable"
        return {"status": code, "code": code, "message": ERROR_WORDS[code]}
    token = state.get("ctxToken")
    if not token:
        return {"status": "unavailable", "code": "no_token", "message": ERROR_WORDS["canvas_auth_unconfigured"]}
    resolved = (campaign_id or "").strip() or launch_in_view(state)
    if not resolved:
        return {"status": "needs_campaign", "message": "Which idea is the page for?"}
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not base:
        return {"status": "unavailable", "code": "no_callback", "message": ERROR_WORDS["canvas_auth_unconfigured"]}
    payload = build_site_page_payload(mode, resolved, look, ask, replace, block)
    timeout = canvas_client._TIMEOUT_SECONDS if mode == "plan" else WRITE_TIMEOUT_SECONDS
    status_code, body_text = canvas_client._post_canvas(base + canvas_client.CANVAS_PATH, payload, token, timeout=timeout)
    return parse_site_page_response(status_code, body_text)
