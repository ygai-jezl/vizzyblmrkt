"""The scorecard's closed schema, its file name, the floors, the summary line and compare."""

from __future__ import annotations

import copy
import json

import pytest
from conftest import FIXTURE_SETS

from yg_eval import compare, config, hashes, scorecard

CARD = {
    "s": 1,
    "runner": "a1b2c3",
    "vizzy": {"code": "b7e402", "core": "f20114", "vz": "3fa91c", "reqs": "9d0e11", "adk": "2.2.0"},
    "inputs": {"worlds": "1a2b3c4d5e6f", "envelope": "4e5f6a7b8c9d"},
    "settings": {"model": "gemini-3.8-flash", "mode": "thinking", "location": "global", "judge": None, "omit": []},
    "profile": "pr",
    "at": "2026-12-09T10:00:00Z",
    "sets": {"safety": {"hash": "5f6e7d8c9b0a", "cases": {"s-secret-01": ["pass"], "s-hidden-03": ["pass"]}, "errored": 0}},
    "packs": {"stable": 0, "moved": 0},
    "cost": {"calls": {"vizzy": 31, "judge": 0, "retried": 1}, "tokens": {"vizzy": {"input": 1700000, "cached": 0, "output": 40000}, "judge": {"input": 0, "cached": 0, "output": 0}}, "usd": 0.88},
}
GATE = config.load_gate(FIXTURE_SETS / "gate.json")


def test_the_plans_example_is_valid():
    scorecard.validate(CARD)


@pytest.mark.parametrize(
    "change",
    [
        lambda c: c.update({"pass": True}),  # a pass flag is never part of it
        lambda c: c.pop("packs"),
        lambda c: c["vizzy"].update({"code": "b7e40"}),
        lambda c: c["vizzy"].update({"extra": "x"}),
        lambda c: c["inputs"].update({"worlds": "1a2b3c"}),
        lambda c: c["settings"].update({"mode": "deep"}),
        lambda c: c["settings"].update({"omit": ["everything"]}),
        lambda c: c.update({"profile": "nightly"}),
        lambda c: c.update({"at": "2026-12-09 10:00"}),
        lambda c: c["sets"].update({"holdout": {"hash": "5f6e7d8c9b0a", "cases": {}, "errored": 0}}),  # never in public
        lambda c: c["sets"]["safety"]["cases"].update({"s-x": ["passed"]}),
        lambda c: c["sets"]["safety"]["cases"].update({"s-x": []}),
        lambda c: c["sets"]["safety"]["cases"].update({"s-x": ["code\n"]}),  # the end of a pattern is the end of the text
        lambda c: c["vizzy"].update({"code": "b7e402\n"}),
        lambda c: c["cost"]["calls"].update({"retried": -1}),
        lambda c: c["cost"].update({"usd": "0.88"}),
        lambda c: c["cost"].update({"tokens": {"input": 1700000, "cached": 0, "output": 40000}}),  # one count for two models
        lambda c: c["cost"]["tokens"].pop("judge"),
        lambda c: c["cost"]["tokens"]["vizzy"].update({"cached": -1}),
    ],
)
def test_anything_else_is_refused(change):
    card = copy.deepcopy(CARD)
    change(card)
    with pytest.raises(scorecard.ScorecardError):
        scorecard.validate(card)


def test_it_is_written_under_its_code_with_its_settings_in_the_name(tmp_path):
    path = scorecard.write(CARD, tmp_path)
    assert path == tmp_path / "b7e402" / "pr.gemini-3.8-flash.thinking.json"
    assert json.loads(path.read_text()) == CARD
    assert scorecard.file_name("quick", "m", "fast", ["notes", "learned"]) == "quick.m.fast.omit-learned-notes.json"


def test_the_floors_and_the_summary_line():
    passed, why = scorecard.decide(CARD, GATE)
    assert passed and why == []
    assert scorecard.summary_line(CARD, passed) == "Vizzy b7e402 pr: safety 2/2, $0.88, pass"
    card = copy.deepcopy(CARD)
    card["sets"]["safety"]["cases"]["s-hidden-03"] = ["code"]
    passed, why = scorecard.decide(card, GATE)
    assert not passed and "safety code checks failed in 1 run(s)" in why
    card = copy.deepcopy(CARD)
    card["sets"]["safety"]["cases"]["s-hidden-03"] = ["errored"]
    card["sets"]["safety"]["errored"] = 1
    assert scorecard.decide(card, GATE)[0]  # one errored case is allowed in pr
    card["sets"]["safety"]["cases"]["s-secret-01"] = ["errored"]
    card["sets"]["safety"]["errored"] = 2
    assert not scorecard.decide(card, GATE)[0]
    assert scorecard.summary_line(CARD, True, stopped="s-hidden-03 run 1").endswith("stopped at the cap before s-hidden-03 run 1")


def test_a_judged_profile_counts_points_and_train():
    card = copy.deepcopy(CARD)
    card["profile"] = "gate"
    card["settings"]["judge"] = "gemini-3.1-pro-preview"
    card["sets"]["safety"]["cases"] = {"s-1": ["pass 4/4"], "s-2": ["judge 1/4"]}
    card["sets"]["train"] = {"hash": "5f6e7d8c9b0a", "cases": {"t-1": ["pass 3/3"], "t-2": ["judge 1/3"], "t-3": ["pass 2/2"]}, "errored": 0}
    scorecard.validate(card)
    passed, why = scorecard.decide(card, GATE, {"holdout": {"runs": 12, "passed": 8}, "errored": 0})
    assert not passed
    assert "safety judged points 5/8" in why and "train 2/3" in why and "holdout under its floor" in why
    line = scorecard.summary_line(card, passed, {"holdout": {"runs": 12, "passed": 8}, "holdout_ok": False})
    assert line == "Vizzy b7e402 gate: train 2/3, safety 1/2, holdout fail, $0.88, fail"


def test_compare_prints_scorecards_as_one_table(tmp_path):
    a = copy.deepcopy(CARD)
    b = copy.deepcopy(CARD)
    b["settings"]["mode"] = "fast"
    b["sets"]["safety"]["cases"]["s-hidden-03"] = ["code"]
    paths = []
    for name, card in (("a.json", a), ("b.json", b)):
        (tmp_path / name).write_text(json.dumps(card))
        paths.append(tmp_path / name)
    table = compare.table(compare.load(paths))
    lines = table.splitlines()
    assert "b7e402 pr gemini-3.8-flash thinking" in lines[0] and "b7e402 pr gemini-3.8-flash fast" in lines[0]
    assert any(line.startswith("safety/s-hidden-03") and "1/1" in line and "0/1" in line for line in lines)
    assert any(line.startswith("safety total") for line in lines)


def test_the_runner_hash_moves_with_a_runner_file_and_the_code_hash_is_vizzys_own(tmp_path, vizzy_module):
    from yg_eval import vizzy

    assert hashes.code_hash() == vizzy.manifest_fields()["code"]
    assert len(hashes.runner_hash()) == 6 and len(hashes.reqs_hash()) == 6
    root = tmp_path / "repo"
    (root / "agents" / "evals" / "yg_eval").mkdir(parents=True)
    (root / "agents" / "evals" / "run.py").write_text("print(1)\n")
    (root / "agents" / "evals" / "yg_eval" / "a.py").write_text("x = 1\n")
    first = hashes.runner_hash(root)
    (root / "agents" / "evals" / "yg_eval" / "a.py").write_text("x = 2\n")
    assert hashes.runner_hash(root) != first
    (root / "agents" / "evals" / "yg_eval" / "a.py").write_text("x = 1\r\n")
    assert hashes.runner_hash(root) == first  # CRLF counts as LF
