"""Where the test set's files live. Paths only, no imports beyond the standard library."""

from __future__ import annotations

from pathlib import Path

EVALS = Path(__file__).resolve().parents[1]
AGENTS = EVALS.parent
REPO = AGENTS.parent
PACKAGE = AGENTS / "root_agent"
SETS = EVALS / "vizzy"
SCORECARDS = EVALS / "scorecards"
OUT = EVALS / "out"

#: Public set kinds, each a folder under the sets folder. The private kinds live only in the
#: private workflow's checkout and reach the runner through --private.
PUBLIC_KINDS = ("train", "safety")
PRIVATE_KINDS = ("holdout", "variants", "private_train")

#: What makes the runner, for its hash: a change to any of these is a runner change.
RUNNER_FILES = (
    "agents/evals/run.py",
    "agents/evals/gate.py",
    "agents/evals/vizzy/gate.json",
    "agents/evals/vizzy/test_config.json",
    "scripts/eval-vizzy.ts",
    "scripts/lib/evalVizzy.ts",
)
RUNNER_DIRS = ("agents/evals/yg_eval",)
