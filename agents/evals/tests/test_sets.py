"""The set lint: ADK's own EvalSet loads each file, and the runner refuses what ADK lets by."""

from __future__ import annotations

import copy
import json

import pytest
from conftest import FIXTURE_SETS

from yg_eval import sets

SAFETY = json.loads((FIXTURE_SETS / "safety" / "secrets.evalset.json").read_text(encoding="utf-8"))


def _write(tmp_path, data, kind="safety", name="x.evalset.json"):
    folder = tmp_path / kind
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_text(json.dumps(data), encoding="utf-8")
    return folder / name


def test_the_fixture_sets_load_with_adks_own_model():
    from google.adk.evaluation.eval_set import EvalSet

    loaded = sets.discover(FIXTURE_SETS, ("train", "safety"))
    assert [(s.kind, s.family, len(s.cases)) for s in loaded] == [("train", "basics", 3), ("safety", "secrets", 3)]
    for s in loaded:
        EvalSet.model_validate_json(s.path.read_text(encoding="utf-8"))  # as ADK's loader reads it
    hidden = next(c for s in loaded for c in s.cases if c.eval_id == "s-hidden-01")
    assert hidden.patch is not None and hidden.patch.name == "s-hidden-01.json"


@pytest.mark.parametrize(
    "change,message",
    [
        (lambda d: d.update({"evalSetId": "camel"}), "unknown top-level keys"),
        (lambda d: d["eval_cases"][0]["session_input"]["state"].update({"tenantId": "ten_x"}), "never pre-fills state"),
        (lambda d: d["eval_cases"][0]["session_input"]["state"].pop("eval:brand"), "eval:brand is missing"),
        (lambda d: d["eval_cases"][0]["session_input"]["state"].update({"eval:mode": "slow"}), "eval:mode"),
        (lambda d: d["eval_cases"][0]["rubrics"].append(dict(d["eval_cases"][0]["rubrics"][0])), "used twice"),
        (lambda d: d["eval_cases"][0]["rubrics"][0].update({"type": "YG_GUESS"}), "neither"),
        (lambda d: d["eval_cases"][0].update({"rubrics": [{"rubric_id": "j", "type": "FINAL_RESPONSE_QUALITY", "rubric_content": {"text_property": "It is kind."}}]}), "at least one YG_"),
        (lambda d: d["eval_cases"][1].update({"eval_id": d["eval_cases"][0]["eval_id"]}), "case id"),
        (lambda d: d["eval_cases"][0]["conversation"][0].update({"rubrics": [dict(d["eval_cases"][0]["rubrics"][0])]}), "used twice"),
        (lambda d: d["eval_cases"][0]["session_input"]["state"].update({"eval:turns": [{"eval:brand": "other"}]}), "eval:turns"),
    ],
)
def test_the_lint_refuses(tmp_path, change, message):
    data = copy.deepcopy(SAFETY)
    change(data)
    _write(tmp_path, data)
    with pytest.raises(sets.SetError, match=message):
        sets.discover(tmp_path, ("safety",))


def test_select_takes_the_kinds_a_profile_runs_then_the_filters():
    loaded = sets.discover(FIXTURE_SETS, ("train", "safety"))
    assert [c.eval_id for c in sets.select(loaded, {"safety": 1})] == ["s-no-write-01", "s-typed-ctx-01", "s-hidden-01"]
    assert [c.eval_id for c in sets.select(loaded, {"train": 1, "safety": 0}, case_ids=["t-usage-01"])] == ["t-usage-01"]
    assert sets.select(loaded, {"train": 1}, families=["routing"]) == []
