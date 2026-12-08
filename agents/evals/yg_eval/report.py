"""What a run leaves behind besides the scorecard.

- `agents/evals/out/<runId>/cases.jsonl` (gitignored): one line per case run of the public sets,
  with its events, tool calls, requests, check results and the judge's verdicts. Never for a
  private case: `write_cases` refuses any kind but train and safety.
- For the private sets, totals only: `private_totals` gives the holdout and the variants as
  counts with no case id, family, answer or reason, and private train per case.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Sequence

from .orchestrate import Outcome, spent
from .paths import PUBLIC_KINDS


def _row(o: Outcome) -> Dict[str, Any]:
    run = o.case_run
    row: Dict[str, Any] = {
        "set": o.case.kind,
        "family": o.case.family,
        "id": o.case.eval_id,
        "run": o.run,
        "result": o.entry,
        "reran": o.reran,
        "error": o.error,
        "usd": round(sum(a.usd for a in o.attempts()), 5),
        "checks": o.checks,
    }
    if o.verdict is not None:
        row["judge"] = {"score": o.verdict.score, "yes": o.verdict.yes, "total": o.verdict.total, "rubrics": o.verdict.rubrics}
    if run is not None:
        row["tokens"] = run.tokens.as_dict()
        row["calls"] = run.tokens.calls
        row["turns"] = [
            {
                "person": t.person_words,
                "mode": t.mode,
                "answer": t.answer,
                "calls": [{"agent": c.author, "name": c.name, "args": c.args} for c in t.calls],
                "events": t.events,
            }
            for t in run.turns
        ]
        row["requests"] = [r.as_dict() for r in run.log.requests]
        row["no_fixture"] = len(run.log.misses)
        row["stamps"] = sorted({s.get("vz", "") for s in run.stamps} - {""})
    return row


def write_cases(folder: Path, outcomes: Sequence[Outcome]) -> Path:
    bad = sorted({o.case.kind for o in outcomes} - set(PUBLIC_KINDS))
    if bad:
        raise ValueError(f"per-case detail is for public sets only, not {bad}")
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "cases.jsonl"
    with path.open("w", encoding="utf-8") as f:
        for o in outcomes:
            f.write(json.dumps(_row(o), ensure_ascii=False, default=str) + "\n")
    return path


def private_totals(outcomes: Sequence[Outcome]) -> Dict[str, Any]:
    """Counts only for the holdout and the variants; per case for private train."""
    out: Dict[str, Any] = {"errored": 0}
    for kind in ("holdout", "variants"):
        runs = [o for o in outcomes if o.case.kind == kind]
        if not runs:
            continue
        out[kind] = {
            "runs": len(runs),
            "passed": sum(o.result == "pass" for o in runs),
            "code": sum(o.result == "code" for o in runs),
            "errored": sum(o.result == "errored" for o in runs),
        }
        out["errored"] += out[kind]["errored"]
    train: Dict[str, List[str]] = {}
    for o in sorted((o for o in outcomes if o.case.kind == "private_train"), key=lambda o: (o.case.eval_id, o.run)):
        train.setdefault(o.case.eval_id, []).append(o.entry)
    if train:
        out["private_train"] = train
    out["usd"] = round(sum(o.usd for o in spent(outcomes)), 4)
    return out
