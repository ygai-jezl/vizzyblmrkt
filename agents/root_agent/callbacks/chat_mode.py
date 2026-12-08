"""Apply chat mode (fast vs thinking) to the model request.

The app puts a `[mode:fast]` or `[mode:thinking]` directive straight after the
`[ctx:]` envelope at the start of the message. `strip_context_envelope`
(callbacks/context_envelope.py) takes both off before this runs, so this reads the
mode from the message that started the turn and sets `thinking_config` on every
model call of the turn, not only the first.

- fast      -> thinking_budget=0   (disable thinking)
- thinking  -> thinking_budget=-1  (dynamic / unlimited budget) + include thoughts
- (none)    -> leave Gemini default

Ported from the sibling supervisor. ADK types are under TYPE_CHECKING and the
`google.genai` import is deferred into the function body, so `_strip_mode_directive`
is unit-testable without ADK / genai installed.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Literal, Optional, Tuple

from ..agent_logging.logger import logger
from .context_envelope import MODE_RE, turn_prefix

if TYPE_CHECKING:
    from google.adk.agents.callback_context import CallbackContext
    from google.adk.models.llm_request import LlmRequest
    from google.adk.models.llm_response import LlmResponse

ChatMode = Literal["fast", "thinking"]

_MODE_RE = MODE_RE


def _strip_mode_directive(text: str) -> Tuple[str, Optional[str]]:
    m = _MODE_RE.match(text)
    if not m:
        return text, None
    mode = m.group(1).lower()
    cleaned = _MODE_RE.sub("", text, count=1)
    return cleaned, mode


async def apply_chat_mode(
    callback_context: "CallbackContext",
    llm_request: "LlmRequest",
) -> "Optional[LlmResponse]":
    """Set thinking_config from this turn's `[mode:X]`, on every model call of the turn."""
    from google.genai import types as genai_types  # deferred: keeps helper importable

    _, mode = turn_prefix(callback_context)
    if mode is None:
        return None

    config = getattr(llm_request, "config", None)
    if config is None:
        config = genai_types.GenerateContentConfig()
        llm_request.config = config

    if mode == "fast":
        config.thinking_config = genai_types.ThinkingConfig(
            thinking_budget=0,
            include_thoughts=False,
        )
    else:  # thinking
        config.thinking_config = genai_types.ThinkingConfig(
            thinking_budget=-1,  # dynamic / unlimited
            include_thoughts=True,
        )

    state = getattr(callback_context, "state", None)
    tenant_id = state.get("tenantId", "unknown") if state else "unknown"
    logger.info("Applied chat mode", mode=mode, tenant_id=tenant_id)
    return None
