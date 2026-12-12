"""Vizzy's version: short hashes of what makes this Vizzy, built once when the engine starts.

The manifest holds 6 hex digit hashes, never words:

- core: the root's prompt and context texts (the core modules agent.py names);
- code: every shipped .py file in this package except tests/, so a change to a callback, a tool's
  body, a client or the wiring is a new version too;
- one hash per agent: the root's is core, and a sub-agent's covers its description, its
  instruction_builder.py and its prompts/instruction.py;
- one hash per tool: its name, its docstring and its parameters without tool_context, which is
  what the model reads of it;
- vz: one id over the ADK version, core, code, every agent and every tool.

model_call_stamp turns the manifest into the stamp one model response carries in
`custom_metadata["vizzy"]` (turn_stamp.py), the shape the app reads in src/lib/types/vizzyTrace.ts.
When the turn's envelope carried `packEnv` (the app's STAMP_INPUTS_ENABLED), the stamp also names
the pack of inputs in force at that call (`pack`, 12 hex) and, the first time a pack shows in the
turn, its part tokens (`parts`, at most STAMP_PARTS_MAX): harness/inputs.py works them out.

Pure and ADK free, so it is unit tested without ADK. build_manifest never raises: a part that
fails is recorded in `problems` and left out, and any other failure gives None.
"""

from __future__ import annotations

import hashlib
import importlib
import inspect
import re
from dataclasses import dataclass, field
from pathlib import Path
from types import ModuleType
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

# The stamp's own shape version. The app accepts only this one.
STAMP_SCHEMA = 1

# The shapes the app accepts (src/lib/types/vizzyTrace.ts); anything else is left out here.
HASH_RE = re.compile(r"^[0-9a-f]{6}$")
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
ADK_RE = re.compile(r"^[0-9][0-9A-Za-z.+_-]{0,31}$")
THINK = ("thinking", "fast", "default", "other")
STAMP_TOOLS_MAX = 32
# The inputs' shapes (harness/inputs.py keeps the same, and this file imports nothing of its own,
# so agents/evals can load it by file): a pack, a part token, and the most tokens a stamp names.
PACK_RE = re.compile(r"^[0-9a-f]{12}$")
PART_TOKEN_RE = re.compile(r"^(?:[0-9a-f]{12}|t:[a-z][a-z0-9_]{0,63}#[0-9a-f]{6})$")
STAMP_PARTS_MAX = 32

# The ADK version when it can't be read.
UNKNOWN_ADK = "0"

_SEP = b"\x1f"
_ADDRESS = re.compile(r" at 0x[0-9a-fA-F]+")


def hash6(*parts: Any) -> str:
    """A 6 hex digit hash of the parts, in order. Text is hashed as UTF-8 with CRLF as LF."""
    h = hashlib.sha256()
    for part in parts:
        data = part if isinstance(part, bytes) else str(part).encode("utf-8")
        h.update(data.replace(b"\r\n", b"\n"))
        h.update(_SEP)
    return h.hexdigest()[:6]


def _constants_text(module: Any) -> str:
    """The module's UPPERCASE str constants, sorted by name: what a prompt module holds."""
    names = sorted(k for k, v in vars(module).items() if isinstance(v, str) and k.upper() == k and any(c.isalpha() for c in k))
    return "\n".join(f"{k}={getattr(module, k)}" for k in names)


def source_text(module: Any) -> str:
    """The module's source as text, CRLF as LF. If the file can't be read, its sorted UPPERCASE
    str constants instead, so the prompt text still counts."""
    try:
        path = getattr(module, "__file__", None)
        if not isinstance(path, str) or not path:
            raise OSError("no source file")
        return Path(path).read_bytes().replace(b"\r\n", b"\n").decode("utf-8", errors="replace")
    except OSError:
        return _constants_text(module)


def code_files(package_dir: Any) -> List[str]:
    """Every .py file under the package, as sorted paths relative to it, without tests/,
    __pycache__ and hidden folders."""
    root = Path(package_dir)
    files = []
    for path in root.rglob("*.py"):
        rel = path.relative_to(root)
        parts = rel.parts
        if parts[0] == "tests" or "__pycache__" in parts or any(p.startswith(".") for p in parts[:-1]):
            continue
        files.append(rel.as_posix())
    return sorted(files)


def code_hash(package_dir: Any) -> str:
    """One hash over every shipped .py file: each path, then its bytes with CRLF as LF."""
    root = Path(package_dir)
    files = code_files(root)
    if not files:
        raise ValueError("no code files")
    h = hashlib.sha256()
    for rel in files:
        h.update(rel.encode("utf-8"))
        h.update(_SEP)
        h.update((root / rel).read_bytes().replace(b"\r\n", b"\n"))
        h.update(_SEP)
    return h.hexdigest()[:6]


def _tool_target(tool: Any) -> Tuple[Optional[str], Any]:
    """(the name the model sees, the function behind it) for a plain function or a FunctionTool."""
    func = getattr(tool, "func", None)
    if callable(func):
        name = getattr(tool, "name", None) or getattr(func, "__name__", None)
        return (name if isinstance(name, str) else None), func
    if callable(tool):
        name = getattr(tool, "__name__", None) or getattr(tool, "name", None)
        return (name if isinstance(name, str) else None), tool
    name = getattr(tool, "name", None)
    return (name if isinstance(name, str) else None), None


def signature_text(fn: Any) -> str:
    """The tool's parameters as text, without tool_context and the return type, and with no
    memory addresses, so it is the same in every process."""
    sig = inspect.signature(fn)
    params = [p for name, p in sig.parameters.items() if name != "tool_context"]
    text = str(sig.replace(parameters=params, return_annotation=inspect.Signature.empty))
    return _ADDRESS.sub("", text)


def tool_hash(fn: Any) -> str:
    """What the model reads of a tool: its name, its cleaned docstring and its parameters."""
    name, func = _tool_target(fn)
    if func is None or not name:
        raise TypeError("not a function tool")
    doc = getattr(fn, "description", None) if getattr(fn, "func", None) is not None else None
    if not isinstance(doc, str) or not doc:
        doc = func.__doc__ or ""
    return hash6("tool", name, inspect.cleandoc(doc), signature_text(func))


def agent_hash(name: str, description: str, modules: Sequence[Any], instruction: str = "") -> str:
    """A sub-agent's hash: its name, description, a plain instruction if it has one, and the
    source of the modules that build its instruction."""
    return hash6("agent", name, description or "", instruction or "", *[source_text(m) for m in modules])


def sub_agent_modules(agent: Any) -> Tuple[List[ModuleType], List[str]]:
    """The modules that build a sub-agent's instruction: the module of its instruction function
    (instruction_builder.py) and that package's prompts/instruction.py. Returns (modules,
    problems); a module that can't be found is a problem, never an error."""
    modules: List[ModuleType] = []
    problems: List[str] = []
    name = getattr(agent, "name", "?")
    instruction = getattr(agent, "instruction", None)
    if not callable(instruction):
        return modules, problems
    module = inspect.getmodule(instruction)
    if module is None:
        problems.append(f"agent {name}: its instruction module was not found")
        return modules, problems
    modules.append(module)
    package = module.__name__.rpartition(".")[0]
    if not package:
        problems.append(f"agent {name}: it has no prompts module")
        return modules, problems
    try:
        modules.append(importlib.import_module(f"{package}.prompts.instruction"))
    except ImportError:
        problems.append(f"agent {name}: it has no prompts module")
    return modules, problems


def think_of(thinking_config: Any) -> str:
    """The thinking setting a model call carries: budget -1 is thinking, 0 is fast, none is
    default and anything else other."""
    if thinking_config is None:
        return "default"
    if isinstance(thinking_config, Mapping):
        budget = thinking_config.get("thinking_budget", thinking_config.get("thinkingBudget"))
    else:
        budget = getattr(thinking_config, "thinking_budget", None)
    if isinstance(budget, bool) or not isinstance(budget, int):
        return "other"
    if budget == -1:
        return "thinking"
    if budget == 0:
        return "fast"
    return "other"


def sanitise_model(model: Any) -> str:
    """The model id as sent, cut to its last path part, or "other" when it isn't a plain id."""
    if not isinstance(model, str):
        return "other"
    m = model.strip().rpartition("/")[2]
    return m if MODEL_RE.match(m) else "other"


@dataclass(frozen=True)
class Manifest:
    """This Vizzy's version: hashes and names only."""

    vz: str
    core: str
    code: str
    agents: Dict[str, str]
    tools: Dict[str, str]
    adk: str
    problems: Tuple[str, ...] = field(default_factory=tuple)

    def log_fields(self) -> Dict[str, Any]:
        """What the engine logs once at start: hashes and names, never words."""
        return {
            "vz": self.vz,
            "core": self.core,
            "code": self.code,
            "adk": self.adk,
            "agents": dict(sorted(self.agents.items())),
            "tools": dict(sorted(self.tools.items())),
        }


def _walk(root: Any) -> Iterable[Any]:
    """The root, then every sub-agent below it, depth first."""
    seen = set()
    stack = [root]
    while stack:
        agent = stack.pop(0)
        if id(agent) in seen:
            continue
        seen.add(id(agent))
        yield agent
        stack[0:0] = list(getattr(agent, "sub_agents", None) or [])


def build_manifest(
    root: Any,
    core_modules: Sequence[Any],
    adk_version: Any,
    package_dir: Any,
    errors: Optional[List[str]] = None,
) -> Optional[Manifest]:
    """Build the manifest for this agent tree. Never raises.

    A tool whose parameters can't be read, a tool or agent name the app wouldn't accept, two
    different tools with one name, or a sub-agent with no prompts module is recorded in
    `problems` and left out. Any other failure returns None, with its kind added to `errors`.
    """
    try:
        problems: List[str] = []
        adk = adk_version if isinstance(adk_version, str) and ADK_RE.match(adk_version) else UNKNOWN_ADK
        if adk == UNKNOWN_ADK and adk_version != UNKNOWN_ADK:
            problems.append("the ADK version could not be read")
        core = hash6("core", *[source_text(m) for m in core_modules])
        code = code_hash(package_dir)

        agents: Dict[str, str] = {}
        tools: Dict[str, str] = {}
        for agent in _walk(root):
            name = getattr(agent, "name", None)
            if not isinstance(name, str) or not NAME_RE.match(name):
                problems.append("an agent has a name the app would not accept")
                continue
            if agent is root:
                agents[name] = core
            else:
                modules, found = sub_agent_modules(agent)
                problems.extend(found)
                instruction = getattr(agent, "instruction", None)
                agents[name] = agent_hash(
                    name,
                    getattr(agent, "description", "") or "",
                    modules,
                    instruction if isinstance(instruction, str) else "",
                )
            for tool in getattr(agent, "tools", None) or []:
                tool_name, _ = _tool_target(tool)
                if not tool_name or not NAME_RE.match(tool_name):
                    problems.append(f"agent {name}: a tool has a name the app would not accept")
                    continue
                try:
                    h = tool_hash(tool)
                except Exception as err:  # noqa: BLE001  one tool never stops the rest
                    problems.append(f"tool {tool_name}: its parameters could not be read ({type(err).__name__})")
                    continue
                if tool_name in tools and tools[tool_name] != h:
                    problems.append(f"tool {tool_name}: two different tools share this name")
                    continue
                tools[tool_name] = h

        vz = hash6(
            "vz",
            adk,
            core,
            code,
            *sorted(f"{n}#{h}" for n, h in agents.items()),
            *sorted(f"{n}#{h}" for n, h in tools.items()),
        )
        return Manifest(vz=vz, core=core, code=code, agents=agents, tools=tools, adk=adk, problems=tuple(problems))
    except Exception as err:  # noqa: BLE001  the engine must start whatever happens here
        if errors is not None:
            errors.append(type(err).__name__)
        return None


def model_call_stamp(
    manifest: Manifest,
    agent_name: Any,
    model: Any,
    think: Any,
    called_tools: Iterable[Any] = (),
    pack: Any = None,
    parts: Any = None,
) -> Optional[Dict[str, Any]]:
    """The stamp one model response carries, or None for an agent the manifest doesn't know.

    Only tools the manifest knows are named, at most STAMP_TOOLS_MAX, so a name the model made up
    is never sent. `pack` goes only when it is 12 hex, and `parts` only with it, when they are a
    list of at most STAMP_PARTS_MAX tokens the app accepts: anything else is left out whole, since
    parts that don't add up are of no use to the app.
    """
    if not isinstance(agent_name, str):
        return None
    agent = manifest.agents.get(agent_name)
    if not agent:
        return None
    stamp: Dict[str, Any] = {
        "s": STAMP_SCHEMA,
        "vz": manifest.vz,
        "core": manifest.core,
        "code": manifest.code,
        "agent": f"{agent_name}#{agent}",
        "model": sanitise_model(model),
        "think": think if think in THINK else "other",
        "adk": manifest.adk,
    }
    tools: Dict[str, str] = {}
    for name in called_tools:
        if len(tools) >= STAMP_TOOLS_MAX:
            break
        if isinstance(name, str) and name in manifest.tools:
            tools[name] = manifest.tools[name]
    if tools:
        stamp["tools"] = tools
    if isinstance(pack, str) and PACK_RE.fullmatch(pack):
        stamp["pack"] = pack
        if (
            isinstance(parts, (list, tuple))
            and 0 < len(parts) <= STAMP_PARTS_MAX
            and all(isinstance(t, str) and PART_TOKEN_RE.fullmatch(t) for t in parts)
        ):
            stamp["parts"] = list(parts)
    return stamp
