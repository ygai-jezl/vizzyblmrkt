"""Unit tests for the business profile before-model callback (pure: a stub request, no ADK)."""

from __future__ import annotations

import asyncio
import hashlib
import types

import pytest

from root_agent_pkg.callbacks import business_profile as cb
from root_agent_pkg.context import business_profile as bpc
from root_agent_pkg.harness import inputs as ins

VIEW = {"rev": 3, "brand": {"name": "Fernhill Plants"}, "answers": [{"q": "What you run", "a": "A shop or products"}], "facts": [], "more": 0}


class StubRequest:
    def __init__(self):
        self.appended = []

    def append_instructions(self, instructions):
        self.appended.append(list(instructions))
        return []


def _ctx(**state):
    base = {"tenantId": "ten_A", "userId": "usr_1", "ctxToken": "tok", "traceId": "tr1"}
    base.update(state)
    return types.SimpleNamespace(state=base)


def _run(ctx, req=None):
    req = req or StubRequest()
    out = asyncio.run(cb.apply_business_profile(callback_context=ctx, llm_request=req))
    assert out is None
    return req


@pytest.fixture(autouse=True)
def _empty_cache():
    bpc.cache_clear()
    cb.parts_clear()
    yield
    bpc.cache_clear()
    cb.parts_clear()


def _fetches(monkeypatch, result=VIEW):
    calls = []

    def fake(state, timeout=5):
        calls.append(dict(state))
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(cb.client, "fetch_chat_profile", fake)
    return calls


def test_fetches_once_per_rev_and_appends_the_block_every_call(monkeypatch):
    calls = _fetches(monkeypatch)
    ctx = _ctx(profileRev="3")
    first = _run(ctx)
    second = _run(ctx)
    assert len(calls) == 1 and calls[0] == {"ctxToken": "tok"}
    assert first.appended == second.appended
    assert first.appended[0][0] == bpc.PROFILE_INSTRUCTION
    assert "A shop or products" in first.appended[0][1]
    # A new rev reads it again.
    _run(_ctx(profileRev="4", traceId="tr2"))
    assert len(calls) == 2


def test_no_rev_appends_nothing_and_reads_nothing(monkeypatch):
    # The switch is off (no rev sent): the instruction stays exactly as it was.
    calls = _fetches(monkeypatch)
    for state in ({}, {"profileRev": None}, {"profileRev": 3}, {"profileRev": "3}]"}):
        assert _run(_ctx(**state)).appended == []
    assert calls == []


def test_an_empty_rev_adds_how_to_use_it_and_reads_nothing(monkeypatch):
    # The switch is on and the brand has no profile yet: Vizzy still suggests what it hears.
    calls = _fetches(monkeypatch)
    assert _run(_ctx(profileRev="")).appended == [[bpc.PROFILE_INSTRUCTION]]
    assert calls == []


def test_a_failed_fetch_is_tried_once_per_turn(monkeypatch):
    calls = _fetches(monkeypatch, None)
    ctx = _ctx(profileRev="3")
    assert _run(ctx).appended == [[bpc.PROFILE_INSTRUCTION]]
    assert _run(ctx).appended == [[bpc.PROFILE_INSTRUCTION]]
    assert len(calls) == 1
    # The next turn (a new trace id) tries again.
    ctx.state["traceId"] = "tr2"
    _run(ctx)
    assert len(calls) == 2


def test_the_cache_is_per_person(monkeypatch):
    calls = _fetches(monkeypatch)
    _run(_ctx(profileRev="3"))
    _run(_ctx(profileRev="3", userId="usr_2"))
    assert len(calls) == 2


def test_never_raises(monkeypatch):
    _fetches(monkeypatch, RuntimeError("boom"))
    assert _run(_ctx(profileRev="3")).appended == [[bpc.PROFILE_INSTRUCTION]]

    class Broken(StubRequest):
        def append_instructions(self, instructions):
            raise ValueError("no")

    _fetches(monkeypatch)
    bpc.cache_clear()
    _run(_ctx(profileRev="3", traceId="tr9"), Broken())
    assert asyncio.run(cb.apply_business_profile(callback_context=types.SimpleNamespace(state=None), llm_request=StubRequest())) is None


def test_an_empty_profile_appends_nothing_and_is_not_read_again(monkeypatch):
    calls = _fetches(monkeypatch, {"rev": 0, "answers": [], "facts": [], "more": 0})
    ctx = _ctx(profileRev="0")
    assert _run(ctx).appended == [[bpc.PROFILE_INSTRUCTION]]
    ctx.state["traceId"] = "tr2"
    assert _run(ctx).appended == [[bpc.PROFILE_INSTRUCTION]]
    assert len(calls) == 1


def test_keeps_no_founder_words_in_session_state(monkeypatch):
    _fetches(monkeypatch, {**VIEW, "facts": [{"kind": "goal", "label": "Goal", "text": "A hundred sign-ups by spring"}]})
    ctx = _ctx(profileRev="3")
    req = _run(ctx)
    assert "A hundred sign-ups by spring" in req.appended[0][1]
    assert "sign-ups" not in repr(ctx.state)
    assert set(ctx.state) == {"tenantId", "userId", "ctxToken", "traceId", "profileRev", "profileTried"}


def test_a_change_of_role_misses_the_cache(monkeypatch):
    # The app sends the rev with the person's view last (1 admin, 0 member): an admin made a
    # member reads the view again, never the cached block with the kept facts.
    admin_view = {**VIEW, "facts": [{"kind": "goal", "label": "Goal", "text": "A hundred sign-ups by spring"}]}
    calls = _fetches(monkeypatch, admin_view)
    assert "A hundred sign-ups by spring" in _run(_ctx(profileRev="51")).appended[0][1]
    calls_member = _fetches(monkeypatch, VIEW)
    member = _run(_ctx(profileRev="50", traceId="tr2"))
    assert len(calls) == 1 and len(calls_member) == 1
    assert "A hundred sign-ups by spring" not in repr(member.appended)


def test_the_views_part_comes_off_and_is_kept_beside_the_block(monkeypatch):
    # The app's STAMP_INPUTS_ENABLED adds packPart to the chat view: never in the block, never in
    # state, and named by profile_part_for while that block is cached.
    calls = _fetches(monkeypatch, {**VIEW, "packPart": "abcdefabcdef"})
    ctx = _ctx(profileRev="3")
    req = _run(ctx)
    assert "abcdefabcdef" not in repr(req.appended) and "packPart" not in repr(req.appended)
    assert "abcdefabcdef" not in repr(ctx.state)
    assert cb.profile_part_for(ctx.state) == "abcdefabcdef"
    # Another person, another rev or no block cached: no part.
    assert cb.profile_part_for({**ctx.state, "userId": "usr_2"}) is None
    assert cb.profile_part_for({**ctx.state, "profileRev": "4"}) is None
    bpc.cache_clear()
    assert cb.profile_part_for(ctx.state) is None
    assert cb.profile_part_for(None) is None
    assert len(calls) == 1


def _block_token(block: str) -> str:
    return f"t:profile_block#{hashlib.sha256(block.encode('utf-8')).hexdigest()[:6]}"


def test_a_block_in_use_with_no_part_is_named_by_a_hash_of_its_words(monkeypatch):
    # The app sent no part (its switch off, or the part not kept in time) or a bad one: the block is
    # still in the prompt, so the stamp names it, by a hash of its words and never the words.
    for view in (VIEW, {**VIEW, "packPart": "nope"}):
        bpc.cache_clear()
        _fetches(monkeypatch, dict(view))
        ctx = _ctx(profileRev="3")
        _run(ctx)
        block = bpc.cache_get("ten_A", "usr_1", "3")
        assert block
        token = cb.profile_part_for(ctx.state)
        assert token == _block_token(block) and ins.PART_TOKEN_RE.fullmatch(token)
        assert "Fernhill" not in token


def test_the_switch_turning_on_while_a_block_is_cached_names_that_block_then_its_part(monkeypatch):
    # Fetched while the app's STAMP_INPUTS_ENABLED was off: no part. The switch goes on; the cached
    # block stays in use for up to 10 minutes with no fetch, and the stamp names it by its words.
    calls = _fetches(monkeypatch, dict(VIEW))
    ctx = _ctx(profileRev="3")
    _run(ctx)
    block = bpc.cache_get("ten_A", "usr_1", "3")
    _run(_ctx(profileRev="3", traceId="tr2"))
    assert len(calls) == 1
    assert cb.profile_part_for(ctx.state) == _block_token(block)
    # Once the cache fetches it again, the view's part names it.
    bpc.cache_clear()
    _fetches(monkeypatch, {**VIEW, "packPart": "abcdefabcdef"})
    _run(_ctx(profileRev="3", traceId="tr3"))
    assert cb.profile_part_for(ctx.state) == "abcdefabcdef"


def test_a_part_dropped_while_its_block_is_cached_falls_back_to_the_blocks_words(monkeypatch):
    _fetches(monkeypatch, {**VIEW, "packPart": "abcdefabcdef"})
    ctx = _ctx(profileRev="3")
    _run(ctx)
    block = bpc.cache_get("ten_A", "usr_1", "3")
    cb.parts_clear()
    assert cb.profile_part_for(ctx.state) == _block_token(block)


def test_a_part_read_moves_with_its_block_so_the_two_caches_drop_the_same_entries(monkeypatch):
    monkeypatch.setattr(cb, "_PARTS_MAX", 2)
    for user in ("usr_1", "usr_2"):
        bpc.cache_put("ten_A", user, "3", f"block for {user}")
        cb._keep_part("ten_A", user, "3", f"{user[-1] * 12}")
    # usr_1's block is read (both caches move it on), then a third person comes: usr_2 goes.
    assert cb.profile_part_for({"tenantId": "ten_A", "userId": "usr_1", "profileRev": "3"}) == "1" * 12
    cb._keep_part("ten_A", "usr_3", "3", "3" * 12)
    assert cb.profile_part_for({"tenantId": "ten_A", "userId": "usr_1", "profileRev": "3"}) == "1" * 12


def test_an_empty_block_with_no_part_names_nothing():
    bpc.cache_put("ten_A", "usr_1", "3", "")
    assert cb.profile_part_for({"tenantId": "ten_A", "userId": "usr_1", "profileRev": "3"}) is None
