"""Vizzy's version manifest and stamp (harness/version.py). Pure: no ADK.

A fake agent package is written to a temp folder, so each test can edit one file and see which
hashes move.
"""

from __future__ import annotations

import importlib
import json
import re
import sys
import types
import uuid
from pathlib import Path

import pytest

from root_agent_pkg.harness import version as v

TOOLS_SRC = '''\
def get_thing(tool_context, count: int = 1) -> dict:
    """Read one thing for the brand."""
    return {}


def draft_thing(tool_context, brief: str) -> dict:
    """Draft a thing a person saves."""
    return {}
'''

FILES = {
    "__init__.py": "",
    "agent.py": "WIRING = 'root'\n",
    "prompts/__init__.py": "",
    "prompts/system_instruction.py": 'ROOT_TEXT = """You help Hearth Bakery plan its week."""\n',
    "callbacks/__init__.py": "",
    "callbacks/mode.py": "def apply(x):\n    return x\n",
    "tools/__init__.py": "",
    "tools/things.py": TOOLS_SRC,
    "tools/things_client.py": "def fetch():\n    return {}\n",
    "sub_agents/__init__.py": "",
    "sub_agents/helper/__init__.py": "",
    "sub_agents/helper/instruction_builder.py": (
        "from .prompts.instruction import HELPER_TEXT\n\n\ndef build_helper_instruction(ctx):\n    return HELPER_TEXT\n"
    ),
    "sub_agents/helper/prompts/__init__.py": "",
    "sub_agents/helper/prompts/instruction.py": 'HELPER_TEXT = "You draft journeys for Lumen."\n',
    "tests/__init__.py": "",
    "tests/test_things.py": "def test_thing():\n    assert True\n",
}


class FakePackage:
    """A fake agent package on disk, imported under its own unique name."""

    def __init__(self, base: Path):
        self.name = f"vzfake_{uuid.uuid4().hex[:10]}"
        self.dir = base / self.name
        self.helper_description = "Helper: drafts journeys."
        self.adk = "2.2.0"
        for rel, text in FILES.items():
            path = self.dir / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)

    def module(self, dotted: str):
        return importlib.import_module(f"{self.name}.{dotted}")

    def edit(self, rel: str, old: str, new: str) -> None:
        path = self.dir / rel
        text = path.read_text()
        assert old in text
        path.write_text(text.replace(old, new))
        dotted = f"{self.name}." + rel[:-3].replace("/", ".")
        if dotted in sys.modules:
            importlib.reload(sys.modules[dotted])

    def tree(self):
        things = self.module("tools.things")
        builder = self.module("sub_agents.helper.instruction_builder")
        helper = types.SimpleNamespace(
            name="helper_agent",
            description=self.helper_description,
            instruction=builder.build_helper_instruction,
            tools=[things.draft_thing],
            sub_agents=[],
        )
        return types.SimpleNamespace(
            name="root_x",
            description="The root.",
            instruction=lambda ctx: "",
            tools=[things.get_thing],
            sub_agents=[helper],
        )

    def build(self, root=None):
        manifest = v.build_manifest(root or self.tree(), [self.module("prompts.system_instruction")], self.adk, self.dir)
        assert manifest is not None
        return manifest


@pytest.fixture
def pkg(tmp_path, monkeypatch):
    # No .pyc files, so a reload always reads the edited source.
    monkeypatch.setattr(sys, "dont_write_bytecode", True)
    monkeypatch.syspath_prepend(str(tmp_path))
    fake = FakePackage(tmp_path)
    yield fake
    for name in [m for m in sys.modules if m == fake.name or m.startswith(fake.name + ".")]:
        del sys.modules[name]


def changed(a: v.Manifest, b: v.Manifest) -> set:
    out = {k for k in ("vz", "core", "code", "adk") if getattr(a, k) != getattr(b, k)}
    out |= {f"agent:{n}" for n in set(a.agents) | set(b.agents) if a.agents.get(n) != b.agents.get(n)}
    out |= {f"tool:{n}" for n in set(a.tools) | set(b.tools) if a.tools.get(n) != b.tools.get(n)}
    return out


# ----- hashes -----


def test_hash6_is_six_hex_digits_and_stable():
    h = v.hash6("core", "You help.")
    assert re.fullmatch(r"[0-9a-f]{6}", h)
    assert v.hash6("core", "You help.") == h
    assert v.hash6("core", "You help!") != h
    # The parts are kept apart: ("ab", "c") is not ("a", "bc").
    assert v.hash6("ab", "c") != v.hash6("a", "bc")


def test_crlf_and_lf_hash_the_same(tmp_path):
    assert v.hash6("a\r\nb") == v.hash6("a\nb") == v.hash6(b"a\r\nb")
    lf, crlf = tmp_path / "lf", tmp_path / "crlf"
    for folder, text in ((lf, b"X = 1\nY = 2\n"), (crlf, b"X = 1\r\nY = 2\r\n")):
        folder.mkdir()
        (folder / "a.py").write_bytes(text)
    assert v.code_hash(lf) == v.code_hash(crlf)
    mod = types.ModuleType("crlf_mod")
    mod.__file__ = str(crlf / "a.py")
    assert v.source_text(mod) == "X = 1\nY = 2\n"


def test_the_manifest_names_every_agent_and_tool(pkg):
    m = pkg.build()
    assert set(m.agents) == {"root_x", "helper_agent"}
    assert set(m.tools) == {"get_thing", "draft_thing"}
    # The root's hash is core.
    assert m.agents["root_x"] == m.core
    for h in [m.vz, m.core, m.code, *m.agents.values(), *m.tools.values()]:
        assert v.HASH_RE.match(h)
    assert m.adk == "2.2.0" and m.problems == ()
    # Built twice, it is the same.
    assert pkg.build() == m


# ----- what each edit moves -----


def test_a_docstring_typo_moves_only_that_tool_code_and_vz(pkg):
    before = pkg.build()
    pkg.edit("tools/things.py", "Read one thing", "Reads one thing")
    assert changed(before, pkg.build()) == {"tool:get_thing", "code", "vz"}


def test_a_tool_parameter_change_moves_only_that_tool_code_and_vz(pkg):
    before = pkg.build()
    pkg.edit("tools/things.py", "count: int = 1", "count: int = 2")
    assert changed(before, pkg.build()) == {"tool:get_thing", "code", "vz"}


def test_a_sub_agent_description_edit_moves_only_that_agent_and_vz(pkg):
    before = pkg.build()
    pkg.helper_description = "Helper: drafts journeys and invites."
    assert changed(before, pkg.build()) == {"agent:helper_agent", "vz"}


def test_a_sub_agent_prompt_edit_moves_that_agent_code_and_vz(pkg):
    before = pkg.build()
    pkg.edit("sub_agents/helper/prompts/instruction.py", "for Lumen", "for Lumen and Acme")
    assert changed(before, pkg.build()) == {"agent:helper_agent", "code", "vz"}


def test_a_core_text_change_moves_core_the_root_code_and_vz(pkg):
    before = pkg.build()
    pkg.edit("prompts/system_instruction.py", "plan its week", "plan its month")
    assert changed(before, pkg.build()) == {"core", "agent:root_x", "code", "vz"}


@pytest.mark.parametrize("rel,old,new", [
    ("callbacks/mode.py", "return x", "return x  # same"),
    ("tools/things_client.py", "return {}", "return {'ok': True}"),
    ("agent.py", "'root'", "'root wiring'"),
])
def test_a_callback_client_or_wiring_edit_moves_only_code_and_vz(pkg, rel, old, new):
    before = pkg.build()
    pkg.edit(rel, old, new)
    assert changed(before, pkg.build()) == {"code", "vz"}


def test_a_tests_edit_moves_nothing(pkg):
    before = pkg.build()
    pkg.edit("tests/test_things.py", "assert True", "assert 1 == 1")
    (pkg.dir / "tests" / "test_more.py").write_text("X = 1\n")
    (pkg.dir / "__pycache__").mkdir(exist_ok=True)
    (pkg.dir / "__pycache__" / "stray.py").write_text("X = 1\n")
    assert changed(before, pkg.build()) == set()


def test_an_adk_upgrade_moves_adk_and_vz(pkg):
    before = pkg.build()
    pkg.adk = "2.3.0"
    assert changed(before, pkg.build()) == {"adk", "vz"}


def test_code_files_leave_out_tests_and_caches(pkg):
    files = v.code_files(pkg.dir)
    assert "tools/things_client.py" in files and "agent.py" in files
    assert not any(f.startswith("tests/") or "__pycache__" in f for f in files)
    assert files == sorted(files)


# ----- tools -----


def test_tool_context_is_left_out_of_the_signature(pkg):
    things = pkg.module("tools.things")
    assert v.signature_text(things.get_thing) == "(count: int = 1)"
    assert "tool_context" not in v.signature_text(things.draft_thing)


def test_a_default_object_never_puts_an_address_in_the_signature():
    marker = object()

    def tool(tool_context, x=marker):
        """Doc."""

    assert " at 0x" not in v.signature_text(tool)


def test_a_function_tool_object_hashes_like_its_function(pkg):
    things = pkg.module("tools.things")
    wrapped = types.SimpleNamespace(name="get_thing", func=things.get_thing, description=things.get_thing.__doc__)
    assert v.tool_hash(wrapped) == v.tool_hash(things.get_thing)


# ----- never raises -----


def test_a_source_read_failure_falls_back_to_the_constants(tmp_path):
    mod = types.ModuleType("gone")
    mod.__file__ = str(tmp_path / "missing.py")
    mod.PROMPT_TEXT = "You help."
    mod.OTHER = "Be brief."
    mod.lower_name = "not a constant"
    mod.LIMIT = 3
    assert v.source_text(mod) == "OTHER=Be brief.\nPROMPT_TEXT=You help."
    bare = types.ModuleType("bare")
    bare.TEXT = "Hi."
    assert v.source_text(bare) == "TEXT=Hi."


def test_a_bad_tool_a_missing_prompts_module_and_a_duplicate_name_are_problems(pkg):
    (pkg.dir / "sub_agents" / "bare").mkdir()
    (pkg.dir / "sub_agents" / "bare" / "__init__.py").write_text("")
    (pkg.dir / "sub_agents" / "bare" / "instruction_builder.py").write_text("def build(ctx):\n    return 'x'\n")
    bare_builder = pkg.module("sub_agents.bare.instruction_builder")

    def broken(tool_context):
        """Doc."""

    broken.__signature__ = 42

    def get_thing(tool_context):
        """Another tool that took a name already used."""

    root = pkg.tree()
    root.tools.append(broken)
    bare = types.SimpleNamespace(name="bare_agent", description="Bare.", instruction=bare_builder.build, tools=[get_thing], sub_agents=[])
    root.sub_agents.append(bare)
    # The same tool on two agents is fine.
    root.sub_agents[0].tools.append(root.tools[0])

    m = pkg.build(root)
    joined = " | ".join(m.problems)
    assert "tool broken: its parameters could not be read" in joined
    assert "agent bare_agent: it has no prompts module" in joined
    assert "tool get_thing: two different tools share this name" in joined
    assert len(m.problems) == 3
    assert "broken" not in m.tools
    # The first get_thing is kept, and the bare agent still has its hash.
    assert m.tools["get_thing"] == pkg.build().tools["get_thing"]
    assert v.HASH_RE.match(m.agents["bare_agent"])


def test_names_the_app_would_not_accept_are_problems(pkg):
    root = pkg.tree()

    def Bad_Name(tool_context):
        """Doc."""

    root.tools.append(Bad_Name)
    root.sub_agents.append(types.SimpleNamespace(name="Helper Two", description="", instruction="Be brief.", tools=[], sub_agents=[]))
    m = pkg.build(root)
    assert "Bad_Name" not in m.tools and "Helper Two" not in m.agents
    assert len(m.problems) == 2


def test_a_plain_instruction_counts_in_the_agent_hash(pkg):
    root = pkg.tree()
    root.sub_agents.append(types.SimpleNamespace(name="plain_agent", description="", instruction="Be brief.", tools=[], sub_agents=[]))
    first = pkg.build(root).agents["plain_agent"]
    root.sub_agents[-1].instruction = "Be very brief."
    assert pkg.build(root).agents["plain_agent"] != first


def test_an_exception_inside_a_part_gives_none(pkg, monkeypatch):
    errors: list = []

    def boom(package_dir):
        raise RuntimeError("no")

    monkeypatch.setattr(v, "code_hash", boom)
    assert v.build_manifest(pkg.tree(), [pkg.module("prompts.system_instruction")], "2.2.0", pkg.dir, errors=errors) is None
    assert errors == ["RuntimeError"]


def test_a_broken_tree_or_an_empty_folder_gives_none(pkg, tmp_path):
    class Broken:
        name = "root_x"
        tools: list = []

        @property
        def sub_agents(self):
            raise ValueError("no")

    core = [pkg.module("prompts.system_instruction")]
    assert v.build_manifest(Broken(), core, "2.2.0", pkg.dir) is None
    empty = tmp_path / "empty"
    empty.mkdir()
    assert v.build_manifest(pkg.tree(), core, "2.2.0", empty) is None


def test_an_unreadable_adk_version_is_a_problem_not_an_error(pkg):
    pkg.adk = None
    m = pkg.build()
    assert m.adk == v.UNKNOWN_ADK
    assert m.problems == ("the ADK version could not be read",)


# ----- the stamp -----


def test_model_and_think_never_move_vz(pkg):
    m = pkg.build()
    a = v.model_call_stamp(m, "root_x", "gemini-3.8-flash", "thinking")
    b = v.model_call_stamp(m, "root_x", "gemini-3.1-pro", "fast")
    assert (a["vz"], a["core"], a["code"]) == (b["vz"], b["core"], b["code"]) == (m.vz, m.core, m.code)


def test_the_stamp_names_only_known_tools_and_cleans_the_model(pkg):
    m = pkg.build()
    stamp = v.model_call_stamp(
        m,
        "helper_agent",
        "projects/p/locations/global/publishers/google/models/gemini-3.8-flash",
        "fast",
        ["draft_thing", "made_up_tool", 7, "draft_thing"],
    )
    assert stamp == {
        "s": 1,
        "vz": m.vz,
        "core": m.core,
        "code": m.code,
        "agent": f"helper_agent#{m.agents['helper_agent']}",
        "model": "gemini-3.8-flash",
        "think": "fast",
        "adk": "2.2.0",
        "tools": {"draft_thing": m.tools["draft_thing"]},
    }
    # No tools called: no tools key.
    assert "tools" not in v.model_call_stamp(m, "root_x", "gemini-3.8-flash", "default")
    # A model that isn't a plain id, and a think outside the list.
    odd = v.model_call_stamp(m, "root_x", "a model with spaces", "deep")
    assert odd["model"] == "other" and odd["think"] == "other"
    assert v.model_call_stamp(m, "root_x", "x" * 200, "fast")["model"] == "other"
    assert v.model_call_stamp(m, "root_x", None, "fast")["model"] == "other"
    # An agent the manifest doesn't know is never stamped.
    assert v.model_call_stamp(m, "someone_else", "gemini-3.8-flash", "fast") is None
    assert v.model_call_stamp(m, None, "gemini-3.8-flash", "fast") is None


def test_the_stamp_stays_small(pkg):
    names = [
        "get_connected_numbers",
        "get_number_suggestions",
        "read_connected_live",
        "get_brand_context",
        "get_content_strategy",
        "get_settings_history",
        "suggest_business_fact",
        "draft_work_decision",
    ]
    m = pkg.build()
    big = v.Manifest(
        vz=m.vz, core=m.core, code=m.code, agents={"lifecycle_ops_agent": "9c1d2e"},
        tools={n: "abcdef" for n in names}, adk="2.2.0",
    )
    stamp = v.model_call_stamp(big, "lifecycle_ops_agent", "gemini-3.8-flash", "thinking", names)
    assert len(stamp["tools"]) == 8
    assert len(json.dumps(stamp).encode()) < 512
    many = v.Manifest(vz=m.vz, core=m.core, code=m.code, agents={"root_x": m.core}, tools={f"tool_{i}": "abcdef" for i in range(40)}, adk="2.2.0")
    assert len(v.model_call_stamp(many, "root_x", "m1", "fast", [f"tool_{i}" for i in range(40)])["tools"]) == v.STAMP_TOOLS_MAX


def test_a_pack_and_its_parts_go_only_in_the_shapes_the_app_accepts(pkg):
    m = pkg.build()
    plain = v.model_call_stamp(m, "root_x", "gemini-3.8-flash", "fast")
    tokens = ["0a1b2c3d4e5f", "t:get_usage#4e5f6a"]
    stamp = v.model_call_stamp(m, "root_x", "gemini-3.8-flash", "fast", pack="1f2e3d4c5b6a", parts=tokens)
    assert stamp == {**plain, "pack": "1f2e3d4c5b6a", "parts": tokens}
    # No pack: the stamp is as it was, parts or not.
    assert v.model_call_stamp(m, "root_x", "gemini-3.8-flash", "fast", parts=tokens) == plain
    for bad in ("abcdef", "1F2E3D4C5B6A", "1f2e3d4c5b6a\n", 12, ""):
        assert v.model_call_stamp(m, "root_x", "gemini-3.8-flash", "fast", pack=bad, parts=tokens) == plain, bad
    # Parts that the app wouldn't accept are left out whole, and the pack still goes.
    for bad_parts in ([], ["t:Bad#4e5f6a"], ["0a1b2c3d4e5f", 7], "0a1b2c3d4e5f", [f"{i:012x}" for i in range(33)]):
        odd = v.model_call_stamp(m, "root_x", "gemini-3.8-flash", "fast", pack="1f2e3d4c5b6a", parts=bad_parts)
        assert odd == {**plain, "pack": "1f2e3d4c5b6a"}, bad_parts


def test_a_stamp_with_32_long_parts_stays_under_3_kb(pkg):
    m = pkg.build()
    parts = [f"t:{'x' * 60}_{i:03d}#abcdef" for i in range(v.STAMP_PARTS_MAX)]
    assert all(v.PART_TOKEN_RE.fullmatch(t) for t in parts)
    stamp = v.model_call_stamp(m, "root_x", "gemini-3.8-flash", "thinking", pack="1f2e3d4c5b6a", parts=parts)
    assert stamp["parts"] == parts
    assert len(json.dumps(stamp).encode()) < 3 * 1024


@pytest.mark.parametrize("config,think", [
    (None, "default"),
    (types.SimpleNamespace(thinking_budget=0), "fast"),
    (types.SimpleNamespace(thinking_budget=-1), "thinking"),
    (types.SimpleNamespace(thinking_budget=1024), "other"),
    (types.SimpleNamespace(thinking_budget=None), "other"),
    (types.SimpleNamespace(thinking_budget=True), "other"),
    ({"thinking_budget": 0}, "fast"),
    ({"thinkingBudget": -1}, "thinking"),
])
def test_think_of(config, think):
    assert v.think_of(config) == think


def test_the_shapes_match_the_app(pytestconfig):
    # The app reads the stamp only through its closed schema (src/lib/types/vizzyTrace.ts).
    ts_file = Path(__file__).resolve().parents[3] / "src" / "lib" / "types" / "vizzyTrace.ts"
    if not ts_file.exists():
        pytest.skip("the app's source is not beside this package")
    text = ts_file.read_text()

    def ts_regex(name: str) -> str:
        found = re.search(rf"export const {name} = /(.+)/;", text)
        assert found, name
        return found.group(1)

    for name in ("HASH_RE", "NAME_RE", "MODEL_RE", "ADK_RE", "PACK_RE", "PART_TOKEN_RE"):
        assert getattr(v, name).pattern == ts_regex(name), name
    think = re.search(r"export const THINK = \[(.+?)\] as const;", text)
    assert think and tuple(re.findall(r'"([a-z]+)"', think.group(1))) == v.THINK
    assert re.search(rf"export const STAMP_TOOLS_MAX = {v.STAMP_TOOLS_MAX};", text)
    assert re.search(rf"export const STAMP_PARTS_MAX = {v.STAMP_PARTS_MAX};", text)
    assert re.search(rf"s: z\.literal\({v.STAMP_SCHEMA}\)", text)
