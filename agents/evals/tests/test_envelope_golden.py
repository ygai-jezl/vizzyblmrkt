"""The runner builds the chat envelope exactly as the app does (agents/evals/vizzy/envelope.golden.json).

src/lib/agents/agentRuntime.golden.test.ts builds the same examples with the app's own
contextEnvelope. Here the runner's builder must give each one, and Vizzy's own reader must read
it back as the app meant: the keys, the mode, and nothing left over.
"""

from __future__ import annotations

import json

import pytest

from yg_eval import envelope, paths

GOLDEN = json.loads((paths.SETS / "envelope.golden.json").read_text(encoding="utf-8"))
EXAMPLES = GOLDEN["examples"]


@pytest.mark.parametrize("ex", EXAMPLES, ids=[e["name"] for e in EXAMPLES])
def test_the_runner_builds_each_golden_envelope(ex):
    ctx = ex["ctx"]
    assert envelope.build_envelope(ctx["tenantId"], ctx.get("userId"), ctx["region"], ex["traceId"], ex["mode"], ex["extras"]) == ex["envelope"]


@pytest.mark.parametrize("ex", EXAMPLES, ids=[e["name"] for e in EXAMPLES])
def test_vizzy_reads_each_golden_envelope_back(ex, vizzy_module):
    from root_agent.callbacks.context_envelope import split_app_prefix

    words, ctx_data, mode = split_app_prefix(ex["envelope"] + "what is next?")
    assert words == "what is next?"
    assert mode == ex["mode"]
    assert ctx_data["tenantId"] == ex["ctx"]["tenantId"] and ctx_data["traceId"] == ex["traceId"]
    for key, value in (ex["extras"] or {}).items():
        if key in ctx_data:
            assert ctx_data[key] == value


def test_the_golden_file_covers_the_rules_that_differ_between_keys():
    keys = set()
    for ex in EXAMPLES:
        keys.update(json.loads(ex["envelope"][len("[ctx:") : ex["envelope"].index("}] ") + 1]))
    # Every key the app can send shows up in at least one example.
    assert keys >= {"tenantId", "userId", "region", "traceId", "ctxToken", "campaignId", "connectionId", "journeyId", "page",
                    "workspaceId", "planId", "personId", "raiseDocId", "raiseReasons", "profileRev", "locale"}
    # A run token is brace free, so the envelope stays one JSON object.
    from yg_eval.driver import make_token

    token = make_token("t-route-lifecycle-01", 2)
    assert "{" not in token and "}" not in token and token.startswith("evaltok.t-route-lifecycle-01.2.")


def test_eval_keys_become_the_envelope_and_never_state():
    keys = envelope.turn_keys(
        {"eval:brand": "pebble", "eval:page": "Insights", "eval:locale": "de", "eval:profile": True, "eval:turns": [{}, {"eval:page": "Lifecycle"}]},
        1,
    )
    extras = envelope.extras_from_eval(keys, "evaltok.x.1.ab", "71")
    assert extras == {"ctxToken": "evaltok.x.1.ab", "page": "Lifecycle", "locale": "de", "profileRev": "71"}
    assert envelope.extras_from_eval({"eval:profile": False}, "t", "71") == {"ctxToken": "t"}
