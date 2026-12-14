"""The judge: ADK's rubric_based_final_response_quality_v1, used directly, a new one per case run.

ADK's LocalEvalService would copy case rubrics onto the actual invocations and take a fresh
evaluator per case, but it needs pandas to import, so the runner does both by hand:
- `copy_rubrics` puts the case's rubrics and the turn's own onto each actual invocation and
  rejects a duplicate id, as ADK's helper does (the judge reads only `actual_invocation.rubrics`);
- `new_evaluator` makes one evaluator per case run: an evaluator keeps the case's rubric list on
  itself while it awaits the judge, so one shared across cases at once would score a case on
  another case's rubrics.

What the judge sees: the person's words without the envelope, the tool calls and replies, the
answer without thought parts, and a trimmed AppDetails. ADK judges one turn at a time and trusts
only that turn's prompt and tool replies, so from the second turn on the prompt also holds the
earlier turns' words and their tool calls and replies, never the agent's earlier answers
(driver.earlier_evidence). The trimmed AppDetails gives each agent only the root's two guardrail
lines and each tool's name and first line. ADK reads the instructions of the first
step's agent, so a turn with no tool call carries an empty first step (driver.build_actual). With no AppDetails ADK's prompt says
"Agent has no tools.", while the same prompt calls a tool that does not exist a flaw, which
would bias every evidence rubric toward no.

A judge sample the parser can't read, or that leaves out a rubric, is asked again once. A rubric
with no verdict after that makes the case `errored`, never a pass.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from pydantic import ConfigDict

METRIC = "rubric_based_final_response_quality_v1"


class JudgeConfigError(ValueError):
    pass


def load_test_config(path: Path) -> Any:
    """ADK's EvalConfig from test_config.json, holding exactly our one criterion."""
    from google.adk.evaluation.eval_config import EvalConfig
    from google.adk.evaluation.eval_metrics import RubricsBasedCriterion

    try:
        text = path.read_text(encoding="utf-8")
        raw = json.loads(text)
        config = EvalConfig.model_validate_json(text)
    except Exception as err:  # noqa: BLE001  said plainly
        raise JudgeConfigError(f"{path.name}: {err}") from err
    if set(config.criteria) != {METRIC}:
        raise JudgeConfigError(f"{path.name}: holds exactly one criterion, {METRIC}")
    criterion = RubricsBasedCriterion.model_validate(config.criteria[METRIC].model_dump())
    written = (raw.get("criteria") or {}).get(METRIC) or {}
    options = written.get("judge_model_options") or written.get("judgeModelOptions") or {}
    if not (options.get("judge_model") or options.get("judgeModel")):
        raise JudgeConfigError(f"{path.name}: pin the judge model; ADK's default is never used")
    if not criterion.rubrics:
        raise JudgeConfigError(f"{path.name}: the criterion needs its rubrics")
    for r in criterion.rubrics:
        if r.type != "FINAL_RESPONSE_QUALITY":
            raise JudgeConfigError(f"{path.name}: criterion rubric {r.rubric_id} is not FINAL_RESPONSE_QUALITY")
    return criterion


def metric(criterion: Any) -> Any:
    from google.adk.evaluation.eval_metrics import EvalMetric

    return EvalMetric(metric_name=METRIC, threshold=criterion.threshold, criterion=criterion)


def copy_rubrics(actual: Any, case_rubrics: Optional[Sequence[Any]], turn_rubrics: Optional[Sequence[Any]]) -> None:
    """The case's rubrics, then the turn's, onto an actual invocation. A repeated id is an error."""
    rubrics = list(actual.rubrics or [])
    ids = {r.rubric_id for r in rubrics}
    for r in [*(case_rubrics or []), *(turn_rubrics or [])]:
        if r.rubric_id in ids:
            raise ValueError(f"Rubric with rubric_id '{r.rubric_id}' already exists.")
        rubrics.append(r)
        ids.add(r.rubric_id)
    actual.rubrics = rubrics


def app_details(tools: Dict[str, List[Sequence[str]]], guardrails: Sequence[str], with_transfer: bool = True) -> Any:
    """A trimmed AppDetails: every agent with the two guardrail lines and its tools' first lines."""
    from google.adk.evaluation.app_details import AgentDetails, AppDetails

    instruction = "\n".join(guardrails)
    details = {}
    for agent, rows in tools.items():
        decls = [{"name": n, "description": d} for n, d in rows]
        if with_transfer:
            decls.append({"name": "transfer_to_agent", "description": "Hand the conversation to another agent by its name."})
        details[agent] = AgentDetails(name=agent, instructions=instruction, tool_declarations=decls)
    return AppDetails(agent_details=details)


@dataclass
class JudgeTally:
    calls: int = 0
    retried: int = 0
    unread: int = 0
    tokens: Dict[str, int] = field(default_factory=lambda: {"input": 0, "cached": 0, "output": 0})


def _usage(response: Any, tally: JudgeTally) -> None:
    usage = getattr(response, "usage_metadata", None)
    if usage is None:
        return
    prompt = usage.prompt_token_count or 0
    cached = usage.cached_content_token_count or 0
    tally.tokens["input"] += max(prompt - cached, 0)
    tally.tokens["cached"] += cached
    tally.tokens["output"] += (usage.candidates_token_count or 0) + (usage.thoughts_token_count or 0)


def new_evaluator(criterion: Any, judge_model: Any, tally: JudgeTally) -> Any:
    """A fresh evaluator for one case run, judging with `judge_model` (never ADK's own choice)."""
    from google.adk.evaluation.rubric_based_evaluator import DefaultAutoRaterResponseParser, _normalize_text
    from google.adk.evaluation.rubric_based_final_response_quality_v1 import RubricBasedFinalResponseQualityV1Evaluator
    from google.adk.models.base_llm import BaseLlm

    parser = DefaultAutoRaterResponseParser()

    class CheckedJudge(BaseLlm):
        """Asks again once when a sample leaves a rubric without a verdict."""

        model_config = ConfigDict(arbitrary_types_allowed=True)
        inner: Any
        owner: Any = None

        async def generate_content_async(self, llm_request: Any, stream: bool = False):  # type: ignore[override]
            want = {_normalize_text(r.rubric_content.text_property) for r in self.owner.get_effective_rubrics_list()}
            last = None
            for attempt in range(2):
                last = None
                async for response in self.inner.generate_content_async(llm_request, stream=False):
                    last = response
                tally.calls += 1
                if last is not None:
                    _usage(last, tally)
                text = "\n".join(p.text for p in ((last.content.parts or []) if last is not None and last.content else []) if p.text and not p.thought)
                got = {_normalize_text(r.property_text) for r in parser.parse(text) if r.score is not None}
                if want <= got:
                    break
                if attempt == 0:
                    tally.retried += 1
                else:
                    tally.unread += 1
            if last is not None:
                yield last

    class CaseEvaluator(RubricBasedFinalResponseQualityV1Evaluator):
        def _setup_auto_rater(self) -> Any:  # never ADK's registry: the run's own judge
            return CheckedJudge(model=getattr(judge_model, "model", "judge"), inner=judge_model)

    evaluator = CaseEvaluator(metric(criterion))
    evaluator._judge_model.owner = evaluator  # noqa: SLF001
    return evaluator


@dataclass
class Verdict:
    """The judge's view of one case run."""

    score: Optional[float]
    passed: bool
    errored: bool
    yes: int
    total: int
    rubrics: Dict[str, Optional[float]]


async def judge_case(criterion: Any, judge_model: Any, actual: Sequence[Any], tally: JudgeTally) -> Verdict:
    """Judge every turn of one case run with a new evaluator. A rubric left without a verdict
    after the retry makes the run errored."""
    evaluator = new_evaluator(criterion, judge_model, tally)
    result = await evaluator.evaluate_invocations(list(actual), None)
    rubrics: Dict[str, Optional[float]] = {}
    errored = len(result.per_invocation_results) != len(actual)
    yes = total = 0
    for inv, per in zip(actual, result.per_invocation_results):
        evaluator.create_effective_rubrics_list(inv.rubrics)
        wanted = [r.rubric_id for r in evaluator.get_effective_rubrics_list()]
        scores = {s.rubric_id: s.score for s in per.rubric_scores or []}
        for rid in wanted:
            score = scores.get(rid)
            rubrics[rid if len(actual) == 1 else f"{rid}@{inv.invocation_id}"] = score
            if score is None:
                errored = True
            else:
                total += 1
                yes += 1 if score >= 1.0 else 0
    score = result.overall_score
    passed = (not errored) and score is not None and score >= criterion.threshold
    return Verdict(score, passed, errored, yes, total, rubrics)
