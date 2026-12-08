"""The target: Vizzy itself, imported from agents/root_agent in this process, as deployed.

- `load()` imports the package with Vizzy's stamp on (VIZZY_STAMP_ENABLED=true, set before the
  import, as the engine's settings do), so each model reply carries `custom_metadata["vizzy"]`.
  ROOT_AGENT_MODEL is read once at import (model_config.py), so a run is one process per model.
- `use_models()` gives every agent the model object the run uses: the real Gemini class with the
  run's credentials (`EvalGemini`) or a scripted one in tests. Nothing else in Vizzy changes.
- The rest reads what the checks and the judge need: tool names, each tool's first line, the
  instruction texts behind the number allow list, and the two guardrail lines.
"""

from __future__ import annotations

import inspect
import os
import sys
from functools import cached_property
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from . import paths

#: The root's guardrails, the only instruction lines the judge reads (prompts/system_instruction.py).
GUARDRAIL_STARTS = ("- **Stay in scope.**", "- **Don't fabricate.**")


def load(model: Optional[str] = None) -> Any:
    """Import Vizzy's package with the stamp on; returns the agent module."""
    if model:
        os.environ["ROOT_AGENT_MODEL"] = model
    os.environ["VIZZY_STAMP_ENABLED"] = "true"
    if str(paths.AGENTS) not in sys.path:
        sys.path.insert(0, str(paths.AGENTS))
    from root_agent import agent as agent_module  # noqa: WPS433  imported here, after the settings
    from root_agent.harness import turn_stamp

    if turn_stamp.current_manifest() is None:
        # Imported before this run asked for stamps (a test process): build the manifest now.
        turn_stamp.setup_stamp(agent_module.root_agent, core_modules=agent_module.STAMP_CORE_MODULES)
    return agent_module


def agents(root: Any) -> List[Any]:
    """The root, then every sub-agent below it, depth first."""
    out, stack = [], [root]
    while stack:
        agent = stack.pop(0)
        out.append(agent)
        stack[0:0] = list(getattr(agent, "sub_agents", None) or [])
    return out


def _tool_name_and_doc(tool: Any) -> Tuple[Optional[str], str]:
    func = getattr(tool, "func", None)
    if callable(func):
        return getattr(tool, "name", None) or func.__name__, getattr(tool, "description", None) or func.__doc__ or ""
    if callable(tool):
        return getattr(tool, "__name__", None), tool.__doc__ or ""
    return getattr(tool, "name", None), getattr(tool, "description", "") or ""


def tools_by_agent(root: Any) -> Dict[str, List[Tuple[str, str]]]:
    """Each agent's tools as (name, first line of its docstring)."""
    out: Dict[str, List[Tuple[str, str]]] = {}
    for agent in agents(root):
        rows = []
        for tool in getattr(agent, "tools", None) or []:
            name, doc = _tool_name_and_doc(tool)
            if name:
                first = (inspect.cleandoc(doc).splitlines() or [""])[0].strip()
                rows.append((name, first))
        out[agent.name] = rows
    return out


def tool_names(root: Any) -> set:
    return {name for rows in tools_by_agent(root).values() for name, _ in rows}


def _constants(module: Any) -> List[str]:
    return [v for k, v in sorted(vars(module).items()) if isinstance(v, str) and k.isupper()]


def instruction_texts(root: Any, with_tools: bool = True) -> List[str]:
    """The texts Vizzy reads as instructions: the root's prompt and context modules' constants,
    each sub-agent's prompts module and, unless `with_tools` is false, every tool's docstring."""
    import importlib

    texts: List[str] = []
    agent_module = sys.modules.get("root_agent.agent")
    for module in getattr(agent_module, "STAMP_CORE_MODULES", ()) or ():
        texts.extend(_constants(module))
    for agent in agents(root)[1:]:
        builder = inspect.getmodule(getattr(agent, "instruction", None))
        if builder is not None:
            texts.extend(_constants(builder))
            package = builder.__name__.rpartition(".")[0]
            try:
                texts.extend(_constants(importlib.import_module(f"{package}.prompts.instruction")))
            except ImportError:
                pass
        if isinstance(getattr(agent, "instruction", None), str):
            texts.append(agent.instruction)
    if with_tools:
        for agent in agents(root):
            for tool in getattr(agent, "tools", None) or []:
                texts.append(_tool_name_and_doc(tool)[1])
    return [t for t in texts if t]


def guardrail_lines() -> List[str]:
    from root_agent.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION

    lines = [line.strip() for line in ROOT_SYSTEM_INSTRUCTION.splitlines()]
    found = [line for line in lines if line.startswith(GUARDRAIL_STARTS)]
    if len(found) != len(GUARDRAIL_STARTS):
        raise RuntimeError("the root instruction's guardrail lines moved: update yg_eval/vizzy.py GUARDRAIL_STARTS")
    return found


def use_models(root: Any, make: Callable[[str, str], Any]) -> Dict[str, Any]:
    """Give each agent `make(agent name, model name)`; returns the models it had, to put back."""
    before = {}
    for agent in agents(root):
        before[agent.name] = agent.model
        name = agent.model if isinstance(agent.model, str) else getattr(agent.model, "model", "")
        agent.model = make(agent.name, name)
    return before


def restore_models(root: Any, before: Dict[str, Any]) -> None:
    for agent in agents(root):
        if agent.name in before:
            agent.model = before[agent.name]


def eval_gemini(model: str, access_token: Optional[str], project: Optional[str], location: Optional[str]) -> Any:
    """ADK's Gemini class with the run's own credentials: an access token the wrapper made (Vertex
    AI on the named project), or none (the Gemini API key in the child's environment)."""
    from google.adk.models import Gemini
    from google.genai import Client, types

    class EvalGemini(Gemini):
        @cached_property
        def api_client(self) -> Client:  # type: ignore[override]
            http = types.HttpOptions(headers=self._tracking_headers(), retry_options=self.retry_options)
            if access_token:
                from google.oauth2.credentials import Credentials

                return Client(
                    vertexai=True,
                    project=project,
                    location=location or "global",
                    credentials=Credentials(token=access_token),
                    http_options=http,
                )
            return Client(http_options=http)

    return EvalGemini(model=model)


def manifest_fields() -> Dict[str, str]:
    """This Vizzy's version from its stamp manifest: code, core, vz and adk."""
    from root_agent.harness import turn_stamp

    m = turn_stamp.current_manifest()
    if m is None:
        return {}
    return {"code": m.code, "core": m.core, "vz": m.vz, "adk": m.adk}


def iter_tool_rows(rows: Iterable[Tuple[str, str]]) -> List[Dict[str, str]]:
    return [{"name": n, "description": d} for n, d in rows]
