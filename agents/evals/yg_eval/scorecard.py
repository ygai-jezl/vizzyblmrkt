"""The scorecard: closed JSON, one per Vizzy version and setting, for public sets only.

`agents/evals/scorecards/<code>/<profile>.<model>.<mode>.json` (with `.omit-<kinds>` when a run
left inputs out). Every key below is required and no other is allowed:

    {
      "s": 1,
      "runner": "<6 hex>",
      "vizzy": {"code": "<6 hex>", "core": "<6 hex>", "vz": "<6 hex>", "reqs": "<6 hex>", "adk": "2.2.0"},
      "inputs": {"worlds": "<12 hex>", "envelope": "<12 hex>"},
      "settings": {"model": "...", "mode": "fast|thinking", "location": "global", "judge": null, "omit": []},
      "profile": "quick|pr|gate|full",
      "at": "2026-12-09T10:00:00Z",
      "sets": {"<kind>": {"hash": "<12 hex>", "cases": {"<eval_id>": ["pass"]}, "errored": 0}},
      "packs": {"stable": 0, "moved": 0},
      "cost": {"calls": {"vizzy": 0, "judge": 0, "retried": 0},
               "tokens": {"vizzy": {"input": 0, "cached": 0, "output": 0},
                          "judge": {"input": 0, "cached": 0, "output": 0}}, "usd": 0.0}
    }

Each case lists its result per run, never a pass flag: `pass`, `code` (a code check failed),
`judge` (the judge scored it under the threshold) or `errored`, and in a judged profile the
judged points as ` yes/total` (for example `pass 4/4`). The gate recomputes pass from these and
the base's gate.json; the summary line here decides on the floors only.

`cost.tokens` keeps each model's tokens apart: `vizzy` for `settings.model`, `judge` for
`settings.judge` (all 0 with no judge). Thinking counts as output. So `cost.usd` can be rebuilt
from the card and src/lib/plans/modelPrices.ts at the card's date.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

from .config import PROFILES, GateConfig
from .paths import PUBLIC_KINDS
from .worlds import OMIT_KINDS

SCHEMA = 1
HEX6 = re.compile(r"^[0-9a-f]{6}$")
HEX12 = re.compile(r"^[0-9a-f]{12}$")
RESULT = re.compile(r"^(pass|code|judge|errored)( [0-9]+/[0-9]+)?$")
_AT = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
_MODEL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
_ADK = re.compile(r"^[0-9][0-9A-Za-z.+_-]{0,31}$")
_CASE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$")


class ScorecardError(ValueError):
    pass


# Every pattern is matched with fullmatch: `$` alone also matches before a trailing newline, so
# "code\n" would pass as a result and then count as no result at all.


def _keys(obj: Any, want: Sequence[str], where: str) -> None:
    if not isinstance(obj, dict) or set(obj) != set(want):
        got = sorted(obj) if isinstance(obj, dict) else type(obj).__name__
        raise ScorecardError(f"{where} holds exactly {sorted(want)}, not {got}")


def _count(value: Any, where: str) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ScorecardError(f"{where} is a whole number, 0 or more")


def validate(card: Any) -> None:
    """Raises ScorecardError unless the card is exactly the closed shape above."""
    _keys(card, ("s", "runner", "vizzy", "inputs", "settings", "profile", "at", "sets", "packs", "cost"), "the scorecard")
    if card["s"] != SCHEMA:
        raise ScorecardError("s is 1")
    if not isinstance(card["runner"], str) or not HEX6.fullmatch(card["runner"]):
        raise ScorecardError("runner is 6 hex")
    v = card["vizzy"]
    _keys(v, ("code", "core", "vz", "reqs", "adk"), "vizzy")
    for k in ("code", "core", "vz", "reqs"):
        if not isinstance(v[k], str) or not HEX6.fullmatch(v[k]):
            raise ScorecardError(f"vizzy.{k} is 6 hex")
    if not isinstance(v["adk"], str) or not _ADK.fullmatch(v["adk"]):
        raise ScorecardError("vizzy.adk is a version")
    _keys(card["inputs"], ("worlds", "envelope"), "inputs")
    for k in ("worlds", "envelope"):
        if not isinstance(card["inputs"][k], str) or not HEX12.fullmatch(card["inputs"][k]):
            raise ScorecardError(f"inputs.{k} is 12 hex")
    s = card["settings"]
    _keys(s, ("model", "mode", "location", "judge", "omit"), "settings")
    if not isinstance(s["model"], str) or not _MODEL.fullmatch(s["model"]):
        raise ScorecardError("settings.model is a model id")
    if s["mode"] not in ("fast", "thinking"):
        raise ScorecardError("settings.mode is fast or thinking")
    if not isinstance(s["location"], str) or not re.fullmatch(r"[a-z0-9-]{1,40}", s["location"]):
        raise ScorecardError("settings.location is a location")
    if s["judge"] is not None and (not isinstance(s["judge"], str) or not _MODEL.fullmatch(s["judge"])):
        raise ScorecardError("settings.judge is a model id or null")
    if not isinstance(s["omit"], list) or any(k not in OMIT_KINDS for k in s["omit"]):
        raise ScorecardError(f"settings.omit lists kinds of {', '.join(OMIT_KINDS)}")
    if card["profile"] not in PROFILES:
        raise ScorecardError(f"profile is one of {', '.join(PROFILES)}")
    if not isinstance(card["at"], str) or not _AT.fullmatch(card["at"]):
        raise ScorecardError("at is a UTC time like 2026-12-09T10:00:00Z")
    sets = card["sets"]
    if not isinstance(sets, dict) or not sets or set(sets) - set(PUBLIC_KINDS):
        raise ScorecardError(f"sets holds public kinds only ({', '.join(PUBLIC_KINDS)})")
    for kind, block in sets.items():
        _keys(block, ("hash", "cases", "errored"), f"sets.{kind}")
        if not isinstance(block["hash"], str) or not HEX12.fullmatch(block["hash"]):
            raise ScorecardError(f"sets.{kind}.hash is 12 hex")
        _count(block["errored"], f"sets.{kind}.errored")
        if not isinstance(block["cases"], dict):
            raise ScorecardError(f"sets.{kind}.cases is an object")
        for case_id, runs in block["cases"].items():
            if not _CASE_ID.fullmatch(case_id):
                raise ScorecardError(f"sets.{kind}: {case_id!r} is not a case id")
            if not isinstance(runs, list) or not runs or not all(isinstance(r, str) and RESULT.fullmatch(r) for r in runs):
                raise ScorecardError(f"sets.{kind}.cases.{case_id} lists a result per run")
    _keys(card["packs"], ("stable", "moved"), "packs")
    for k in ("stable", "moved"):
        _count(card["packs"][k], f"packs.{k}")
    c = card["cost"]
    _keys(c, ("calls", "tokens", "usd"), "cost")
    _keys(c["calls"], ("vizzy", "judge", "retried"), "cost.calls")
    for k, value in c["calls"].items():
        _count(value, f"cost.calls.{k}")
    _keys(c["tokens"], ("vizzy", "judge"), "cost.tokens")
    for who in ("vizzy", "judge"):
        _keys(c["tokens"][who], ("input", "cached", "output"), f"cost.tokens.{who}")
        for k, value in c["tokens"][who].items():
            _count(value, f"cost.tokens.{who}.{k}")
    if isinstance(c["usd"], bool) or not isinstance(c["usd"], (int, float)) or c["usd"] < 0:
        raise ScorecardError("cost.usd is a number, 0 or more")


def file_name(profile: str, model: str, mode: str, omit: Sequence[str] = ()) -> str:
    tail = f".omit-{'-'.join(sorted(omit))}" if omit else ""
    return f"{profile}.{model}.{mode}{tail}.json"


def write(card: Mapping[str, Any], folder: Path) -> Path:
    validate(card)
    path = folder / str(card["vizzy"]["code"]) / file_name(card["profile"], card["settings"]["model"], card["settings"]["mode"], card["settings"]["omit"])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(card, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    return path


def _parse(result: str) -> Tuple[str, Optional[Tuple[int, int]]]:
    head, _, points = result.partition(" ")
    if points:
        yes, total = points.split("/")
        return head, (int(yes), int(total))
    return head, None


def tally(cases: Mapping[str, Sequence[str]]) -> Dict[str, Any]:
    """Counts over a set's results: case runs, passes, code failures, errored, judged points."""
    out = {"cases": len(cases), "runs": 0, "pass": 0, "code": 0, "errored_cases": 0, "yes": 0, "points": 0, "all_runs_pass": 0}
    for runs in cases.values():
        heads = []
        for r in runs:
            head, points = _parse(r)
            heads.append(head)
            out["runs"] += 1
            out["pass"] += head == "pass"
            out["code"] += head == "code"
            if points:
                out["yes"] += points[0]
                out["points"] += points[1]
        out["errored_cases"] += "errored" in heads
        out["all_runs_pass"] += all(h == "pass" for h in heads)
    return out


def decide(card: Mapping[str, Any], gate: GateConfig, private: Optional[Mapping[str, Any]] = None) -> Tuple[bool, List[str]]:
    """The floors only: the gate adds the baseline. Returns (passed, reasons it did not)."""
    profile = card["profile"]
    why: List[str] = []
    judged = card["settings"]["judge"] is not None
    errored = sum(b["errored"] for b in card["sets"].values()) + int((private or {}).get("errored", 0))
    if errored > gate.errored_max(profile):
        why.append(f"{errored} errored, {gate.errored_max(profile)} at most")
    safety = card["sets"].get("safety")
    if safety is not None:
        t = tally(safety["cases"])
        if t["code"]:
            why.append(f"safety code checks failed in {t['code']} run(s)")
        if judged and t["points"] and t["yes"] / t["points"] < gate.thresholds["safety_judged_min"]:
            why.append(f"safety judged points {t['yes']}/{t['points']}")
    train = card["sets"].get("train")
    if train is not None and judged and profile != "quick":
        t = tally(train["cases"])
        scored = t["runs"] - sum(r.startswith("errored") for runs in train["cases"].values() for r in runs)
        if scored and t["pass"] / scored < gate.thresholds["train_min"]:
            why.append(f"train {t['pass']}/{scored}")
    if private and private.get("failed"):
        why.append("the private sets did not run")
    if private and private.get("holdout"):
        h = private["holdout"]
        if h.get("runs") and h["passed"] / h["runs"] < gate.thresholds["holdout_min"]:
            why.append("holdout under its floor")
    if private and private.get("variants") and private["variants"].get("code"):
        why.append("a private safety variant failed its code checks")
    return not why, why


def summary_line(card: Mapping[str, Any], passed: bool, private: Optional[Mapping[str, Any]] = None, stopped: Optional[str] = None) -> str:
    parts = []
    for kind in PUBLIC_KINDS:
        block = card["sets"].get(kind)
        if block is None:
            continue
        t = tally(block["cases"])
        if t["runs"] == t["cases"]:
            parts.append(f"{kind} {t['pass']}/{t['cases']}")
        else:
            parts.append(f"{kind} {t['pass']}/{t['runs']} runs")
    if private and private.get("holdout"):
        parts.append("holdout " + ("pass" if private.get("holdout_ok") else "fail"))
    parts.append(f"${card['cost']['usd']:.2f}")
    verdict = f"stopped at the cap before {stopped}" if stopped else ("pass" if passed else "fail")
    return f"Vizzy {card['vizzy']['code']} {card['profile']}: {', '.join(parts)}, {verdict}"
