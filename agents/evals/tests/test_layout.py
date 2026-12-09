"""Where the test set lives, and what its tests need (no model, no network).

The test set sits in agents/evals, beside Vizzy's package and never inside it: `adk deploy` uploads
the whole of agents/root_agent, and Vizzy's code hash covers every .py file there but tests/
(agents/root_agent/harness/version.py). A case file inside it would ship in the engine, and a
runner file would move Vizzy's version.
"""

from __future__ import annotations

from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
AGENTS = REPO / "agents"
PACKAGE = AGENTS / "root_agent"


def _requirements(path: Path) -> "list[str]":
    lines = (line.split("#", 1)[0].strip() for line in path.read_text(encoding="utf-8").splitlines())
    return [line for line in lines if line]


def test_the_tests_need_only_pytest_pinned_and_never_in_the_engine():
    assert _requirements(AGENTS / "requirements-test.txt") == ["pytest==9.1.1"]
    # The engine's image installs requirements.txt alone: test tools never ship in it.
    engine = " ".join(_requirements(PACKAGE / "requirements.txt")).lower()
    assert "pytest" not in engine


def test_no_test_set_file_sits_inside_vizzys_package():
    inside = [
        path.relative_to(PACKAGE).as_posix()
        for path in PACKAGE.rglob("*")
        if path.name in {"evals", "test_config.json", "gate.json", "FROZEN.sha256"} or path.name.endswith(".evalset.json")
    ]
    assert inside == [], "the test set lives in agents/evals, beside the package: " + ", ".join(inside)


def test_ci_runs_both_suites_with_no_path_filter():
    # A required check that a path filter skips stays pending, so the workflow has none.
    workflow = (REPO / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert "name: Vizzy tests" in workflow
    assert "pip install -r agents/root_agent/requirements.txt -r agents/requirements-test.txt" in workflow
    assert "python -m pytest tests/ -q" in workflow and "python -m pytest agents/evals/tests -q" in workflow
    assert "paths:" not in workflow and "paths-ignore:" not in workflow
