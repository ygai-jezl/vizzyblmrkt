"""Pure, ADK-free client logic for the Raise Ops tools.

Lives apart from raise_tools.py (which imports ADK's ToolContext at runtime) so the request and
response logic stays unit-testable without ADK. The only side effect, the HTTP call, is isolated in
`_request` so tests can monkeypatch it.

Every call carries the signed capability token (`ctxToken` in session state) as `X-Canvas-Context`;
the app takes the brand from that token, never from here. Drafting and changing go through the
canvas endpoint, which only ever saves a draft version; reading has its own route.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

CANVAS_PATH = "/api/agent/canvas"
DOCS_PATH = "/api/agent/raise/docs"
UPDATES_PATH = "/api/agent/raise/updates"
FAQ_PATH = "/api/agent/raise/faq"
ROOM_QUESTIONS_PATH = "/api/agent/raise/room-questions"
ROOM_PATH = "/api/agent/raise/room"
APPLICATIONS_PATH = "/api/agent/raise/applications"
_TIMEOUT_SECONDS = 150  # one model call plus the context pack

AUDIENCES = ("investor", "lender")
STAGES = ("pre_seed", "seed")
CHANGES = ("rewrite", "notes", "add", "remove", "move", "layout", "number", "typed_number", "refresh_numbers", "tool_wanted", "look")
# What get_raise_evidence asks about: the deck kind's outline.
EVIDENCE_KINDS = ("investor_pre_seed", "investor_seed", "lender_loan")
_KIND_WORDS = {
    "pre_seed": "investor_pre_seed",
    "investor_pre_seed": "investor_pre_seed",
    "seed": "investor_seed",
    "investor_seed": "investor_seed",
    "investor": "investor_seed",
    "lender": "lender_loan",
    "loan": "lender_loan",
    "lender_loan": "lender_loan",
}
_PERIOD_MONTH = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
# A payments or accounts key, or a run of 24 or more characters with no space: never sent or kept.
_KEY_LIKE = re.compile(r"(^|[^a-z])(sk|rk|pk)_", re.IGNORECASE)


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


def _base_and_token(state: "dict | None") -> "tuple[str, str] | dict":
    token = (state or {}).get("ctxToken")
    if not token:
        return {"status": "unavailable", "message": "Decks from chat aren't available in this session yet."}
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not base:
        return {"status": "unavailable", "message": "Decks from chat aren't set up in this environment yet."}
    return base, token


def _json(body_text: str) -> dict:
    try:
        body = json.loads(body_text) if body_text else {}
    except (json.JSONDecodeError, ValueError):
        body = {}
    return body if isinstance(body, dict) else {}


_SWITCHED_OFF = "Decks from chat aren't switched on in this environment yet."


def _cap_words(saved: str, where: str) -> dict:
    """The cap table check's own codes (src/lib/raise/capTableMatch.ts), in true words: the issues say where and what to do."""
    return {
        "cap_table": f"I didn't save {saved}: a number in it matches a figure in the brand's cap table, and cap table figures stay out of {where}. Take that number out",
        "cap_unchecked": f"I didn't save {saved}: its numbers couldn't be checked against the brand's cap table",
        "cap_readers_only": f"I didn't save {saved}: only someone who can read the brand's cap table can have me write numbers like this here. Take the number out, or ask an admin",
    }


_ERRORS = {
    "unavailable": _SWITCHED_OFF,
    "http_404": _SWITCHED_OFF,
    "not_included": "The Raise kit isn't included in this brand's plan.",
    "forbidden": "Only an admin can make or change a deck.",
    "doc_not_found": "I couldn't find that deck. Ask me to list your decks.",
    "stale_version": "Someone saved a newer version of this deck. I'll read it again before changing it.",
    "deck_limit": "This brand has 20 decks, the most it can keep. Delete one to make another.",
    "deck_full": "This deck is full: the versions the person sent take all its room. Offer to copy it for the next fund with copy_raise_doc_for_fund, or say they can press Make one for this fund on that investor's Intro",
    "sent_full": "This deck has been sent in as many versions as it can keep. Offer to copy it for the next fund with copy_raise_doc_for_fund, or say they can press Make one for this fund on that investor's Intro",
    "rate_limited": "I've drafted several decks just now. Please try again in a few minutes.",
    "invalid_ops": "Some of that change wasn't valid",
    "invalid_input": "The request was missing something",
    "quote_mismatch": "That number isn't in what the person said. Ask them for it and pass their own words.",
    "canvas_auth_unconfigured": "Decks from chat aren't set up in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    "currency_needed": "Which currency is that amount in? Ask the person, then pass it",
    "currency_not_offered": "This deck can't show that currency. Ask the person for the amount in one it can, then pass it",
    "unreadable": "I couldn't read the brand's numbers just now. Please try again.",
    "language_not_offered": "That language isn't one of this brand's languages. Tell the person which ones it offers, then ask which to use",
    **_cap_words("that", "decks"),
}

# A pitch script's own words (RAISE_SCRIPTS_ENABLED).
_SCRIPTS_OFF = "Pitch scripts aren't switched on in this environment yet."
_SCRIPT_ERRORS = {
    **_ERRORS,
    "unavailable": _SCRIPTS_OFF,
    "http_404": _SCRIPTS_OFF,
    "forbidden": "Only an admin can write a pitch script.",
    "not_written": "I couldn't write the script just now. Please try again in a minute.",
    "deck_full": "This deck is too full to keep a script as well. Offer to copy it with copy_raise_doc_for_fund and write the script there",
    "rate_limited": "I've written several scripts just now. Please try again in a few minutes.",
}

# The FAQ's own words (What investors said).
_REASONS_OFF = "What investors said isn't switched on in this environment yet."
_FAQ_ERRORS = {
    "unavailable": _REASONS_OFF,
    "http_404": _REASONS_OFF,
    "not_included": "The Raise kit isn't included in this brand's plan.",
    "forbidden": "Only an admin can add questions to the FAQ or answer them.",
    "question_not_found": "I couldn't find that question. I'll read the FAQ again with get_raise_faq.",
    "figures": "I didn't save that answer: it has a figure the brand's decks don't show. Use only the deck's numbers, or leave the figure out",
    "dashes": "I didn't save that answer: it uses a dash as punctuation. Write it again without one",
    "ai_tells": "I didn't save that answer: it uses stock phrases. Say it plainly",
    "rate_limited": "I've changed the FAQ several times just now. Please try again in a few minutes.",
    "invalid_input": "The request was missing something",
    "canvas_auth_unconfigured": "The FAQ from chat isn't set up in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    **_cap_words("that", "the FAQ"),
}

# Ask the room's questions (ROOM_QUESTIONS_ENABLED) have their own words.
_ROOM_OFF = "Ask the room's questions aren't switched on in this environment yet."
_ROOM_ERRORS = {
    "unavailable": _ROOM_OFF,
    "http_404": _ROOM_OFF,
    "not_included": "Ask the room isn't included in this brand's plan.",
    "forbidden": "Only an admin can draft an answer to an investor's question.",
    "question_not_found": "I couldn't find that question. I'll read them again with get_room_questions.",
    "not_found": "I couldn't find that question. I'll read them again with get_room_questions.",
    "answered": "That question has its answer already, so there's nothing to draft.",
    "trick": "That question looked like an attempt to give Ask the room orders, so I won't draft for it.",
    "empty": "The draft was empty.",
    "unreadable": "I couldn't read the questions just now. Please try again in a few minutes.",
    "figures": "I didn't save that answer: it has a figure the brand's decks don't show. Use only the deck's numbers, or leave the figure out",
    "dashes": "I didn't save that answer: it uses a dash as punctuation. Write it again without one",
    "ai_tells": "I didn't save that answer: it uses stock phrases. Say it plainly",
    "rate_limited": "I've read or drafted several times just now. Please try again in a few minutes.",
    "invalid_input": "The request was missing something",
    "canvas_auth_unconfigured": "Ask the room from chat isn't set up in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    **_cap_words("that answer", "room answers"),
}

# The data room (RAISE_ROOM_VIZZY_ENABLED) has its own words.
_DATA_ROOM_OFF = "Vizzy and your data room aren't switched on in this environment yet."
_DATA_ROOM_ERRORS = {
    "unavailable": _DATA_ROOM_OFF,
    "http_404": _DATA_ROOM_OFF,
    "not_included": "The Raise kit isn't included in this brand's plan, so I can't read the data room.",
    "forbidden": "Only an admin can suggest changes to the data room.",
    "not_found": "That item isn't in their room. I'll read the room again with get_raise_room for its id.",
    "no_change": "That item already says that, so there's nothing to suggest.",
    "too_many_waiting": "20 suggestions are already waiting on the Room tab. Ask them to confirm or dismiss some first.",
    "already_decided": "Someone on the team already decided that suggestion, so I won't make it again.",
    "room_unreadable": "The data room couldn't be read, so I can't see its items. Ask whoever runs your YouGrow to look at it.",
    "rate_limited": "I've suggested several room changes just now. Please try again in a few minutes.",
    "invalid_input": "The request was missing something.",
    "canvas_auth_unconfigured": "The data room from chat isn't set up in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
}


# Application drafts (RAISE_APPLICATIONS_ENABLED) have their own words.
_APPLICATIONS_OFF = "Application drafts from chat aren't switched on in this environment yet."
_APPLICATIONS_ERRORS = {
    "unavailable": _APPLICATIONS_OFF,
    "http_404": _APPLICATIONS_OFF,
    "not_included": "The Raise kit isn't included in this brand's plan, so I can't work on applications.",
    "forbidden": "Only an admin can save answers to an application. They can ask me, or write them on its page.",
    "application_not_found": "I couldn't find that application. I'll list them with get_raise_application.",
    "not_found": "I couldn't find that application. I'll list them with get_raise_application.",
    "question_not_found": "That question isn't in the application any more. I'll read it again for the question ids",
    "stale_version": "Someone saved the application after I read it. I'll read it again before saving",
    "rate_limited": "I've saved several answers just now. Please try again in a few minutes.",
    "invalid_input": "The request was missing something",
    "canvas_auth_unconfigured": "Application drafts from chat aren't set up in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
}


# Investor updates have their own words: none of the deck's.
_UPDATE_OFF = "Investor updates from chat aren't switched on in this environment yet."
_UPDATE_ERRORS = {
    "unavailable": _UPDATE_OFF,
    "http_404": _UPDATE_OFF,
    "not_included": "The Raise kit isn't included in this brand's plan, so I can't draft an update.",
    "forbidden": "Only someone on the brand's team can draft or change an update.",
    "update_not_found": "I couldn't find that update. Ask me to list your updates.",
    "draft_limit": "This brand has 20 draft updates. Send or delete one, then I can draft another.",
    "already_sent": "That update was sent, so it can't change. I can draft next month's instead.",
    "stale_version": "Someone saved a newer version of this update. I'll read it again before changing it.",
    "rate_limited": "I've drafted or changed several updates just now. Please try again in a few minutes.",
    "terms": "I didn't save that: updates never offer shares or terms. Take the terms out and I'll save the rest",
    "figures": "I didn't save that: updates keep figures in their numbers, each with its source and date. Leave the figure out of the words, or the person can type it as a number on the update's page",
    "invalid_input": "The request was missing something",
    "canvas_auth_unconfigured": "Investor updates from chat aren't set up in this environment yet.",
    "unauthorized": "My session to the app expired. Please send your message again.",
    **_cap_words("that", "updates"),
}


def error_result(status_code: int, body: dict, messages: "dict | None" = None) -> dict:
    # A 404 that names no error is a copy without these routes (http_404), not a missing deck.
    code = body.get("error") or f"http_{status_code}"
    issues = body.get("issues") or []
    if not isinstance(issues, list):
        issues = []
    base = (messages or _ERRORS).get(code, "I couldn't do that just now. Please try again.")
    detail = "; ".join(str(i) for i in issues[:8])
    return {
        "status": "error",
        "code": code,
        "issues": issues[:20],
        "message": f"{base}: {detail}" if detail else base,
    }


def _version_of(card: object) -> "int | None":
    if not isinstance(card, dict):
        return None
    for stat in card.get("stats") or []:
        if isinstance(stat, dict) and stat.get("label") == "version" and isinstance(stat.get("value"), int):
            return stat["value"]
    return None


def _cap_notice(body: dict) -> dict:
    """The app's words when the cap table tool couldn't be read and the write went through unchecked: Vizzy tells the person."""
    notice = body.get("capNotice")
    return {"capNotice": notice[:300]} if isinstance(notice, str) and notice.strip() else {}


def parse_author_response(status_code: int, body_text: str) -> dict:
    """The canvas endpoint's answer as a tool result: the card rides along for the chat to show."""
    body = _json(body_text)
    if 200 <= status_code < 300 and body.get("ok"):
        card = body.get("card")
        return {
            "status": "success",
            "docId": body.get("id"),
            "version": _version_of(card),
            "url": body.get("url"),
            "card": card,
            "warnings": body.get("warnings", []),
            "message": body.get("summary") or "Saved the deck as a draft.",
            **_cap_notice(body),
        }
    return error_result(status_code, body)


def _norm(value: str) -> str:
    """Lower case, words joined by underscores: "Pre-seed" and "pre seed" both become pre_seed."""
    return "_".join((value or "").strip().lower().replace("-", " ").split())


def _doc_id(state: "dict | None", doc_id: str) -> str:
    return (doc_id or "").strip() or str((state or {}).get("raiseDocId") or "")


# A deck's language, at most as long as the app takes ("fr", "ja", "en-GB"): the app reads the code.
_LANGUAGE_MAX = 16


def draft(state: "dict | None", audience: str, stage: str = "", title: str = "", brief: str = "", language: str = "") -> dict:
    who = _norm(audience)
    if who not in AUDIENCES:
        return {"status": "needs_audience", "message": "Is this a deck for investors, or a pack for a lender such as a bank?"}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload: dict = {"kind": "raise_deck", "action": "save_draft", "mode": "draft", "audience": who}
    step = _norm(stage)
    if who == "investor" and step in STAGES:
        payload["stage"] = step
    if (title or "").strip():
        payload["title"] = title.strip()[:80]
    if (brief or "").strip():
        payload["brief"] = brief.strip()[:1500]
    # RAISE_DECK_LANGUAGES_ENABLED: sent as given, so the app reads the code ("en-GB" is English) and
    # refuses one the brand doesn't offer with the list, rather than making the deck in another language.
    code = (language or "").strip()[:_LANGUAGE_MAX]
    if code:
        payload["language"] = code
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    return parse_author_response(status_code, body_text)


def get(state: "dict | None", doc_id: str = "") -> dict:
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    wanted = _doc_id(state, doc_id)
    query = f"?docId={urllib.parse.quote(wanted, safe='')}" if wanted else ""
    status_code, body_text = _request("GET", base + DOCS_PATH + query, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body)


def evidence(state: "dict | None", kind: str) -> dict:
    """What investors (pre-seed or seed) or lenders look for, and what the brand can show of it now."""
    outline = _KIND_WORDS.get(_norm(kind))
    if outline is None:
        return {"status": "needs_kind", "message": "Is this for investors at pre-seed, investors at seed, or a lender?"}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    status_code, body_text = _request("GET", base + DOCS_PATH + f"?evidence={outline}", token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        # With real numbers off the app answers {"evidence": null, "note": ...}: the note says so.
        return {"status": "success", **body}
    return error_result(status_code, body)


def looks_like_key(text: str) -> bool:
    """Words that look like a key: a payments or accounts key, or 24 or more characters with no space."""
    return bool(_KEY_LIKE.search(text or "")) or any(len(w) >= 24 for w in (text or "").split())


def _series(labels: "list | None", values: "list | None") -> "list[dict]":
    """A run of months, oldest first: each label with its figure, at most the last 12."""
    out: "list[dict]" = []
    for label, val in zip(labels or [], values or []):
        text = str(label or "").strip()[:24]
        if text and isinstance(val, (int, float)) and not isinstance(val, bool):
            out.append({"label": text, "value": val})
    return out[-12:]


def build_op(
    change: str,
    slide: int = 0,
    after: int = 0,
    to: int = 0,
    ask: str = "",
    section: str = "",
    layout: str = "",
    meaning: str = "",
    weeks: int = 0,
    launch: str = "",
    name: str = "",
    value: float = 0,
    unit: str = "",
    currency: str = "",
    per: str = "",
    source_note: str = "",
    quote: str = "",
    months: int = 0,
    days: int = 0,
    product: str = "",
    about: str = "",
    period: str = "",
    none: bool = False,
    series_labels: "list | None" = None,
    series_values: "list | None" = None,
    evidence: str = "",
    tool: str = "",
    look: str = "",
) -> "dict | None":
    """One change for the canvas endpoint, with only the fields it takes (empty ones dropped)."""
    kind = _norm(change)
    if kind not in CHANGES:
        return None
    op: dict = {"change": kind}

    def text(key: str, val: str, limit: int) -> None:
        if (val or "").strip():
            op[key] = val.strip()[:limit]

    if kind in ("rewrite", "notes"):
        op["slide"] = int(slide)
        text("ask", ask, 600)
    elif kind == "add":
        op["after"] = max(0, int(after))
        op["section"] = _norm(section)
        if layout:
            op["layout"] = _norm(layout)
        text("ask", ask, 600)
    elif kind == "remove":
        op["slide"] = int(slide)
    elif kind == "move":
        op["slide"] = int(slide)
        op["to"] = int(to)
    elif kind == "layout":
        op["slide"] = int(slide)
        op["layout"] = _norm(layout)
    elif kind == "number":
        op["slide"] = int(slide)
        op["meaning"] = (meaning or "").strip()
        if int(weeks or 0) in (4, 8, 12):
            op["weeks"] = int(weeks)
        if int(months or 0) in (3, 6, 12):
            op["months"] = int(months)
        if int(days or 0) in (28, 90):
            op["days"] = int(days)
        text("launch", launch, 80)
        text("product", product, 80)
        # A deck that isn't in English: the number's name in its language (the app ignores it in English).
        text("name", name, 80)
    elif kind == "typed_number":
        op["slide"] = int(slide)
        text("name", name, 60)
        # Each month needs its own figure: a label or a figure left over would pair the rest wrongly.
        if len(series_labels or []) != len(series_values or []):
            op["_problem"] = "series_mismatch"
        run = _series(series_labels, series_values)
        # A run of months shows its last figure: the app checks every one against the person's words.
        op["value"] = run[-1]["value"] if len(run) >= 2 else value
        op["unit"] = _norm(unit)
        if (currency or "").strip():
            op["currency"] = currency.strip().upper()
        if _norm(per) in ("month", "year"):
            op["per"] = _norm(per)
        text("from", source_note, 60)
        text("quote", quote, 400)
        # What it is, by its key as get_raise_doc names it ("mrr", "netBurn"): never lower cased.
        text("about", about, 40)
        if _PERIOD_MONTH.match((period or "").strip()):
            op["period"] = period.strip()
        if none is True:
            op["none"] = True
        if len(run) >= 2:
            op["series"] = run
    elif kind == "tool_wanted":
        op["slide"] = int(slide)
        op["evidence"] = _norm(evidence)
        text("tool", tool, 60)
    elif kind == "look":
        op["look"] = _norm(look)[:24]
    return op


def revise(state: "dict | None", op: "dict | None", note: str = "", version: int = 0, doc_id: str = "") -> dict:
    if op is None:
        return {
            "status": "error",
            "code": "invalid_change",
            "message": "That change isn't one I can make. Use rewrite, notes, add, remove, move, layout, number, typed_number, refresh_numbers, tool_wanted or look.",
        }
    if op.pop("_problem", None) == "series_mismatch":
        return {
            "status": "error",
            "code": "series_mismatch",
            "message": "Each month needs its own figure: pass as many series_values as series_labels, in the same order.",
        }
    # A key pasted by mistake never leaves the chat: ask which tool instead.
    if op.get("change") == "tool_wanted" and looks_like_key(str(op.get("tool") or "")):
        return {"status": "error", "code": "looks_like_key", "message": "That looks like a key. Never record keys: ask which tool the number lives in instead."}
    # Slides are named by their place in the version read: without it, a number could land on a
    # different slide after someone moved them. Only a refresh names no slide.
    if int(version or 0) <= 0 and op.get("change") != "refresh_numbers":
        return {
            "status": "needs_version",
            "message": "Read the deck with get_raise_doc first, then pass the version it shows.",
        }
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload: dict = {"kind": "raise_deck", "action": "save_draft", "mode": "revise", "ops": [op]}
    wanted = _doc_id(state, doc_id)
    if wanted:
        payload["scope"] = {"kind": "raise_deck", "docId": wanted}
    if int(version or 0) > 0:
        payload["baseVersion"] = int(version)
    if (note or "").strip():
        payload["note"] = note.strip()[:200]
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    return parse_author_response(status_code, body_text)


def _cut_utf16(text: str, limit: int) -> str:
    """At most `limit` UTF-16 units, as the app counts a string's length (an emoji is two)."""
    out = text[:limit]
    while len(out.encode("utf-16-le")) // 2 > limit:
        out = out[:-1]
    return out


def write_script(state: "dict | None", minutes: int = 0, ask: str = "", doc_id: str = "") -> dict:
    """A deck's pitch script (RAISE_SCRIPTS_ENABLED): 1 or 3 minutes, from its newest version, kept on the deck."""
    if minutes not in (1, 3):
        return {"status": "needs_minutes", "message": "Say how long the script is: 1 or 3 minutes."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload: dict = {"kind": "raise_deck", "action": "save_draft", "mode": "script", "minutes": int(minutes)}
    wanted = _doc_id(state, doc_id)
    if wanted:
        payload["scope"] = {"kind": "raise_deck", "docId": wanted}
    said = _cut_utf16((ask or "").strip(), 300)
    if said:
        payload["ask"] = said
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    body = _json(body_text)
    if 200 <= status_code < 300 and body.get("ok"):
        return parse_author_response(status_code, body_text)
    return error_result(status_code, body, _SCRIPT_ERRORS)


_DOC_ID = re.compile(r"^rd_[a-z0-9]{12}$")
_COMPANY_ID = re.compile(r"^co_[0-9a-f]{16,64}$")


def copy_for_fund(state: "dict | None", fund: str, doc_id: str = "", company_id: str = "") -> dict:
    """A deck for one fund (RAISE_REASONS_ENABLED): a linked copy of a deck in the brand's default look."""
    name = (fund or "").strip()[:80]
    if not name:
        return {"status": "needs_fund", "message": "Which fund is this deck for? Use the fund's name as People shows it."}
    wanted = _doc_id(state, doc_id)
    if not _DOC_ID.match(wanted or ""):
        return {"status": "needs_deck", "message": "Which deck should I copy? Read the decks with get_raise_doc and pass its id."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload: dict = {"kind": "raise_deck", "action": "save_draft", "mode": "copy", "fund": name, "scope": {"kind": "raise_deck", "docId": wanted}}
    if _COMPANY_ID.match((company_id or "").strip()):
        payload["companyId"] = company_id.strip()
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    return parse_author_response(status_code, body_text)


# ----- The FAQ (RAISE_REASONS_ENABLED) ----------------------------------------------------------

_QUESTION_ID = re.compile(r"^fq_[a-z0-9]{8}$")
_EMAIL = re.compile(r"\S+@\S+\.\S+")


def get_faq(state: "dict | None") -> dict:
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    status_code, body_text = _request("GET", base + FAQ_PATH, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body, _FAQ_ERRORS)


def add_faq(state: "dict | None", questions: "list | None") -> dict:
    """The questions an investor asked, the question only: an email address is taken out here too."""
    asked = [_EMAIL.sub("", str(q)).strip()[:400] for q in (questions or []) if str(q or "").strip()][:5]
    asked = [q for q in asked if q]
    if not asked:
        return {"status": "needs_questions", "message": "Pass the questions they asked, each as they asked it, never who asked."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    status_code, body_text = _request("POST", base + FAQ_PATH, token, {"op": "add", "questions": asked})
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body, _FAQ_ERRORS)


def answer_faq(state: "dict | None", question_id: str, answer: str) -> dict:
    qid = (question_id or "").strip()
    text = (answer or "").strip()[:1200]
    if not _QUESTION_ID.match(qid) or not text:
        return {"status": "needs_question", "message": "Read the FAQ with get_raise_faq and pass a question's id and the answer."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    status_code, body_text = _request("POST", base + FAQ_PATH, token, {"op": "answer", "id": qid, "answer": text})
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body, _FAQ_ERRORS)


# ----- Ask the room's questions (ROOM_QUESTIONS_ENABLED) -----------------------------------------

_ROOM_QUESTION_ID = re.compile(r"^rqn_[a-z0-9]{16}$")
_PERSON_ID = re.compile(r"^ct_[0-9a-f]{40}$")


def is_room_question_id(value: str) -> bool:
    return bool(_ROOM_QUESTION_ID.match((value or "").strip()))


def get_room_questions(state: "dict | None", person_id: str = "", question_id: str = "") -> dict:
    pid = (person_id or "").strip()
    qid = (question_id or "").strip()
    if pid and not _PERSON_ID.match(pid):
        return {"status": "needs_person", "message": "Pass a person's id (ct_...), or leave it empty for the brand's newest questions."}
    if qid and not _ROOM_QUESTION_ID.match(qid):
        return {"status": "needs_question", "message": "Pass a room question's id (rqn_...), or leave it empty."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    params = {"questionId": qid} if qid else ({"personId": pid} if pid else {})
    query = ("?" + urllib.parse.urlencode(params)) if params else ""
    status_code, body_text = _request("GET", base + ROOM_QUESTIONS_PATH + query, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body, _ROOM_ERRORS)


def draft_room_answer(state: "dict | None", question_id: str, answer: str) -> dict:
    qid = (question_id or "").strip()
    text = (answer or "").strip()[:1200]
    if not _ROOM_QUESTION_ID.match(qid) or not text:
        return {"status": "needs_question", "message": "Read the questions with get_room_questions and pass a question's id (rqn_...) and the answer."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    status_code, body_text = _request("POST", base + ROOM_QUESTIONS_PATH, token, {"op": "draft", "id": qid, "answer": text})
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body, _ROOM_ERRORS)


# ----- The data room (RAISE_ROOM_VIZZY_ENABLED) ---------------------------------------------------
# Vizzy reads the room's items without their links and suggests one item's status and note for an
# admin to confirm on the Room tab. Ready is never suggested: it needs the file's link, which only the
# founder adds.

_ROOM_ITEM_ID = re.compile(r"^(s_[a-z0-9_]{2,40}|ri_[a-z0-9]{8})$")
ROOM_SUGGEST_STATUSES = ("missing", "not_needed")
_LINK = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
# A link written without https, as the app's cleanRoomNote takes it out: a host whose last part is
# letters, followed by a path ("drive.google.com/file/d/abc"). Words with dots and no path ("e.g.",
# "1.5") stay.
_BARE_LINK = re.compile(r"(?:^|(?<=[\s(\"'\[]))(?:www\.\S+|(?:[a-z0-9-]+\.)+[a-z]{2,}/\S*)", re.IGNORECASE)
_ROOM_NOTE_CHARS = 200


def is_room_item_id(value: str) -> bool:
    return bool(_ROOM_ITEM_ID.match((value or "").strip()))


def room_note(raw: str) -> str:
    """A note as it is sent: one line, no email address or link (with or without https), at most 200 characters."""
    text = _BARE_LINK.sub("", _LINK.sub("", _EMAIL.sub("", str(raw or ""))))
    return " ".join(text.split())[:_ROOM_NOTE_CHARS]


def get_raise_room(state: "dict | None") -> dict:
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    status_code, body_text = _request("GET", base + ROOM_PATH, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body, _DATA_ROOM_ERRORS)


def propose_room_change(state: "dict | None", item_id: str, status: str, note: str = "") -> dict:
    """Suggest one item's status and note. Someone on the team confirms it on the Room tab."""
    iid = (item_id or "").strip()
    st = (status or "").strip().lower().replace(" ", "_")
    if st == "ready":
        return {
            "status": "needs_link",
            "message": "Ready needs the file's link, which the founder adds on the Room tab. Ask them to paste it there; never ask for it here.",
        }
    if st not in ROOM_SUGGEST_STATUSES:
        return {"status": "needs_status", "message": "Suggest \"missing\" (not yet) or \"not_needed\"."}
    if not _ROOM_ITEM_ID.match(iid):
        return {"status": "needs_item", "message": "Read the room with get_raise_room and pass an item's id."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload: dict = {"itemId": iid, "status": st}
    cleaned = room_note(note)
    if cleaned:
        payload["note"] = cleaned
    status_code, body_text = _request("POST", base + ROOM_PATH, token, payload)
    body = _json(body_text)
    if 200 <= status_code < 300 and body.get("ok"):
        return {
            "status": "success",
            "suggestionId": body.get("id"),
            "outcome": body.get("outcome"),
            "url": body.get("url"),
            "card": body.get("card"),
            "message": body.get("summary") or "Saved as a suggestion on the Room tab. Nothing changes until someone on your team confirms it.",
        }
    return error_result(status_code, body, _DATA_ROOM_ERRORS)


# ----- Investor updates (RAISE_UPDATES_ENABLED) -------------------------------------------------

_UPDATE_ID = re.compile(r"^ru_[a-z0-9]{12}$")
_ITEMS = 5


def _update_base_and_token(state: "dict | None") -> "tuple[str, str] | dict":
    token = (state or {}).get("ctxToken")
    if not token:
        return {"status": "unavailable", "message": "Investor updates from chat aren't available in this session yet."}
    base = os.environ.get("CANVAS_CALLBACK_URL", "").rstrip("/")
    if not base:
        return {"status": "unavailable", "message": "Investor updates from chat aren't set up in this environment yet."}
    return base, token


def _update_id(state: "dict | None", update_id: str) -> str:
    wanted = (update_id or "").strip() or str((state or {}).get("raiseUpdateId") or "")
    return wanted if _UPDATE_ID.match(wanted) else ""


def parse_update_response(status_code: int, body_text: str) -> dict:
    """The canvas endpoint's answer for an update, as a tool result."""
    body = _json(body_text)
    if 200 <= status_code < 300 and body.get("ok"):
        card = body.get("card")
        return {
            "status": "success",
            "updateId": body.get("id"),
            "version": _version_of(card),
            "url": body.get("url"),
            "card": card,
            "message": body.get("summary") or "Saved the update as a draft.",
            **_cap_notice(body),
        }
    return error_result(status_code, body, _UPDATE_ERRORS)


def draft_update(state: "dict | None", brief: str = "") -> dict:
    got = _update_base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload: dict = {"kind": "raise_update", "action": "save_draft", "mode": "draft"}
    if (brief or "").strip():
        payload["brief"] = brief.strip()[:1500]
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    return parse_update_response(status_code, body_text)


def get_update(state: "dict | None", update_id: str = "") -> dict:
    got = _update_base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    wanted = _update_id(state, update_id)
    query = f"?updateId={urllib.parse.quote(wanted, safe='')}" if wanted else ""
    status_code, body_text = _request("GET", base + UPDATES_PATH + query, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        return {"status": "success", **body}
    return error_result(status_code, body, _UPDATE_ERRORS)


def _lines(items: "list | None") -> "list[str] | None":
    if items is None:
        return None
    return [str(i).strip()[:280] for i in items if str(i).strip()][:_ITEMS]


def revise_update(
    state: "dict | None",
    version: int,
    update_id: str = "",
    title: "str | None" = None,
    intro: "str | None" = None,
    wins: "list | None" = None,
    hard: "list | None" = None,
    help_lines: "list | None" = None,
) -> dict:
    if int(version or 0) <= 0:
        return {"status": "needs_version", "message": "Read the update with get_raise_update first, then pass the version it shows."}
    got = _update_base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload: dict = {"kind": "raise_update", "action": "save_draft", "mode": "revise", "baseVersion": int(version)}
    wanted = _update_id(state, update_id)
    if wanted:
        payload["scope"] = {"kind": "raise_update", "updateId": wanted}
    if title is not None and title.strip():
        payload["title"] = title.strip()[:120]
    if intro is not None:
        payload["intro"] = intro.strip()[:800]
    for key, value in (("wins", wins), ("hard", hard), ("help", help_lines)):
        lines = _lines(value)
        if lines is not None:
            payload[key] = lines
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    return parse_update_response(status_code, body_text)


# ----- Application drafts (RAISE_APPLICATIONS_ENABLED) ------------------------------------------

_APPLICATION_ID = re.compile(r"^rap_[a-z0-9]{12}$")
_APP_QUESTION_ID = re.compile(r"^aq_[a-z0-9]{8}$")
_ANSWERS_PER_CALL = 10
_ANSWER_CHARS = 5000


def is_application_id(value: str) -> bool:
    return bool(_APPLICATION_ID.match((value or "").strip()))


def get_application(state: "dict | None", application_id: str = "") -> dict:
    """One application's questions and answers, or the list with no id."""
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    wanted = (application_id or "").strip()
    if wanted and not _APPLICATION_ID.match(wanted):
        return {"status": "needs_application", "message": "Call get_raise_application with no id to list the applications, then pass one's id (rap_...)."}
    query = f"?applicationId={urllib.parse.quote(wanted, safe='')}" if wanted else ""
    status_code, body_text = _request("GET", base + APPLICATIONS_PATH + query, token)
    body = _json(body_text)
    if 200 <= status_code < 300:
        # A read that couldn't check the answers' numbers against the cap table carries the app's words for Vizzy to say.
        return {"status": "success", **{k: v for k, v in body.items() if k != "capNotice"}, **_cap_notice(body)}
    return error_result(status_code, body, _APPLICATIONS_ERRORS)


def answer_application(state: "dict | None", application_id: str, version: int, answers: "list | None", replace: bool = False) -> dict:
    """Save up to 10 answers, each marked as Vizzy's. The team checks and copies them into the form."""
    aid = (application_id or "").strip()
    if not _APPLICATION_ID.match(aid):
        return {"status": "needs_application", "message": "Read the application with get_raise_application first, then pass its id (rap_...)."}
    if int(version or 0) <= 0:
        return {"status": "needs_version", "message": "Read the application with get_raise_application first, then pass the version it shows."}
    cleaned: list = []
    for item in answers or []:
        if not isinstance(item, dict):
            continue
        qid = str(item.get("question_id") or item.get("questionId") or "").strip()
        text = str(item.get("answer") or "").strip()
        if not _APP_QUESTION_ID.match(qid) or not text:
            continue
        # A payments or accounts key never goes into an answer (a long web address may: forms ask for one).
        if _KEY_LIKE.search(text):
            return {"status": "refused", "message": "That answer looks like it holds a payments or accounts key, so I didn't save it. Leave keys out of answers."}
        cleaned.append({"questionId": qid, "answer": text[:_ANSWER_CHARS]})
    if not cleaned:
        return {"status": "needs_answers", "message": "Pass each answer with its question's id (aq_...) from get_raise_application."}
    if len(cleaned) > _ANSWERS_PER_CALL:
        return {"status": "too_many", "message": f"Save at most {_ANSWERS_PER_CALL} answers at a time: send the rest in a second call after reading the application again."}
    got = _base_and_token(state)
    if isinstance(got, dict):
        return got
    base, token = got
    payload: dict = {
        "kind": "raise_application",
        "action": "save_draft",
        "mode": "answer",
        "scope": {"kind": "raise_application", "applicationId": aid},
        "baseVersion": int(version),
        "answers": cleaned,
    }
    if replace:
        payload["replace"] = True
    status_code, body_text = _request("POST", base + CANVAS_PATH, token, payload)
    body = _json(body_text)
    if 200 <= status_code < 300 and body.get("ok"):
        card = body.get("card")
        return {
            "status": "success",
            "applicationId": body.get("id"),
            "version": _version_of(card),
            "url": body.get("url"),
            "card": card,
            "warnings": body.get("warnings", []),
            # Questions left because someone on the team wrote them: ask the founder before sending them again.
            "skipped": [s for s in body.get("skipped") or [] if isinstance(s, dict)],
            "message": body.get("summary") or "Saved the answers. The team checks each one and copies it into the form.",
            # The cap table couldn't be read whole for this save: say these words to the person, every time.
            **_cap_notice(body),
        }
    return error_result(status_code, body, _APPLICATIONS_ERRORS)
