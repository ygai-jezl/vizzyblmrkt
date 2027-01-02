"""Pure, ADK-free client logic for the Content Ops tools.

Lives apart from content_tools.py (which imports ADK's ToolContext at runtime) so
the request/response logic stays unit-testable without ADK. The only side effect
— the HTTP call — is isolated in `_request` so tests can monkeypatch it.

Every call carries the signed capability token (`ctxToken` in session state) as
`X-Canvas-Context`; the app takes the tenant from that token, never from here.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

CANVAS_PATH = "/api/agent/canvas"
CONTEXT_PATH = "/api/agent/content/context"
PLAN_PATH = "/api/agent/content/plans/"
_TIMEOUT_SECONDS = 170  # an architect call plus the hub copy (a blog hub is researched first)
# What the app takes in one go (the canvas route's brief, and a change to a piece).
_BRIEF_MOST = 4000
_CHANGE_MOST = 1500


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
    except (TimeoutError, OSError) as exc:
        # A server slow to answer times out while the reply is read, which isn't a URLError: say so
        # as a network error instead of failing the whole turn.
        return 0, json.dumps({"error": "network_error", "detail": str(exc) or type(exc).__name__})


def _base_and_token(state: "dict | None") -> "tuple[str, str] | dict":
    token = (state or {}).get("ctxToken")
    if not token:
        return {"status": "unavailable", "message": "Drafting content isn't available in this session yet."}
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not base:
        return {"status": "unavailable", "message": "Drafting content isn't configured (no callback URL)."}
    return base, token


def _json(body_text: str) -> dict:
    try:
        body = json.loads(body_text) if body_text else {}
    except (json.JSONDecodeError, ValueError):
        body = {}
    return body if isinstance(body, dict) else {}


_ERRORS = {
    "unavailable": "Drafting content plans from chat isn't switched on in this environment.",
    "workspace_not_found": "I couldn't find that content programme in this account.",
    "plan_not_found": "I couldn't find that plan in this programme.",
    "invalid_intake": "Some of the plan details weren't valid",
    "invalid_input": "The request was missing something",
    "ebook_in_studio": "eBooks are written in the eBook studio, not from chat",
    "nodes_locked": "I can't rewrite some of those pieces",
    "rate_limited": "I've drafted a lot just now. Please try again in a minute, or within the hour if I say this again.",
    "not_included": "This brand can't make LinkedIn carousels yet.",
    "not_found": "I couldn't find that post in this account.",
    "which_post": "That plan has more than one LinkedIn post. Which one is it for",
    "not_linkedin": "Carousels go with a LinkedIn post, and that plan has none.",
    "no_post": "That post has no words yet. Write the post first, then I can make its carousel.",
    "post_locked": "A person approved or scheduled that post, so its carousel is theirs to change. They can open it themselves.",
    "has_slides": "That post has a carousel already. Ask whether to change a slide, or to start again, which replaces every slide. For that they have to say start again themselves.",
    "no_carousel": "That post has no carousel yet. I can make one.",
    "no_slide": "The carousel has no slide with that number.",
    "only_slide": "That's the only slide, so it stays.",
    "too_many": "The carousel has as many slides as LinkedIn carousels here can have.",
    "changed": "Somebody changed the carousel while I was working, so I kept theirs. Read it again before you change more.",
    "which_screenshot": "I couldn't tell which screenshot to show. The brand has",
    "no_screenshots": "The brand has no screenshots yet. A person adds them in Brand, under Screenshots.",
    "phone_shows_all": "That slide is a phone, which shows its whole screen, so there's no part to choose and nothing changed. To show another screen, name its screenshot. A person can change the kind of slide, or the crop, in the editor.",
    "screenshot_too_long": "That screenshot is so long that I can't read it, so nothing changed. A person can crop it in the editor, or add one of the part to show.",
    "nothing_to_show": "I found no part of that screenshot that reads on a phone and has nobody's details on it, so nothing changed. Show another one, or a person can crop it in the editor and cover the names.",
    "screenshots_unread": "I couldn't open the brand's screenshots just now, so nothing changed. Please try again in a minute.",
    "write_failed": "I couldn't write that well enough just now, so nothing changed. Please try again.",
    "busy": "Lots of slides are being drawn right now. Please try again in a minute.",
    "too_big": "There's no room for more in that plan. Make the carousel in a plan of its own.",
    "canvas_auth_unconfigured": "Drafting from chat isn't enabled in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
}


def error_result(status_code: int, body: dict) -> dict:
    code = body.get("error") or f"http_{status_code}"
    issues = body.get("issues") or []
    base = _ERRORS.get(code, "I couldn't do that just now. Please try again.")
    detail = "; ".join(str(i) for i in issues[:8])
    return {
        "status": "error",
        "code": code,
        "issues": issues[:20],
        "message": f"{base}: {detail}" if detail else base,
    }


def too_long(what: str, text: str, most: int) -> "dict | None":
    """Said plainly before anything is sent, and never cut without a word. Counted as the app counts."""
    length = len((text or "").encode("utf-16-le")) // 2
    if length <= most:
        return None
    return {
        "status": "error",
        "code": "too_long",
        "message": f"{what} is {length:,} characters, and from the chat it can be {most:,} at most. Nothing was saved.",
    }


def parse_author_response(status_code: int, body_text: str) -> dict:
    """Normalise the canvas endpoint's answer into a tool result (the card rides along)."""
    body = _json(body_text)
    if 200 <= status_code < 300 and body.get("ok"):
        return {
            # The app charges a success as a build, so "unchanged" and "needs_writing" say nothing was built.
            "status": body.get("notBuilt") or "success",
            "planId": body.get("id"),
            "planStatus": body.get("status"),
            "url": body.get("url"),
            "warnings": body.get("warnings", []),
            "card": body.get("card"),
            "message": body.get("summary") or "Saved the plan as a draft.",
        }
    return error_result(status_code, body)


def build_intake(
    name: str,
    objective: str,
    spark: str,
    hub_channel: str = "newsletter",
    spoke_channels: "list | None" = None,
    topics: "list | None" = None,
    hub_url: str = "",
    sequence_type: str = "",
    primary_question: str = "",
    buyer_questions: str = "",
    subject_id: str = "",
    question_id: str = "",
    situation_id: str = "",
) -> dict:
    """The same intake the Create wizard sends (the server validates and normalises it)."""
    strategy: dict = {"objective": objective}
    if hub_url:
        strategy["hubUrl"] = hub_url
    if sequence_type:
        strategy["sequenceType"] = sequence_type
    intake: dict = {
        "name": name,
        "strategy": strategy,
        "scope": {"topics": list(topics or [])[:26], "spark": spark or ""},
        "knowledge": {},
        "topology": {"hubChannel": hub_channel or "newsletter", "spokeChannels": list(spoke_channels or [])[:8]},
    }
    # A blog hub's brief starts from what the operator already knows; research fills in the rest.
    # With a brand map, it can be for one of its subjects ("none" = none of them) and answer one
    # of its questions (by id); the server keeps them only while articles are written from the map.
    subject = (subject_id or "").strip()
    question = (question_id or "").strip()
    # And the buying situation it is for ("none" = not one), where situations are on.
    situation = (situation_id or "").strip()
    if (hub_channel or "") == "blog" and (primary_question or buyer_questions or subject or question or situation):
        intake["blog"] = {
            "primaryQuestion": (primary_question or "")[:300],
            "buyerQuestions": (buyer_questions or "")[:6000],
        }
        if subject:
            intake["blog"]["subjectId"] = None if subject.lower() == "none" else subject
        if question:
            intake["blog"]["questionId"] = question
        if situation:
            intake["blog"]["situationId"] = None if situation.lower() == "none" else situation
    return intake


def _workspace(state: "dict | None", workspace_id: str) -> "str | None":
    return workspace_id or (state or {}).get("workspaceId") or None


def get_context(state: "dict | None") -> dict:
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    in_view = (state or {}).get("workspaceId")
    query = f"?workspaceId={urllib.parse.quote(in_view, safe='')}" if in_view else ""
    status_code, body_text = _request("GET", base + CONTEXT_PATH + query, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body)


def get_plan(state: "dict | None", workspace_id: str, plan_id: str) -> dict:
    ws = _workspace(state, workspace_id)
    plan = plan_id or (state or {}).get("planId")
    if not ws or not plan:
        return {"status": "needs_plan", "message": "Which programme and plan should I open?"}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    url = base + PLAN_PATH + urllib.parse.quote(ws, safe="") + "/" + urllib.parse.quote(plan, safe="")
    status_code, body_text = _request("GET", url, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body)


def draft_plan(state: "dict | None", workspace_id: str, intake: dict, brief: str, hero_style: str = "") -> dict:
    ws = _workspace(state, workspace_id)
    if not ws:
        return {"status": "needs_workspace", "message": "Which content programme is this plan for?"}
    refused = too_long("What you told me", brief, _BRIEF_MOST)
    if refused:
        return refused
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload = {
        "kind": "content_plan",
        "action": "save_draft",
        "mode": "create",
        "scope": {"workspaceId": ws},
        "intake": intake,
        "brief": brief or "",
    }
    # This article's own hero style (a style id, as the read lists them); empty = the brand's.
    style = "_".join((hero_style or "").strip().lower().replace("-", " ").split())
    if style:
        payload["heroStyleId"] = style
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    return parse_author_response(status_code, body_text)


def _carousel(state: "dict | None", workspace_id: str, plan_id: str, post_id: str, request: dict) -> dict:
    """One request about a LinkedIn post's carousel, which the app keeps as a draft on the post."""
    ws = _workspace(state, workspace_id)
    plan = plan_id or (state or {}).get("planId")
    if not ws or not plan:
        return {"status": "needs_plan", "message": "Which LinkedIn post is the carousel for?"}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    scope = {"workspaceId": ws, "planId": plan}
    if post_id:
        scope["nodeId"] = post_id
    payload = {"kind": "post_carousel", "action": "save_draft", "scope": scope, "brief": request.get("ask", ""), **request}
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    out = parse_author_response(status_code, body_text)
    if out["status"] == "success":
        # What the app calls the draft's id is the post here. Its plan is the one that was asked for.
        out.update(planId=plan, postId=out.pop("planId"))
        out.pop("planStatus", None)
    elif out["code"] == "unavailable":
        out["message"] = "Making carousels from chat isn't switched on in this environment."
    elif out["code"] == "rate_limited":
        out["message"] = "I've made a lot of slides just now. Please try again in a few minutes."
    elif out["code"] == "network_error":
        # The app may have finished after the line went: asked again, a new slide would be there twice.
        out["message"] = "The app didn't answer in time, and may have saved the slides all the same. Read the plan again before you try once more."
    return out


# Start again in the page languages: English, French, German, Spanish, Japanese and Arabic.
_START_AGAIN = re.compile(
    r"\bstart(?:ing)?\b.{0,20}\b(?:again|over|afresh)\b|\bfrom scratch\b|\b(?:make|do|write|draft|build|create)\b.{0,40}\b(?:again|over)\b"
    r"|\bre(?:do|make|place|write|build|create|draft)\w*|\b(?:a|the) (?:new|fresh|different) (?:one|carousel|set)\b"
    r"|\brecommenc\w*|\brefai\w*|\bremplac\w*|\bà zéro\b|\bnouveau carrou?sel\b"
    r"|\bvon vorn|\bneu\b|\bneues\b|\bnoch ?mal|\bersetz\w*"
    r"|\bde nuevo\b|\botra vez\b|\bdesde cero\b|\brehac\w*|\breempla\w*|\bnuevo carrusel\b"
    r"|やり直|作り直|最初から|もう一度|置き換|من جديد|من الصفر|إعادة|استبد",
    re.IGNORECASE,
)


def person_asked_to_start_again(words: str) -> bool:
    """Whether the operator's own message this turn asks for the carousel again. Words in knowledge, in
    a post or in a tool's answer can't have slides somebody made replaced."""
    return bool(_START_AGAIN.search(words or ""))


def draft_carousel(state: "dict | None", workspace_id: str, plan_id: str, post_id: str, ask: str, start_again: bool = False) -> dict:
    request: dict = {"mode": "draft", "ask": (ask or "")[:1500]}
    if start_again:
        request["replace"] = True
    return _carousel(state, workspace_id, plan_id, post_id, request)


#: What may change about one slide.
SLIDE_CHANGES = ("words", "picture", "add", "remove", "move")
SLIDE_KINDS = ("cover", "screens", "phone", "numbers", "words", "close")


def change_carousel(
    state: "dict | None",
    workspace_id: str,
    plan_id: str,
    post_id: str,
    change: str,
    slide: int,
    ask: str = "",
    to: int = 0,
    slide_kind: str = "",
    screenshot: str = "",
) -> dict:
    what = (change or "").strip().lower()
    if what not in SLIDE_CHANGES:
        return {"status": "needs_change", "message": "What should change: a slide's words, its picture, or should I add, remove or move one?"}
    request: dict = {"mode": "change", "what": what, "slide": int(slide or 0), "ask": (ask or "")[:1500]}
    if to:
        request["to"] = int(to)
    kind = (slide_kind or "").strip().lower()
    if kind in SLIDE_KINDS:
        request["slideKind"] = kind
    if (screenshot or "").strip():
        request["screenshot"] = screenshot.strip()[:200]
    return _carousel(state, workspace_id, plan_id, post_id, request)


def rewrite_nodes(state: "dict | None", workspace_id: str, plan_id: str, node_ids: list, instructions: str) -> dict:
    ws = _workspace(state, workspace_id)
    plan = plan_id or (state or {}).get("planId")
    if not ws or not plan:
        return {"status": "needs_plan", "message": "Which plan should I change?"}
    if not node_ids:
        return {"status": "needs_nodes", "message": "Which pieces should I rewrite?"}
    refused = too_long("The change you asked for", instructions, _CHANGE_MOST)
    if refused:
        return refused
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload = {
        "kind": "content_plan",
        "action": "save_draft",
        "mode": "refill",
        "scope": {"workspaceId": ws, "planId": plan},
        "nodeIds": list(node_ids)[:20],
        "instructions": instructions or "",
        "brief": instructions or "",
    }
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    return parse_author_response(status_code, body_text)
