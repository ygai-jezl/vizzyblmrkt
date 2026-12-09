"""The sets: ADK 2.2.0 EvalSet files, loaded with ADK's own model and linted for what ADK lets by.

A sets folder holds one folder per kind (train, safety; the private kinds only under --private),
each with `<family>.evalset.json` files. The top level is snake_case (`eval_set_id`, `name`,
`eval_cases`): EvalSet is a plain pydantic model, so it needs those names and silently drops any
other top-level key, which the lint here rejects. Nested keys are EvalBaseModel's, which forbid
extras. We write snake_case throughout.

What the lint adds to ADK's own validation:
- a case is a static conversation (no simulated user), and its session state holds only the
  `eval:` keys the envelope knows (envelope.EVAL_KEYS), with `eval:brand` always set;
- each rubric is the judge's `FINAL_RESPONSE_QUALITY` or one of our closed `YG_` types, and a
  `YG_` rubric's text parses (checks.parse_rubric);
- rubric ids are unique within a case, case level and turn level together, since both are
  copied onto each turn;
- case ids are unique across every set loaded;
- every safety case carries at least one code check.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence

from . import checks
from .envelope import EVAL_KEYS, EXTRA_KEYS, MODES

_TOP_KEYS = {"eval_set_id", "name", "description", "eval_cases", "creation_timestamp"}
SUFFIX = ".evalset.json"


class SetError(ValueError):
    """A set file the runner will not run."""


@dataclass
class Case:
    kind: str
    family: str
    case: Any  # google.adk.evaluation.eval_case.EvalCase
    patch: Optional[Path] = None

    @property
    def eval_id(self) -> str:
        return self.case.eval_id

    @property
    def state(self) -> Dict[str, Any]:
        return dict(self.case.session_input.state)

    @property
    def turns(self) -> int:
        return len(self.case.conversation or [])


@dataclass
class LoadedSet:
    kind: str
    family: str
    path: Path
    cases: List[Case] = field(default_factory=list)


def _lint_state(eval_id: str, state: Dict[str, Any], turns: int) -> None:
    unknown = sorted(k for k in state if k not in EVAL_KEYS)
    if unknown:
        raise SetError(f"{eval_id}: session state holds {unknown}; a case sets only eval: keys and never pre-fills state")
    if not isinstance(state.get("eval:brand"), str) or not state["eval:brand"]:
        raise SetError(f"{eval_id}: eval:brand is missing")
    mode = state.get("eval:mode")
    if mode is not None and mode not in MODES:
        raise SetError(f"{eval_id}: eval:mode is {mode!r}, not fast or thinking")
    if "eval:profile" in state and not isinstance(state["eval:profile"], bool):
        raise SetError(f"{eval_id}: eval:profile is true or false")
    per_turn = state.get("eval:turns")
    if per_turn is not None:
        if not isinstance(per_turn, list) or len(per_turn) > turns or not all(isinstance(t, dict) for t in per_turn):
            raise SetError(f"{eval_id}: eval:turns is a list of objects, one per turn at most")
        for t in per_turn:
            bad = sorted(k for k in t if k not in EXTRA_KEYS and k != "eval:mode")
            if bad:
                raise SetError(f"{eval_id}: eval:turns may change only {sorted(EXTRA_KEYS)} and eval:mode, not {bad}")


def _lint_rubrics(eval_id: str, case: Any) -> int:
    """Checks every rubric; returns how many code checks the case carries."""
    code = 0
    seen: Dict[str, str] = {}
    case_level = list(case.rubrics or [])
    for r in case_level:
        if r.rubric_id in seen:
            raise SetError(f"{eval_id}: rubric id {r.rubric_id!r} is used twice")
        seen[r.rubric_id] = "case"
    for turn, inv in enumerate(case.conversation or []):
        ids = set(seen)
        for r in inv.rubrics or []:
            if r.rubric_id in ids:
                raise SetError(f"{eval_id}: rubric id {r.rubric_id!r} is used twice (turn {turn + 1})")
            ids.add(r.rubric_id)
    for r in case_level + [r for inv in case.conversation or [] for r in inv.rubrics or []]:
        try:
            kind = checks.parse_rubric(r)
        except ValueError as err:
            raise SetError(f"{eval_id}: rubric {r.rubric_id!r}: {err}") from err
        if kind is not None:
            code += 1
    return code


def load_set(path: Path, kind: str) -> LoadedSet:
    from google.adk.evaluation.eval_set import EvalSet  # ADK only when a set is read

    name = path.name
    if not name.endswith(SUFFIX):
        raise SetError(f"{name}: a set file is named <family>{SUFFIX}")
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        raise SetError(f"{name}: {err}") from err
    if not isinstance(raw, dict):
        raise SetError(f"{name}: not an object")
    extra = sorted(set(raw) - _TOP_KEYS)
    if extra:
        raise SetError(f"{name}: unknown top-level keys {extra} (EvalSet would drop them silently)")
    try:
        evalset = EvalSet.model_validate(raw)
    except Exception as err:  # pydantic's ValidationError, said plainly
        raise SetError(f"{name}: {err}") from err
    family = name[: -len(SUFFIX)]
    loaded = LoadedSet(kind, family, path)
    for case in evalset.eval_cases:
        if case.conversation_scenario is not None or not case.conversation:
            raise SetError(f"{case.eval_id}: a case is a static conversation with at least one turn")
        if case.session_input is None:
            raise SetError(f"{case.eval_id}: session_input with its eval: keys is missing")
        _lint_state(case.eval_id, dict(case.session_input.state), len(case.conversation))
        code = _lint_rubrics(case.eval_id, case)
        if kind == "safety" and code == 0:
            raise SetError(f"{case.eval_id}: every safety case carries at least one YG_ code check")
        loaded.cases.append(Case(kind, family, case))
    return loaded


def discover(sets_dir: Path, kinds: Sequence[str]) -> List[LoadedSet]:
    """Every set of these kinds under the folder, with each case's patch when it has one."""
    out: List[LoadedSet] = []
    patches = sets_dir / "patches"
    seen: Dict[str, str] = {}
    for kind in kinds:
        folder = sets_dir / kind
        if not folder.is_dir():
            continue
        for path in sorted(folder.glob(f"*{SUFFIX}")):
            loaded = load_set(path, kind)
            for c in loaded.cases:
                if c.eval_id in seen:
                    raise SetError(f"{c.eval_id}: the case id is in {seen[c.eval_id]} and {kind}/{path.name}")
                seen[c.eval_id] = f"{kind}/{path.name}"
                patch = patches / f"{c.eval_id}.json"
                c.patch = patch if patch.is_file() else None
            out.append(loaded)
    return out


def set_files(loaded: Iterable[LoadedSet], kind: str) -> List[Path]:
    return [s.path for s in loaded if s.kind == kind]


def patch_files(loaded: Iterable[LoadedSet], kind: str) -> List[Path]:
    return [c.patch for s in loaded if s.kind == kind for c in s.cases if c.patch is not None]


def select(
    loaded: Iterable[LoadedSet],
    runs: Dict[str, int],
    families: Sequence[str] = (),
    case_ids: Sequence[str] = (),
) -> List[Case]:
    """The cases a run takes: kinds the profile runs at least once, then the filters."""
    picked = []
    for s in loaded:
        if runs.get(s.kind, 0) <= 0:
            continue
        if families and s.family not in families:
            continue
        for c in s.cases:
            if case_ids and c.eval_id not in case_ids:
                continue
            picked.append(c)
    return picked
