"""Before-model callback: the brand's skills that are on, appended to every model call's instruction.

The chat proxy sends `skillsRev` in the `[ctx:]` envelope while BRAND_SKILLS_ENABLED is on: a short
hash of which skills are on, "" with none, or "x" when it couldn't read them. It is read from this
turn's own envelope, not from session state, where a key the app stops sending keeps its old value.

- No rev, or "": nothing is added, so the instruction is as it was.
- A rev: how to use skills and the list of names and "use when", cached in process by brand and
  rev (context/brand_skills.py) and fetched once when it isn't there. The app says with it which
  jobs have a writer that reads skills itself, and the words follow that.
- "x", or a fetch that fails: one line saying the skills couldn't be read, so Vizzy can say so. A
  failed fetch isn't tried again in the same turn.
- It never raises and never blocks the chat. No skill's words are logged or kept in session state.

It runs on all five agents: a turn can start on the helper that answered last. The rev is in the
envelope, so the stamp's inputs name which skills were on (harness/inputs.py).
"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from typing import TYPE_CHECKING, Any, List, Optional, Tuple

from ..agent_logging.logger import logger
from ..context.brand_skills import (
    SKILLS_UNREAD_INSTRUCTION,
    UNREAD_REV,
    brand_skills_lines,
    cache_get,
    cache_put,
    valid_rev,
)
from ..tools import brand_skills_client as client
from .context_envelope import turn_prefix

if TYPE_CHECKING:
    from google.adk.agents.callback_context import CallbackContext
    from google.adk.models.llm_request import LlmRequest
    from google.adk.models.llm_response import LlmResponse

#: A little over the fetch's own timeout, so a stuck thread can't hold the chat.
_WAIT_SECONDS = client.LIST_TIMEOUT_SECONDS + 1
_TRIED_MAX = 512
#: The turns whose fetch failed: (brand, rev, invocation id).
_tried: "OrderedDict[Tuple[str, str, str], None]" = OrderedDict()


def tried_clear() -> None:
    """Tests only."""
    _tried.clear()


async def _instructions(callback_context: Any) -> List[str]:
    envelope, _ = turn_prefix(callback_context)
    rev = (envelope or {}).get("skillsRev")
    if not valid_rev(rev):
        return []
    if rev == UNREAD_REV:
        return [SKILLS_UNREAD_INSTRUCTION]
    tenant_id = str(envelope.get("tenantId") or "")
    if not tenant_id:
        return []
    lines = cache_get(tenant_id, rev)
    if lines is None:
        turn = (tenant_id, rev, str(getattr(callback_context, "invocation_id", "")))
        if turn in _tried:
            return [SKILLS_UNREAD_INSTRUCTION]
        try:
            got = await asyncio.wait_for(
                asyncio.to_thread(client.fetch_skill_names, {"ctxToken": envelope.get("ctxToken")}),
                timeout=_WAIT_SECONDS,
            )
        except Exception as e:  # noqa: BLE001  fails soft: Vizzy says the skills couldn't be read
            logger.warn("Brand skills not read", error=type(e).__name__)
            got = None
        if got is None:
            logger.warn("Brand skills unavailable", tenant_id=tenant_id, rev=rev)
            _tried[turn] = None
            while len(_tried) > _TRIED_MAX:
                _tried.popitem(last=False)
            return [SKILLS_UNREAD_INSTRUCTION]
        skills, list_rev, writers = got
        lines = brand_skills_lines(skills, writers)
        # A skill turned on or off since the app sent the rev makes a list of another rev: used now, not kept.
        if list_rev == rev:
            cache_put(tenant_id, rev, lines)
    return lines


async def apply_brand_skills(
    callback_context: "CallbackContext",
    llm_request: "LlmRequest",
) -> "Optional[LlmResponse]":
    """Append the brand's skills to this model call. Never raises."""
    try:
        lines = await _instructions(callback_context)
        if lines:
            llm_request.append_instructions(lines)
    except Exception as e:  # noqa: BLE001  fails soft: the chat goes on without them
        logger.warn("Brand skills not added", error=type(e).__name__)
    return None
