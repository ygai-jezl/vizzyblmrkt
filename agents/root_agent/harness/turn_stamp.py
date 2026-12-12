"""Vizzy's version stamp on each model response, behind VIZZY_STAMP_ENABLED.

Off unless the engine runs with VIZZY_STAMP_ENABLED=true (deploy.sh writes it into the engine's
settings). Off, setup_stamp builds nothing and both callbacks return at once.

On, setup_stamp builds the manifest once when agent.py is imported (version.py) and logs it once,
hashes and names only. Then for every model call of every agent:

- note_model_call (a before model callback, last on the root so it sees the thinking setting
  chat_mode.py applied) keeps the model actually sent and that thinking setting in temp state,
  which ADK never saves with the session;
- stamp_model_response (the after model callback) writes the stamp into the response's
  `custom_metadata["vizzy"]` when the response is not partial. ADK merges custom_metadata into
  the event it streams, and the app counts each turn by it (src/lib/agents/vizzyTrace.ts).

The inputs (harness/inputs.py):

- collect_inputs (the after tool callback) takes `packPart` off every reply that has one, stamp on
  or off, so the model never reads it and the saved session never holds it. With the stamp on and
  this turn's `packEnv`, it notes the reply's token for this turn in temp state, by invocation id
  then function call id: the part, or `t:<tool>#<h6>` for a reply with none. Keyed by call id
  because ADK runs one response's calls at once and merges their state key by key, so replies that
  finish out of order keep both;
- with this turn's `packEnv`, stamp_model_response adds `pack`, the hash of the envelope's part,
  the profile's part (beside the cached block, callbacks/business_profile.py) and this turn's
  tokens so far, and `parts`, the tokens, the first time that pack shows in the turn.

With no `packEnv` this turn, every reply and every stamp is exactly as before.

The stamp holds hashes and names only, never words. Nothing here ever raises: a failure logs one
warning and stamps nothing, so Vizzy always starts and always answers. ADK types stay under
TYPE_CHECKING, so this is unit tested without ADK.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Sequence, Tuple

from ..agent_logging.logger import logger
from ..callbacks.business_profile import profile_part_for
from . import inputs as ins
from . import version as v

if TYPE_CHECKING:
    from google.adk.agents.callback_context import CallbackContext
    from google.adk.models.llm_request import LlmRequest
    from google.adk.models.llm_response import LlmResponse
    from google.adk.tools.base_tool import BaseTool
    from google.adk.tools.tool_context import ToolContext

# Where note_model_call leaves the call for stamp_model_response. temp: state lives only for the
# turn and is never saved with the session.
CALL_KEY = "temp:vizzy_call"

# This package: the code hash covers every .py file in it except tests/.
PACKAGE_DIR = Path(__file__).resolve().parent.parent

_manifest: Optional[v.Manifest] = None


def stamp_enabled() -> bool:
    """Only the exact value "true" turns the stamp on."""
    return os.environ.get("VIZZY_STAMP_ENABLED") == "true"


def current_manifest() -> Optional[v.Manifest]:
    """The manifest the callbacks stamp with, or None while the stamp is off."""
    return _manifest


def _adk_version() -> str:
    try:
        from google.adk import version as adk_version  # deferred: keeps this importable without ADK

        return str(adk_version.__version__)
    except Exception:  # noqa: BLE001
        return v.UNKNOWN_ADK


def _warn(message: str, **fields: Any) -> None:
    try:
        logger.warn(message, **fields)
    except Exception:  # noqa: BLE001  logging never stops a turn
        pass


def setup_stamp(
    root: Any,
    core_modules: Sequence[Any],
    package_dir: Any = None,
    adk_version: Optional[str] = None,
) -> Optional[v.Manifest]:
    """Build and install the manifest when the stamp is on. Never raises.

    Off, it logs "Vizzy stamp off" and installs nothing. On, it builds the manifest, installs it
    and logs "Vizzy version" once with vz, core, code, the agents and the tools (hashes and
    names only), and any problems as a warning. If the manifest can't be built it logs one
    warning and stamps nothing.
    """
    global _manifest
    try:
        _manifest = None
        if not stamp_enabled():
            logger.info("Vizzy stamp off")
            return None
        errors: List[str] = []
        manifest = v.build_manifest(
            root,
            core_modules,
            adk_version if adk_version is not None else _adk_version(),
            package_dir if package_dir is not None else PACKAGE_DIR,
            errors=errors,
        )
        if manifest is None:
            _warn("Vizzy stamp off: its version could not be built", errors=errors)
            return None
        _manifest = manifest
        logger.info("Vizzy version", **manifest.log_fields())
        if manifest.problems:
            _warn("Vizzy version left parts out", problems=list(manifest.problems))
        return manifest
    except Exception as err:  # noqa: BLE001  Vizzy must start whatever happens here
        _manifest = None
        _warn("Vizzy stamp off: setting it up failed", error=type(err).__name__)
        return None


async def note_model_call(
    callback_context: "CallbackContext",
    llm_request: "LlmRequest",
) -> "Optional[LlmResponse]":
    """Keep the model this call sends to and the thinking setting it carries, for the stamp."""
    if _manifest is None:
        return None
    try:
        config = getattr(llm_request, "config", None)
        callback_context.state[CALL_KEY] = {
            "model": v.sanitise_model(getattr(llm_request, "model", None)),
            "think": v.think_of(getattr(config, "thinking_config", None)),
        }
    except Exception as err:  # noqa: BLE001
        _warn("Vizzy stamp: noting the model call failed", error=type(err).__name__)
    return None


def _called_tools(llm_response: Any) -> List[str]:
    content = getattr(llm_response, "content", None)
    names: List[str] = []
    for part in getattr(content, "parts", None) or []:
        call = getattr(part, "function_call", None)
        name = getattr(call, "name", None) if call is not None else None
        if isinstance(name, str) and name not in names:
            names.append(name)
    return names


async def stamp_model_response(
    callback_context: "CallbackContext",
    llm_response: "LlmResponse",
) -> "Optional[LlmResponse]":
    """Write the stamp into a finished model response's custom_metadata. Partial ones are left."""
    manifest = _manifest
    if manifest is None:
        return None
    try:
        if getattr(llm_response, "partial", None):
            return None
        state = getattr(callback_context, "state", None)
        call = state.get(CALL_KEY) if state is not None else None
        if isinstance(call, dict):
            model, think = call.get("model"), call.get("think")
        else:
            model, think = getattr(llm_response, "model_version", None), "other"
        pack, parts, new = _turn_inputs(callback_context, state)
        stamp = v.model_call_stamp(
            manifest,
            getattr(callback_context, "agent_name", None),
            model,
            think,
            _called_tools(llm_response),
            pack=pack,
            parts=parts,
        )
        if stamp is None:
            return None
        existing = getattr(llm_response, "custom_metadata", None)
        meta = dict(existing) if isinstance(existing, dict) else {}
        meta["vizzy"] = stamp
        llm_response.custom_metadata = meta
        if new and "pack" in stamp:
            # The pack's parts went with this stamp: later stamps in the turn name it alone.
            inv = getattr(callback_context, "invocation_id", None)
            state[ins.TEMP_PACKS] = ins.with_pack(state.get(ins.TEMP_PACKS), inv, stamp["pack"])
    except Exception as err:  # noqa: BLE001
        _warn("Vizzy stamp: stamping the response failed", error=type(err).__name__)
    return None


def _turn_inputs(callback_context: Any, state: Any) -> Tuple[Optional[str], Optional[List[str]], bool]:
    """(pack, parts, whether the pack is new in the turn) for this call: nothing unless this turn's
    envelope carried packEnv. The tokens are this turn's replies so far and the profile's part when
    its block is in use. Never raises: a failure logs one warning and stamps no pack."""
    try:
        if state is None:
            return None, None, False
        inv = getattr(callback_context, "invocation_id", None)
        env = ins.turn_pack_env(state.get(ins.TEMP_PACK_ENV), inv)
        if env is None:
            return None, None, False
        tokens = ins.turn_tokens(state.get(ins.TEMP_INPUTS), inv)
        profile = profile_part_for(state)
        if profile:
            tokens.append(profile)
        seen = ins.seen_packs(state.get(ins.TEMP_PACKS), inv)
        pack, parts = ins.stamp_inputs(env, tokens, seen)
        return pack, parts, pack not in seen
    except Exception as err:  # noqa: BLE001
        _warn("Vizzy stamp: reading the inputs failed", error=type(err).__name__)
        return None, None, False


async def collect_inputs(
    tool: "BaseTool",
    args: Dict[str, Any],
    tool_context: "ToolContext",
    tool_response: Any,
) -> Optional[Dict[str, Any]]:
    """Take `packPart` off a tool's reply, and note what the reply was for this turn's stamp.

    ADK calls it by keyword after each tool, and uses any dict it returns as the reply. So it
    returns a copy without `packPart` when the reply had one, whether or not the stamp is on, and
    None otherwise (the reply as it was, and None for transfer_to_agent's). With the stamp on and
    this turn's packEnv, it notes the reply's token: its part, or `t:<tool>#<h6>` for a dict reply
    with none. Never raises.
    """
    if not isinstance(tool_response, dict):
        return None
    has_part = ins.PACK_PART_KEY in tool_response
    reply = {k: val for k, val in tool_response.items() if k != ins.PACK_PART_KEY} if has_part else tool_response
    if _manifest is not None:
        try:
            state = tool_context.state
            inv = getattr(tool_context, "invocation_id", None)
            if ins.turn_pack_env(state.get(ins.TEMP_PACK_ENV), inv) is not None:
                part = tool_response.get(ins.PACK_PART_KEY)
                token = part if ins.is_h12(part) else ins.tool_token(getattr(tool, "name", None), reply)
                if token is not None:
                    call_id = getattr(tool_context, "function_call_id", None)
                    state[ins.TEMP_INPUTS] = ins.with_token(state.get(ins.TEMP_INPUTS), inv, call_id, token)
        except Exception as err:  # noqa: BLE001
            _warn("Vizzy stamp: noting a tool reply failed", error=type(err).__name__)
    return reply if has_part else None
