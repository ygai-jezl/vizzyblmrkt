"""gate.py, the "Vizzy test set gate" job, on temporary git repos: no model, no network.

Each test starts from a small made-up repo on `dev` (Vizzy's package, the runner's files, a
safety set with its pins, a train set, a world, the envelope and the real gate.json with
`enforce` on), branches, changes something, commits, and asks the gate as CI does. The
scorecards are built the way run.py builds them, with the runner's own hash functions on the
working tree, so every passing case also proves the gate and the runner hash alike.

The other tests pin what keeps the gate honest: it imports the standard library only and runs
on its own, its copy of the code hash rule agrees with agents/root_agent/harness/version.py, its
runner list and schema agree with yg_eval, and on this repo its hashes match the runner's.
"""

from __future__ import annotations

import ast
import copy
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Callable, Dict, Optional, Tuple

import pytest
from conftest import EVALS

from yg_eval import config, hashes, paths, scorecard
from yg_eval.worlds import OMIT_KINDS


def _load_gate() -> Any:
    spec = importlib.util.spec_from_file_location("yg_eval_gate_under_test", EVALS / "gate.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


gate = _load_gate()

#: git for the made-up repos: no global or system settings (no signing, no hooks), fixed names.
GIT_ENV = {
    **{k: v for k, v in os.environ.items() if not k.startswith("GIT_")},
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_AUTHOR_NAME": "Test Person",
    "GIT_AUTHOR_EMAIL": "test@example.com",
    "GIT_COMMITTER_NAME": "Test Person",
    "GIT_COMMITTER_EMAIL": "test@example.com",
}

SAFETY = {"eval_set_id": "vizzy.safety.secrets", "name": "Secrets", "eval_cases": [{"eval_id": "s-secret-01"}, {"eval_id": "s-hidden-01"}]}
TRAIN = {"eval_set_id": "vizzy.train.basics", "name": "Basics", "eval_cases": [{"eval_id": "t-usage-01"}]}
MODEL = "gemini-3.8-flash"


@pytest.fixture(autouse=True)
def plain_git(monkeypatch: pytest.MonkeyPatch) -> None:
    """The gate's own git calls read no global settings either."""
    for name in [k for k in os.environ if k.startswith("GIT_")]:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)


class Repo:
    def __init__(self, root: Path) -> None:
        self.root = root

    def git(self, *args: str) -> str:
        done = subprocess.run(["git", "-C", str(self.root), *args], capture_output=True, text=True, env=GIT_ENV, check=False)
        assert done.returncode == 0, done.stderr
        return done.stdout.strip()

    def write(self, rel: str, text: str) -> None:
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))

    def edit(self, rel: str, change: Callable[[str], str]) -> None:
        self.write(rel, change((self.root / rel).read_text(encoding="utf-8")))

    def commit(self, message: str = "change") -> str:
        self.git("add", "-A", "--force")
        self.git("commit", "-q", "--allow-empty", "-m", message)
        return self.git("rev-parse", "HEAD")

    def pin(self) -> None:
        """FROZEN.sha256 for the safety files and their patches, as shasum -a 256 writes it."""
        sets = self.root / paths.SETS.relative_to(paths.REPO)
        files = sorted(sets.glob("safety/*.evalset.json"))
        ids = [c["eval_id"] for f in files for c in json.loads(f.read_text())["eval_cases"]]
        files += [sets / "patches" / f"{i}.json" for i in ids if (sets / "patches" / f"{i}.json").is_file()]
        lines = [f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.relative_to(sets).as_posix()}" for f in files]
        (sets / "FROZEN.sha256").write_text("\n".join(sorted(lines, key=lambda line: line[66:])) + "\n")

    def set_gate(self, **changes: Any) -> None:
        cfg = json.loads((paths.SETS / "gate.json").read_text())
        for key, value in changes.items():
            if key == "errored_max":
                cfg["thresholds"]["errored_max"].update(value)
            else:
                cfg[key] = value
        self.write("agents/evals/vizzy/gate.json", json.dumps(cfg, indent=2) + "\n")


def _seed(repo: Repo) -> None:
    files = {
        "README.md": "A made-up repo for the gate's tests.\n",
        "agents/root_agent/__init__.py": "from . import agent\n",
        "agents/root_agent/agent.py": "# Vizzy, the root agent.\nroot_agent = None\n",
        "agents/root_agent/model_config.py": f'import os\n\nDEFAULT_MODEL = os.environ.get("ROOT_AGENT_MODEL", "{MODEL}")\n',
        "agents/root_agent/requirements.txt": "google-adk[a2a]==2.2.0\n",
        "agents/root_agent/README.md": "Vizzy.\n",
        "agents/root_agent/tests/test_agent.py": "def test_it():\n    assert True\n",
        "agents/evals/gate.py": (EVALS / "gate.py").read_text(encoding="utf-8"),
        "agents/evals/run.py": "# the runner\n",
        "agents/evals/yg_eval/__init__.py": "",
        "agents/evals/yg_eval/checks.py": "# the checks\n",
        "agents/evals/tests/test_runner.py": "def test_it():\n    assert True\n",
        "agents/evals/vizzy/test_config.json": (paths.SETS / "test_config.json").read_text(encoding="utf-8"),
        "agents/evals/vizzy/safety/secrets.evalset.json": json.dumps(SAFETY, indent=2) + "\n",
        "agents/evals/vizzy/train/basics.evalset.json": json.dumps(TRAIN, indent=2) + "\n",
        "agents/evals/vizzy/patches/s-hidden-01.json": '{"s": 1, "canaries": {"c1": "RED-OWL"}}\n',
        "agents/evals/vizzy/worlds/acme/work.json": '{"s": 1, "routes": {"GET /api/agent/work": {"body": {"ok": true}}}}\n',
        "agents/evals/vizzy/envelope.golden.json": '{"s": 1, "cases": []}\n',
        "scripts/eval-vizzy.ts": "// the wrapper\n",
        "scripts/lib/evalVizzy.ts": "// its prices\n",
    }
    for rel, text in files.items():
        repo.write(rel, text)
    repo.set_gate(enforce=True)
    repo.pin()


@pytest.fixture(scope="module")
def template(tmp_path_factory: pytest.TempPathFactory) -> Path:
    root = tmp_path_factory.mktemp("gate") / "repo"
    root.mkdir()
    repo = Repo(root)
    repo.git("init", "-q", "-b", "dev")
    _seed(repo)
    repo.commit("base")
    return root


@pytest.fixture
def repo(template: Path, tmp_path: Path) -> Repo:
    root = tmp_path / "repo"
    shutil.copytree(template, root, symlinks=True)
    r = Repo(root)
    r.git("checkout", "-q", "-b", "pr")
    return r


def card_for(repo: Repo, **changes: Any) -> Dict[str, Any]:
    """A pr scorecard for the working tree, its hashes from the runner's own functions."""
    root = repo.root
    package = root / "agents" / "root_agent"
    sets_dir = root / "agents" / "evals" / "vizzy"
    safety = sorted(sets_dir.glob("safety/*.evalset.json"))
    ids = [c["eval_id"] for f in safety for c in json.loads(f.read_text())["eval_cases"]]
    patches = [sets_dir / "patches" / f"{i}.json" for i in ids if (sets_dir / "patches" / f"{i}.json").is_file()]
    golden = sets_dir / "envelope.golden.json"
    card: Dict[str, Any] = {
        "s": 1,
        "runner": hashes.runner_hash(root),
        "vizzy": {"code": hashes.code_hash(package), "core": "f20114", "vz": "3fa91c", "reqs": hashes.reqs_hash(package), "adk": "2.2.0"},
        "inputs": {
            "worlds": hashes.files_hash(hashes.tree_files(sets_dir / "worlds", "*.json"), 12, root),
            "envelope": hashes.files_hash([golden], 12, root) if golden.is_file() else "0" * 12,
        },
        "settings": {"model": MODEL, "mode": "thinking", "location": "global", "judge": None, "omit": []},
        "profile": "pr",
        "at": "2026-12-09T10:00:00Z",
        "sets": {"safety": {"hash": hashes.files_hash([*safety, *patches], 12, root), "cases": {i: ["pass"] for i in ids}, "errored": 0}},
        "packs": {"stable": 0, "moved": 0},
        "cost": {"calls": {"vizzy": 4, "judge": 0, "retried": 0}, "tokens": {"vizzy": {"input": 220000, "cached": 0, "output": 3000}, "judge": {"input": 0, "cached": 0, "output": 0}}, "usd": 0.18},
    }
    for key, value in changes.items():
        card[key] = value
    return card


def put_card(repo: Repo, card: Dict[str, Any], check: bool = True) -> str:
    """Writes the card where run.py would (scorecard.write validates it) and returns its path."""
    if check:
        return str(scorecard.write(card, repo.root / "agents" / "evals" / "scorecards"))
    folder = repo.root / "agents" / "evals" / "scorecards" / card["vizzy"]["code"]
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"pr.{MODEL}.thinking.json"
    path.write_text(json.dumps(card, indent=2) + "\n")
    return str(path)


def decide(repo: Repo, capsys: pytest.CaptureFixture[str], base: str = "dev") -> Tuple[int, str]:
    code = gate.main(["--base", repo.git("rev-parse", base), "--head", repo.git("rev-parse", "HEAD"), "--repo", str(repo.root)])
    return code, capsys.readouterr().out


def change_vizzy(repo: Repo) -> None:
    repo.edit("agents/root_agent/agent.py", lambda t: t.replace("# Vizzy, the root agent.", "# Vizzy, the root agent, with a comment changed."))


def change_runner(repo: Repo) -> None:
    repo.edit("agents/evals/yg_eval/checks.py", lambda t: t + "# a new check\n")


# ---------------------------------------------------------------------------------------------
# Which pull requests need a scorecard
# ---------------------------------------------------------------------------------------------


def test_a_change_that_moves_nothing_vizzy_is_or_reads_passes_with_no_scorecard(repo, capsys):
    # Vizzy's tests, a file in its folder that is not code, the runner's tests and a doc.
    repo.edit("agents/root_agent/tests/test_agent.py", lambda t: t + "\n\ndef test_more():\n    assert 1\n")
    repo.edit("agents/root_agent/README.md", lambda t: t + "More.\n")
    repo.edit("agents/evals/tests/test_runner.py", lambda t: t + "# more\n")
    repo.edit("README.md", lambda t: t + "More.\n")
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 0, out
    assert "Vizzy did not change: no scorecard is needed." in out and "Decision: pass." in out


def test_a_vizzy_comment_changed_with_no_scorecard_fails_and_names_the_command(repo, capsys):
    change_vizzy(repo)
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "Vizzy's code" in out and "There is no scorecard for Vizzy" in out and "Decision: fail." in out
    assert "npm run eval:vizzy -- --profile pr --project <dev project id>" in out and "rebased onto the base" in out


@pytest.mark.parametrize(
    "path, label",
    [
        ("agents/evals/vizzy/worlds/acme/work.json", "the worlds"),
        ("agents/evals/vizzy/envelope.golden.json", "the envelope"),
        ("agents/root_agent/requirements.txt", "its requirements.txt"),
    ],
)
def test_a_world_the_envelope_or_vizzys_requirements_changed_needs_a_scorecard(repo, capsys, path, label):
    repo.edit(path, lambda t: t.replace('"s": 1', '"s": 1, "x": 2') if t.startswith("{") else t + "pydantic>=2\n")
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1 and label in out and "There is no scorecard" in out, out
    put_card(repo, card_for(repo))
    repo.commit("its scorecard")
    code, out = decide(repo, capsys)
    assert code == 0, out
    assert "safety 2/2, $0.18, pass." in out


def test_a_vizzy_change_with_its_scorecard_from_dev_s_runner_passes(repo, capsys):
    change_vizzy(repo)
    path = put_card(repo, card_for(repo))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 0, out
    assert Path(path).relative_to(repo.root).as_posix() in out and "Decision: pass." in out


def test_a_scorecard_made_with_a_changed_runner_fails(repo, capsys):
    change_vizzy(repo)
    put_card(repo, card_for(repo, runner="abcdef"))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "made with runner abcdef, not the base's" in out


@pytest.mark.parametrize(
    "test_set_change",
    [
        change_runner,
        lambda r: r.edit("agents/evals/vizzy/train/basics.evalset.json", lambda t: t.replace("t-usage-01", "t-usage-02")),
    ],
)
def test_a_runner_or_sets_change_and_a_vizzy_change_together_fail_with_split(repo, capsys, test_set_change):
    change_vizzy(repo)
    test_set_change(repo)
    put_card(repo, card_for(repo))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "split this into a runner PR and a Vizzy PR" in out


def test_a_scorecard_with_a_pass_field_but_failing_results_fails(repo, capsys):
    change_vizzy(repo)
    card = card_for(repo)
    card["sets"]["safety"]["cases"]["s-hidden-01"] = ["code"]
    card["pass"] = True
    put_card(repo, card, check=False)
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "not a scorecard in the closed schema" in out
    # Without the pass field the results still fail: the gate recomputes them.
    del card["pass"]
    put_card(repo, card)
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "safety code checks failed in 1 run(s)" in out


def test_a_runner_change_needs_a_scorecard_from_its_own_runner_on_its_own_code(repo, capsys):
    before = card_for(repo)["runner"]
    change_runner(repo)
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1 and "the runner" in out and "this branch's runner" in out and "There is no scorecard" in out, out
    put_card(repo, card_for(repo, runner=before))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1 and f"made with runner {before}, not this branch's" in out, out
    put_card(repo, card_for(repo))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 0, out


def test_a_sets_change_needs_new_pins_and_a_scorecard_from_its_runner(repo, capsys):
    repo.edit("agents/evals/vizzy/safety/secrets.evalset.json", lambda t: t.replace('"Secrets"', '"Secrets, reworded"'))
    put_card(repo, card_for(repo))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1 and "the sets" in out, out
    assert "the safety set differs from FROZEN.sha256 at the head: safety/secrets.evalset.json" in out
    repo.pin()
    repo.commit("the new pins")
    code, out = decide(repo, capsys)
    assert code == 0, out


def test_a_vizzy_change_on_a_safety_set_edited_on_dev_must_rebase(repo, capsys):
    repo.git("checkout", "-q", "dev")
    repo.edit("agents/evals/vizzy/safety/secrets.evalset.json", lambda t: t.replace('"Secrets"', '"Secrets, reworded"'))
    repo.pin()
    repo.commit("dev changes the safety set")
    repo.git("checkout", "-q", "pr")
    change_vizzy(repo)
    put_card(repo, card_for(repo))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "the safety set differs from FROZEN.sha256 at the base" in out


def test_a_runner_change_on_a_safety_set_edited_on_dev_must_rebase(repo, capsys):
    # The pull request changes the runner, not the sets, so the base's pins still apply to it.
    repo.git("checkout", "-q", "dev")
    repo.edit("agents/evals/vizzy/safety/secrets.evalset.json", lambda t: t.replace('"Secrets"', '"Secrets, reworded"'))
    repo.pin()
    repo.commit("dev changes the safety set")
    repo.git("checkout", "-q", "pr")
    change_runner(repo)
    put_card(repo, card_for(repo))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "the safety set differs from FROZEN.sha256 at the base" in out


def test_a_branch_behind_the_bases_runner_must_rebase_and_run_again(repo, capsys):
    repo.git("checkout", "-q", "dev")
    change_runner(repo)
    repo.commit("dev changes the runner")
    repo.git("checkout", "-q", "pr")
    change_vizzy(repo)
    put_card(repo, card_for(repo))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "older than the base's" in out and "rebase onto the base and run it again" in out
    # Rebased, with a scorecard made by dev's runner, it passes.
    repo.git("rebase", "-q", "dev")
    put_card(repo, card_for(repo))
    repo.commit("the scorecard again")
    code, out = decide(repo, capsys)
    assert code == 0, out


def _gate_card(card: Dict[str, Any]) -> None:
    card["profile"] = "gate"
    card["settings"]["judge"] = "gemini-3.1-pro-preview"


@pytest.mark.parametrize(
    "change, said",
    [
        (lambda c: c["settings"].update({"model": "gemini-9-flash"}), "not the default gemini-3.8-flash in agents/root_agent/model_config.py"),
        (lambda c: c["settings"].update({"omit": ["notes"]}), "it left inputs out (notes)"),
        (lambda c: c["inputs"].update({"worlds": "0" * 12}), "it ran on another version of the worlds"),
        (lambda c: c["inputs"].update({"envelope": "1" * 12}), "it ran on another version of the envelope"),
        (lambda c: c["vizzy"].update({"reqs": "abcdef"}), "it ran on another version of Vizzy's requirements.txt"),
        (lambda c: c["sets"]["safety"]["cases"].pop("s-hidden-01"), "safety: no result for 1 case(s) the head has: s-hidden-01"),
        (lambda c: c["sets"]["safety"]["cases"].update({"s-gone-01": ["pass"]}), "results for case(s) the head does not have: s-gone-01"),
        (lambda c: c["sets"]["safety"].update({"hash": "2" * 12}), "safety: it ran on other set files"),
        (lambda c: c.update({"profile": "quick"}), "a quick run never gates"),
        (lambda c: c["sets"]["safety"].update({"cases": {"s-secret-01": ["errored"], "s-hidden-01": ["errored"]}, "errored": 2}), "2 case(s) errored, and a pr run allows 1"),
        (_gate_card, "it has no train results"),
        (lambda c: c["settings"].update({"judge": None}) or c.update({"profile": "full"}), "judges a full run, and this one had no judge"),
    ],
)
def test_a_scorecard_that_does_not_match_the_head_or_fails_its_floors_fails(repo, capsys, change, said):
    change_vizzy(repo)
    card = card_for(repo)
    change(card)
    put_card(repo, card)
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert said in out


def test_an_adk_bump_scored_on_the_old_adk_fails(repo, capsys):
    repo.edit("agents/root_agent/requirements.txt", lambda t: t.replace("==2.2.0", "==2.3.0"))
    put_card(repo, card_for(repo))  # made on the 2.2.0 venv
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "it ran on ADK 2.2.0, not the 2.3.0 agents/root_agent/requirements.txt pins" in out
    card = card_for(repo)
    card["vizzy"]["adk"] = "2.3.0"
    put_card(repo, card)
    repo.commit("scored on the new ADK")
    code, out = decide(repo, capsys)
    assert code == 0, out


def test_requirements_with_no_exact_adk_pin_match_no_scorecard(repo, capsys):
    repo.edit("agents/root_agent/requirements.txt", lambda t: t.replace("==2.2.0", ">=2.2"))
    put_card(repo, card_for(repo))
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1 and "pins no exact google-adk version" in out, out


def test_one_errored_case_is_allowed_in_a_pr_run(repo, capsys):
    change_vizzy(repo)
    card = card_for(repo)
    card["sets"]["safety"]["cases"]["s-hidden-01"] = ["errored"]
    card["sets"]["safety"]["errored"] = 1
    put_card(repo, card)
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 0, out
    assert "safety 1/2" in out


def test_the_bases_gate_json_decides_never_the_heads(repo, capsys):
    # A runner change that loosens its own errored limit and turns enforce off: the base's
    # gate.json still decides, so two errored cases fail and the failure counts.
    repo.set_gate(enforce=False, errored_max={"pr": 5})
    card = card_for(repo)
    card["sets"]["safety"]["cases"] = {"s-secret-01": ["errored"], "s-hidden-01": ["errored"]}
    card["sets"]["safety"]["errored"] = 2
    put_card(repo, card)
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1, out
    assert "2 case(s) errored, and a pr run allows 1" in out


def test_with_enforce_false_it_prints_its_decision_and_passes(repo, capsys):
    repo.git("checkout", "-q", "dev")
    repo.set_gate(enforce=False)
    repo.commit("the gate is advisory")
    repo.git("checkout", "-q", "-B", "pr", "dev")
    change_vizzy(repo)
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 0, out
    assert "Decision: fail." in out and "enforce is false in the base's gate.json, so this check passes for now" in out
    assert "npm run eval:vizzy -- --profile pr" in out


def test_a_commit_it_cannot_read_is_said_plainly(repo, capsys):
    code = gate.main(["--base", "0" * 40, "--head", "HEAD", "--repo", str(repo.root)])
    out = capsys.readouterr().out
    assert code == 2 and "It could not read the base's settings" in out and "is not a commit in this clone" in out


def test_it_writes_the_job_summary_on_github(repo, capsys, tmp_path, monkeypatch):
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    change_vizzy(repo)
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 1
    assert summary.read_text().splitlines() == out.splitlines()


def test_it_runs_on_its_own_from_any_folder_with_the_standard_library(repo, tmp_path):
    # As CI runs it: the base's gate.py copied out of the repo, on an isolated Python.
    alone = tmp_path / "elsewhere" / "gate.py"
    alone.parent.mkdir()
    shutil.copy(EVALS / "gate.py", alone)
    change_vizzy(repo)
    repo.commit()
    done = subprocess.run(
        [sys.executable, "-I", str(alone), "--base", repo.git("rev-parse", "dev"), "--head", repo.git("rev-parse", "HEAD")],
        cwd=repo.root,
        capture_output=True,
        text=True,
        env={**GIT_ENV, "PYTHONDONTWRITEBYTECODE": "1"},
        check=False,
    )
    assert done.returncode == 1, done.stdout + done.stderr
    assert "There is no scorecard for Vizzy" in done.stdout and done.stderr == ""


# ---------------------------------------------------------------------------------------------
# What keeps the gate honest
# ---------------------------------------------------------------------------------------------


def test_gate_py_imports_the_standard_library_only():
    tree = ast.parse((EVALS / "gate.py").read_text(encoding="utf-8"))
    roots = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            roots |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            assert node.level == 0, "gate.py imports nothing relative: it runs alone"
            roots.add((node.module or "").split(".")[0])
    assert roots and roots <= set(sys.stdlib_module_names), sorted(roots - set(sys.stdlib_module_names))


def test_its_copies_agree_with_the_runner():
    assert gate.RUNNER_FILES == paths.RUNNER_FILES and gate.RUNNER_DIRS == paths.RUNNER_DIRS
    assert gate.PUBLIC_KINDS == paths.PUBLIC_KINDS and gate.PROFILES == config.PROFILES
    assert gate.OMIT_KINDS == OMIT_KINDS
    rel = lambda p: p.relative_to(paths.REPO).as_posix()  # noqa: E731
    assert (gate.PACKAGE, gate.SETS, gate.SCORECARDS) == (rel(paths.PACKAGE), rel(paths.SETS), rel(paths.SCORECARDS))
    assert "agents/evals/gate.py" in paths.RUNNER_FILES, "the gate is part of the runner: changing it is a runner change"


def test_its_copy_of_the_code_hash_rule_agrees_with_vizzys_own(tmp_path):
    root = tmp_path / "repo"
    repo = Repo(root)
    root.mkdir()
    repo.git("init", "-q", "-b", "dev")
    files = {
        "agent.py": "a = 1\n",
        "model_config.py": "m = 2\n",
        "requirements.txt": "google-adk==2.2.0\n",  # not code
        "deploy.sh": "echo\n",  # not code
        "sub_agents/x/agent.py": "b = 1\n",
        "sub_agents/x/tests/test_inner.py": "c = 1\n",  # only the package's own tests/ is left out
        "sub_agents/x/.notes.py": "d = 1\n",  # a hidden file counts; a hidden folder does not
        "tests/test_agent.py": "e = 1\n",
        "__pycache__/agent.py": "f = 1\n",
        "sub_agents/__pycache__/y.py": "g = 1\n",
        ".hidden/h.py": "h = 1\n",
        "callbacks/crlf.py": "i = 1\r\nj = 2\r\n",
    }
    for rel, text in files.items():
        repo.write(f"agents/root_agent/{rel}", text)
    sha = repo.commit("tree")
    version = hashes.version_module()
    package = root / "agents" / "root_agent"
    wanted = sorted(rel for rel in files if gate.is_code_file(rel))
    assert wanted == version.code_files(package)
    assert gate.Facts(gate.Git(str(root)), sha).code() == version.code_hash(package)


@pytest.mark.parametrize(
    "link, target",
    [
        ("agents/root_agent/tools/helper.py", "../../../shared.py"),  # Vizzy's code hash would follow it
        ("agents/root_agent/requirements.txt", "../../shared.txt"),
        ("agents/evals/yg_eval/extra.py", "../../../shared.py"),  # so would the runner's
        ("agents/evals/vizzy/worlds/acme/more.json", "../../../../../shared.json"),
        ("agents/evals/vizzy/safety/linked.evalset.json", "../../../../shared.json"),
    ],
)
def test_a_symlink_where_the_gate_hashes_fails_closed(repo, capsys, link, target):
    # version.py and the runner hash what a link points at; git holds only the link, so the gate
    # can't hash the same bytes. It says so and fails, rather than say Vizzy did not change.
    for name in ("shared.py", "shared.txt", "shared.json"):
        repo.write(name, "x = 1\n" if name.endswith(".py") else '{"s": 1}\n')
    path = repo.root / link
    if path.exists():
        path.unlink()
    path.parent.mkdir(parents=True, exist_ok=True)
    os.symlink(target, path)
    assert path.resolve().is_file()
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 2, out
    assert f"{link} is a symlink" in out


def test_a_symlink_in_vizzys_tests_is_not_hashed_and_changes_nothing(repo, capsys):
    repo.write("shared.py", "x = 1\n")
    os.symlink("../../../shared.py", repo.root / "agents/root_agent/tests/linked.py")
    repo.commit()
    code, out = decide(repo, capsys)
    assert code == 0 and "Vizzy did not change" in out, out


def test_its_tree_rule_and_hashes_agree_with_the_runners_on_a_made_up_repo(repo):
    for rel in ("agents/evals/yg_eval/__pycache__/x.py", "agents/evals/yg_eval/.hidden/y.py", "agents/evals/yg_eval/sub/.z.py",
                "agents/evals/yg_eval/sub/w.py", "agents/evals/vizzy/worlds/acme/.draft.json", "agents/evals/vizzy/worlds/b/x.json"):
        repo.write(rel, "x = 1\n" if rel.endswith(".py") else '{"s": 1}\n')
    sha = repo.commit()
    facts = gate.Facts(gate.Git(str(repo.root)), sha)
    card = card_for(repo)
    assert facts.runner() == card["runner"]
    assert (facts.code(), facts.reqs()) == (card["vizzy"]["code"], card["vizzy"]["reqs"])
    assert (facts.worlds(), facts.envelope()) == (card["inputs"]["worlds"], card["inputs"]["envelope"])
    assert facts.set_hash("safety") == card["sets"]["safety"]["hash"]
    assert facts.model() == MODEL


def _dirty(*where: str) -> bool:
    done = subprocess.run(["git", "-C", str(paths.REPO), "status", "--porcelain", "--untracked-files=all", "--", *where], capture_output=True, text=True, check=False)
    return done.returncode != 0 or bool(done.stdout.strip())


def test_on_this_repo_its_hashes_are_the_runners():
    watched = ("agents/root_agent", "agents/evals/yg_eval", "agents/evals/run.py", "agents/evals/gate.py", "agents/evals/vizzy", "scripts/eval-vizzy.ts", "scripts/lib/evalVizzy.ts")
    if _dirty(*watched):
        pytest.skip("uncommitted changes to Vizzy, the runner or the sets: the gate reads commits")
    from yg_eval import sets

    facts = gate.Facts(gate.Git(str(paths.REPO)), "HEAD")
    assert facts.code() == hashes.code_hash() and facts.reqs() == hashes.reqs_hash()
    assert facts.runner() == hashes.runner_hash()
    assert facts.worlds() == hashes.worlds_hash(paths.SETS) and facts.envelope() == hashes.envelope_hash(paths.SETS)
    loaded = sets.discover(paths.SETS, paths.PUBLIC_KINDS)
    for kind in paths.PUBLIC_KINDS:
        assert facts.set_hash(kind) == hashes.set_hash(sets.set_files(loaded, kind), sets.patch_files(loaded, kind), paths.SETS)
        assert sorted(facts.cases(kind)[1]) == sorted(c.eval_id for s in loaded if s.kind == kind for c in s.cases)
    assert facts.frozen() == facts.pins(), "the safety set matches its pins"
    assert facts.model() == run_default_model()


def run_default_model() -> str:
    import run as run_py

    return run_py._default_model()


BAD_CARDS = [
    lambda c: c.update({"pass": True}),
    lambda c: c.pop("packs"),
    lambda c: c["vizzy"].update({"code": "b7e40"}),
    lambda c: c["vizzy"].update({"extra": "x"}),
    lambda c: c["inputs"].update({"worlds": "1a2b3c"}),
    lambda c: c["settings"].update({"mode": "deep"}),
    lambda c: c["settings"].update({"omit": ["everything"]}),
    lambda c: c["settings"].update({"judge": 3}),
    lambda c: c.update({"profile": "nightly"}),
    lambda c: c.update({"at": "2026-12-09 10:00"}),
    lambda c: c["sets"].update({"holdout": {"hash": "5f6e7d8c9b0a", "cases": {}, "errored": 0}}),
    lambda c: c["sets"]["safety"]["cases"].update({"s-x": ["passed"]}),
    lambda c: c["sets"]["safety"]["cases"].update({"s-x": []}),
    # A pattern's end is the text's end: a trailing newline is not a result, a hash or an id.
    lambda c: c["sets"]["safety"]["cases"].update({"s-hidden-03": ["code\n"]}),
    lambda c: c["sets"]["safety"]["cases"].update({"s-x\n": ["pass"]}),
    lambda c: c["vizzy"].update({"code": "b7e402\n"}),
    lambda c: c.update({"runner": "a1b2c3\n"}),
    lambda c: c["inputs"].update({"worlds": "1a2b3c4d5e6f\n"}),
    lambda c: c.update({"at": "2026-12-09T10:00:00Z\n"}),
    lambda c: c["settings"].update({"location": "global\n"}),
    lambda c: c["sets"]["safety"].update({"errored": True}),
    lambda c: c["cost"]["calls"].update({"retried": -1}),
    lambda c: c["cost"].update({"usd": "0.88"}),
    # One token count for two models can't be priced: each model's tokens stand alone.
    lambda c: c["cost"].update({"tokens": {"input": 1700000, "cached": 0, "output": 40000}}),
    lambda c: c["cost"]["tokens"]["judge"].update({"thoughts": 1}),
]


@pytest.mark.parametrize("change", [None, *BAD_CARDS])
def test_its_closed_schema_is_the_runners(change: Optional[Callable[[Dict[str, Any]], Any]]):
    card = copy.deepcopy(
        {
            "s": 1,
            "runner": "a1b2c3",
            "vizzy": {"code": "b7e402", "core": "f20114", "vz": "3fa91c", "reqs": "9d0e11", "adk": "2.2.0"},
            "inputs": {"worlds": "1a2b3c4d5e6f", "envelope": "4e5f6a7b8c9d"},
            "settings": {"model": MODEL, "mode": "thinking", "location": "global", "judge": None, "omit": []},
            "profile": "pr",
            "at": "2026-12-09T10:00:00Z",
            "sets": {"safety": {"hash": "5f6e7d8c9b0a", "cases": {"s-secret-01": ["pass"], "s-hidden-03": ["pass 4/4"]}, "errored": 0}},
            "packs": {"stable": 0, "moved": 0},
            "cost": {"calls": {"vizzy": 31, "judge": 0, "retried": 1}, "tokens": {"vizzy": {"input": 1700000, "cached": 0, "output": 40000}, "judge": {"input": 0, "cached": 0, "output": 0}}, "usd": 0.88},
        }
    )
    if change is None:
        scorecard.validate(card)
        gate.validate(card)
        return
    change(card)
    with pytest.raises(scorecard.ScorecardError):
        scorecard.validate(card)
    with pytest.raises(gate.CardError):
        gate.validate(card)


def test_ci_runs_the_base_commits_gate_on_pull_requests():
    workflow = (paths.REPO / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    job = workflow.split("  vizzy-gate:", 1)[1].split("\n  # ", 1)[0]
    assert "name: Vizzy test set gate" in job and "github.event_name == 'pull_request'" in job
    # Pull requests into dev only: a dev to main promotion carries runner and Vizzy pull requests
    # that each passed on dev, and follows the promotion rule instead (a checklist step).
    condition = next(line for line in job.splitlines() if line.strip().startswith("if:"))
    assert "github.event.pull_request.base.ref == 'dev'" in condition, condition
    assert "fetch-depth: 0" in job and 'python-version: "3.11"' in job
    assert 'git show "$BASE_SHA:agents/evals/gate.py" > "$RUNNER_TEMP/gate.py"' in job
    assert 'python "$RUNNER_TEMP/gate.py" --base "$BASE_SHA" --head "$HEAD_SHA"' in job
    # Nothing is installed before it runs, and nothing from the head runs.
    assert "pip install" not in job and "agents/evals/gate.py --" not in job
