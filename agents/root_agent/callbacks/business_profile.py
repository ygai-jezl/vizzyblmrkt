"""Before-model callback: what the brand told Vizzy, appended to every model call's instruction.

The chat proxy sends the brand profile's rev (`profileRev`, digits) in the `[ctx:]` envelope while
ONBOARDING_ENABLED is on; `apply_context_envelope` (a before agent callback) has written it into
state by the time this runs (third: the envelope's strip, the mode, then this). The block is
appended here with `llm_request.append_instructions`, in the same call.

- No rev (the switch is off, or an older app): nothing is added, so the instruction is as it was.
- A rev ("" with no profile yet): how to use what the brand told Vizzy (`PROFILE_INSTRUCTION`,
  read back, suggest, no chat onboarding) is appended, then the block when there is one.
- A cached block for this brand, person and rev (context/business_profile.py, in process only) is
  appended as it is.
- Otherwise the short chat view is fetched once (5 second timeout) and cached. A fetch that fails
  is not tried again in the same turn (`profileTried` = rev and trace id in state).
- It never raises and never blocks the chat: any failure means no block. Nothing the founder said
  is logged or written to session state.
- The chat view's `packPart` (the app's STAMP_INPUTS_ENABLED: the hash of the ids it read) is taken
  off before the block is made and kept beside the cached block, in process too, so the stamp can
  name it among the inputs while that block is in use (profile_part_for, harness/turn_stamp.py). A
  block in use with no part kept for it (fetched while the app's switch was off, or the app didn't
  keep the part in time) is named by `t:profile_block#<h6>`, a hash of its words, so the stamp never
  leaves out a block the model read.

ADK types stay under TYPE_CHECKING, so this module imports without ADK.
"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from typing import TYPE_CHECKING, Any, Optional, Tuple

from ..agent_logging.logger import logger
from ..context.business_profile import PROFILE_INSTRUCTION, cache_get, cache_put, format_business_profile_block
from ..harness.inputs import PACK_PART_KEY, PROFILE_BLOCK_NAME, block_token, is_h12
from ..tools import business_profile_client as client

if TYPE_CHECKING:
    from google.adk.agents.callback_context import CallbackContext
    from google.adk.models.llm_request import LlmRequest
    from google.adk.models.llm_response import LlmResponse

_TRIED_KEY = "profileTried"
#: A little over the fetch's own timeout, so a stuck thread can't hold the chat.
_WAIT_SECONDS = client.CHAT_READ_TIMEOUT_SECONDS + 1

#: The chat view's part hash for each cached block, by the same brand, person and rev. Its own small
#: map here, so context/business_profile.py (a prompt module in Vizzy's version) stays as it was.
_PARTS_MAX = 256
_parts: "OrderedDict[Tuple[str, str, str], str]" = OrderedDict()


def _keep_part(tenant_id: Any, user_id: Any, rev: str, part: Any) -> None:
    key = (str(tenant_id), str(user_id), rev)
    if not is_h12(part):
        _parts.pop(key, None)
        return
    _parts[key] = part
    _parts.move_to_end(key)
    while len(_parts) > _PARTS_MAX:
        _parts.popitem(last=False)


def profile_part_for(state: Any) -> Optional[str]:
    """What names the block in use for this session's brand, person and rev: the part hash of the
    chat view behind it, or `t:profile_block#<h6>` of the block's words when no part is kept for it.
    None with no block cached, or an empty one with no part. A cache read only. Never raises."""
    try:
        if state is None:
            return None
        tenant_id, user_id, rev = state.get("tenantId"), state.get("userId"), state.get("profileRev")
        block = cache_get(tenant_id, user_id, rev)
        if block is None:
            return None
        key = (str(tenant_id), str(user_id), rev)
        part = _parts.get(key)
        if is_h12(part):
            # In step with the block's cache, which moves an entry on every read.
            _parts.move_to_end(key)
            return part
        return block_token(PROFILE_BLOCK_NAME, block)
    except Exception:  # noqa: BLE001  a state that can't be read adds nothing
        return None


def parts_clear() -> None:
    """Tests only."""
    _parts.clear()


def _sent_rev(state: Any) -> "Optional[str]":
    """The envelope's rev: digits, or "" (no profile yet); None when the app sent none (switch off)."""
    rev = state.get("profileRev")
    if not isinstance(rev, str) or (rev and not rev.isdigit()):
        return None
    return rev


async def _block_for(state: Any) -> str:
    rev = _sent_rev(state)
    if not rev:
        return ""
    tenant_id, user_id = state.get("tenantId"), state.get("userId")
    cached = cache_get(tenant_id, user_id, rev)
    if cached is not None:
        return cached
    tried = f"{rev}:{state.get('traceId') or ''}"
    if state.get(_TRIED_KEY) == tried:
        return ""
    state[_TRIED_KEY] = tried
    view = await asyncio.wait_for(
        asyncio.to_thread(client.fetch_chat_profile, {"ctxToken": state.get("ctxToken")}),
        timeout=_WAIT_SECONDS,
    )
    if view is None:
        logger.warn("Business profile unavailable", tenant_id=str(tenant_id or "unknown"), rev=rev)
        return ""
    part = view.pop(PACK_PART_KEY, None) if isinstance(view, dict) else None
    block = format_business_profile_block(view)
    cache_put(tenant_id, user_id, rev, block)
    _keep_part(tenant_id, user_id, rev, part)
    return block


async def apply_business_profile(
    callback_context: "CallbackContext",
    llm_request: "LlmRequest",
) -> "Optional[LlmResponse]":
    """Append how to use the brand's profile, and its block when there is one, to this model call. Never raises."""
    try:
        state = getattr(callback_context, "state", None)
        if state is None or _sent_rev(state) is None:
            return None
        try:
            block = await _block_for(state)
        except Exception as e:  # noqa: BLE001 - fails soft: the chat goes on without the block
            logger.warn("Business profile not read", error=type(e).__name__)
            block = ""
        llm_request.append_instructions([PROFILE_INSTRUCTION, block] if block else [PROFILE_INSTRUCTION])
    except Exception as e:  # noqa: BLE001 - fails soft: the chat goes on without either
        logger.warn("Business profile not added", error=type(e).__name__)
    return None
