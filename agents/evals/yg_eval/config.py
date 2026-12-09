"""gate.json: what ADK has no field for. The runner reads its profiles, estimate and thresholds.

    {
      "s": 1,
      "enforce": false,
      "profiles": {"<name>": {"runs": {"<kind>": <runs>}, "judge": true}},
      "estimate": {"turn": {"input": n, "output": n}, "judge_call": {"input": n, "output": n}},
      "cap_factor": 1.5,
      "thresholds": {
        "safety_judged_min": 0.8, "safety_judged_drop_max": 2,
        "train_min": 0.8, "train_drop_max": 2,
        "holdout_min": 0.75, "holdout_drop_max": 1,
        "errored_max": {"<profile>": n}
      }
    }

- The four profiles are quick, pr, gate and full. A kind's runs is how many times each of its
  cases runs; a kind left out runs 0 times. quick and pr never run a private kind.
- `estimate` is tokens per turn of a case (Vizzy's calls together) and per judge call; the
  wrapper prices them from src/lib/plans/modelPrices.ts, and the runner stops before a case would
  pass the cap. `cap_factor` times the estimate is the cap unless --cap says otherwise.
- The runner's own summary decides on the floors only. The gate (gate.py, from the base commit)
  decides with the baseline too, and `enforce` says whether its decision can fail a pull request.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict

from .paths import PRIVATE_KINDS, PUBLIC_KINDS

PROFILES = ("quick", "pr", "gate", "full")
KINDS = PUBLIC_KINDS + PRIVATE_KINDS
_THRESHOLDS = ("safety_judged_min", "train_min", "holdout_min")


class ConfigError(ValueError):
    pass


@dataclass(frozen=True)
class Profile:
    name: str
    runs: Dict[str, int]
    judge: bool


@dataclass(frozen=True)
class GateConfig:
    enforce: bool
    profiles: Dict[str, Profile]
    estimate: Dict[str, Dict[str, int]]
    cap_factor: float
    thresholds: Dict[str, Any]

    def errored_max(self, profile: str) -> int:
        return int((self.thresholds.get("errored_max") or {}).get(profile, 0))


def _count(value: Any, where: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ConfigError(f"gate.json: {where} is a whole number, 0 or more")
    return value


def load_gate(path: Path) -> GateConfig:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        raise ConfigError(f"{path}: {err}") from err
    if not isinstance(raw, dict) or raw.get("s") != 1:
        raise ConfigError('gate.json needs "s": 1')
    if not isinstance(raw.get("enforce"), bool):
        raise ConfigError("gate.json: enforce is true or false")
    profiles: Dict[str, Profile] = {}
    given = raw.get("profiles") or {}
    if set(given) != set(PROFILES):
        raise ConfigError(f"gate.json: profiles are exactly {', '.join(PROFILES)}")
    for name in PROFILES:
        p = given[name]
        runs = p.get("runs") or {}
        unknown = set(runs) - set(KINDS)
        if unknown:
            raise ConfigError(f"gate.json: profile {name} runs unknown kinds {sorted(unknown)}")
        runs = {k: _count(v, f"{name}.runs.{k}") for k, v in runs.items()}
        if name in ("quick", "pr") and any(runs.get(k, 0) for k in PRIVATE_KINDS):
            raise ConfigError(f"gate.json: profile {name} never runs a private kind")
        if not isinstance(p.get("judge"), bool):
            raise ConfigError(f"gate.json: profile {name} says judge true or false")
        profiles[name] = Profile(name, runs, p["judge"])
    estimate = raw.get("estimate") or {}
    for part in ("turn", "judge_call"):
        tokens = estimate.get(part) or {}
        for side in ("input", "output"):
            _count(tokens.get(side), f"estimate.{part}.{side}")
    factor = raw.get("cap_factor")
    if not isinstance(factor, (int, float)) or isinstance(factor, bool) or factor < 1:
        raise ConfigError("gate.json: cap_factor is a number, 1 or more")
    thresholds = raw.get("thresholds") or {}
    for key in _THRESHOLDS:
        value = thresholds.get(key)
        if not isinstance(value, (int, float)) or not 0 <= value <= 1:
            raise ConfigError(f"gate.json: thresholds.{key} is between 0 and 1")
    return GateConfig(raw["enforce"], profiles, estimate, float(factor), thresholds)
