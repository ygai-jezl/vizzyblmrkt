"""Context envelope: read this turn's leading message prefix into session state, and keep it from the model.

Vertex AI's streamQuery API doesn't accept arbitrary `metadata` at the request
root (it rejects unknown fields with HTTP 400). To pass tenantId / userId /
region / traceId / ctxToken from the Next.js proxy to this Python agent, the app
puts a JSON envelope and the chat mode at the very start of the user message
(src/lib/agents/agentRuntime.ts, contextEnvelope):

    [ctx:{"tenantId":"...","userId":"...","region":"...","traceId":"..."}] [mode:fast] {original message}

Two callbacks, on all 5 agents:

1. `apply_context_envelope` (before_agent_callback) reads this turn's message once
   and writes each envelope key into session state. It runs before ADK builds the
   instruction, so the first model call of a turn already sees this turn's page,
   locale, person and deck. It runs on the sub-agents too, because a turn can start
   on the sub-agent that answered last.
   `packEnv` (the hash of what the envelope carried, sent while the app's
   STAMP_INPUTS_ENABLED is on) is this turn's only: it goes into temp state under
   this invocation's id (harness/inputs.py), never into the saved session, so a
   later turn without it, or an earlier turn's value, never puts a pack on a stamp.
   A key the envelope leaves out keeps its value, but for the launch: an envelope
   without a string `campaignId` clears it to "" (a turn with no envelope changes
   nothing). Every turn from the app comes through its one chat route
   (src/app/api/admin/agent/chat/route.ts) with an envelope, and no chat leaves the launch out
   while one is on screen: the Ask Vizzy panel sends the launch in view, "" off a
   launch page only with journeyInContext (src/lib/nav/vizzy.ts, shellChatContext)
   and otherwise nothing, and Home's own chat and the journey editor's chat never
   send one. So a left out launch means none is in view, and "this launch" (the
   page block, results, knowledge, journey and invite tools) never means one the
   person has left.
2. `strip_context_envelope` (the first before_model_callback) removes the app's
   prefix from every user text part of the request, earlier turns included. ADK
   rebuilds the request from the session on every call, so stripping only the
   latest message left the token in the model's context after a tool call.

Only the app's own prefix at the very start is read: a `[ctx:` or `[mode:` the
person typed after it stays as their words and never changes state.

ADK types are imported only under TYPE_CHECKING (annotations are strings via
`from __future__`), so the pure helpers stay unit-testable without ADK installed.
"""

from __future__ import annotations

import json
import re
from typing import TYPE_CHECKING, Any, Optional, Tuple

from ..agent_logging.logger import logger
from ..context.launch import CAMPAIGN_KEY
from ..harness.inputs import PACK_ENV_KEY, TEMP_PACK_ENV, pack_env_of

if TYPE_CHECKING:
    from google.adk.agents.callback_context import CallbackContext
    from google.adk.models.llm_request import LlmRequest
    from google.adk.models.llm_response import LlmResponse

# `[ctx:` at the very start, then one JSON object read by the JSON decoder itself, so a `}]`
# inside a value (a campaign id from the URL, say) can't cut it short, then `]`.
_ENVELOPE_START_RE = re.compile(r"^\s*\[ctx:(?=\{)")
_ENVELOPE_END_RE = re.compile(r"\]\s*")
_DECODER = json.JSONDecoder()

# The chat mode the app puts straight after the envelope (callbacks/chat_mode.py applies it).
MODE_RE = re.compile(r"^\s*\[mode:(fast|thinking)\]\s*", re.IGNORECASE)


def _extract_envelope(text: str) -> Tuple[str, Optional[dict]]:
    start = _ENVELOPE_START_RE.match(text)
    if not start:
        return text, None
    try:
        ctx_data, end = _DECODER.raw_decode(text, start.end())
    # A JSONDecodeError is a ValueError, and so is an integer past Python's digit limit. Very deep
    # nesting raises RecursionError on CPython 3.13 and older.
    except (ValueError, RecursionError):
        return text, None
    close = _ENVELOPE_END_RE.match(text, end)
    if not isinstance(ctx_data, dict) or not close:
        return text, None
    return text[close.end():], ctx_data


def split_app_prefix(text: str) -> Tuple[str, Optional[dict], Optional[str]]:
    """The person's words, the envelope and the mode from the app's prefix at the very start.

    The mode counts only straight after an envelope. With no envelope at the start, the text
    is all the person's words: (text, None, None).
    """
    rest, ctx_data = _extract_envelope(text)
    if ctx_data is None:
        return text, None, None
    m = MODE_RE.match(rest)
    if not m:
        return rest, ctx_data, None
    return rest[m.end():], ctx_data, m.group(1).lower()


def _first_text(content: Any) -> Optional[str]:
    for part in getattr(content, "parts", None) or []:
        text = getattr(part, "text", None)
        if text:
            return text
    return None


def person_words(tool_context: Any) -> str:
    """The person's own words in the message that started this turn, without the app's prefix."""
    return split_app_prefix(_first_text(getattr(tool_context, "user_content", None)) or "")[0]


def turn_prefix(callback_context: Any) -> Tuple[Optional[dict], Optional[str]]:
    """This turn's envelope and mode, read from the message that started the turn."""
    text = _first_text(getattr(callback_context, "user_content", None))
    if not text:
        return None, None
    _, ctx_data, mode = split_app_prefix(text)
    return ctx_data, mode


async def apply_context_envelope(callback_context: "CallbackContext") -> None:
    """Write this turn's envelope keys into session state, before the instruction is built."""
    ctx_data, _ = turn_prefix(callback_context)
    if not ctx_data:
        return None
    state = getattr(callback_context, "state", None)
    if state is None:
        return None
    changed = []
    for key, value in ctx_data.items():
        if key == PACK_ENV_KEY:
            continue  # this turn's only: kept in temp state below, never in the saved session
        if key == CAMPAIGN_KEY and not isinstance(value, str):
            continue  # not a launch: cleared below like a left out one
        try:
            if state.get(key) != value:
                state[key] = value
                changed.append(key)
        except Exception as e:  # pragma: no cover - defensive
            logger.warn("Failed to write state key", key=key, error=str(e))
    _clear_launch_left(state, ctx_data, changed)
    _note_pack_env(callback_context, state, ctx_data)
    if changed:
        logger.info(
            "Context envelope applied",
            agent=getattr(callback_context, "agent_name", ""),
            tenant_id=ctx_data.get("tenantId", "unknown"),
            trace_id=ctx_data.get("traceId", ""),
            keys=changed,
        )
    return None


def _clear_launch_left(state: Any, ctx_data: dict, changed: list) -> None:
    """An envelope without a string campaignId means no launch is in view (the module docstring
    says why): clear the one an earlier turn named. Written only while state still holds one, so a
    turn or a hand off with nothing to clear adds no write."""
    if isinstance(ctx_data.get(CAMPAIGN_KEY), str):
        return
    try:
        if state.get(CAMPAIGN_KEY):
            state[CAMPAIGN_KEY] = ""
            changed.append(CAMPAIGN_KEY)
    except Exception as e:  # pragma: no cover  (defensive)
        logger.warn("Failed to clear the launch in view", error=str(e))


def _note_pack_env(callback_context: Any, state: Any, ctx_data: dict) -> None:
    """Keep this turn's packEnv in temp state under this invocation's id. Written only when the
    envelope carries a valid one and it isn't there yet, so a hand off adds no write. Never raises."""
    try:
        env = pack_env_of(ctx_data)
        if env is None:
            return
        want = {str(getattr(callback_context, "invocation_id", None)): env}
        if state.get(TEMP_PACK_ENV) != want:
            state[TEMP_PACK_ENV] = want
    except Exception as e:  # noqa: BLE001  the inputs never stop a turn
        logger.warn("Failed to note this turn's packEnv", error=type(e).__name__)


async def strip_context_envelope(
    callback_context: "CallbackContext",
    llm_request: "LlmRequest",
) -> "Optional[LlmResponse]":
    """Take the app's prefix off every user text part, so the model never sees the envelope or its token."""
    for content in getattr(llm_request, "contents", None) or []:
        if getattr(content, "role", None) != "user":
            continue
        for part in getattr(content, "parts", None) or []:
            text = getattr(part, "text", None)
            if not text:
                continue
            rest, ctx_data, _ = split_app_prefix(text)
            if ctx_data is not None:
                part.text = rest  # this request's own copy: ADK rebuilds it from the session each call
    return None
