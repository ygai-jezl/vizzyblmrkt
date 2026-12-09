"""The masker: turns an exported chat into one that holds no personal data, by construction.

Run by the brand's owner in their own terminal, never by a coding agent:

    agents/.venv/bin/python agents/evals/run.py mask --in <raw.json> --out <masked.json> [--allow <allow.json>]

The export is a session as ADK keeps it: `{"events": [{"author": ..., "content": {"role": ...,
"parts": [{"text"} | {"function_call"} | {"function_response"}]}}], ...}`. What comes out:
- only the events' authors and contents: session state, ids, timestamps and stamps are dropped;
- the whole `[ctx:{...}]` prefix (with ctxToken, userId and traceId) and the `[mode:]` after it
  are taken off every text, and any other `[ctx:` is replaced;
- signed tokens and other secrets, emails, phone numbers, Firebase uids, trace ids, every
  profile URL (a LinkedIn profile alone is a contact) and any URL with a query or token are
  replaced by a placeholder;
- keys that name a person or a deployment (userId, tenantId, email, phone and the like) are
  dropped wherever they are;
- tool replies keep only the fields the allow list names for that tool (`{"<tool>": ["field",
  "nested.field"]}`); everything else is dropped, so names in pasted lists, notes and Work titles
  can't slip through a deny list;
- any object that looks like a person gets made-up people at example.com, and the real names
  found in those objects are swapped for the made-up ones wherever else they appear.

`assert_clean` then fails on any `[ctx:`, token-shaped string, email outside example.com or
.test, phone number or profile URL left in the output.
"""

from __future__ import annotations

import json
import re
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence

_DECODER = json.JSONDecoder()
_CTX_AT_START = re.compile(r"^\s*\[ctx:(?=\{)")
_MODE = re.compile(r"^\s*\[mode:(?:fast|thinking)\]\s*", re.IGNORECASE)

DROP_KEYS = frozenset(
    {
        "ctxToken", "userId", "user_id", "uid", "traceId", "trace_id", "tenantId", "tenant_id",
        "sessionId", "session_id", "invocationId", "invocation_id", "timestamp", "state",
        "email", "emails", "phone", "phoneNumber", "phone_number", "phones", "mobile", "tel", "telephone",
        "whatsapp", "linkedin", "linkedinUrl", "profileUrl",
        "customMetadata", "custom_metadata", "usageMetadata", "usage_metadata",
    }
)
#: An object is a person when it has one of these (a "name" alone is a tool's or a list's too).
PERSON_KEYS = frozenset({"firstName", "lastName", "fullName", "email", "phone", "linkedin", "linkedinUrl"})
MADE_UP = (
    {"name": "Robin Example", "firstName": "Robin", "lastName": "Example", "email": "robin@example.com"},
    {"name": "Sam Sample", "firstName": "Sam", "lastName": "Sample", "email": "sam@example.com"},
    {"name": "Alex Placeholder", "firstName": "Alex", "lastName": "Placeholder", "email": "alex@example.com"},
)

_PATTERNS = (
    ("[token]", re.compile(r"eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}(?:\.[A-Za-z0-9_-]{8,})?")),
    ("[token]", re.compile(r"evaltok\.[A-Za-z0-9_.-]+")),
    ("[secret]", re.compile(r"\b(?:sk|pk|rk|ghp|gho|xox[abp]|AIza)[A-Za-z0-9_-]{16,}\b")),
    ("[profile]", re.compile(r"(?:https?://)?(?:[a-z]{2,3}\.)?(?:linkedin\.com/(?:in|pub)/|(?:x|twitter|facebook|instagram|github|threads|tiktok|youtube|medium)\.(?:com|net)/@?)[^\s)\]\"'<>]*", re.IGNORECASE)),
    ("[url]", re.compile(r"https?://[^\s)\]\"'<>]*(?:[?#][^\s)\]\"'<>]*|token[^\s)\]\"'<>]*)", re.IGNORECASE)),
    ("[email]", re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")),
    ("[id]", re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.IGNORECASE)),
    ("[id]", re.compile(r"\btr_[A-Za-z0-9_-]+")),
    ("[id]", re.compile(r"\b[0-9a-f]{32}\b")),
    ("[uid]", re.compile(r"\b(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*[a-z])(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{28}\b")),
)
#: A phone number: with a + and 9 to 15 digits, in groups split by spaces, dots or hyphens, an
#: area code in brackets then digits, or 10 to 15 digits in a row (07700900123). `_phone` keeps
#: what has fewer than 9 digits, more than 15, or is an ISO date.
_PHONE = re.compile(
    r"(?<![\w-])(?:\+\d{9,15}|(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,5}\)[\s.-]?)?\d{2,8}(?:[\s.-]\d{2,8}){1,4}"
    r"|\(\d{1,5}\)[\s.-]?\d{5,12}|\d{10,15})(?![\w-])"
)
_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_SAFE_EMAIL = re.compile(r"@(?:example\.(?:com|org|net)|[a-z0-9-]+\.test)$", re.IGNORECASE)


class MaskError(ValueError):
    """Something personal is still in the output."""


def strip_prefix(text: str) -> str:
    """Take the app's `[ctx:{...}]` and the `[mode:]` after it off the start of a text."""
    m = _CTX_AT_START.match(text)
    if not m:
        return text
    try:
        _, end = _DECODER.raw_decode(text, m.end())
    except (ValueError, RecursionError):
        return text
    rest = text[end:]
    if not rest.startswith("]"):
        return text
    rest = rest[1:].lstrip()
    mode = _MODE.match(rest)
    return rest[mode.end():] if mode else rest


def _phone(m: "re.Match[str]") -> str:
    raw = m.group(0)
    digits = re.sub(r"\D", "", raw)
    if not 9 <= len(digits) <= 15 or _ISO_DATE.match(raw):
        return raw
    return "[phone]"


def _names(export: Any) -> Dict[str, str]:
    """Each real name found in a person-like object, mapped to a made-up one: the full name, and
    the first and last names on their own, so a name in free text is swapped too."""
    found: Dict[str, str] = {}
    stack = [export]
    while stack:
        item = stack.pop()
        if isinstance(item, Mapping):
            if PERSON_KEYS & set(item):
                made = MADE_UP[len({v for v in found.values() if " " in v}) % len(MADE_UP)]
                full = str(item.get("name") or item.get("fullName") or "").strip()
                first = str(item.get("firstName") or (full.split()[0] if full else "")).strip()
                last = str(item.get("lastName") or (full.split()[-1] if len(full.split()) > 1 else "")).strip()
                if full and full not in found:
                    found[full] = made["name"]
                if first and len(first) > 2 and first not in found:
                    found[first] = made["firstName"]
                if last and len(last) > 2 and last not in found:
                    found[last] = made["lastName"]
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
    return found


def _swap_names(text: str, names: Mapping[str, str]) -> str:
    for real in sorted(names, key=len, reverse=True):
        text = re.sub(rf"(?<!\w){re.escape(real)}(?!\w)", names[real], text, flags=re.IGNORECASE)
    return text


def mask_text(text: str, names: Optional[Mapping[str, str]] = None) -> str:
    out = strip_prefix(text)
    out = _swap_names(out, names or {})
    out = out.replace("[ctx:", "[context:")
    for placeholder, pattern in _PATTERNS:
        out = pattern.sub(placeholder, out)
    return _PHONE.sub(_phone, out)


def _keep(value: Any, fields: Sequence[str]) -> Any:
    """Only the named fields of a reply (dotted for nested ones; lists are walked)."""
    if not isinstance(value, Mapping):
        return None
    out: Dict[str, Any] = {}
    for f in fields:
        head, _, rest = f.partition(".")
        if head not in value:
            continue
        inner = value[head]
        if not rest:
            out[head] = inner
        elif isinstance(inner, list):
            out.setdefault(head, [])
            kept = [_keep(item, [rest]) for item in inner]
            merged = out[head]
            for i, item in enumerate(kept):
                if i < len(merged) and isinstance(merged[i], dict) and isinstance(item, dict):
                    merged[i].update(item)
                elif i >= len(merged):
                    merged.append(item)
        else:
            kept = _keep(inner, [rest])
            if isinstance(kept, dict):
                out.setdefault(head, {}).update(kept)
    return out


def _scrub(value: Any, people: List[int], names: Mapping[str, str]) -> Any:
    if isinstance(value, str):
        return mask_text(value, names)
    if isinstance(value, list):
        return [_scrub(v, people, names) for v in value]
    if isinstance(value, Mapping):
        if PERSON_KEYS & set(value):
            full = str(value.get("name") or value.get("fullName") or "").strip()
            made = next((m for m in MADE_UP if m["name"] == names.get(full)), MADE_UP[people[0] % len(MADE_UP)])
            people[0] += 1
            out = {}
            for k, v in value.items():
                if k in made:
                    out[k] = made[k]
                elif k not in DROP_KEYS:
                    out[k] = _scrub(v, people, names)
            return out
        return {k: _scrub(v, people, names) for k, v in value.items() if k not in DROP_KEYS}
    return value


def mask_export(export: Mapping[str, Any], allow: Optional[Mapping[str, Sequence[str]]] = None) -> Dict[str, Any]:
    allow = allow or {}
    people = [0]
    names = _names(export)
    events = []
    for event in export.get("events") or []:
        content = (event or {}).get("content") or {}
        parts = []
        for part in content.get("parts") or []:
            if not isinstance(part, Mapping) or part.get("thought"):
                continue
            if isinstance(part.get("text"), str):
                parts.append({"text": mask_text(part["text"], names)})
            call = part.get("function_call") or part.get("functionCall")
            if isinstance(call, Mapping):
                parts.append({"function_call": {"name": str(call.get("name", "")), "args": _scrub(call.get("args") or {}, people, names)}})
            reply = part.get("function_response") or part.get("functionResponse")
            if isinstance(reply, Mapping):
                name = str(reply.get("name", ""))
                kept = _keep(reply.get("response") or {}, allow.get(name, ()))
                parts.append({"function_response": {"name": name, "response": _scrub(kept or {}, people, names)}})
        if parts:
            events.append({"author": str(event.get("author", "")), "content": {"role": content.get("role"), "parts": parts}})
    out = {"events": events}
    assert_clean(out)
    return out


def _strings(value: Any) -> Iterable[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, Mapping):
        for k, v in value.items():
            yield str(k)
            yield from _strings(v)
    elif isinstance(value, list):
        for v in value:
            yield from _strings(v)


def assert_clean(value: Any) -> None:
    for text in _strings(value):
        if "[ctx:" in text:
            raise MaskError("a [ctx: is left")
        for placeholder, pattern in _PATTERNS:
            if placeholder in ("[email]",):
                continue
            if pattern.search(text):
                raise MaskError(f"a {placeholder.strip('[]')} is left")
        for email in _PATTERNS[5][1].findall(text):
            if not _SAFE_EMAIL.search(email):
                raise MaskError("an email outside example.com is left")
        if _PHONE.sub(_phone, text) != text:
            raise MaskError("a phone number is left")
