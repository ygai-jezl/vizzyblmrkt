"""The inputs on Vizzy's side (harness/inputs.py, collect_inputs and the stamp's pack and parts).

- The hashes and the envelope's refs equal the app's on the shared examples
  (tests/data/inputs.golden.json, tested by src/lib/agents/inputs.test.ts too).
- collect_inputs takes packPart off a reply whether or not the stamp is on, returns None for a reply
  without one, and notes a token only for this turn's packEnv.
- Through ADK's real runner with a scripted model: two tools in one response that finish out of
  order both reach the stamp's parts; the model never reads packPart and the saved session never
  holds it; a turn without packEnv stamps no pack, whatever an earlier turn left in state.
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import re
import sys
import types
from pathlib import Path

import pytest

from root_agent_pkg.callbacks import business_profile as bp_cb
from root_agent_pkg.callbacks.context_envelope import apply_context_envelope
from root_agent_pkg.context import business_profile as bpc
from root_agent_pkg.harness import inputs as ins
from root_agent_pkg.harness import turn_stamp as ts
from root_agent_pkg.harness import version as v

GOLDEN = json.loads((Path(__file__).parent / "data" / "inputs.golden.json").read_text(encoding="utf-8"))
HARNESS = Path(__file__).resolve().parent.parent / "harness"
APP_SRC = Path(__file__).resolve().parents[3] / "src" / "lib"

ENV = "1f2e3d4c5b6a"
PART_A = "0a1b2c3d4e5f"
PART_B = "9a8b7c6d5e4f"
PROFILE_PART = "abcdefabcdef"


# ----- the shared examples -----


@pytest.mark.parametrize("x", GOLDEN["refs"], ids=lambda x: x["name"])
def test_a_ref_is_the_apps(x):
    assert ins.input_ref(x["kind"], x["id"], x["ver"]) == x["ref"]


@pytest.mark.parametrize("x", GOLDEN["envelopes"], ids=lambda x: x["name"])
def test_an_envelopes_refs_and_part_are_the_apps(x):
    refs = ins.envelope_refs(x["payload"], x["mode"])
    assert refs == x["refs"]
    assert ins.part_hash(refs) == x["part"]
    assert ins.part_of(refs)[1] == x["part"]


@pytest.mark.parametrize("x", GOLDEN["parts"], ids=lambda x: x["name"])
def test_a_part_is_the_apps(x):
    assert ins.part_hash(x["refs"]) == x["part"]


@pytest.mark.parametrize("x", GOLDEN["packs"], ids=lambda x: x["name"])
def test_a_pack_is_the_apps(x):
    assert ins.pack_hash(x["env"], x["tokens"]) == x["pack"]


def test_the_examples_are_the_shape_this_side_reads():
    assert GOLDEN["s"] == 1
    assert {"refs", "envelopes", "parts", "packs"} <= set(GOLDEN)
    for section in ("refs", "envelopes", "parts", "packs"):
        assert GOLDEN[section], section


def test_the_kinds_and_shapes_match_the_app_and_the_stamp():
    assert ins.PART_RE.pattern == v.PACK_RE.pattern
    assert ins.PART_TOKEN_RE.pattern == v.PART_TOKEN_RE.pattern
    assert ins.PARTS_MAX == v.STAMP_PARTS_MAX
    assert ins.TOOL_NAME_RE.pattern == v.NAME_RE.pattern
    inputs_ts = APP_SRC / "agents" / "inputs.ts"
    if not inputs_ts.exists():
        pytest.skip("the app's source is not beside this package")
    text = inputs_ts.read_text(encoding="utf-8")
    block = re.search(r"export const INPUT_KINDS = \{(.+?)\n\} as const;", text, re.S)
    assert block
    assert tuple(re.findall(r"^  ([a-z]+): ", block.group(1), re.M)) == ins.INPUT_KINDS
    assert re.search(rf"refs: {ins.PART_REFS_MAX},", text) and re.search(rf"refChars: {ins.REF_CHARS},", text)


def test_a_part_keeps_its_reply_hash_and_at_most_200_refs():
    refs = [f"bf:bf_{i:04d}" for i in range(250)] + ["r:5d41402abc4b", "nope:1", "bf:has space", 7, None]
    kept, part, over = ins.part_of(refs)
    assert len(kept) == ins.PART_REFS_MAX and "r:5d41402abc4b" in kept
    assert over == 51 and part == ins.part_hash(kept)


@pytest.mark.parametrize("name", ["inputs.py", "version.py"])
def test_loads_by_file_on_its_own(name, monkeypatch):
    # agents/evals loads version.py by file with no package (yg_eval/hashes.py), and a later runner
    # change loads inputs.py the same way: neither may import anything relative.
    path = HARNESS / name
    assert not re.search(r"^\s*from \.", path.read_text(encoding="utf-8"), re.M)
    spec = importlib.util.spec_from_file_location(f"alone_{name[:-3]}", path)
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)
    assert module.__name__ == f"alone_{name[:-3]}"


def test_a_tool_token_hashes_the_reply_without_its_part_and_in_any_key_order():
    a = ins.tool_token("get_usage", {"status": "success", "used": 3, "packPart": PART_A})
    b = ins.tool_token("get_usage", {"used": 3, "status": "success"})
    assert a == b and re.fullmatch(r"t:get_usage#[0-9a-f]{6}", a)
    assert ins.tool_token("get_usage", {"used": 4, "status": "success"}) != a
    assert ins.tool_token("Bad Name", {}) is None
    assert ins.tool_token("get_usage", None) is None and ins.tool_token("get_usage", "text") is None


def test_a_block_token_hashes_the_words_and_names_only_what_the_app_accepts():
    token = ins.block_token(ins.PROFILE_BLOCK_NAME, "What the brand told Vizzy")
    assert re.fullmatch(r"t:profile_block#[0-9a-f]{6}", token) and ins.PART_TOKEN_RE.fullmatch(token)
    assert ins.block_token(ins.PROFILE_BLOCK_NAME, "What the brand told Vizzy, changed") != token
    assert ins.block_token("Bad Name", "words") is None
    assert ins.block_token(ins.PROFILE_BLOCK_NAME, "") is None and ins.block_token(ins.PROFILE_BLOCK_NAME, None) is None


def test_parts_go_once_a_turn_and_only_up_to_32():
    pack, parts = ins.stamp_inputs(ENV, [PART_B, PART_A, PART_A, "not a token"], [])
    assert parts == [PART_A, PART_B] and pack == ins.pack_hash(ENV, [PART_A, PART_B])
    assert ins.stamp_inputs(ENV, [PART_A, PART_B], [pack]) == (pack, None)
    # Nothing read yet: the pack is the envelope's alone, with no parts to send.
    assert ins.stamp_inputs(ENV, [], []) == (ins.pack_hash(ENV, []), None)
    many = [f"{i:012x}" for i in range(33)]
    big, none = ins.stamp_inputs(ENV, many, [])
    assert none is None and big == ins.pack_hash(ENV, many)
    assert len(ins.stamp_inputs(ENV, many[:32], [])[1]) == 32


# ----- collect_inputs, with fake contexts -----


class Log:
    def __init__(self):
        self.lines = []

    def info(self, message, **fields):
        self.lines.append(("info", message, fields))

    def warn(self, message, **fields):
        self.lines.append(("warn", message, fields))


def _tree():
    core = types.ModuleType("fake_core")
    core.ROOT_TEXT = "You help Hearth Bakery."
    root = types.SimpleNamespace(name="root_x", description="The root.", instruction="Be brief.", tools=[], sub_agents=[])
    return root, [core]


@pytest.fixture
def log(monkeypatch):
    monkeypatch.setattr(ts, "_manifest", None)
    out = Log()
    monkeypatch.setattr(ts, "logger", out)
    bpc.cache_clear()
    bp_cb.parts_clear()
    yield out
    bpc.cache_clear()
    bp_cb.parts_clear()


@pytest.fixture
def stamp_on(monkeypatch, log):
    monkeypatch.setenv("VIZZY_STAMP_ENABLED", "true")
    root, core = _tree()
    manifest = ts.setup_stamp(root, core, adk_version="2.2.0")
    assert manifest is not None
    return manifest


def _tool(name="get_brand_notes"):
    return types.SimpleNamespace(name=name)


def _tool_ctx(state, inv="inv_1", call="call_1"):
    return types.SimpleNamespace(state=state, invocation_id=inv, function_call_id=call)


def _collect(state, reply, name="get_brand_notes", inv="inv_1", call="call_1"):
    return asyncio.run(ts.collect_inputs(tool=_tool(name), args={}, tool_context=_tool_ctx(state, inv, call), tool_response=reply))


def test_packpart_comes_off_whether_or_not_the_stamp_is_on(log):
    reply = {"status": "success", "notes": [], "packPart": PART_A}
    state = {ins.TEMP_PACK_ENV: {"inv_1": ENV}}
    out = _collect(state, reply)
    assert out == {"status": "success", "notes": []}
    assert reply["packPart"] == PART_A  # the tool's own dict is left as it was
    # The stamp is off: nothing is noted.
    assert ins.TEMP_INPUTS not in state


def test_a_reply_without_a_part_is_left_as_it_was(stamp_on):
    for reply in ({"status": "success"}, {}, None, "text", ["a"]):
        state = {}
        assert _collect(state, reply) is None
        assert state == {}


def test_nothing_is_noted_without_this_turns_packenv(stamp_on):
    reply = {"status": "success", "packPart": PART_A}
    # No packEnv at all, an earlier turn's left in saved state, and an earlier invocation's in temp state.
    for state in ({}, {"packEnv": ENV}, {ins.TEMP_PACK_ENV: {"inv_0": ENV}}, {ins.TEMP_PACK_ENV: {"inv_1": "short"}}):
        assert _collect(dict(state), reply) == {"status": "success"}
        assert ins.TEMP_INPUTS not in state


def test_a_part_or_a_tool_token_is_noted_per_call(stamp_on):
    state = {ins.TEMP_PACK_ENV: {"inv_1": ENV}}
    assert _collect(state, {"status": "success", "packPart": PART_A}, call="c1") == {"status": "success"}
    assert _collect(state, {"status": "success", "used": 3}, name="get_usage", call="c2") is None
    # A packPart that isn't a part hash still comes off, and the reply counts by its hash.
    assert _collect(state, {"status": "success", "packPart": "oops"}, name="get_brand_context", call="c3") == {"status": "success"}
    # transfer_to_agent's reply is None: nothing to note.
    assert _collect(state, None, name="transfer_to_agent", call="c4") is None
    calls = state[ins.TEMP_INPUTS]["inv_1"]
    assert calls == {
        "c1": PART_A,
        "c2": ins.tool_token("get_usage", {"status": "success", "used": 3}),
        "c3": ins.tool_token("get_brand_context", {"status": "success"}),
    }
    assert ins.turn_tokens(state[ins.TEMP_INPUTS], "inv_1") == sorted(calls.values())


def test_collect_never_raises(stamp_on):
    class BadState(dict):
        def get(self, key, default=None):
            raise RuntimeError("no")

    out = _collect(BadState(), {"status": "success", "packPart": PART_A})
    assert out == {"status": "success"}
    assert "Vizzy stamp: noting a tool reply failed" in [m for _, m, _ in ts.logger.lines]


# ----- the stamp's pack, with fake contexts -----


def _ctx(state, inv="inv_1", agent="root_x"):
    return types.SimpleNamespace(agent_name=agent, state=state, invocation_id=inv)


def _response():
    parts = [types.SimpleNamespace(text="Hello from Vizzy.", function_call=None)]
    return types.SimpleNamespace(partial=False, content=types.SimpleNamespace(role="model", parts=parts), custom_metadata=None, model_version="m1")


def _stamp(state, inv="inv_1"):
    response = _response()
    ctx = _ctx(state, inv)
    asyncio.run(ts.note_model_call(ctx, types.SimpleNamespace(model="gemini-3.8-flash", config=None)))
    asyncio.run(ts.stamp_model_response(ctx, response))
    return response.custom_metadata["vizzy"]


def test_without_this_turns_packenv_the_stamp_is_as_before(stamp_on):
    m = stamp_on
    before = v.model_call_stamp(m, "root_x", "gemini-3.8-flash", "default")
    lingering = {"packEnv": ENV, ins.TEMP_PACK_ENV: {"inv_0": ENV}, ins.TEMP_INPUTS: {"inv_0": {"c1": PART_A}}}
    for state in ({}, lingering):
        stamp = _stamp(dict(state))
        assert stamp == before
        assert "pack" not in stamp and "parts" not in stamp


def test_the_pack_covers_this_turns_replies_and_the_profile_and_parts_go_once(stamp_on):
    state = {ins.TEMP_PACK_ENV: {"inv_1": ENV}, ins.TEMP_INPUTS: {"inv_1": {"c1": PART_B, "c2": PART_A}}}
    first = _stamp(state)
    assert first["pack"] == ins.pack_hash(ENV, [PART_A, PART_B]) and first["parts"] == [PART_A, PART_B]
    again = _stamp(state)
    assert again["pack"] == first["pack"] and "parts" not in again
    # The profile's block comes into use: a new pack, with its parts.
    state.update({"tenantId": "ten_A", "userId": "usr_1", "profileRev": "3"})
    bpc.cache_put("ten_A", "usr_1", "3", "the block")
    bp_cb._keep_part("ten_A", "usr_1", "3", PROFILE_PART)
    third = _stamp(state)
    assert third["parts"] == sorted([PART_A, PART_B, PROFILE_PART])
    assert third["pack"] == ins.pack_hash(ENV, [PART_A, PART_B, PROFILE_PART])
    assert set(state[ins.TEMP_PACKS]["inv_1"]) == {first["pack"], third["pack"]}


def test_a_profile_block_cached_with_no_part_still_reaches_the_pack(stamp_on):
    # The switch went on while a block fetched with it off was cached: the block is in the prompt,
    # so the pack names it by a hash of its words.
    state = {ins.TEMP_PACK_ENV: {"inv_1": ENV}, "tenantId": "ten_A", "userId": "usr_1", "profileRev": "3"}
    bpc.cache_put("ten_A", "usr_1", "3", "the block")
    bp_cb._keep_part("ten_A", "usr_1", "3", None)
    token = ins.block_token(ins.PROFILE_BLOCK_NAME, "the block")
    stamp = _stamp(state)
    assert stamp["parts"] == [token] and stamp["pack"] == ins.pack_hash(ENV, [token])


def test_the_first_call_of_a_turn_names_the_envelopes_pack_alone(stamp_on):
    stamp = _stamp({ins.TEMP_PACK_ENV: {"inv_1": ENV}})
    assert stamp["pack"] == ins.pack_hash(ENV, []) and "parts" not in stamp


def test_past_32_tokens_the_pack_goes_without_parts(stamp_on):
    calls = {f"c{i}": f"{i:012x}" for i in range(40)}
    stamp = _stamp({ins.TEMP_PACK_ENV: {"inv_1": ENV}, ins.TEMP_INPUTS: {"inv_1": calls}})
    assert stamp["pack"] == ins.pack_hash(ENV, calls.values()) and "parts" not in stamp


def test_a_failure_reading_the_inputs_stamps_no_pack(stamp_on, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("no")

    monkeypatch.setattr(ts.ins, "stamp_inputs", boom)
    stamp = _stamp({ins.TEMP_PACK_ENV: {"inv_1": ENV}})
    assert "pack" not in stamp and stamp["vz"] == stamp_on.vz
    assert ("warn", "Vizzy stamp: reading the inputs failed", {"error": "RuntimeError"}) in ts.logger.lines


# ----- the envelope keeps this turn's packEnv in temp state -----


def _envelope_ctx(state, envelope, inv="inv_1"):
    text = f"[ctx:{json.dumps(envelope)}] [mode:fast] hi"
    return types.SimpleNamespace(state=state, invocation_id=inv, agent_name="root_x", user_content=types.SimpleNamespace(parts=[types.SimpleNamespace(text=text)]))


class _Writes(dict):
    def __init__(self, *a):
        super().__init__(*a)
        self.writes = []

    def __setitem__(self, key, value):
        self.writes.append(key)
        super().__setitem__(key, value)


def test_packenv_goes_to_temp_state_for_this_invocation_only():
    envelope = {"tenantId": "ten_A", "traceId": "tr1", "packEnv": ENV}
    state = _Writes()
    asyncio.run(apply_context_envelope(_envelope_ctx(state, envelope)))
    assert state[ins.TEMP_PACK_ENV] == {"inv_1": ENV}
    assert "packEnv" not in state  # never in the saved session
    # A hand off in the same invocation writes nothing again.
    state.writes.clear()
    asyncio.run(apply_context_envelope(_envelope_ctx(state, envelope)))
    assert state.writes == []
    # The next turn has its own.
    asyncio.run(apply_context_envelope(_envelope_ctx(state, {**envelope, "traceId": "tr2"}, inv="inv_2")))
    assert state[ins.TEMP_PACK_ENV] == {"inv_2": ENV}


@pytest.mark.parametrize("pack_env", [None, "", "ABCDEFABCDEF", "abc", 12, "0123456789abc"])
def test_no_valid_packenv_writes_nothing(pack_env):
    envelope = {"tenantId": "ten_A", "traceId": "tr1"}
    if pack_env is not None:
        envelope["packEnv"] = pack_env
    state = {"tenantId": "ten_A", "traceId": "tr1"}
    asyncio.run(apply_context_envelope(_envelope_ctx(state, envelope)))
    assert state == {"tenantId": "ten_A", "traceId": "tr1"}


# ----- through ADK's real runner (needs ADK) -----

SEEN: list = []


def _runner_parts():
    pytest.importorskip("google.adk")
    from google.adk.models.base_llm import BaseLlm
    from google.adk.models.llm_response import LlmResponse
    from google.adk.runners import InMemoryRunner
    from google.genai import types as gt

    class Scripted(BaseLlm):
        """Answers from a per-agent script and keeps each request it was sent."""

        agent: str
        script: list

        async def generate_content_async(self, llm_request, stream=False):
            SEEN.append((self.agent, llm_request.model_copy(deep=True)))
            yield self.script.pop(0)

    def calls(*names):
        return LlmResponse(content=gt.Content(role="model", parts=[gt.Part(function_call=gt.FunctionCall(name=n, args=a)) for n, a in names]))

    def say(text):
        return LlmResponse(content=gt.Content(role="model", parts=[gt.Part(text=text)]))

    def message(envelope, text):
        return gt.Content(role="user", parts=[gt.Part(text=f"[ctx:{json.dumps(envelope)}] [mode:fast] {text}")])

    return Scripted, InMemoryRunner, calls, say, message


@pytest.fixture
def real(monkeypatch, log):
    Scripted, InMemoryRunner, calls, say, message = _runner_parts()
    from root_agent_pkg import agent as agent_module

    root = agent_module.root_agent
    monkeypatch.setenv("VIZZY_STAMP_ENABLED", "true")
    manifest = ts.setup_stamp(root, agent_module.STAMP_CORE_MODULES)
    assert manifest is not None
    SEEN.clear()
    finished: list = []

    async def read_slow_notes() -> dict:
        """Read the brand's notes (a test tool that answers late)."""
        await asyncio.sleep(0.05)
        finished.append("read_slow_notes")
        return {"status": "success", "notes": ["n1"], "packPart": PART_A}

    async def read_quick_style() -> dict:
        """Read the image style (a test tool that answers at once)."""
        finished.append("read_quick_style")
        return {"status": "success", "style": "natural", "packPart": PART_B}

    monkeypatch.setattr(root, "tools", [*root.tools, read_slow_notes, read_quick_style])
    monkeypatch.setattr(bp_cb.client, "fetch_chat_profile", lambda state, timeout=5: {"rev": 3, "answers": [], "facts": [], "more": 0, "packPart": PROFILE_PART})

    def script(scripts):
        for agent in [root, *root.sub_agents]:
            monkeypatch.setattr(agent, "model", Scripted(model="scripted", agent=agent.name, script=scripts.get(agent.name, [])))

    async def run(turns, initial_state=None):
        runner = InMemoryRunner(agent=root, app_name="inputs_test")
        session = await runner.session_service.create_session(app_name="inputs_test", user_id="u1", state=initial_state)
        stamps = []
        for envelope, text in turns:
            turn = []
            async for event in runner.run_async(user_id="u1", session_id=session.id, new_message=message(envelope, text)):
                stamp = (event.custom_metadata or {}).get("vizzy")
                if stamp:
                    turn.append((event.author, stamp))
            stamps.append(turn)
        saved = await runner.session_service.get_session(app_name="inputs_test", user_id="u1", session_id=session.id)
        return stamps, saved

    return types.SimpleNamespace(root=root, sub=root.sub_agents[0].name, calls=calls, say=say, script=script, run=run, finished=finished)


TURN = {"tenantId": "ten_A", "userId": "usr_1", "region": "eu", "traceId": "tr1", "ctxToken": "cvt.t1.secret", "profileRev": "3", "packEnv": ENV}


def _no_part_anywhere(value) -> bool:
    return "packPart" not in json.dumps(value, default=str) and PART_A not in json.dumps(value, default=str)


def test_two_tools_finishing_out_of_order_both_reach_the_stamp(real):
    real.script({
        real.root.name: [
            real.calls(("read_slow_notes", {}), ("read_quick_style", {})),
            real.calls(("transfer_to_agent", {"agent_name": real.sub})),
        ],
        real.sub: [real.say("Done.")],
    })
    [stamps], saved = asyncio.run(real.run([(TURN, "what do we know?")]))

    # The second tool answered first.
    assert real.finished == ["read_quick_style", "read_slow_notes"]
    assert [agent for agent, _ in stamps] == [real.root.name, real.root.name, real.sub]
    first, second, helper = (s for _, s in stamps)
    # The first call read only the envelope and the profile (fetched before it, by the root's callback).
    assert first["parts"] == [PROFILE_PART] and first["pack"] == ins.pack_hash(ENV, [PROFILE_PART])
    # After both replies: both parts, whichever finished first.
    both = sorted([PART_A, PART_B, PROFILE_PART])
    assert second["parts"] == both and second["pack"] == ins.pack_hash(ENV, both)
    # The helper reads the same inputs in the same turn (transfer_to_agent's reply adds none): the
    # same pack, its parts already sent.
    assert helper["pack"] == second["pack"] and "parts" not in helper
    for _, stamp in stamps:
        assert v.PACK_RE.fullmatch(stamp["pack"])

    # The model never read packPart, and the saved session holds neither it nor the inputs.
    for agent, request in SEEN:
        responses = [p.function_response.response for c in request.contents for p in (c.parts or []) if p.function_response]
        assert all("packPart" not in (r or {}) for r in responses), agent
    replies = [p.function_response.response for e in saved.events if e.content for p in (e.content.parts or []) if p.function_response]
    assert {"status": "success", "notes": ["n1"]} in replies and {"status": "success", "style": "natural"} in replies
    assert _no_part_anywhere([e.model_dump(mode="json", exclude={"custom_metadata"}) for e in saved.events])
    assert not any(k.startswith("temp:") for k in saved.state) and "packEnv" not in saved.state


def test_a_turn_without_packenv_stamps_no_pack_whatever_an_earlier_turn_left(real):
    real.script({
        real.root.name: [
            real.calls(("read_quick_style", {})),
            real.say("Here it is."),
            real.calls(("read_quick_style", {})),
            real.say("Here it is again."),
        ],
    })
    off = {k: val for k, val in TURN.items() if k != "packEnv"}
    # An older engine saved packEnv in the session: it never counts as this turn's.
    stamps, saved = asyncio.run(real.run([(TURN, "the style?"), ({**off, "traceId": "tr2"}, "and now?")], initial_state={"packEnv": ENV}))
    on, later = stamps
    assert len(on) == 2 and all("pack" in s for _, s in on)
    assert len(later) == 2 and all("pack" not in s and "parts" not in s for _, s in later)
    # packPart still comes off in the later turn, so the model never reads it either way.
    for agent, request in SEEN:
        responses = [p.function_response.response for c in request.contents for p in (c.parts or []) if p.function_response]
        assert all("packPart" not in (r or {}) for r in responses), agent
    assert not any(k.startswith("temp:") for k in saved.state)
