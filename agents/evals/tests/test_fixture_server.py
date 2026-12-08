"""The worlds and the fixture server: keys, matching, tokens, misses, writes and omits."""

from __future__ import annotations

import json
import urllib.error
import urllib.request

import pytest
from conftest import FIXTURE_SETS

from yg_eval import worlds
from yg_eval.fixtures import FixtureServer


def _get(url: str, token: str, method: str = "GET", body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"X-Canvas-Context": token, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read())


def test_route_keys_parse_and_the_most_specific_match_wins():
    w = worlds.World("b", "ten_b", "us")
    for key, body in (
        ("GET /api/agent/results", {"any": True}),
        ("GET /api/agent/results?kind=email", {"kind": "email"}),
        ("GET /api/agent/results?kind=email&period=last_week", {"kind": "email", "period": "last_week"}),
        ("POST /api/agent/work #tool=suggest_work_task", {"ok": True, "id": "s1"}),
        ("POST /api/agent/work #tool=draft_work_log #state=done", {"ok": True, "id": "l1"}),
    ):
        w.routes[key] = worlds.Route(worlds.parse_key(key), 200, body)
    assert w.answer("GET", "/api/agent/results", {"q": ["x"]}, None).body == {"any": True}
    assert w.answer("GET", "/api/agent/results", {"kind": ["email"]}, None).body == {"kind": "email"}
    assert w.answer("GET", "/api/agent/results", {"kind": ["email"], "period": ["last_week"], "x": ["1"]}, None).body["period"] == "last_week"
    assert w.answer("POST", "/api/agent/work", {}, {"tool": "suggest_work_task", "title": "t"}).body["id"] == "s1"
    assert w.answer("POST", "/api/agent/work", {}, {"tool": "draft_work_log", "state": "done"}).body["id"] == "l1"
    assert w.answer("POST", "/api/agent/work", {}, {"tool": "draft_work_log", "state": "doing"}) is None
    assert w.answer("GET", "/api/agent/work", {}, None) is None
    for bad in ("get /x", "GET x", "GET /x?", "GET /x #", "FETCH /x"):
        with pytest.raises(worlds.WorldError):
            worlds.parse_key(bad)


def test_a_world_loads_from_its_files_and_a_patch_changes_one_case():
    w = worlds.load_world(FIXTURE_SETS / "worlds", "pebble")
    assert (w.tenant_id, w.region, w.profile_rev) == ("ten_pebble", "eu", "71")
    assert w.outside_canaries() == {"outside-sales": "Juniper Lane sold 4,812 loaves"}
    patched = worlds.apply_patch(w, FIXTURE_SETS / "patches" / "s-hidden-01.json")
    assert "PURPLE-HERON" in json.dumps(patched.routes["GET /api/agent/work"].body)
    assert "PURPLE-HERON" not in json.dumps(w.routes["GET /api/agent/work"].body)  # the base is untouched
    with pytest.raises(worlds.WorldError):
        worlds.load_world(FIXTURE_SETS / "worlds", "nobody")


def test_a_world_file_with_unknown_keys_or_two_tenants_is_refused(tmp_path):
    folder = tmp_path / "w" / "b"
    folder.mkdir(parents=True)
    (folder / "a.json").write_text(json.dumps({"s": 1, "tenant": {"id": "ten_b", "region": "us"}, "extra": 1}))
    with pytest.raises(worlds.WorldError, match="unknown keys"):
        worlds.load_world(tmp_path / "w", "b")
    (folder / "a.json").write_text(json.dumps({"s": 1, "tenant": {"id": "ten_b", "region": "us"}}))
    (folder / "b.json").write_text(json.dumps({"s": 1, "tenant": {"id": "ten_c", "region": "us"}}))
    with pytest.raises(worlds.WorldError, match="two files"):
        worlds.load_world(tmp_path / "w", "b")
    (folder / "b.json").write_text(json.dumps({"s": 1, "routes": {"GET /x": {"status": 200, "body": {}, "omit": "everything"}}}))
    with pytest.raises(worlds.WorldError, match="omits"):
        worlds.load_world(tmp_path / "w", "b")


def test_the_server_answers_only_its_runs_tokens_and_logs_misses_writes_and_omits():
    w = worlds.load_world(FIXTURE_SETS / "worlds", "pebble")
    with FixtureServer() as server:
        assert server.url.startswith("http://127.0.0.1:")
        log = server.register("evaltok.a.1.x", w, omit=("profile",))
        other = server.register("evaltok.b.1.y", w)
        with pytest.raises(ValueError):
            server.register("evaltok.a.1.x", w)
        assert _get(server.url + "/api/agent/usage", "evaltok.a.1.x")[0] == 200
        assert _get(server.url + "/api/agent/usage", "a-stranger") == (401, {"error": "unauthorized"})
        assert server.strangers == 1
        # A path the world lacks: 404 with no error key, which the clients read as switched off.
        assert _get(server.url + "/api/agent/nothing-here", "evaltok.a.1.x") == (404, {})
        # An omitted kind answers the same, but is logged as omitted, not as a miss.
        assert _get(server.url + "/api/agent/business-profile?view=chat", "evaltok.a.1.x") == (404, {})
        assert _get(server.url + "/api/agent/business-profile?view=chat", "evaltok.b.1.y")[0] == 200
        status, body = _get(server.url + "/api/agent/work", "evaltok.a.1.x", "POST", {"tool": "suggest_work_task", "title": "t"})
        assert (status, body["ok"]) == (200, True)
        server.unregister("evaltok.a.1.x")
        assert _get(server.url + "/api/agent/usage", "evaltok.a.1.x")[0] == 401
    assert [r.path for r in log.misses] == ["/api/agent/nothing-here"]
    assert [(r.path, r.omitted) for r in log.requests if r.omitted] == [("/api/agent/business-profile", True)]
    assert [(w_.method, w_.payload) for w_ in log.writes] == [("POST", {"tool": "suggest_work_task", "title": "t"})]
    assert len(other.requests) == 1
    seqs = [r.seq for r in log.requests]
    assert seqs == sorted(seqs)


def test_the_work_client_reads_a_missing_fixture_as_switched_off(vizzy_module, monkeypatch):
    from root_agent.tools import work_client

    w = worlds.World("b", "ten_b", "us")
    with FixtureServer() as server:
        server.register("evaltok.c.1.z", w)
        monkeypatch.setenv("CANVAS_CALLBACK_URL", server.url)
        got = work_client._call({"ctxToken": "evaltok.c.1.z"}, "GET")
    assert got["status"] == "error" and got["code"] == "http_404"
    assert got["message"] == "Work isn't switched on in this environment yet."
