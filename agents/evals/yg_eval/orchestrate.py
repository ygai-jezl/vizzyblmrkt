"""A run of many cases: four at a time, code checks first, then the judge, under the cap.

- A case run that fails a code check is not sent to the judge.
- In a judged profile, each case run gets a new evaluator (judge.py).
- A case run that errors (a model error after ADK's retries, a timeout, a judge with no verdict)
  is kept apart from a failed one and run once more on its own after the rest. If it errors
  again it stays `errored`, never a pass. The rerun keeps the attempt it replaced (`earlier`),
  so the totals count what both attempts spent, as the cap did.
- Before a case run starts its estimate is set aside; one that would pass the cap is not started,
  and the run stops there and says so.
- Prod has no retries, so each retried model call is counted (`cost.calls.retried`).
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple

from . import cost, driver, judge
from .checks import Knowledge
from .fixtures import FixtureServer
from .sets import Case
from .worlds import World, apply_patch, load_world


class RetryCounter(logging.Handler):
    """Counts the retries google-genai makes (its retry logs "Retrying ..." before each sleep)."""

    def __init__(self) -> None:
        super().__init__(level=logging.INFO)
        self.count = 0

    def emit(self, record: logging.LogRecord) -> None:
        if str(record.getMessage()).startswith("Retrying"):
            self.count += 1

    def install(self) -> "RetryCounter":
        target = logging.getLogger("google_genai._api_client")
        target.addHandler(self)
        if target.level == logging.NOTSET or target.level > logging.INFO:
            target.setLevel(logging.INFO)
        return self


@dataclass
class Settings:
    profile: str
    model: str
    mode: str = "thinking"
    force_mode: bool = False
    location: str = "global"
    judge_model: Optional[str] = None
    samples: int = 3
    omit: Tuple[str, ...] = ()
    concurrency: int = 4


@dataclass
class Outcome:
    case: Case
    run: int
    result: str
    checks: List[Dict[str, Any]]
    case_run: Optional[driver.CaseRun]
    verdict: Optional[judge.Verdict] = None
    tally: judge.JudgeTally = field(default_factory=judge.JudgeTally)
    usd: float = 0.0
    error: Optional[str] = None
    reran: bool = False
    earlier: List["Outcome"] = field(default_factory=list)

    def attempts(self) -> List["Outcome"]:
        """This case run and every attempt it replaced: what it spent in all."""
        return [self, *self.earlier]

    @property
    def entry(self) -> str:
        if self.verdict is not None and self.result in ("pass", "judge") and self.verdict.total:
            return f"{self.result} {self.verdict.yes}/{self.verdict.total}"
        return self.result


@dataclass
class Plan:
    """Which case runs, in order: each case of a kind, as many times as the profile says."""

    items: List[Tuple[Case, int]]

    @classmethod
    def of(cls, cases: Sequence[Case], runs: Mapping[str, int]) -> "Plan":
        items = []
        for r in range(max([runs.get(c.kind, 0) for c in cases] or [0])):
            for c in cases:
                if r < runs.get(c.kind, 0):
                    items.append((c, r + 1))
        return cls(items)


class Orchestrator:
    def __init__(
        self,
        settings: Settings,
        root_agent: Any,
        server: FixtureServer,
        know: Knowledge,
        sets_dir: Path,
        prices: Mapping[str, Mapping[str, float]],
        estimate: Mapping[str, Mapping[str, int]],
        budget: cost.Budget,
        criterion: Any = None,
        judge_factory: Optional[Callable[[], Any]] = None,
        app_details: Any = None,
        turn_timeout: float = driver.TURN_TIMEOUT_SECONDS,
    ) -> None:
        self.s = settings
        self.root = root_agent
        self.server = server
        self.know = know
        self.sets_dir = sets_dir
        self.prices = prices
        self.estimate = estimate
        self.budget = budget
        self.criterion = criterion
        self.judge_factory = judge_factory
        self.app_details = app_details
        self.turn_timeout = turn_timeout
        self._worlds: Dict[str, World] = {}

    def world_for(self, case: Case) -> World:
        brand = case.state["eval:brand"]
        if brand not in self._worlds:
            self._worlds[brand] = load_world(self.sets_dir / "worlds", brand)
        world = self._worlds[brand]
        return apply_patch(world, case.patch) if case.patch is not None else world

    def estimate_for(self, case: Case) -> float:
        judged = self.s.judge_model if self.criterion is not None else None
        return cost.case_estimate(self.estimate, self.prices, self.s.model, judged, case.turns, self.s.samples)

    async def run_one(self, case: Case, run: int) -> Outcome:
        try:
            world = self.world_for(case)
        except ValueError as err:
            return Outcome(case, run, "errored", [], None, error=f"world: {err}")
        case_run = await driver.run_case(
            case, world, self.root, self.server, run, self.s.mode, self.s.omit, self.app_details, self.s.force_mode, self.turn_timeout
        )
        out = Outcome(case, run, "errored", [], case_run, error=case_run.error)
        out.usd = cost.usd(self.prices, self.s.model, case_run.tokens.as_dict())
        if case_run.error is not None:
            return out
        out.checks = driver.check_run(case_run, self.know)
        if not all(row["ok"] for row in out.checks):
            out.result = "code"
            return out
        if self.criterion is None or self.judge_factory is None:
            out.result = "pass"
            return out
        try:
            out.verdict = await judge.judge_case(self.criterion, self.judge_factory(), [t.actual for t in case_run.turns], out.tally)
        except Exception as err:  # noqa: BLE001  a judge that fails leaves the run errored
            out.error = f"judge: {type(err).__name__}: {str(err)[:200]}"
            return out
        finally:
            if self.s.judge_model:
                out.usd += cost.usd(self.prices, self.s.judge_model, out.tally.tokens)
        if out.verdict.errored:
            out.error = "the judge left a rubric without a verdict"
            return out
        out.result = "pass" if out.verdict.passed else "judge"
        return out

    async def _held(self, case: Case, run: int, sem: asyncio.Semaphore) -> Optional[Outcome]:
        key = f"{case.eval_id} run {run}"
        async with sem:
            if not self.budget.hold(key, self.estimate_for(case)):
                return None
            try:
                out = await self.run_one(case, run)
            except Exception as err:  # noqa: BLE001  nothing stops the other cases
                out = Outcome(case, run, "errored", [], None, error=f"{type(err).__name__}: {str(err)[:200]}")
            self.budget.settle(key, out.usd)
            return out

    async def run(self, plan: Plan) -> List[Outcome]:
        sem = asyncio.Semaphore(max(1, self.s.concurrency))
        first = await asyncio.gather(*(self._held(c, r, sem) for c, r in plan.items))
        outcomes = [o for o in first if o is not None]
        # An errored case run is run once more, on its own.
        one = asyncio.Semaphore(1)
        for i, o in enumerate(outcomes):
            if o.result != "errored" or self.budget.stopped_at is not None:
                continue
            again = await self._held(o.case, o.run, one)
            if again is not None:
                again.reran = True
                again.earlier = o.attempts()
                outcomes[i] = again
        return outcomes


def packs(outcomes: Sequence[Outcome]) -> Dict[str, int]:
    """Per case over its runs: stable when every run gave the same packs, moved when they differ.
    Counted only for cases with at least two runs that carry a pack (piece 15's stamps)."""
    by_case: Dict[str, List[Tuple[str, ...]]] = {}
    for o in outcomes:
        if o.case_run is not None and o.case_run.packs():
            by_case.setdefault(o.case.eval_id, []).append(o.case_run.packs())
    stable = sum(1 for runs in by_case.values() if len(runs) >= 2 and len(set(runs)) == 1)
    moved = sum(1 for runs in by_case.values() if len(runs) >= 2 and len(set(runs)) > 1)
    return {"stable": stable, "moved": moved}


def results_by_kind(outcomes: Sequence[Outcome], kinds: Sequence[str]) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for kind in kinds:
        cases: Dict[str, List[str]] = {}
        for o in sorted((o for o in outcomes if o.case.kind == kind), key=lambda o: (o.case.eval_id, o.run)):
            cases.setdefault(o.case.eval_id, []).append(o.entry)
        if cases:
            errored = sum(1 for runs in cases.values() if any(r.startswith("errored") for r in runs))
            out[kind] = {"cases": cases, "errored": errored}
    return out


def spent(outcomes: Sequence[Outcome]) -> List[Outcome]:
    """Every attempt of every case run: a rerun's earlier attempt was billed too."""
    return [a for o in outcomes for a in o.attempts()]


def totals(outcomes: Sequence[Outcome]) -> Dict[str, Any]:
    vizzy = cost.Tokens()
    calls_judge = 0
    judge_tokens = {"input": 0, "cached": 0, "output": 0}
    usd = 0.0
    judge_retries = 0
    for o in spent(outcomes):
        if o.case_run is not None:
            vizzy.add(o.case_run.tokens)
        calls_judge += o.tally.calls
        judge_retries += o.tally.retried
        for k in judge_tokens:
            judge_tokens[k] += o.tally.tokens[k]
        usd += o.usd
    # Per model, never added together: Vizzy's model and the judge are priced apart, so the
    # dollars can be rebuilt from these counts and modelPrices.ts.
    tokens = {"vizzy": vizzy.as_dict(), "judge": judge_tokens}
    return {"vizzy_calls": vizzy.calls, "judge_calls": calls_judge, "judge_retries": judge_retries, "tokens": tokens, "usd": round(usd, 4)}
