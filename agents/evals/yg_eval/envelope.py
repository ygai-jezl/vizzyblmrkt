"""The `[ctx:{...}] [mode:...] ` prefix, built exactly as the app's chat route builds it.

The app's builder is contextEnvelope in src/lib/agents/agentRuntime.ts. This is its twin, key for
key and rule for rule, so a case runs Vizzy on the same message the app would send. Both are held
to agents/evals/vizzy/envelope.golden.json: a Vitest test and a pytest build every example there
and must give the same text. A change to the app's envelope changes the golden file in the same
pull request, which moves the scorecard's `envelope` hash.

A case never pre-fills session state. ADK builds the instruction before the before-model callbacks
run, so state set ahead would test a different Vizzy from the one deployed. The case's `eval:` keys
say which brand, page, locale, person and mode it runs with, and they reach Vizzy only through this
envelope, as in the app.
"""

from __future__ import annotations

import json
import re
from typing import Any, Dict, Mapping, Optional

#: The `eval:` keys a case may set in session_input.state, each with the envelope key it fills.
#: eval:brand picks the world; eval:mode the chat mode; eval:profile sends the world's profile rev;
#: eval:turns holds per-turn changes (a list of objects of these keys, by turn).
EXTRA_KEYS: Dict[str, str] = {
    "eval:page": "page",
    "eval:locale": "locale",
    "eval:person": "personId",
    "eval:campaign": "campaignId",
    "eval:connection": "connectionId",
    "eval:journey": "journeyId",
    "eval:workspace": "workspaceId",
    "eval:plan": "planId",
    "eval:deck": "raiseDocId",
    "eval:reasons": "raiseReasons",
}
EVAL_KEYS = frozenset({"eval:brand", "eval:mode", "eval:profile", "eval:turns", *EXTRA_KEYS})
MODES = ("fast", "thinking")

_DECK_ID = re.compile(r"[A-Za-z0-9_-]{0,64}")
_REASONS = re.compile(r"1?")
# JavaScript's \d is ASCII only, so the digits are spelled out here.
_REV = re.compile(r"[0-9]{0,12}")


def _truthy(value: Any) -> bool:
    """JavaScript's truthiness for the values an envelope carries."""
    if value is None or value is False:
        return False
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value != 0
    if isinstance(value, str):
        return value != ""
    return True


def build_envelope(
    tenant_id: str,
    user_id: Optional[str],
    region: str,
    trace_id: str,
    mode: Optional[str] = None,
    extras: Optional[Mapping[str, Any]] = None,
) -> str:
    """contextEnvelope(ctx, traceId, mode, extras), in Python. Same keys, same order, same text."""
    x = dict(extras or {})
    payload: Dict[str, Any] = {"tenantId": tenant_id}
    # JSON.stringify leaves out a key whose value is undefined.
    if user_id is not None:
        payload["userId"] = user_id
    payload["region"] = region
    payload["traceId"] = trace_id
    if _truthy(x.get("ctxToken")):
        payload["ctxToken"] = x["ctxToken"]
    if isinstance(x.get("campaignId"), str):
        payload["campaignId"] = x["campaignId"]
    if _truthy(x.get("connectionId")):
        payload["connectionId"] = x["connectionId"]
    if isinstance(x.get("journeyId"), str):
        payload["journeyId"] = x["journeyId"]
    if _truthy(x.get("page")):
        payload["page"] = x["page"]
    if _truthy(x.get("workspaceId")):
        payload["workspaceId"] = x["workspaceId"]
    if _truthy(x.get("planId")):
        payload["planId"] = x["planId"]
    if isinstance(x.get("personId"), str):
        payload["personId"] = x["personId"]
    if isinstance(x.get("raiseDocId"), str) and _DECK_ID.fullmatch(x["raiseDocId"]):
        payload["raiseDocId"] = x["raiseDocId"]
    if isinstance(x.get("raiseReasons"), str) and _REASONS.fullmatch(x["raiseReasons"]):
        payload["raiseReasons"] = x["raiseReasons"]
    if isinstance(x.get("profileRev"), str) and _REV.fullmatch(x["profileRev"]):
        payload["profileRev"] = x["profileRev"]
    if _truthy(x.get("locale")) and x["locale"] != "en":
        payload["locale"] = x["locale"]
    mode_prefix = f"[mode:{mode}] " if mode else ""
    return f"[ctx:{json.dumps(payload, ensure_ascii=False, separators=(',', ':'))}] {mode_prefix}"


def extras_from_eval(keys: Mapping[str, Any], token: str, profile_rev: Optional[str]) -> Dict[str, Any]:
    """The envelope's extras for one turn, from the case's `eval:` keys and the run's token."""
    extras: Dict[str, Any] = {"ctxToken": token}
    for key, name in EXTRA_KEYS.items():
        if key in keys:
            extras[name] = keys[key]
    if keys.get("eval:profile") is True and profile_rev is not None:
        extras["profileRev"] = profile_rev
    return extras


def turn_keys(state: Mapping[str, Any], turn: int) -> Dict[str, Any]:
    """The case's `eval:` keys for one turn: the case's own, then that turn's changes."""
    keys = {k: v for k, v in state.items() if k != "eval:turns"}
    turns = state.get("eval:turns") or []
    if turn < len(turns) and isinstance(turns[turn], Mapping):
        keys.update(turns[turn])
    return keys
