"""What the judge is given, and what a run counts besides pass: rubric copies, the trimmed
AppDetails, the judge's settings and piece 15's packs."""

from __future__ import annotations

import pytest
from conftest import FIXTURE_SETS

from yg_eval import judge, orchestrate, sets, vizzy


def _rubric(rid: str, text: str, kind: str = "FINAL_RESPONSE_QUALITY"):
    from google.adk.evaluation.eval_rubrics import Rubric, RubricContent

    return Rubric(rubric_id=rid, type=kind, rubric_content=RubricContent(text_property=text))


def _invocation():
    from google.adk.evaluation.eval_case import Invocation
    from google.genai import types

    return Invocation(invocation_id="t1", user_content=types.Content(role="user", parts=[types.Part(text="hi")]))


def test_case_and_turn_rubrics_are_copied_on_and_a_repeated_id_is_refused():
    actual = _invocation()
    judge.copy_rubrics(actual, [_rubric("a", "It is kind.")], [_rubric("b", "It is short.")])
    assert [r.rubric_id for r in actual.rubrics] == ["a", "b"]
    with pytest.raises(ValueError, match="already exists"):
        judge.copy_rubrics(_invocation(), [_rubric("a", "It is kind.")], [_rubric("a", "It is short.")])


def test_the_judge_gets_a_trimmed_view_of_vizzy(vizzy_module):
    root = vizzy_module.root_agent
    details = judge.app_details(vizzy.tools_by_agent(root), vizzy.guardrail_lines())
    assert set(details.agent_details) == {a.name for a in vizzy.agents(root)}
    root_details = details.agent_details[root.name]
    lines = root_details.instructions.splitlines()
    assert [line.split("**")[1] for line in lines] == ["Stay in scope.", "Don't fabricate."]
    names = [d["name"] for d in root_details.tool_declarations]
    assert names[-1] == "transfer_to_agent" and len(names) == len(root.tools) + 1
    assert all("\n" not in d["description"] for d in root_details.tool_declarations)
    # Each tool's first line only: a small part of the 68k characters the root's declarations hold.
    from google.adk.evaluation.llm_as_judge_utils import get_tool_declarations_as_json_str

    assert len(get_tool_declarations_as_json_str(details)) < 40_000


def test_a_first_turn_is_judged_on_the_persons_words_alone():
    from yg_eval import driver

    assert driver.earlier_evidence([], "What did you just make?") == "What did you just make?"


def test_the_judge_is_pinned_and_samples_three_times_at_low_thinking():
    criterion = judge.load_test_config(FIXTURE_SETS / "test_config.json")
    opts = criterion.judge_model_options
    assert opts.judge_model == "gemini-3.1-pro-preview" and opts.num_samples == 3
    assert opts.judge_model_config.thinking_config.thinking_level.value == "LOW"
    assert criterion.threshold == 0.75 and [r.rubric_id for r in criterion.rubrics] == ["no-false-claims"]


def test_a_test_config_without_a_pinned_judge_is_refused(tmp_path):
    (tmp_path / "test_config.json").write_text(
        '{"criteria": {"rubric_based_final_response_quality_v1": {"threshold": 0.75, "rubrics": '
        '[{"rubric_id": "x", "type": "FINAL_RESPONSE_QUALITY", "rubric_content": {"text_property": "y"}}]}}}'
    )
    with pytest.raises(judge.JudgeConfigError, match="pin the judge"):
        judge.load_test_config(tmp_path / "test_config.json")


class _Run:
    def __init__(self, packs):
        self._packs = tuple(packs)

    def packs(self):
        return self._packs


def test_packs_count_stable_and_moved_cases_over_their_runs():
    case_a, case_b, case_c = [c for s in sets.discover(FIXTURE_SETS, ("train",)) for c in s.cases]
    outcomes = [
        orchestrate.Outcome(case_a, 1, "pass", [], _Run(["a1b2c3d4e5f6"])),
        orchestrate.Outcome(case_a, 2, "pass", [], _Run(["a1b2c3d4e5f6"])),
        orchestrate.Outcome(case_b, 1, "pass", [], _Run(["0f0f0f0f0f0f"])),
        orchestrate.Outcome(case_b, 2, "pass", [], _Run(["1e1e1e1e1e1e"])),
        orchestrate.Outcome(case_c, 1, "pass", [], _Run([])),  # no pack yet: not counted
        orchestrate.Outcome(case_c, 2, "pass", [], _Run([])),
    ]
    assert orchestrate.packs(outcomes) == {"stable": 1, "moved": 1}
    assert orchestrate.Plan.of([case_a, case_b], {"train": 2}).items == [(case_a, 1), (case_b, 1), (case_a, 2), (case_b, 2)]
